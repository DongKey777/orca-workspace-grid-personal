import { manualId } from "./manual-order";
import {
  AGENT_STATUS_STALE_AFTER_MS,
  CREATE_GRACE_MS,
  buildWorkspaceRowComparator,
  compareCodePoints,
  createSidebarTextComparator,
  recentActivityWithCreateGrace,
} from "./native-commands.mjs";
import type { ManualOrder, Session, SessionOrder, SidebarView, WorkspaceInfo } from "./protocol";
import { initialSettings } from "./session-preference";
import type { Project, Worktree } from "./session-tree";
import { title } from "./view";

type Attention = Pick<NonNullable<WorkspaceInfo["attention"]>, "cls" | "attentionTimestamp">;
const idle: Attention = { cls: 5, attentionTimestamp: 0 };

function chatAttention(s: Session, now: number): Attention {
  const attentionTimestamp = s.updatedAt;
  if (s.state === "blocked" || s.state === "waiting" || s.state === "permission")
    return { cls: 1, attentionTimestamp };
  if (
    (s.state === "done" || s.state === "failed") &&
    s.updatedAt > 0 &&
    now - s.updatedAt <= AGENT_STATUS_STALE_AFTER_MS
  )
    return { cls: 2, attentionTimestamp };
  if (s.state === "working") return { cls: 3, attentionTimestamp };
  if (s.state === "unverifiable") return { cls: 4, attentionTimestamp };
  return idle;
}

export function observeOrder() {
  let snapshot = initialSettings;
  let source = snapshot.view;
  let expires = Infinity;
  let live = false;
  return (
    order: SessionOrder,
    view: SidebarView,
    sessions: readonly Session[],
    worktrees: readonly WorkspaceInfo[],
    now = Date.now(),
  ) => {
    const mode = order.sortBy === "orca" ? view.sortBy : order.sortBy;
    const smart = mode === "smart";
    const refresh = now >= expires || order !== snapshot.order || view !== source;
    const cold = !live;
    expires = Infinity;
    function expireAt(time: number) {
      if (time > now && time < expires) expires = time;
    }
    if (smart || mode === "recent") {
      for (const tree of worktrees) {
        if (tree.createdAt !== undefined) expireAt(tree.createdAt + CREATE_GRACE_MS);
        if (smart && tree.attention?.cls === 2)
          expireAt(tree.attention.attentionTimestamp + AGENT_STATUS_STALE_AFTER_MS + 1);
      }
    }
    if (smart) {
      live ||= !!view.liveActivity;
      for (const s of sessions) {
        live ||= chatAttention(s, now).cls < 5;
        if (s.state === "done" || s.state === "failed")
          expireAt(s.updatedAt + AGENT_STATUS_STALE_AFTER_MS + 1);
      }
    }
    if (refresh || (cold && live)) {
      source = view;
      snapshot = { order, view: live ? { ...view, liveActivity: true } : view };
    }
    return snapshot;
  };
}

function compareAttention(a: Attention, b: Attention) {
  return a.cls - b.cls || b.attentionTimestamp - a.attentionTimestamp;
}

function activity(tree: Worktree, now: number) {
  let latest = 0;
  let attention = idle;
  for (const chat of tree.children) {
    latest = Math.max(latest, chat.updatedAt);
    const signal = chatAttention(chat, now);
    if (compareAttention(signal, attention) < 0) attention = signal;
  }
  const known = tree.info?.attention;
  if (known && known.updatedAt >= latest) {
    attention =
      known.cls === 2 && now - known.attentionTimestamp > AGENT_STATUS_STALE_AFTER_MS
        ? idle
        : known;
  }
  const time = tree.info?.lastActivityAt ?? latest;
  return {
    time,
    attention,
    recent: recentActivityWithCreateGrace(time, tree.info?.createdAt, now),
  };
}

const prLanes = {
  done: ["완료", 0],
  "in-review": ["리뷰 중", 1],
  "in-progress": ["진행 중", 2],
  closed: ["닫힘", 3],
} as const;

type Row = {
  tree: Worktree;
  project: Project;
  section: Project;
  parent?: Row;
  source: string;
  visible: boolean;
  empty: boolean;
} & ReturnType<typeof activity>;

function manualSlots(kind: keyof ManualOrder, ids: readonly string[], pins?: ReadonlySet<string>) {
  const ranks = new Map(ids.map((id, i) => [id, i]));
  return <T extends Project | Worktree | Session>(items: T[]) => {
    if (items.length < 2) return;
    const positions: number[] = [];
    const ranked: { item: T; rank: number }[] = [];
    for (const [i, item] of items.entries()) {
      const id = manualId(kind, item);
      if (!id) continue;
      const rank = ranks.get(id);
      if (rank === undefined) continue;
      positions.push(i);
      ranked.push({ item, rank: pins?.has(id) ? rank - ids.length : rank });
    }
    ranked.sort((a, b) => a.rank - b.rank);
    for (const [i, position] of positions.entries()) items[position] = ranked[i].item;
  };
}

export function reorderProjectsInPlace(
  projects: Project[],
  current: string | null,
  pins: ReadonlySet<string>,
  order: SessionOrder,
  view: SidebarView,
  now: number,
) {
  const sort = order.sortBy === "orca" ? view.sortBy : order.sortBy;
  const grouping = order.groupBy === "orca" ? view.groupBy : order.groupBy;
  const byProject = order.projectOrderBy === "orca" ? view.projectOrderBy : order.projectOrderBy;
  if (!sort && !grouping && !byProject && !order.workingFirst) return projects;
  const group = grouping ?? "repo";
  const compareChat =
    order.sortBy === "orca" || order.sortBy === "manual"
      ? undefined
      : buildWorkspaceRowComparator<Session>(order.sortBy, {
          label: title,
          repoLabel: (s) => s.project ?? "",
          identity: (s) => s.id,
          manualRank: () => null,
          recentActivity: (s) => s.updatedAt,
          compareSmart: (a, b) =>
            compareAttention(chatAttention(a, now), chatAttention(b, now)) ||
            b.updatedAt - a.updatedAt,
        });

  const sections = new Map<string, Project>();
  const times = new Map<Project, number>();
  function section(key: string, name: string, rank?: number) {
    let found = sections.get(key);
    if (!found) {
      found = { kind: "project", key, name, rank, current: false, children: [] };
      if (key === "all:") found.ungrouped = true;
      sections.set(key, found);
    }
    return found;
  }
  function lane(project: Project, info?: WorkspaceInfo) {
    if (group === "none") return section("all:", "");
    if (group === "workspace-status") {
      const status = info?.statusGroup ?? { id: "in-progress", label: "진행 중", rank: 1 };
      return section("status:" + status.id, status.label, status.rank);
    }
    if (group === "pr-status") {
      const pr = info?.prGroup ?? "in-progress";
      const [label, rank] = prLanes[pr];
      return section("pr:" + pr, label, rank);
    }
    return section(project.key, project.name, project.rank);
  }

  const rows: Row[] = [];
  const projectsWithChats = new Set<Project>();
  const projectIdsWithChats = new Set<string>();
  function add(tree: Worktree, project: Project, parent?: Row) {
    if (compareChat) {
      tree.children.sort(
        (a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)) || compareChat(a, b),
      );
    }
    const source = tree.info?.project || tree.children[0]?.project || project.name;
    const empty = !tree.children.length && !tree.branches.length;
    const pinned = tree.info?.pinned && !view.pinnedInGroups;
    if (pinned && parent?.section.key !== "pinned:") parent = undefined;
    const where =
      parent?.section ?? (pinned ? section("pinned:", "고정됨") : lane(project, tree.info));
    const split = order.workingFirst && tree.children.some((s) => s.state === "working");
    if (split) {
      const running = tree.children.filter((s) => s.state === "working");
      tree.children = tree.children.filter((s) => s.state !== "working");
      append(
        { ...tree, key: "working:" + tree.key, children: running, branches: [] },
        section("working:", "작업 중"),
      );
    }
    if (tree.children.length) {
      projectsWithChats.add(project);
      const id = tree.info?.projectId || tree.children[0].projectId;
      if (id) projectIdsWithChats.add(id);
    }
    append(tree, where, parent);

    function append(item: Worktree, section: Project, parent?: Row) {
      item.current = item.children.some((s) => s.id === current);
      rows.push({
        tree: item,
        project,
        section,
        parent,
        source,
        empty,
        visible: !!item.children.length || (!split && !!item.info?.creation),
        ...activity(item, now),
      });
    }
  }
  for (const project of projects) {
    for (const tree of project.children) add(tree, project);
  }
  for (const row of rows) {
    for (const child of row.tree.branches) add(child, row.project, row);
    row.tree.branches = [];
  }

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    row.visible ||=
      row.empty &&
      (projectsWithChats.has(row.project) ||
        projectIdsWithChats.has(row.tree.info?.projectId ?? ""));
    if (!row.visible) continue;
    const { section, tree, parent, time } = row;
    if (parent) {
      parent.visible = true;
      parent.tree.current ||= tree.current;
    }
    section.current ||= tree.current;
    times.set(section, Math.max(times.get(section) ?? 0, time));
  }

  if (sort) {
    const live = view.liveActivity || rows.some((r) => r.visible && r.attention.cls < 5);
    const allLabelsRanked = rows.every((r) => r.tree.info?.labelRank !== undefined);
    rows.sort(
      buildWorkspaceRowComparator<Row>(sort, {
        label: ({ tree }) =>
          allLabelsRanked ? "" : tree.info?.workspace || tree.children[0]?.workspace || tree.name,
        identity: ({ tree }) => tree.info?.labelRank?.toString().padStart(10, "0") ?? tree.key,
        repoLabel: (r) => r.source,
        manualRank: ({ tree: { info } }) =>
          info?.manualOrder ?? info?.manualRank ?? info?.sortOrder ?? null,
        recentActivity: (r) => r.recent,
        compareSmart: (a, b) =>
          live
            ? compareAttention(a.attention, b.attention) || b.recent - a.recent
            : (b.tree.info?.sortOrder ?? 0) - (a.tree.info?.sortOrder ?? 0),
      }),
    );
  }

  // The highest ranked child brings its entire path forward, except in Manual.
  const placed = new Set<Row>();
  for (const item of rows) {
    if (!item.visible) continue;
    let row: Row | undefined = item;
    while (row && !placed.has(row)) {
      placed.add(row);
      const { tree, section, parent, project, source } = row;
      if (
        !parent &&
        section.key !== project.key &&
        tree.name !== source &&
        !tree.name.endsWith(" · " + source)
      )
        tree.name += " · " + source;
      (parent?.tree.branches ?? section.children).push(tree);
      if (!sort || sort === "manual") break;
      row = row.parent;
    }
  }
  const result = [...sections.values()].filter((s) => s.children.length);
  const text = createSidebarTextComparator();
  const priority = (p: Project) => (p.key === "working:" ? 0 : p.key === "pinned:" ? 1 : 2);
  if (sort && sort !== "manual" && group === "repo") {
    for (const p of result) {
      if (priority(p) === 2)
        p.children.sort((a, b) => Number(!!b.info?.main) - Number(!!a.info?.main));
    }
  }
  result.sort(
    (a, b) =>
      priority(a) - priority(b) ||
      (group === "repo" && byProject === "recent"
        ? (times.get(b) ?? 0) - (times.get(a) ?? 0)
        : 0) ||
      (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
      (byProject ? text(a.name, b.name) || compareCodePoints(a.key, b.key) : 0),
  );
  const manual = order.manual;
  if (group === "repo" && order.projectOrderBy === "manual" && manual?.projects)
    manualSlots("projects", manual.projects)(result);
  if (order.sortBy === "manual" && manual) {
    if (manual.workspaces) {
      const arrange = manualSlots("workspaces", manual.workspaces);
      for (const project of result) arrange(project.children);
      for (const { tree } of rows) arrange(tree.branches);
    }
    if (manual.chats) {
      const arrange = manualSlots("chats", manual.chats, pins);
      for (const { tree } of rows) arrange(tree.children);
    }
  }
  return result;
}
