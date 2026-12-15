import { createHash } from "node:crypto";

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

function project(data) {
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

  const worktrees = [];
  for (const [workspaceId, row] of rows) {
    if (!row) continue;
    const repo = row.worktreeId.includes("::") ? row.worktreeId.split("::", 1)[0] : row.repoId;
    const projectId = identity(row.hostId, repo ?? row.repo);
    const project = row.repo !== row.repoId && locationLabel(row.repo);
    const parentWorkspaceId = parents.get(workspaceId);
    worktrees.push({
      workspaceId,
      workspace: locationLabel(row.displayName),
      ...(projectId ? { projectId } : {}),
      ...(project ? { project } : {}),
      ...(parentWorkspaceId ? { parentWorkspaceId } : {}),
      ...(row.isMainWorktree === true ? { main: true } : {}),
      ...(row.isPinned === true ? { pinned: true } : {}),
      ...(Number.isFinite(row.sortOrder) ? { sortOrder: row.sortOrder } : {}),
      ...(Number.isFinite(row.lastActivityAt) ? { lastActivityAt: row.lastActivityAt } : {}),
    });
  }
  if (Buffer.byteLength(JSON.stringify(worktrees)) > MAX_RESPONSE) throw failure("too_large");
  return { worktrees, ...(partial ? { partial } : {}) };
}

async function fetchCatalog(load) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(failure("timeout"));
      controller.abort();
    }, TIMEOUT_MS);
  });
  try {
    return project(await Promise.race([load(controller.signal), timeout]));
  } finally {
    clearTimeout(timer);
  }
}

export function createWorktreeCatalog(load) {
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
      pending = fetchCatalog(load)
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
