import { createHash, randomUUID } from "node:crypto";
import { constants, lstatSync, openSync, fstatSync, closeSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import { failure } from "./grid.mjs";

const methods = new Set([
  "status.get",
  "preflight.installedAgents",
  "pairing.listDevices",
  "agentSession.history",
  "agentSession.item",
  "agentSession.readVisual",
  "agentSession.readVisualImage",
  "agentSession.find",
  "agentSession.createSupport",
  "agentSession.create",
  "agentSession.rename",
  "agentSession.conversationCommand",
  "agentSession.threadGoal",
  "agentSession.options",
  "agentSession.commands",
  "agentSession.agents",
  "skills.discover",
  "agentSession.modelCatalog",
  "agentSession.setOption",
  "session.tabs.list",
  "session.tabs.activate",
  "agentSession.cancel",
  "agentSession.send",
  "agentSession.respondToQuestion",
  "agentSession.skipAsyncQuestions",
  "agentSessionAttachment.uploadStart",
  "agentSessionAttachment.uploadAppend",
  "agentSessionAttachment.uploadCommit",
  "agentSessionAttachment.uploadAbort",
  "agentSessionAttachment.read",
  "agentSessionAttachment.readTextChunk",
  "files.readChatImage",
  "files.readChunk",
  "files.resolveTerminalPath",
  "files.writeTerminalArtifact",
  "files.writeIfUnchanged",
  "agentSession.queuedMessageEditHold",
  "agentSession.queuedMessageUpdate",
  "agentSession.queuedMessageDelete",
  "agentSession.queuedMessageMove",
  "agentSession.queuedMessagesResume",
  "agentSession.queuedMessageSend",
  "agentSession.queuedMessagesSendAll",
]);

function profileConnection() {
  const directory = process.env.ORCA_USER_DATA_PATH;
  const uid = process.getuid?.();
  if (process.platform !== "darwin" || uid === undefined || !directory || !isAbsolute(directory))
    throw failure("unavailable");
  const privateDir = (path) => {
    const dir = lstatSync(path);
    return dir.isDirectory() && dir.uid === uid && !(dir.mode & 0o077);
  };
  const fd = openSync(
    join(directory, "orca-runtime.json"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  let metadata;
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.uid !== uid || file.mode & 0o077 || file.size > 65536)
      throw failure("not_permitted");
    metadata = JSON.parse(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
  if (
    typeof metadata.runtimeId !== "string" ||
    !metadata.runtimeId ||
    typeof metadata.authToken !== "string" ||
    !metadata.authToken
  )
    throw failure("not_permitted");
  const unix = metadata.transports?.find((t) => t.kind === "unix");
  if (!unix) throw failure("unavailable");
  const { endpoint } = unix;
  if (typeof endpoint !== "string" || !isAbsolute(endpoint)) throw failure("not_permitted");
  const socketDir = dirname(endpoint);
  const short = "/tmp/.orca-daemon-" + uid;
  const relocated = join(short, createHash("sha256").update(directory).digest("hex").slice(0, 12));
  if (socketDir !== directory && !(socketDir === relocated && privateDir(short)))
    throw failure("not_permitted");
  if (!privateDir(socketDir)) throw failure("not_permitted");
  const sock = lstatSync(endpoint);
  if (!sock.isSocket() || sock.uid !== uid || sock.mode & 0o077) throw failure("not_permitted");
  const webSocket = metadata.transports?.find((t) => t.kind === "websocket")?.endpoint;
  const { runtimeId, authToken, pid, startedAt } = metadata;
  return { endpoint, authToken, runtimeId, webSocket, pid, startedAt };
}

function connection(runtimeId) {
  if (!runtimeId) throw failure("unavailable");
  const target = profileConnection();
  if (target.runtimeId !== runtimeId) throw failure("unavailable");
  return target;
}
function localPort(url) {
  const m = /^ws:\/\/(?:127\.0\.0\.1|0\.0\.0\.0|localhost):([1-9][0-9]{0,4})\/?$/.exec(url);
  if (!m || Number(m[1]) > 65535) throw failure("not_permitted");
  return Number(m[1]);
}
export function localEndpoint(runtimeId) {
  return localPort(connection(runtimeId).webSocket);
}
export function localDesktop(runtimeId) {
  const { pid, webSocket } = connection(runtimeId);
  if (!Number.isSafeInteger(pid) || pid < 2) throw failure("not_permitted");
  // Existing remote users can already have a shared listener. Never widen it.
  return { pid, port: localPort(webSocket), shared: webSocket.startsWith("ws://0.0.0.0:") };
}

function availableProfile(signal) {
  if (signal?.aborted) throw failure("cancelled");
  try {
    return profileConnection();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "unavailable") return;
    throw failure("not_permitted");
  }
}

export async function readLocalInventory({ worktree, limit } = {}, signal) {
  const target = availableProfile(signal);
  if (!target) throw failure("unavailable");
  if (limit !== undefined) {
    const result = await request(target, "worktree.ps", { limit }, signal);
    if (!Array.isArray(result?.worktrees)) throw failure("action_failed");
    return result;
  }
  if (worktree === undefined) {
    const result = await request(target, "agent.list", {}, signal);
    if (!Array.isArray(result?.agents)) throw failure("action_failed");
    return {
      ...result,
      runtimeId: target.runtimeId,
      ...(Number.isSafeInteger(target.startedAt) && target.startedAt > 0
        ? { runtimeStartedAt: target.startedAt }
        : {}),
    };
  }
  const result = await request(
    target,
    "worktree.show",
    { worktree, matchFolderWorkspaces: true },
    signal,
  );
  if (!result?.worktree?.id) throw failure("action_failed");
  return result;
}

export async function openGridEditor({ pluginKey, filePath }, signal, fallback) {
  const target = availableProfile(signal);
  if (!target) return fallback();
  // Orca can spend 10 s opening a cold editor. A lost reply must not reopen it.
  return request(target, "plugins.open", { pluginKey, filePath }, signal, 12000);
}

// Orca can select a workspace before it creates the editor tab.
export async function readGridTab({ workspaceId, filePath }, signal) {
  const target = availableProfile(signal);
  if (!target) return "unknown";
  const worktree = workspaceId.startsWith("identity:") ? workspaceId : "id:" + workspaceId;
  let frame;
  try {
    frame = await request(target, "session.tabs.list", { worktree }, signal, 1500);
  } catch {
    if (signal?.aborted) throw failure("cancelled");
    return "unknown";
  }
  if (frame.worktree !== workspaceId || !Array.isArray(frame.tabs)) return "unknown";
  if (!frame.tabs.length && frame.activeTabId == null) return "inactive";
  if (!frame.activeTabId) return "unknown";
  const active = frame.tabs.find((tab) => tab?.id === frame.activeTabId);
  if (!active?.type) return "unknown";
  if (active.type !== "file") return "inactive";
  if (typeof active.filePath !== "string" || !isAbsolute(active.filePath)) return "unknown";
  return active.filePath.normalize("NFC") === filePath.normalize("NFC") ? "active" : "inactive";
}

// Orca 1.4.321 flattens editor_unavailable into invalid_argument on the wire.
export function editorUnavailable(error) {
  return (
    error?.code === "editor_unavailable" ||
    (error?.code === "invalid_argument" && error.message === "The editor did not open.")
  );
}

// Keep personal settings, checkout paths and credentials inside the worker.
export async function readSidebarView(signal) {
  if (signal.aborted) throw failure("cancelled");
  const target = profileConnection();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(1800)]);
  const { ui } = await request(target, "ui.get", {}, deadline);
  const view = {
    worktreeOrder: ui?.sortBy,
    groupBy: ui?.groupBy,
    projectOrderBy: ui?.projectOrderBy,
    workspaceStatuses: ui?.workspaceStatuses,
    folds: ui?.collapsedGroups,
  };
  if (!deadline.aborted) {
    try {
      const { repos } = await request(target, "repo.list", { deferInlineIcons: true }, deadline);
      if (Array.isArray(repos)) {
        view.projectIds = repos.map((r) => r?.id);
        view.repos = repos;
      }
    } catch {
      // Older Orca runtimes can still supply worktree order and collapsed branches.
    }
  }
  return view;
}

export async function creationInventory(limit, signal) {
  const target = profileConnection();
  const [ps, { repos }] = await Promise.all([
    request(target, "worktree.ps", { limit }, signal),
    request(target, "repo.list", { deferInlineIcons: true }, signal),
  ]);
  if (!Array.isArray(ps?.worktrees) || !Array.isArray(repos) || ps.truncated)
    throw failure("unavailable");
  return { runtimeId: target.runtimeId, worktrees: ps.worktrees, repos };
}

const creationMethods = new Map([
  ["repo.defaultCreateParent", 7000],
  ["repo.gitAvailable", 7000],
  ["repo.create", 60000],
  ["repo.add", 60000],
  ["repo.checkCloneTarget", 12000],
  ["repo.clone", 110000],
  ["worktree.create", 85000],
  ["folderWorkspace.create", 85000],
]);

export async function callCreation(runtimeId, method, params, signal) {
  if (!creationMethods.has(method)) throw failure("not_permitted");
  if (signal?.aborted) throw failure("cancelled");
  return request(connection(runtimeId), method, params, signal, creationMethods.get(method));
}

// The profile's own UI state, whichever runtime currently serves it: the mute map and window focus.
const profileMethods = new Set(["ui.get", "ui.setWorkspaceNotificationMuted", "window.list"]);
export async function callProfile(method, params) {
  if (!profileMethods.has(method)) throw failure("not_permitted");
  let target;
  try {
    target = profileConnection();
  } catch {
    throw failure("unavailable");
  }
  return request(target, method, params);
}

export async function callNative(runtimeId, method, params, signal) {
  if (!methods.has(method)) throw failure("not_permitted");
  if (signal?.aborted) throw failure("cancelled");
  let target;
  try {
    target = connection(runtimeId);
  } catch {
    throw failure("unavailable");
  }
  return request(target, method, params, signal);
}

function inventoryError(code) {
  if (["method_not_found", "incompatible_runtime", "runtime_unavailable"].includes(code))
    return "unavailable";
  if (["runtime_access_denied", "unauthorized", "not_permitted"].includes(code))
    return "not_permitted";
  if (code === "rate_limited") return "rate_limited";
  if (code === "runtime_timeout") return "timeout";
  return "action_failed";
}

// One request per local connection. A broken response never replays a mutation.
function request(target, method, params, signal, defaultTimeoutMs = 7000) {
  const inventory =
    method === "agent.list" || method === "worktree.show" || method === "worktree.ps";
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const sizeLimit =
      (method === "agentSessionAttachment.read" || method === "files.readChatImage" ? 14 : 12) *
      1024 *
      1024;
    const socket = createConnection(target.endpoint);
    const chunks = [];
    let bytes = 0;
    const timeoutMs = ["agentSession.conversationCommand", "agentSession.threadGoal"].includes(
      method,
    )
      ? 90000
      : ["agentSession.commands", "skills.discover"].includes(method)
        ? 18000
        : defaultTimeoutMs;
    const timeout = setTimeout(() => stop("timeout"), timeoutMs);
    const cancel = () => stop("cancelled");
    const stop = (code, result) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      socket.destroy();
      if (code) reject(failure(code));
      else resolve(result);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    socket.once("connect", () => {
      socket.write(JSON.stringify({ id, authToken: target.authToken, method, params }) + "\n");
    });
    socket.once("error", (error) => {
      const denied = inventory && ["EPERM", "EACCES"].includes(error?.code);
      stop(denied ? "not_permitted" : "unavailable");
    });
    socket.once("end", () => stop("unavailable"));
    socket.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > sizeLimit) return stop("too_large");
      for (let start = 0; start < chunk.length;) {
        const end = chunk.indexOf("\n", start);
        if (end < 0) {
          chunks.push(start ? chunk.subarray(start) : chunk);
          return;
        }
        const tail = chunk.subarray(start, end);
        const raw = (chunks.length ? Buffer.concat([...chunks, tail]) : tail).toString("utf8");
        chunks.length = 0;
        start = end + 1;
        if (!raw.trim()) continue;
        let row;
        try {
          row = JSON.parse(raw);
        } catch {
          return stop(inventory ? "action_failed" : "unavailable");
        }
        if (row?.id !== id || row._meta?.runtimeId !== target.runtimeId) return stop("conflict");
        if (method === "plugins.open" && row.ok === false && editorUnavailable(row.error))
          return stop("editor_unavailable");
        if (row.ok !== true || !row.result)
          return stop(inventory ? inventoryError(row.error?.code) : "action_failed");
        return stop(null, row.result);
      }
    });
  });
}
