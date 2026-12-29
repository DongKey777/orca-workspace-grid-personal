import { createHash } from "node:crypto";
import { posix, win32 } from "node:path";
import {
  buildWorkspaceRowComparator,
  getPRGroupKeyForState,
  isAgentStatusFresh,
  recentActivityWithCreateGrace,
  resolveAttention,
} from "./native-sidebar.mjs";

export const WORKTREE_LIMIT = 10_000;
const TTL_MS = 10_000;
const TIMEOUT_MS = 7_000;
const MAX_RESPONSE = 850_000;

function failure(code) {
  return Object.assign(new Error(code), { code });
}

export function identity(host, raw) {
  if (typeof raw !== "string" || !raw) return;
  return createHash("sha256")
    .update(JSON.stringify([host ?? "local", raw]))
    .digest("hex")
    .slice(0, 24);
}

export function locationLabel(value) {
  if (typeof value !== "string") return "";
  // A path sometimes stands in for a display name. Only show its last component.
  const normalized = value.trim().replaceAll("\\", "/");
  if (!/(?:^|::)(?:[a-z]:|~|file:|\.{1,2})?\//i.test(normalized)) return value.slice(0, 220);
  return (normalized.split("/").findLast(Boolean) ?? "").split("::workspace:", 1)[0].slice(0, 220);
}

const validId = (id) => typeof id === "string" && id.length > 0 && !/[\x00-\x1f\x7f]/.test(id);

export function localProjects(repos = []) {
  const kinds = new Map();
  for (const repo of repos) {
    if (!validId(repo?.id)) continue;
    const local =
      !repo.hiddenAt && !repo.hidden && !repo.connectionId && !repo.runtimeOwnerEnvironmentId &&
      (repo.hostId ?? "local") === "local" && (repo.executionHostId ?? "local") === "local";
    const kind = local && ["git", "folder"].includes(repo.kind) ? repo.kind : undefined;
    kinds.set(repo.id, kinds.has(repo.id) ? undefined : kind);
  }
  return kinds;
}

export function creationKind(row, kinds) {
  if (
    row?.hostId !== "local" || row.isArchived || row.botHome || row.bot ||
    row.runtimeOwnerEnvironmentId || !validId(row.repoId) || !validId(row.worktreeId) ||
    (row.identity?.executionHostId != null && row.identity.executionHostId !== row.hostId) ||
    (row.identity?.instanceId != null && row.identity.instanceId !== row.worktreeInstanceId)
  ) return;
  if (row.workspaceKind === "folder-workspace")
    return row.repoId.startsWith("folder-workspace:") && row.worktreeId.startsWith("folder:")
      ? "folder" : undefined;
  if (!row.worktreeId.startsWith(row.repoId + "::") || !validId(row.worktreeInstanceId)) return;
  return kinds.get(row.repoId);
}

function parentOf(row, rows) {
  // worktree.ps projects folder links separately. Reverse child lists and names
  // cannot identify which instance a saved link belongs to.
  const edge = row.workspaceLineage;
  const raw = row.parentWorktreeId ?? edge?.parentWorkspaceKey;
  if (!validId(raw) || raw === row.worktreeId || row.crossStoreParent) return;
  const id = identity(row.hostId, raw);
  const parent = rows.get(id);
  if (!parent) return;
  if (edge != null) {
    if (row.parentWorktreeId != null || !raw.startsWith("folder:") || raw === "folder:") return;
    if (parent.workspaceKind != null && parent.workspaceKind !== "folder-workspace") return;
    if (edge.parentInstanceId != null && edge.parentInstanceId !== raw.slice("folder:".length))
      return;
    if (
      edge.childInstanceId != null &&
      (!validId(edge.childInstanceId) || edge.childInstanceId !== row.worktreeInstanceId)
    )
      return;
    return id;
  }
  const { lineageWorktreeInstanceId: child, parentWorktreeInstanceId: owner } = row;
  // Older hosts omit both instance references. A half-written pair is not a legacy edge.
  if (child === undefined && owner === undefined) return id;
  if (
    validId(child) &&
    validId(owner) &&
    child === row.worktreeInstanceId &&
    owner === parent.worktreeInstanceId
  )
    return id;
}

function removeCycles(parents) {
  const seen = new Set();
  for (let id of parents.keys()) {
    if (seen.has(id)) continue;
    const path = new Set();
    while (parents.has(id) && !seen.has(id)) {
      seen.add(id);
      path.add(id);
      id = parents.get(id);
    }
    while (path.has(id)) {
      const next = parents.get(id);
      parents.delete(id);
      id = next;
    }
  }
}

function sortLabel(row) {
  const name = typeof row.displayName === "string" && row.displayName.trim();
  if (name) return name;
  if (typeof row.path !== "string") return row.worktreeId;
  return (row.path.startsWith("/") ? posix : win32).basename(row.path).trim() || row.worktreeId;
}

function sidebarView(preferences) {
  if (!preferences) return;
  const { worktreeOrder, groupBy, projectOrderBy } = preferences;
  const view = {};
  if (["manual", "recent", "name", "repo", "smart"].includes(worktreeOrder))
    view.sortBy = worktreeOrder;
  if (["none", "workspace-status", "pr-status", "repo"].includes(groupBy)) view.groupBy = groupBy;
  if (["manual", "recent"].includes(projectOrderBy)) view.projectOrderBy = projectOrderBy;
  if (Object.keys(view).length) return view;
}

const defaultStatuses = [
  { id: "todo", label: "Todo", ko: "할 일" },
  { id: "in-progress", label: "In progress", ko: "진행 중" },
  { id: "in-review", label: "In review", ko: "검토 중" },
  { id: "completed", label: "Done", ko: "완료" },
];

function workspaceGroups(definitions) {
  const groups = new Map();
  function add(item) {
    const id = item?.id;
    if (!validId(id) || !/^[a-z0-9_-]{1,64}$/.test(id) || groups.has(id)) return;
    if (typeof item.label !== "string") return;
    const label = item.label.trim().replace(/\s+/g, " ");
    if (!validId(label) || label.length > 32 || locationLabel(label) !== label) return;
    const standard = defaultStatuses.find((status) => status.id === id);
    groups.set(id, {
      id: standard ? id : identity("status", id),
      label: standard?.label === label ? standard.ko : label,
      rank: groups.size,
    });
  }
  if (Array.isArray(definitions)) definitions.forEach(add);
  if (!groups.size) defaultStatuses.forEach(add);
  const fallback = groups.get("in-progress") ?? groups.values().next().value;
  return (id) => {
    const group = groups.get(id) ?? fallback;
    if (group.id === "in-progress" && group.label === "진행 중" && group.rank === 1) return;
    return group;
  };
}

function reviewGroup(state) {
  if (typeof state !== "string" || !state || state.toLowerCase() === "unknown") return;
  const group = getPRGroupKeyForState(state);
  if (group !== "in-progress") return group;
}

function manualRank(row) {
  if (Number.isFinite(row.manualOrder)) return row.manualOrder;
  return Number.isFinite(row.sortOrder) ? row.sortOrder : null;
}

const validTime = (time) => Number.isFinite(time) && time >= 0 && time <= Number.MAX_SAFE_INTEGER;

function workspaceAttention(row, now) {
  const panes = [];
  let updatedAt = 0;
  for (const agent of Array.isArray(row.agents) ? row.agents : []) {
    if (!["working", "blocked", "waiting", "done"].includes(agent?.state)) continue;
    if (!validTime(agent.stateStartedAt) || !validTime(agent.updatedAt)) continue;
    updatedAt = Math.max(updatedAt, agent.updatedAt);
    panes.push({
      kind: "hook",
      hasLivePty: agent.hasLivePty === true,
      entry: {
        state: agent.state,
        stateStartedAt: agent.stateStartedAt,
        updatedAt: agent.updatedAt,
        sessionBoundary: agent.sessionBoundary,
        interrupted: agent.interrupted,
        mainAgent: agent.mainAgent,
        restoredUnconfirmed: agent.restoredUnconfirmed,
        structuredHostOwned: agent.structuredHostOwned,
        // worktree.ps has no history of prior attention events.
        stateHistory: [],
      },
    });
  }
  if (!panes.length) {
    const status = row.sidebarStatus ?? row.status;
    if (status !== "permission" && status !== "working" && status !== "monitoring") return;
    updatedAt = validTime(row.lastActivityAt) ? row.lastActivityAt : 0;
    panes.push({
      kind: "title",
      status: status === "monitoring" ? "working" : status,
      worktreeLastActivityAt: updatedAt,
    });
  }
  return { ...resolveAttention(panes, now), updatedAt };
}

function sidebarFacts(rows, parents, order) {
  const now = Date.now();
  const sorted = [];
  const attention = new Map();
  let live = false;
  for (const [id, row] of rows) {
    if (!row) continue;
    const signal = workspaceAttention(row, now);
    if (signal) attention.set(id, signal);
    if (
      signal?.cls < 5 ||
      row.hasAttachedPty === true ||
      (Array.isArray(row.agents) &&
        row.agents.some((a) => validTime(a?.updatedAt) && isAgentStatusFresh(a, now)))
    )
      live = true;
    sorted.push({
      id,
      label: sortLabel(row),
      repo: typeof row.repo === "string" ? row.repo : "",
      key: (row.hostId ?? "") + "|" + row.worktreeId,
      manual: manualRank(row),
      recent: recentActivityWithCreateGrace(
        Number.isFinite(row.lastActivityAt) ? row.lastActivityAt : 0,
        validTime(row.createdAt) ? row.createdAt : undefined,
        now,
      ),
      saved: Number.isFinite(row.sortOrder) ? row.sortOrder : 0,
      cls: signal?.cls ?? 5,
      at: signal?.attentionTimestamp ?? 0,
    });
  }
  const reads = {
    label: (w) => w.label,
    repoLabel: (w) => w.repo,
    identity: (w) => w.key,
    manualRank: (w) => w.manual,
    recentActivity: (w) => w.recent,
    compareSmart: (a, b) =>
      live ? a.cls - b.cls || b.at - a.at || b.recent - a.recent : b.saved - a.saved,
  };
  sorted.sort(buildWorkspaceRowComparator("name", reads));
  const needsLabels =
    order ||
    sorted.some(
      (w, i) =>
        w.label !== locationLabel(rows.get(w.id).displayName) ||
        w.label.normalize("NFC") === sorted[i - 1]?.label.normalize("NFC"),
    );
  if (!needsLabels) return { attention, live };
  const labels = new Map(sorted.map(({ id }, index) => [id, index]));
  if (!order) return { attention, labels, live };
  if (order !== "name") sorted.sort(buildWorkspaceRowComparator(order, reads));
  // A child brings its whole path forward. Only siblings compare ranks.
  const ranks = new Map();
  for (let { id } of sorted) {
    const rank = ranks.size;
    while (id && !ranks.has(id)) {
      ranks.set(id, rank);
      id = order === "manual" ? undefined : parents.get(id);
    }
  }
  return { attention, labels, ranks, live };
}

function project(data, preferences) {
  if (!Array.isArray(data?.worktrees)) throw failure("action_failed");
  if (data.worktrees.length > WORKTREE_LIMIT) throw failure("too_large");
  const rows = new Map();
  let partial = Boolean(
    data.truncated ||
    data.totalCount > data.worktrees.length ||
    data.hostScope?.omittedHostIds?.length,
  );
  for (const row of data.worktrees) {
    if (row?.isArchived) continue;
    if (!validId(row?.worktreeId) || !validId(row.hostId ?? "local")) {
      partial = true;
      continue;
    }
    const id = identity(row.hostId, row.worktreeId);
    if (
      rows.has(id) ||
      (row.identity?.executionHostId != null &&
        row.identity.executionHostId !== (row.hostId ?? "local")) ||
      (row.identity?.instanceId != null && row.identity.instanceId !== row.worktreeInstanceId)
    ) {
      partial = true;
      rows.set(id, null);
    } else rows.set(id, row);
  }

  const parents = new Map();
  for (const [id, row] of rows) {
    if (!row) continue;
    const parent = parentOf(row, rows);
    if (parent) parents.set(id, parent);
  }
  removeCycles(parents);
  const view = sidebarView(preferences);
  const { attention, labels, ranks, live } = sidebarFacts(rows, parents, view?.sortBy);
  if (view && live) view.liveActivity = true;
  const statusFor = workspaceGroups(preferences?.workspaceStatuses);

  const worktrees = [];
  const kinds = localProjects(preferences?.repos);
  const collapsed = new Set(Array.isArray(preferences?.folds) ? preferences.folds : []);
  const projects = new Map();
  for (const id of Array.isArray(preferences?.projectIds) ? preferences.projectIds : []) {
    if (validId(id) && !projects.has(id)) projects.set(id, projects.size);
  }
  for (const [workspaceId, row] of rows) {
    if (!row) continue;
    const creation = creationKind(row, kinds);
    const repo = row.worktreeId.includes("::") ? row.worktreeId.split("::", 1)[0] : row.repoId;
    const projectId = identity(row.hostId, repo ?? row.repo);
    const project = row.repo !== row.repoId && locationLabel(row.repo);
    const parentWorkspaceId = parents.get(workspaceId);
    const nativeKey = row.hostId ? row.hostId + "|" + row.worktreeId : row.worktreeId;
    const rank = manualRank(row);
    const signal = attention.get(workspaceId);
    const statusGroup = statusFor(row.workspaceStatus);
    const prGroup = reviewGroup(row.linkedPR?.state);
    const sleeping =
      row.hasHostSidebarActivity === false &&
      !row.isActive &&
      row.status === "inactive" &&
      !row.hasAttachedPty &&
      row.liveTerminalCount === 0 &&
      row.agents?.length === 0;
    worktrees.push({
      workspaceId,
      ...(creation ? { creation } : {}),
      workspace: locationLabel(row.displayName),
      ...(projectId ? { projectId } : {}),
      ...(project ? { project } : {}),
      ...(parentWorkspaceId ? { parentWorkspaceId } : {}),
      ...(row.isMainWorktree === true ? { main: true } : {}),
      ...(row.isPinned === true ? { pinned: true } : {}),
      ...(sleeping ? { sleeping: true } : {}),
      ...(row.unread === true ? { unread: true } : {}),
      ...(collapsed.has("lineage:" + nativeKey) ? { collapsed: true } : {}),
      ...(projects.has(repo) ? { projectRank: projects.get(repo) } : {}),
      ...(ranks ? { sidebarRank: ranks.get(workspaceId) } : {}),
      ...(labels ? { labelRank: labels.get(workspaceId) } : {}),
      ...(signal ? { attention: signal } : {}),
      ...(statusGroup ? { statusGroup } : {}),
      ...(prGroup ? { prGroup } : {}),
      ...(validTime(row.createdAt) ? { createdAt: row.createdAt } : {}),
      ...(Number.isFinite(row.manualOrder) ? { manualOrder: row.manualOrder } : {}),
      ...(view?.sortBy === "manual" && rank !== null ? { manualRank: rank } : {}),
      ...(Number.isFinite(row.sortOrder) ? { sortOrder: row.sortOrder } : {}),
      ...(Number.isFinite(row.lastActivityAt) ? { lastActivityAt: row.lastActivityAt } : {}),
    });
  }
  return boundedCatalog({ worktrees, ...(view ? { view } : {}), ...(partial ? { partial } : {}) });
}

function boundedCatalog(result) {
  const fits = () => Buffer.byteLength(JSON.stringify(result)) <= MAX_RESPONSE;
  if (fits()) return result;
  for (const row of result.worktrees) {
    delete row.labelRank;
    delete row.createdAt;
    delete row.manualOrder;
  }
  if (fits()) return result;
  for (const row of result.worktrees) {
    delete row.attention;
    delete row.statusGroup;
    delete row.prGroup;
    if (result.view?.projectOrderBy === "recent") delete row.projectRank;
  }
  if (!fits()) throw failure("too_large");
  return result;
}

async function fetchCatalog(load, readView) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(failure("timeout"));
      controller.abort();
    }, TIMEOUT_MS);
  });
  try {
    const view =
      readView &&
      Promise.resolve()
        .then(() => readView(controller.signal))
        .catch(() => undefined);
    const pair = Promise.all([load(controller.signal), view]);
    const [data, preferences] = await Promise.race([pair, timeout]);
    return project(data, preferences);
  } finally {
    clearTimeout(timer);
  }
}

export function createWorktreeCatalog(load, readView) {
  let cached, pending;
  return async (input = {}, signal) => {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => key !== "fresh") ||
      (input.fresh !== undefined && typeof input.fresh !== "boolean")
    )
      throw failure("invalid_params");
    if (signal?.aborted) throw failure("cancelled");
    if (!load) throw failure("unavailable");
    if (!pending && !input.fresh && cached && Date.now() - cached.at < TTL_MS) return cached.result;
    if (!pending) {
      cached = undefined;
      pending = fetchCatalog(load, readView)
        .then((result) => {
          cached = { result, at: Date.now() };
          return result;
        })
        .finally(() => {
          pending = undefined;
        });
    }
    // A closing panel must not cancel another panel's shared read.
    if (!signal) return pending;
    let cancel;
    const cancelled = new Promise((_, reject) => {
      cancel = () => reject(failure("cancelled"));
      signal.addEventListener("abort", cancel, { once: true });
    });
    try {
      return await Promise.race([pending, cancelled]);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };
}
