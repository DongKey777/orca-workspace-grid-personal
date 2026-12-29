import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chooseProjectFolder, createProject, projectDefaults } from "./project-actions.mjs";
import { creationKind, identity, localProjects, locationLabel, WORKTREE_LIMIT } from "./worktree-catalog.mjs";

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function check(signal) {
  if (signal?.aborted) fail("cancelled");
}

export function targetsFor({ runtimeId, repos, worktrees }, worktreeId) {
  if (!runtimeId || !Array.isArray(repos) || !Array.isArray(worktrees)) fail("unavailable");
  const kinds = localProjects(repos);
  const targets = new Map();
  for (const row of worktrees) {
    if (row?.hostId !== "local" || row.isArchived || !row.worktreeId) continue;
    // On a granted operation the exact raw ID is known. Check every occurrence
    // for ambiguity, without hashing or copying thousands of unrelated rows.
    if (worktreeId && row.worktreeId !== worktreeId) continue;
    const workspaceId = identity(row.hostId, row.worktreeId);
    const kind = creationKind(row, kinds);
    if (!kind || targets.has(workspaceId)) {
      targets.set(workspaceId, undefined);
      continue;
    }
    targets.set(workspaceId, {
      runtimeId,
      workspaceId,
      kind,
      repo: row.repo,
      repoId: row.repoId,
      workspace: row.displayName,
      worktreeId: row.worktreeId,
      worktreeInstanceId: row.worktreeInstanceId,
      identityKey: row.identity?.key,
      main: row.isMainWorktree === true,
      branch: row.branch?.replace(/^refs\/heads\//, ""),
      group: row.workspaceKind === "folder-workspace",
    });
  }
  return Array.from(targets.values()).filter(Boolean);
}

function stamp(target) {
  return JSON.stringify([
    target.runtimeId, target.worktreeId, target.worktreeInstanceId, target.identityKey,
    target.repoId, target.kind, target.branch, target.workspace, target.repo, target.main, target.group,
  ]);
}

const fields = new Map([
  ["projectInfo", []],
  ["chooseFolder", ["token"]],
  ["project", ["token", "project"]],
  ["worktreeInfo", ["workspaceId", "token"]],
  ["worktree", ["token", "workspaceId", "name", "baseBranch", "child"]],
  ["agents", ["workspaceId", "token"]],
  ["chat", ["token", "workspaceId", "agent"]],
]);

function validate(input) {
  const keys = fields.get(input?.action);
  if (
    !keys || Array.isArray(input) ||
    Object.keys(input).some((k) => k !== "action" && !keys.includes(k)) ||
    (keys.includes("workspaceId") && (typeof input.workspaceId !== "string" ||
      !/^[a-f0-9]{24}$/.test(input.workspaceId))) ||
    (keys.includes("token") && (!["agents", "worktreeInfo"].includes(input.action) || Object.hasOwn(input, "token")) &&
      typeof input.token !== "string")
  ) fail("invalid_params");
}

function branchName(s) {
  return typeof s === "string" && s.length <= 240 && s.length > 0 &&
    !/[\x00-\x20\x7f~^:?*\[\\]/.test(s) && !/^-|\.\.|@\{|\.$/.test(s) &&
    s.split("/").every((p) => p && !p.startsWith(".") && !p.endsWith(".lock"));
}

async function makeWorkspace(host, native, target, input, signal) {
  const { name, child, baseBranch } = input;
  const { kind, repoId, runtimeId } = target;
  if (
    typeof name !== "string" || !name || name.length > 128 || name.trim() !== name ||
    /[\x00-\x1f\x7f/\\]/.test(name) || /^-|^\.{1,2}$|^\.git$/i.test(name) ||
    typeof child !== "boolean" || (baseBranch !== undefined && !branchName(baseBranch)) ||
    (kind !== "git" && (child || baseBranch !== undefined))
  ) fail("invalid_params");
  if (!host.has("workspace.create")) fail("not_permitted");
  check(signal);
  if (kind === "git" && !child) {
    const result = await host.call("workspace.create", {
      projectId: repoId, hostId: "local", name, setup: "skip", open: false,
      ...(baseBranch ? { baseBranch } : {}),
    });
    if (!result?.workspaceId) fail("action_failed");
    return { ...result, id: result.workspaceId };
  }
  // The public API cannot specify a parent or create a folder workspace.
  if (target.group) {
    const projectGroupId = repoId.slice("folder-workspace:".length);
    const { folderWorkspace } = await native(runtimeId, "folderWorkspace.create", {
      projectGroupId, name, connectionId: null, agentLaunchMode: "structured", setupDecision: "skip",
    }, signal);
    if (!folderWorkspace?.id || folderWorkspace.projectGroupId !== projectGroupId ||
        folderWorkspace.connectionId) fail("action_failed");
    return { id: "folder:" + folderWorkspace.id };
  }
  const base = baseBranch ?? (child ? target.branch : undefined);
  if (base && !branchName(base)) fail("invalid_params");
  const { worktree } = await native(runtimeId, "worktree.create", {
    repo: "id:" + repoId, name, displayName: name, displayNameKind: "user",
    setupDecision: "skip", runHooks: false, activate: false, clientMutationId: randomUUID(),
    ...(child
      ? { parentWorktree: target.identityKey ? "identity:" + target.identityKey : "id:" + target.worktreeId }
      : { noParent: true }),
    ...(base ? { baseBranch: base } : {}),
  }, signal);
  if (!worktree?.id || worktree.repoId !== repoId || worktree.hostId !== "local") fail("action_failed");
  return worktree;
}

function sameInstance(target, receipt) {
  const { worktreeInstanceId, identity } = receipt;
  return (
    (worktreeInstanceId == null || worktreeInstanceId === target.worktreeInstanceId) &&
    (identity?.instanceId == null || identity.instanceId === target.worktreeInstanceId) &&
    (identity?.key == null || identity.key === target.identityKey) &&
    (identity?.executionHostId == null || identity.executionHostId === "local")
  );
}

export function createExplorer({ inventory, native, host, grid, chooseFolder = chooseProjectFolder }) {
  const grants = new Map();
  const busy = new Set();
  const projects = new Set();
  const workspaces = new Set();
  function grant(caller, action, runtimeId, target, agents) {
    const token = randomUUID();
    if (grants.size >= 128) grants.delete(grants.keys().next().value);
    grants.set(token, {
      caller, action, runtimeId, agents, stamp: target && stamp(target),
      workspaceId: target?.workspaceId, worktreeId: target?.worktreeId, expires: Date.now() + 5 * 60_000,
    });
    return token;
  }
  async function created(runtimeId, repoId, name, receipt, signal, caller) {
    const projectId = identity("local", repoId);
    const id = receipt?.id;
    for (const ms of [0, 180, 460, 900]) {
      check(signal);
      if (ms) await delay(ms, undefined, { signal });
      let found;
      try {
        const data = await inventory(WORKTREE_LIMIT, signal);
        if (data.runtimeId !== runtimeId) break;
        found = targetsFor(data).filter((w) => w.repoId === repoId &&
          (id ? w.worktreeId === id || (w.identityKey && (w.identityKey === id ||
            "identity:" + w.identityKey === id)) : w.main));
      } catch {
        // The host already confirmed the mutation. Only the optional jump to
        // its first chat is unavailable. Never offer to repeat the mutation.
        check(signal);
        break;
      }
      check(signal);
      if (found.length === 1) {
        // A workspace ID identifies its path. A replacement at that path must
        // not inherit the automatic handoff to the first chat.
        const [target] = found;
        if (receipt && !sameInstance(target, receipt)) break;
        const selection = grant(caller, "agents", runtimeId, target);
        return { projectId, name, workspaceId: target.workspaceId, selection };
      }
    }
    return { projectId, name };
  }
  return async function creation(input, signal, caller) {
    if (!caller || typeof caller !== "string") fail("not_permitted");
    validate(input);
    check(signal);
    const { action, workspaceId, token } = input;
    const prior = grants.get(token);
    if (token !== undefined) {
      const op = action === "chooseFolder" ? "project" : action;
      if (!prior || prior.caller !== caller || prior.action !== op ||
          prior.workspaceId !== workspaceId || prior.expires <= Date.now()) fail("conflict");
      if (action !== "chooseFolder") grants.delete(token);
    }
    if (busy.has(caller)) fail("conflict");
    busy.add(caller);
    try {
      const data = await inventory(WORKTREE_LIMIT, signal);
      const { runtimeId } = data;
      check(signal);
      if (!runtimeId || (prior && (runtimeId !== prior.runtimeId || prior.expires <= Date.now())))
        fail("conflict");
      if (action === "projectInfo") {
        const defaults = await projectDefaults(native, runtimeId, signal);
        return { ...defaults, token: grant(caller, "project", runtimeId) };
      }
      if (action === "chooseFolder") return { path: await chooseFolder(signal) };
      if (action === "project") {
        const repo = await createProject(native, runtimeId, input.project, signal, projects);
        return await created(runtimeId, repo.id, locationLabel(repo.displayName), null, signal, caller);
      }
      const target = targetsFor(data, prior?.worktreeId).find((row) => row.workspaceId === workspaceId);
      if (!target || (prior && prior.stamp !== stamp(target))) fail("conflict");
      if (action === "agents") {
        const agents = await grid.creationAgents(target, signal);
        return { agents, token: grant(caller, "chat", runtimeId, target, agents) };
      }
      if (action === "chat") {
        if (!prior.agents.some((a) => a.id === input.agent)) fail("not_permitted");
        const recheck = async () => {
          const fresh = await inventory(WORKTREE_LIMIT, signal);
          const [current] = targetsFor(fresh, prior.worktreeId);
          if (!current || stamp(current) !== prior.stamp || prior.expires <= Date.now()) fail("conflict");
        };
        // A stable identity selects the correct workspace but does not prove
        // that the project remained visible while the agent was checked.
        return await grid.createChat(target, input.agent, signal, recheck);
      }
      if (action === "worktreeInfo") {
        if (!host.has("workspace.create")) fail("not_permitted");
        return {
          token: grant(caller, "worktree", runtimeId, target),
          // Correcting a form may obtain another mutation token only if the
          // exact original parent is still visible to the initiating panel.
          retry: grant(caller, "worktreeInfo", runtimeId, target),
          ...(target.kind === "git" && target.branch ? { branch: locationLabel(target.branch) } : {}),
        };
      }
      if (typeof input.name !== "string") fail("invalid_params");
      const destination = JSON.stringify([runtimeId, target.repoId, input.name.normalize()]);
      if (workspaces.has(destination)) fail("conflict");
      workspaces.add(destination);
      try {
        const receipt = await makeWorkspace(host, native, target, input, signal);
        return await created(runtimeId, target.repoId, input.name, receipt, signal, caller);
      } finally {
        workspaces.delete(destination);
      }
    } finally {
      busy.delete(caller);
    }
  };
}
