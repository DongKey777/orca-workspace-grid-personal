import type { Session, SessionOrder, SidebarView, WorkspaceInfo } from "./protocol";
import { reorderProjectsInPlace } from "./session-order";
import { byPin, workspaceGroup } from "./session-actions";

export type Worktree = {
  kind: "worktree";
  key: string;
  name: string;
  current: boolean;
  children: Session[];
  branches: Worktree[];
  info?: WorkspaceInfo;
};
export type Project = {
  kind: "project";
  key: string;
  name: string;
  current: boolean;
  rank?: number;
  ungrouped?: boolean;
  children: Worktree[];
};
export type SessionBranch = Project | Worktree;

type Entry = { projectKey: string; projectName: string; tree: Worktree };

export function sortSidebarChats(chats: Session[], pins: ReadonlySet<string>) {
  chats.sort(
    (a, b) =>
      Number(pins.has(b.id)) - Number(pins.has(a.id)) ||
      (a.sidebarOrder ?? Infinity) - (b.sidebarOrder ?? Infinity),
  );
}

function workspaceOrder(a: Worktree, b: Worktree) {
  if (a.info?.sidebarRank !== undefined || b.info?.sidebarRank !== undefined) {
    const manual = a.info?.manualRank !== undefined || b.info?.manualRank !== undefined;
    return (
      (manual ? 0 : Number(!!b.info?.main) - Number(!!a.info?.main)) ||
      (a.info?.sidebarRank ?? Infinity) - (b.info?.sidebarRank ?? Infinity)
    );
  }
  const left = a.info?.manualRank;
  const right = b.info?.manualRank;
  if (left === undefined || right === undefined)
    return Number(left === undefined) - Number(right === undefined);
  return right - left || a.name.localeCompare(b.name, undefined, { numeric: true });
}

export function workspaceCatalog(worktrees: readonly WorkspaceInfo[]) {
  const catalog = new Map<string, WorkspaceInfo | undefined>();
  for (const info of worktrees) {
    const id = info.workspaceId;
    if (id) catalog.set(id, catalog.has(id) ? undefined : info);
  }
  if (!worktrees.some((w) => w.creation)) return catalog;
  const owners = new Map<string, string | null>();
  const projectKey = (w: WorkspaceInfo) => JSON.stringify([w.project?.normalize()]);
  const pairKey = (w: WorkspaceInfo) => JSON.stringify([w.project?.normalize(), w.workspace.normalize()]);
  function register(key: string, id: string) {
    if (!owners.has(key)) owners.set(key, id);
    else if (owners.get(key) !== id) owners.set(key, null);
  }
  for (const w of catalog.values()) {
    if (!w || !w.projectId) continue;
    register(projectKey(w), w.projectId);
    register(pairKey(w), w.workspaceId);
  }
  for (const w of catalog.values()) {
    if (!w?.creation || !w.projectId) continue;
    const project = w.project && owners.get(projectKey(w)) === null
      ? w.project + " · " + w.projectId.slice(0, 6) : w.project;
    const workspace = owners.get(pairKey(w)) === null
      ? w.workspace + " · " + w.workspaceId.slice(0, 6) : w.workspace;
    if (project !== w.project || workspace !== w.workspace)
      catalog.set(w.workspaceId, { ...w, project, workspace });
  }
  return catalog;
}

export function sessionTree(
  sessions: readonly Session[],
  current: string | null,
  pins: Set<string>,
  worktrees: readonly WorkspaceInfo[] = [],
): Project[] {
  if (!sessions.length && !worktrees.some((w) => w.creation)) return [];
  const catalog = workspaceCatalog(worktrees);

  const entries = new Map<WorkspaceInfo | string, Entry>();
  const chatProjects = new Set<string>();
  function worktreeFor(row: Session | WorkspaceInfo) {
    let info = row.workspaceId ? catalog.get(row.workspaceId) : undefined;
    if (info?.projectId && row.projectId && info.projectId !== row.projectId) info = undefined;
    const projectName = info?.project || row.project || "";
    const projectId = info?.projectId || row.projectId || projectName;
    const key = workspaceGroup(info?.projectId ? info : row);
    const id = info ?? key;
    const known = entries.get(id);
    if (known) return known.tree;
    const suffix = "id" in row && row.disambiguator && !info?.creation ? " · " + row.disambiguator : "";
    const tree: Worktree = {
      kind: "worktree",
      key,
      name: (info?.workspace || row.workspace || "기타 작업 공간") + suffix,
      current: "id" in row && row.id === current,
      children: [],
      branches: [],
      info,
    };
    entries.set(id, { projectKey: JSON.stringify([projectId]), projectName, tree });
    return tree;
  }

  const recent = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  const active = recent.find((s) => s.id === current);
  if (active) worktreeFor(active);
  const seen = new Set<string>();
  for (const s of byPin(recent, pins)) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const tree = worktreeFor(s);
    tree.children.push(s);
    const project = tree.info?.projectId || s.projectId;
    if (project) chatProjects.add(project);
  }
  for (const { tree } of entries.values()) sortSidebarChats(tree.children, pins);

  const empty = Array.from(catalog.values()).filter((w): w is WorkspaceInfo => !!w && !entries.has(w));
  empty.sort(
    (a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) ||
      (b.sortOrder ?? 0) - (a.sortOrder ?? 0) ||
      (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0),
  );
  for (const row of empty) worktreeFor(row);

  // Visit each path once. A nested pin brings its ancestors to the front.
  const projects = new Map<string, Project>();
  const placed = new Set<Entry>();
  for (const entry of entries.values()) {
    if (placed.has(entry)) continue;
    const path: Entry[] = [];
    let cursor: Entry | undefined = entry;
    while (cursor && !placed.has(cursor)) {
      placed.add(cursor);
      path.push(cursor);
      const parent: WorkspaceInfo | undefined = catalog.get(
        cursor.tree.info?.parentWorkspaceId ?? "",
      );
      cursor = parent && entries.get(parent);
    }
    const cycle = cursor ? path.indexOf(cursor) : -1;
    for (const [i, { projectKey, projectName, tree }] of path.entries()) {
      tree.current = entry.tree.current && (cycle < 0 || i <= cycle);
      const parent = cycle >= 0 && i >= cycle ? undefined : (path[i + 1] ?? cursor);
      if (parent) {
        parent.tree.branches.push(tree);
        continue;
      }
      let project = projects.get(projectKey);
      if (!project) {
        project = {
          kind: "project",
          key: projectKey,
          name: projectName || "기타 프로젝트",
          rank: tree.info?.projectRank,
          current: false,
          children: [],
        };
        projects.set(projectKey, project);
      }
      project.current ||= tree.current;
      project.children.push(tree);
    }
  }
  if (worktrees.some((w) => w.manualRank !== undefined || w.sidebarRank !== undefined)) {
    for (const entry of entries.values()) entry.tree.branches.sort(workspaceOrder);
    for (const project of projects.values()) project.children.sort(workspaceOrder);
  }
  return [...projects.values()]
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
    .filter((project) => {
      const pending = [...project.children];
      for (const node of pending) {
        const id = node.info?.projectId;
        if (node.info?.creation || node.children.length || (id && chatProjects.has(id))) return true;
        pending.push(...node.branches);
      }
      return false;
    });
}

export function orderedTree(
  sessions: readonly Session[],
  current: string | null,
  pins: Set<string>,
  worktrees: readonly WorkspaceInfo[],
  order: SessionOrder,
  view: SidebarView,
  now = Date.now(),
): Project[] {
  const projects = sessionTree(sessions, current, pins, worktrees);
  return reorderProjectsInPlace(projects, current, pins, order, view, now);
}
