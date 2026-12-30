import { identity, locationLabel } from "./worktree-catalog.mjs";
import { createChatLinks } from "./chat-links.mjs";
import { createChangedAccess } from "./changed-access.mjs";
import { createFind } from "./find.mjs";
import { createSessionActions } from "./session-actions.mjs";
import { setTimeout as waitForHost } from "node:timers/promises";
import { createHistoryDetails } from "./history-detail.mjs";
import { createAgentFeeds, trimAgentFeeds } from "./agent-feed.mjs";
import { createParentWindow, historyGeneration } from "./parent-window.mjs";
import { createSlash } from "./slash.mjs";
import { createCatalog } from "./catalog.mjs";
import { createQuestions } from "./questions.mjs";
import {
  localTargets,
  nativeHistory,
  tail,
  queueActions,
  stopTurn,
  liveContext,
} from "./native-chat.mjs";
import { imageService } from "./images.mjs";
import { createPreviews } from "./attachment-preview.mjs";
import { createUploads } from "./uploads.mjs";
import { createOptions } from "./options.mjs";
import { MAX_PANES } from "./limits.mjs";
import { createPicker } from "./picker.mjs";
import { createOlder } from "./older.mjs";
import { createFileSaves } from "./file-save.mjs";
import { openChatFile, resolveChatFile } from "./file-open.mjs";
import { createFileMedia } from "./file-media.mjs";
import { createVisuals } from "./visuals.mjs";
import { actionKey, withCurrentTarget } from "./session-scope.mjs";
import { createHash, randomUUID } from "node:crypto";

const SESSION = /^[A-Za-z0-9_-]{8,128}$/;
const NONCE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_RESPONSE = 850_000;
const MAX_SENDS = 512;
const LIST_TTL_MS = 1000;
const READ_CHECK_TTL_MS = 6000;
const SIDEBAR_KEY = "grid.sidebar.order.v1";
const MAX_SIDEBAR_IDS = 512;
const SIDEBAR_STORAGE_MS = 250;

export function failure(code) {
  return Object.assign(new Error(code), { code });
}

function validate(input, fields) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !fields.includes(k))
  )
    throw failure("invalid_params");
  if (
    fields.includes("id") &&
    (typeof input.id !== "string" || !SESSION.test(input.id) || input.id.startsWith("term_"))
  )
    throw failure("invalid_params");
}

function check(signal) {
  if (signal?.aborted) throw failure("cancelled");
}

function pool(run) {
  const queue = [];
  let active = 0;
  function pump() {
    while (active < 3 && queue.length) {
      const job = queue.shift();
      active++;
      Promise.resolve()
        .then(async () => {
          check(job.signal);
          const inventory = job.beforeDispatch?.();
          if (inventory) {
            // The inventory may itself be queued. Yield this slot and recheck before dispatch.
            inventory.then(() => {
              queue.unshift(job);
              pump();
            }, job.reject);
            return;
          }
          job.resolve(await run(job.args));
        })
        .catch(job.reject)
        .finally(() => {
          active--;
          pump();
        });
    }
  }
  return (args, signal, beforeDispatch) =>
    new Promise((resolve, reject) => {
      if (queue.length >= 18) throw failure("rate_limited");
      const job = { args, signal, resolve, reject, beforeDispatch };
      if (args[0] === "send") queue.unshift(job);
      else queue.push(job);
      pump();
    });
}

function label(s, max = 220) {
  return typeof s === "string" ? s.slice(0, max) : "";
}

function projectLabel(row) {
  const repo = locationLabel(row.repo);
  if (repo) return repo;
  if (typeof row.worktreeId !== "string") return "";
  // Older hosts omit repo on agent.list. Recognize Orca's workspaces/<project>/<worktree> convention.
  const [, path] = row.worktreeId.split("::", 2);
  const project = path?.replaceAll("\\", "/").match(/(?:^|\/)workspaces\/([^/]+)\/[^/]/)?.[1];
  return locationLabel(project);
}

function sidebarStorage(storage) {
  if (!storage) return;
  async function access(request) {
    if (!storage) return;
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(reject, SIDEBAR_STORAGE_MS);
      });
      return await Promise.race([request(), timeout]);
    } catch {
      // Keep using memory. A late write must not race another write from this worker.
      storage = undefined;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    get: (key) => access(() => storage.get(key)),
    set: (key, value) => access(() => storage.set(key, value)),
  };
}

function createSidebarHandoff(storage) {
  let saved = [];
  async function read() {
    const snapshot = await storage?.get(SIDEBAR_KEY);
    if (!Array.isArray(snapshot) || snapshot.length > MAX_SIDEBAR_IDS) return;
    const positions = new Map();
    for (const key of snapshot) {
      if (typeof key !== "string" || !/^[a-f0-9]{24}$/.test(key) || positions.has(key)) return;
      positions.set(key, positions.size);
    }
    saved = snapshot;
    return positions;
  }
  async function write(snapshot) {
    if (saved.length === snapshot.length && saved.every((id, i) => snapshot[i] === id)) return;
    saved = snapshot;
    await storage?.set(SIDEBAR_KEY, snapshot);
  }
  return { read, write };
}

function sidebarOrder(allowed, bindings, previous) {
  const worktrees = new Map();
  for (const [id, { group, key, digest }] of bindings) {
    const session = allowed.get(id);
    if (!session) continue;
    if (!worktrees.has(group)) worktrees.set(group, []);
    worktrees.get(group).push({ session, key, digest, prior: previous?.get(key) });
  }
  const positions = new Map();
  const snapshot = [];
  // Worktrees can trade places on every reply. Only their internal order matters.
  for (const group of [...worktrees.keys()].sort()) {
    const chats = worktrees.get(group);
    const order = [];
    // agent.list omits start times. Keep continuous chats in their first observed
    // order across status updates, leaving new chats in the slots Orca gave them.
    const known = chats.filter((c) => c.prior !== undefined).sort((a, b) => a.prior - b.prior);
    let index = 0;
    for (const [position, chat] of chats.entries()) {
      const { session, key, digest } = chat.prior === undefined ? chat : known[index++];
      session.sidebarOrder = position;
      positions.set(key, position);
      if (digest) order.push(digest);
    }
    if (order.length > 1 && snapshot.length + order.length <= MAX_SIDEBAR_IDS)
      snapshot.push(...order);
  }
  return { sidebar: positions, snapshot };
}

function fitInventory(rows) {
  const bytes = Buffer.byteLength(JSON.stringify(rows));
  if (bytes <= MAX_RESPONSE) return;

  // All sessions and owner tokens must fit together. Only titles may shrink.
  const titleBytes = (text) => Buffer.byteLength(JSON.stringify(text)) - 2;
  const sizes = rows.sessions.map((row) => titleBytes(row.title));
  const available = MAX_RESPONSE - bytes + sizes.reduce((sum, n) => sum + n, 0);
  if (available < 0) throw failure("too_large");
  const limit = Math.floor(available / sizes.length);
  for (const [i, row] of rows.sessions.entries()) {
    if (sizes[i] <= limit) continue;
    const chars = Array.from(row.title);
    let low = 0, high = chars.length;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (titleBytes(chars.slice(0, mid).join("") + "…") <= limit) low = mid;
      else high = mid;
    }
    row.title = limit >= 3 ? chars.slice(0, low).join("") + "…" : "";
  }
}

function inventory(data, bindings, previous) {
  if (!Array.isArray(data?.agents)) throw failure("action_failed");
  const allowed = new Map();
  const terminals = new Set();
  for (const a of data.agents) {
    const id = a?.orcaSessionId;
    if (typeof id !== "string" || !SESSION.test(id) || id.startsWith("term_")) continue;
    if (a.kind !== "chat") {
      terminals.add(id);
      continue;
    }
    const updatedAt = Number.isFinite(a.updatedAt) ? a.updatedAt : 0;
    if ((allowed.get(id)?.updatedAt ?? -1) > updatedAt) continue;
    const project = projectLabel(a);
    const workspaceId = identity(a.hostId, a.worktreeId);
    const repository =
      typeof a.worktreeId === "string" && a.worktreeId.includes("::")
        ? a.worktreeId.split("::", 1)[0]
        : undefined;
    const projectId = identity(a.hostId, a.projectId ?? a.repoId ?? repository ?? a.repo);
    const host = a.hostId ?? "local";
    const workspace = locationLabel(a.workspace);
    const group = workspaceId ?? JSON.stringify([host, projectId || project, workspace]);
    // The first live turn replaces a status restored from a previous desktop run.
    // Later replies keep that live row in place.
    const restored = a.hostId === "local" && updatedAt > 0 && updatedAt < data.runtimeStartedAt;
    const key = JSON.stringify([group, id, a.paneKey, a.agent, restored]);
    const complete = [data.runtimeId, a.hostId, a.worktreeId, a.paneKey, a.agent].every(
      (value) => typeof value === "string" && value.trim(),
    );
    const digest = complete ? identity(data.runtimeId, key) : undefined;
    bindings.delete(id);
    bindings.set(id, {
      route: [host, a.worktreeId, a.agent, a.paneKey],
      group,
      key: digest ?? key,
      digest,
    });
    allowed.set(id, {
      id,
      title: label(a.title).replace(/[\uD800-\uDBFF]$/, ""),
      agent: label(a.agent, 80),
      workspace,
      ...(project ? { project } : {}),
      ...(projectId ? { projectId } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      state: label(a.state, 32),
      updatedAt,
    });
  }
  for (const id of terminals) allowed.delete(id);
  const { sidebar, snapshot } = sidebarOrder(allowed, bindings, previous);
  const sessions = Array.from(allowed.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  const groups = new Map();
  const labelKey = (s) => JSON.stringify([s.project, s.workspace]);
  for (const s of sessions) {
    const k = labelKey(s);
    if (!groups.has(k)) groups.set(k, new Set());
    groups.get(k).add(s.workspaceId || s.projectId);
  }
  for (const s of sessions)
    if (groups.get(labelKey(s)).size > 1)
      s.disambiguator = (s.workspaceId || s.projectId || s.id).slice(0, 6);
  const partial = !!(data.truncated || data.hostScope?.omittedHostIds?.length);
  return { rows: { sessions, ...(partial ? { partial } : {}) }, sidebar, snapshot };
}

function project(entry) {
  if (!entry || typeof entry !== "object") return null;
  const { kind } = entry;
  if (kind === "subagent") return entry;
  const body = { kind };
  if (entry.roster) body.roster = entry.roster;
  if (entry.embeddedCalls?.length) body.embeddedCalls = entry.embeddedCalls;
  if (entry.revision) body.revision = entry.revision;
  if (entry.hostTruncated) body.hostTruncated = true;
  if (entry.steering) body.steering = true;
  if (entry.recallable === false) body.recallable = false;
  if (entry.images?.length) body.images = entry.images;
  if (entry.files?.length && entry.role === "user") body.files = entry.files;
  if (entry.itemId) body.itemId = label(entry.itemId, 512);
  if (Number.isSafeInteger(entry.sequence)) body.sequence = entry.sequence;
  if (entry.turn === null || (typeof entry.turn === "string" && /^[a-f0-9]{64}$/.test(entry.turn)))
    body.turn = entry.turn;
  if (
    body.turn &&
    Number.isSafeInteger(entry.settled?.seconds) &&
    entry.settled.seconds >= 0 &&
    ["done", "stopped", "failed"].includes(entry.settled.outcome)
  )
    body.settled = { seconds: entry.settled.seconds, outcome: entry.settled.outcome };
  if (Number.isSafeInteger(entry.timestamp) && entry.timestamp > 0 && entry.timestamp <= 8.64e15)
    body.timestamp = entry.timestamp;
  if (kind === "tool") {
    if (entry.changed?.length) body.changed = entry.changed;
    if (entry.file) body.file = entry.file;
    body.name = label(entry.name, 512);
    if (entry.state) body.state = label(entry.state, 48);
    if (entry.detail) body.detail = label(entry.detail, 6000);
    if (entry.output) body.output = label(entry.output, 12000);
    if (entry.detail?.length > 6000 || entry.output?.length > 12000) body.shortened = true;
  } else if (["message", "error", "approval", "question"].includes(kind)) {
    if (kind === "question" && entry.receipt) body.receipt = label(entry.receipt, 16000);
    if (kind === "message") body.role = label(entry.role, 48);
    if (kind === "approval" || kind === "question") body.pending = entry.pending === true;
    body.text = label(entry.text, 100000);
    if (
      body.role === "assistant" &&
      entry.visuals?.length &&
      body.itemId === entry.itemId &&
      body.text.length === entry.text.length
    )
      body.visuals = entry.visuals;
    if (body.text.length !== entry.text?.length) body.shortened = true;
  } else return null;
  if (entry.shortened) body.shortened = true;
  return body;
}

function history(id, result, limit, ownerToken) {
  if (result?.kind !== "chat" || result.orcaSessionId !== id) throw failure("conflict");
  if (!Array.isArray(result.entries)) throw failure("action_failed");
  const header = {
    id,
    ...(ownerToken ? { ownerToken } : {}),
    ...(result.scope ? { scope: result.scope } : {}),
    ...(result.scope && result.draftKey ? { draftKey: result.draftKey } : {}),
    ...(result.state ? { state: label(result.state, 32) } : {}),
    ...(result.workers?.length ? { workers: result.workers } : {}),
    ...(result.queue ? { queue: result.queue } : {}),
    ...(result.scope && result.question ? { question: result.question } : {}),
    ...(result.startedAt ? { startedAt: result.startedAt } : {}),
    ...(result.activity ? { activity: result.activity } : {}),
    ...(result.turnKey ? { turnKey: result.turnKey } : {}),
    ...(result.activeTurn ? { activeTurn: result.activeTurn } : {}),
    ...(result.live ? { live: true } : {}),
    ...(result.live && result.promptSuggestion
      ? { promptSuggestion: result.promptSuggestion }
      : {}),
  };
  const metadata = JSON.stringify(header);
  // Allow for the array, version, paging cursor and live delivery IDs.
  let available = MAX_RESPONSE - Buffer.byteLength(metadata) - 512;
  const entries = [];
  const encoded = [];
  // Announcements and feed markers share a disclosure. Neither counts as a
  // parent message. Both still count against the transport byte budget.
  let truncated = Boolean(result.limited);
  let foreground = 0;
  let cut;
  for (let index = result.entries.length - 1; index >= 0; index--) {
    const raw = result.entries[index];
    if (
      raw?.kind !== "subagent" &&
      ++foreground > limit &&
      !(Number.isSafeInteger(raw?.sequence) && entries[0]?.sequence === raw.sequence)
    ) {
      cut = raw?.sequence;
      truncated = true;
      break;
    }
    const entry = project(raw);
    if (!entry) {
      truncated = true;
      continue;
    }
    const line = JSON.stringify(entry);
    available -= Buffer.byteLength(line) + 1;
    if (available < 0) {
      cut = entry.sequence;
      truncated = true;
      break;
    }
    if (entry.shortened) truncated = true;
    entries.push(entry);
    encoded.push(line);
  }
  // Orca's before cursor excludes all siblings at the requested sequence.
  if (Number.isSafeInteger(cut) && entries.at(-1)?.sequence === cut) {
    const lastWhole = entries.findLastIndex((entry) => entry.sequence !== cut);
    if (lastWhole >= 0) entries.length = lastWhole + 1;
  }
  const clipped = result.entries.length > entries.length;
  entries.reverse();
  // Older announcements may outlive the child details around them. Page back
  // from the first complete sequence so those details remain reachable.
  const boundary = clipped && Number.isSafeInteger(entries[0]?.sequence)
    ? Math.max(entries[0].sequence, result.firstSequence ?? 0)
    : result.firstSequence;
  const agentFeeds = result.agentFeeds && trimAgentFeeds(result.agentFeeds, entries, clipped, boundary);
  // Reuse the encodings we measured. Trimming a feed can replace its token.
  const rows = clipped || agentFeeds !== result.agentFeeds
    ? JSON.stringify(entries)
    : "[" + encoded.reverse().join(",") + "]";
  const version = createHash("sha256").update(metadata).update(truncated ? "1" : "0").update(rows).digest("hex");
  const edge = result.epoch && {
    epoch: result.epoch,
    fence: result.fence,
    agentFeeds,
    available,
    sessionId: undefined,
    hasOlder: !!result.limited || clipped,
    items: [{ sequence: boundary }],
  };
  return { ...header, entries, truncated, version, edge };
}

export function createGrid(
  run,
  native,
  live,
  cli,
  gridWorkspace,
  storage,
  openWorkspace,
  imageStore,
  creationTargets,
) {
  const call = pool(run);
  const reads = new Map();
  const sends = new Map();
  const pending = new Set();
  const receipts = new Map();
  const cliGrants = new Map();
  const waiting = new Set();
  const store = sidebarStorage(storage);
  const handoff = createSidebarHandoff(store);
  let cached, listing;
  let generation = 0;
  function list(input = {}, signal) {
    validate(input, ["fresh"]);
    if (input.fresh !== undefined && typeof input.fresh !== "boolean")
      throw failure("invalid_params");
    check(signal);
    if (!input.fresh && !listing && cached && Date.now() - cached.at < LIST_TTL_MS) {
      return Promise.resolve(cached.rows);
    }
    if (!listing) {
      const prior = cached?.sidebar ?? handoff.read();
      listing = call(["list"])
        .then((data) => sessionAction.overlay(data))
        .then(async (data) => {
          const bindings = new Map();
          const previous =
            !cached || cached.runtimeId === data?.runtimeId ? await prior : undefined;
          const { rows, sidebar, snapshot } = inventory(data, bindings, previous);
          const targets = localTargets(data);
          // /clear can replace a conversation without replacing its visible tab.
          // Keep a generation only while the same chat stays continuously present.
          const owners = new Map();
          for (const row of rows.sessions) {
            const { id } = row;
            const target = targets.get(id);
            const key = JSON.stringify([
              data.runtimeId,
              target?.sessionId,
              ...bindings.get(id).route,
            ]);
            const previous = cached?.owners.get(id);
            const owner = previous?.key === key
              ? previous
              : { key, generation: ++generation, token: randomUUID() };
            owners.set(id, owner);
            row.ownerToken = owner.token;
            if (target) {
              target.generation = owner.generation;
              target.ownerToken = owner.token;
              Object.defineProperty(target, "whenCurrent", {
                async value(signal, dispatch) {
                  if (!validInventory()) await list({ fresh: true }, signal);
                  while (listing) await listing;
                  check(signal);
                  checkOwner(id, owner);
                  if (!validInventory()) throw failure("conflict");
                  return dispatch();
                },
              });
            }
          }
          fitInventory(rows);
          const at = Date.now();
          cached = { rows, targets, runtimeId: data.runtimeId, at, verifiedAt: at, owners, sidebar };
          live?.reconcile(data.runtimeId, cached.targets, inventoryCurrent);
          await handoff.write(snapshot);
          return rows;
        })
        .catch((error) => {
          if (cached) cached.at = cached.verifiedAt = -Infinity;
          live?.offline?.();
          throw error;
        })
        .finally(() => {
          listing = undefined;
        });
    }
    return listing;
  }

  function validInventory() {
    const age = Date.now() - cached.verifiedAt;
    return age >= 0 && age < READ_CHECK_TTL_MS;
  }

  function inventoryCurrent() {
    const age = Date.now() - cached.at;
    return !listing && age >= 0 && age < READ_CHECK_TTL_MS;
  }

  async function requireChat(id, signal, fresh) {
    check(signal);
    // Repeated reads of a known chat need no full listing between the editor's inventory polls.
    if (!fresh && cached?.owners.has(id) && inventoryCurrent())
      return;
    const { sessions } = await list({ fresh }, signal);
    check(signal);
    if (!sessions.some((row) => row.id === id)) throw failure("not_permitted");
  }

  const targetFor = async (id, signal, fresh = true) => {
    await requireChat(id, signal, fresh);
    return cached?.targets.get(id);
  };
  const find = createFind(native, targetFor);
  const sessionAction = createSessionActions(native, targetFor, store, creationTargets);
  const models = createOptions(native, targetFor);
  async function options(input, signal) {
    const result = await models.request(input, signal);
    if (input.ownerToken !== undefined) {
      const target = await targetFor(input.id, signal, false);
      if (target?.ownerToken !== input.ownerToken) throw failure("conflict");
    }
    return result;
  }
  async function initialOptions(input, signal) {
    validate(input, ["items"]);
    const { items } = input;
    if (!Array.isArray(items) || items.length < 2 || items.length > MAX_PANES)
      throw failure("invalid_params");
    const seen = new Set();
    for (const item of items) {
      validate(item, ["id", "ownerToken", "scope"]);
      if (seen.has(item.id) || typeof item.ownerToken !== "string" || !NONCE.test(item.ownerToken) ||
          typeof item.scope !== "string" || !/^[a-f0-9]{64}$/.test(item.scope))
        throw failure("invalid_params");
      seen.add(item.id);
    }
    return models.initial(items, signal, ({ id, ownerToken }) => {
      const target = cached?.targets.get(id);
      if (target?.ownerToken === ownerToken && inventoryCurrent()) return target;
    });
  }
  const { picker, validateSelection, creationAgents } = createPicker(native, targetFor);
  async function createChat(target, agent, signal, beforeCreate) {
    if (!agent || !(await creationAgents(target, signal, agent)).length)
      throw failure("not_permitted");
    check(signal);
    if (beforeCreate) {
      try {
        await beforeCreate();
      } catch {
        throw failure("conflict");
      }
      check(signal);
    }
    try {
      return await sessionAction.createChat(target, agent, signal);
    } finally {
      if (cached) cached.at = -Infinity;
    }
  }
  const catalog = createCatalog(native, targetFor, validateSelection);
  const details = createHistoryDetails(native, targetFor);
  const agentFeeds = createAgentFeeds(native, targetFor, details);
  const parentWindow = createParentWindow(native);
  const visuals = createVisuals(native, targetFor);
  async function visual(input, signal, caller) {
    validate(input, ["id", "scope", "itemId", "file", "offset", "revision"]);
    check(signal);
    return visuals.read(input, signal, caller);
  }
  const slash = createSlash(native, targetFor);
  const questions = createQuestions(native, targetFor, tail, storage, (...args) =>
    uploads.resolve(...args),
  );
  async function answer(input, signal, caller) {
    validate(input, ["id", "key", "nonce", "action", "answers"]);
    check(signal);
    return questions.answer(input, signal, caller);
  }
  const previews = createPreviews(native, targetFor, undefined, {
    gridWorkspace,
    cli,
    imageFile: (key, caller) => images.file(key, caller),
  });
  const pages = createOlder(native, targetFor);
  const checkLive = liveContext(native);
  const changes = {
    ...createChangedAccess(native),
    messages: createChatLinks(native, live?.confirmedFrame),
  };
  const fileMedia = createFileMedia(async (source, signal, caller) => {
    if ("key" in source) return previews.storedFile(source.key, signal, caller);
    const { file } = await resolveChatFile(source, signal, targetFor, native, cli, caller, changes);
    return { path: file, attachment: false };
  });
  const save = createFileSaves(targetFor, native, cli, changes);
  async function saveFile(input, signal, caller) {
    validate(input, [
      "id",
      "scope",
      "href",
      "fromChange",
      "fromMessage",
      "revision",
      "nonce",
      "offset",
      "size",
      "content",
    ]);
    check(signal);
    return save(input, signal, caller);
  }
  async function openFile(input, signal, caller) {
    validate(input, ["id", "scope", "href", "fromChange", "fromMessage", "destination"]);
    check(signal);
    return openChatFile(input, signal, targetFor, native, cli, { gridWorkspace, caller, changes });
  }
  async function reveal(input, signal) {
    validate(input, ["id", "key"]);
    const t = await targetFor(input.id, signal);
    if (!t || !native || typeof input.key !== "string") throw failure("not_permitted");
    const history = await native(
      t.runtimeId,
      "agentSession.history",
      { sessionId: t.sessionId, direction: "tail", limit: 1 },
      signal,
    );
    const page = history?.page;
    if (
      !history?.ok ||
      page?.sessionId !== t.sessionId ||
      actionKey(t, page) !== input.key
    )
      throw failure("conflict");
    if (gridWorkspace && openWorkspace && cli) {
      const wid = t.worktreeId;
      const { worktree } = await cli(["worktree", "show", "--worktree", "id:" + wid], signal);
      if (
        worktree?.id !== wid ||
        (worktree.hostId && worktree.hostId !== "local") ||
        worktree.runtimeOwnerEnvironmentId
      )
        throw failure("not_permitted");
      const target = worktree.identity?.key ? "identity:" + worktree.identity.key : wid;
      const active = await gridWorkspace();
      check(signal);
      if (active !== target && active !== wid) {
        await withCurrentTarget(t, signal, () => openWorkspace(target));
        let matched = false;
        for (const ms of [0, 75, 160, 300, 500]) {
          if (ms) await waitForHost(ms);
          check(signal);
          const current = await gridWorkspace();
          if (current === target || current === wid) {
            matched = true;
            break;
          }
          if (current && current !== active) break;
        }
        if (!matched) throw failure("conflict");
      }
    }
    const r = await withCurrentTarget(t, signal, () =>
      native(
        t.runtimeId,
        "session.tabs.activate",
        { worktree: "id:" + t.worktreeId, tabId: "agent-session:" + t.sessionId },
        signal,
      ),
    );
    if (
      !r?.tabs?.some(
        (row) =>
          row.type === "agent-session" && row.id === r.activeTabId && row.sessionId === t.sessionId,
      )
    )
      throw failure("action_failed");
    return { opened: true };
  }
  const uploads = createUploads(native, targetFor, validateSelection);
  async function stream(input, signal) {
    if (input?.action === "connect" || input?.action === "auto")
      await list({ fresh: true }, signal);
    return live.configure(input, cached?.runtimeId);
  }
  async function stop(input, signal) {
    validate(input, ["id", "turnKey"]);
    return stopTurn(native, await targetFor(input.id, signal), input.turnKey, signal);
  }
  const act = queueActions(native, targetFor, uploads.resolve);
  function queue(input, signal, caller) {
    validate(input, [
      "id",
      "action",
      "messageId",
      "editId",
      "key",
      "fingerprint",
      "text",
      "batchKey",
      "attachments",
      "skillRefs",
      "move",
    ]);
    check(signal);
    return act(input, signal, caller);
  }
  const images = imageService(
    native,
    async (id, signal) => {
      await requireChat(id, signal, false);
      return cached?.targets.get(id);
    },
    imageStore,
  );
  function image(input, signal, caller) {
    validate(input, ["key", "offset", "digest", "fresh"]);
    check(signal);
    return images.read(input, signal, caller);
  }
  // Scopes this worker gave to panes. A pane names a chat's worktree only through one of them.
  const delivered = new Map();
  function remember(data, target) {
    if (!target || !data.scope) return;
    delivered.delete(data.scope);
    delivered.set(data.scope, { id: data.id, target });
    if (delivered.size > 64) delivered.delete(delivered.keys().next().value);
  }
  function worktreeFor(id, scope) {
    const shown = delivered.get(scope)?.id === id && delivered.get(scope).target;
    const target = cached?.targets.get(id);
    if (
      !shown ||
      !target ||
      target.runtimeId !== shown.runtimeId ||
      target.sessionId !== shown.sessionId ||
      target.worktreeId !== shown.worktreeId ||
      target.ownerToken !== shown.ownerToken
    )
      return;
    return target.worktreeId;
  }
  function deliver(result, target, caller, request) {
    const { edge, ...data } = result;
    const { ifVersion } = request;
    const earlier = !!request.earlier;
    // Even a reset within the same native epoch can replace an older page.
    // The cursor, retained grants and editor must agree on the same snapshot.
    const generation = request.earlier?.historyGeneration ?? historyGeneration(request.frame);
    const retained = pages.publish(caller, target, data, { ...request, historyGeneration: generation });
    remember(data, target);
    const older =
      edge && target
        ? pages.register(data.id, target, { ...edge, sessionId: target.sessionId }, caller, generation)
        : undefined;
    images.grant(caller, data, earlier, retained);
    details.grant(caller, data, earlier, retained);
    agentFeeds.grant(caller, data, target, earlier, retained, edge?.agentFeeds);
    visuals.grant(caller, data, target, earlier, retained);
    if (target) {
      changes.grant(caller, data);
      changes.messages.grant(caller, data, earlier, retained);
    }
    previews.grant(caller, data, earlier, retained);
    if (earlier)
      return { id: data.id, entries: data.entries, scope: data.scope, ...(older ? { older } : {}) };
    questions.grant(caller, data);
    if (caller) {
      const slot = JSON.stringify([caller, data.id]);
      cliGrants.delete(slot);
      if (!data.scope && !data.queue) {
        cliGrants.set(slot, data.ownerToken);
        if (cliGrants.size > 512) cliGrants.delete(cliGrants.keys().next().value);
      }
    }
    if (older) {
      const owner = cached.owners.get(data.id);
      if (!owner.historyKey || owner.historyGeneration !== generation) {
        owner.historyGeneration = generation;
        owner.historyKey = randomUUID();
      }
      data.historyKey = owner.historyKey;
      data.version = createHash("sha256").update(data.version).update(older).digest("hex");
    }
    return data.version === ifVersion
      ? { id: data.id, version: data.version, unchanged: true }
      : { ...data, ...(older ? { older } : {}) };
  }
  function checkOwner(id, owner) {
    const current = cached?.owners.get(id);
    if (!current) throw failure("not_permitted");
    if (owner !== current) throw failure("conflict");
  }
  // Wait for an inventory refresh already in flight before granting access to
  // history, attachments or prompts. Never deliver a result from a retired tab.
  async function deliverCurrent(owner, signal, data, target, caller, request) {
    while (listing) await listing;
    check(signal);
    checkOwner(data.id, owner);
    if (
      request.ticket &&
      (!request.ticket.current(request.frame, data.edge, data.live) || request.superseded?.())
    ) throw failure("conflict");
    return deliver(data, target, caller, request);
  }
  async function older(input, signal, caller) {
    const { page, target, window } = await pages.read(input, signal, caller);
    if (!window) throw failure("conflict");
    const owner = cached?.owners.get(input.id);
    const raw = await nativeHistory(target, input.id, { ...page, hasNewer: true }, {
      images, previews, feeds: agentFeeds,
    });
    delete raw.queue;
    const data = history(input.id, raw, 200);
    const response = await deliverCurrent(owner, signal, data, target, caller, { earlier: window });
    if (response.older === input.token) delete response.older;
    return response;
  }
  async function read(input, signal, caller) {
    validate(input, ["id", "limit", "ifVersion", "retainHistory"]);
    const { id, limit = 100, ifVersion, retainHistory } = input;
    if (retainHistory !== undefined && typeof retainHistory !== "boolean")
      throw failure("invalid_params");
    if (ifVersion !== undefined && (typeof ifVersion !== "string" || ifVersion.length > 128)) {
      throw failure("invalid_params");
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw failure("invalid_params");
    check(signal);
    const ticket = live?.beginRead?.(id, caller);
    try {
      return await readCurrent(id, limit, ifVersion, retainHistory, signal, caller, ticket);
    } finally {
      ticket?.finish?.();
    }
  }
  async function readCurrent(id, limit, ifVersion, retainHistory, signal, caller, ticket) {
    await requireChat(id, signal, false);
    const owner = cached?.owners.get(id);
    if (!owner) throw failure("not_permitted");
    const target = cached.targets.get(id);
    let frame = live?.watch(id, target, caller, ticket);
    let livePage = frame && (await checkLive(target, frame, owner.generation));
    checkOwner(id, owner);
    if (!livePage) {
      const key = [owner.generation, limit].join("/");
      let source = reads.get(key);
      if (!source) {
        source = {
          readers: 0,
          at: Date.now(),
          page: target && native ? tail(native, target, 200).catch(() => null) : null,
        };
        reads.set(key, source);
      }
      source.readers++;
      try {
        const page = await source.page;
        check(signal);
        checkOwner(id, owner);
        const first = !frame && page && ticket?.snapshot?.();
        if (first) {
          livePage = await checkLive(target, first, owner.generation, { at: source.at, page });
          if (livePage) frame = first;
        }
        if (!livePage) {
          const fallback = () => {
            checkOwner(id, owner);
            return call(["read", "orca_session_id:" + id, "--limit", String(limit)]);
          };
          source.data ??= (page
            ? parentWindow(target, page, limit)
                .then((window) => nativeHistory(target, id, window, {
                  images, previews, questions, feeds: agentFeeds,
                }))
                .catch(fallback)
            : fallback()
          ).then((raw) => history(id, raw, limit, owner.token));
          return deliverCurrent(owner, signal, await source.data, target, caller, {
            ifVersion, retainHistory, ticket, frame,
          });
        }
      } finally {
        if (--source.readers === 0) reads.delete(key);
      }
    }
    const window = await parentWindow(target, livePage, limit, signal);
    const data = history(
      id,
      await nativeHistory(target, id, window, {
        images, previews, questions, feeds: agentFeeds, live: true,
      }),
      limit,
      owner.token,
    );
    const response = await deliverCurrent(owner, signal, data, target, caller, {
      ifVersion,
      retainHistory,
      ticket,
      frame,
      superseded: window.superseded,
    });
    if (frame.liveRevision) {
      live.confirm?.(id, caller, frame, ticket, frame.fence === livePage.fence
        ? {
            entries: data.entries, room: data.edge?.available,
            current: livePage.fenceCurrent, renew: livePage.renewFence,
            // Structural deltas never extend a browsing window or issue a
            // new access token. A normal read still owns those operations.
            view:
              limit === 100 && !retainHistory && data.state === "working" &&
              data.activeTurn && !data.workers && !data.question &&
              !data.promptSuggestion && data.queue?.cards.length === 0 && !data.queue.pause
                ? { ownerToken: owner.token, scope: data.scope, activeTurn: data.activeTurn }
                : undefined,
          }
        : undefined);
      response.liveRevision = frame.liveRevision;
      if (ticket?.openingToken) response.openingToken = ticket.openingToken;
    }
    return response;
  }

  async function send(input, signal, caller) {
    validate(input, ["id", "text", "nonce", "ownerToken"]);
    const { id, text, nonce, ownerToken } = input;
    if (
      (ownerToken !== undefined && (typeof ownerToken !== "string" || !NONCE.test(ownerToken))) ||
      typeof nonce !== "string" ||
      !NONCE.test(nonce) ||
      typeof text !== "string" ||
      !text.trim() ||
      text.includes("\0")
    )
      throw failure("invalid_params");
    if (text.length > 16000) throw failure("too_large");
    check(signal);
    const digest = createHash("sha256")
      .update(JSON.stringify([caller, id, text, ownerToken]))
      .digest("hex");
    const old = sends.get(nonce);
    if (old) {
      if (old.digest !== digest) throw failure("conflict");
      return old.promise;
    }
    if (pending.has(id)) throw failure("conflict");
    if (sends.size >= MAX_SENDS) {
      const oldest = [...sends].find(([, entry]) => entry.finished);
      if (!oldest) throw failure("rate_limited");
      sends.delete(oldest[0]);
    }
    pending.add(id);
    const sent = { digest, finished: false };
    // Remember uncertain results as well: after a timeout the host may have accepted it.
    sent.promise = requireChat(id, signal, true)
      .then(async () => {
        let refreshed = false;
        const result = await call(["send", "orca_session_id:" + id, "--text=" + text], signal, () => {
          if (listing) return listing;
          if (!validInventory() && !refreshed) {
            refreshed = true;
            return list({ fresh: true }, signal);
          }
          if (
            !ownerToken ||
            !validInventory() ||
            cached.owners.get(id)?.token !== ownerToken ||
            cliGrants.get(JSON.stringify([caller, id])) !== ownerToken
          ) throw failure("conflict");
        });
        if (
          result?.status !== "accepted" ||
          result.receipt?.kind !== "chat" ||
          result.receipt.orcaSessionId !== id
        )
          throw failure("conflict");
        const requestId = label(result.receipt.requestId, 128);
        const delivery = result.receipt.delivery;
        if (requestId && SESSION.test(requestId)) {
          if (receipts.size >= MAX_SENDS) receipts.delete(receipts.keys().next().value);
          receipts.set(requestId, id);
        }
        return {
          id,
          accepted: true,
          ...(requestId ? { requestId } : {}),
          ...(delivery === "admitted_queued" || delivery === "admitted_submitted"
            ? { delivery }
            : {}),
        };
      })
      .finally(() => {
        if (cached) cached.at = -Infinity;
        pending.delete(id);
        sent.finished = true;
      });
    sends.set(nonce, sent);
    return sent.promise;
  }

  // CLI wait delivers a turn signal, never the reply itself. Bound long polls
  // separately so a waiting turn cannot block a read or another send.
  async function wait(input, signal) {
    validate(input, ["id", "requestId"]);
    check(signal);
    const { id, requestId } = input;
    if (receipts.get(requestId) !== id) throw failure("not_permitted");
    if (waiting.size >= 2 || waiting.has(requestId)) throw failure("rate_limited");
    waiting.add(requestId);
    try {
      const verdict = await run(["wait", requestId, "--timeout", "7"]);
      check(signal);
      if (verdict.requestId !== requestId || verdict.orcaSessionId !== id)
        throw failure("conflict");
      if (verdict.status === "done") {
        receipts.delete(requestId);
        if (cached) cached.at = -Infinity;
        return { id, done: true, outcome: verdict.outcome };
      }
      if (verdict.status !== "timed_out") throw failure("unavailable");
      return {
        id,
        done: false,
        stage: verdict.stage,
        ...(verdict.blockedOn ? { blockedOn: verdict.blockedOn } : {}),
      };
    } finally {
      waiting.delete(requestId);
    }
  }
  return {
    list,
    read,
    send,
    wait,
    queue,
    image,
    clearImages: images.clear,
    upload: uploads.upload,
    sendFiles: uploads.send,
    answer,
    slash,
    historyDetail: details.read,
    agentRows: agentFeeds.read,
    visual,
    find,
    sessionAction,
    creationAgents,
    createChat,
    stream,
    options,
    initialOptions,
    picker,
    catalog,
    older,
    reveal,
    openFile,
    saveFile,
    preview: previews.read,
    attachmentAction: previews.action,
    draftAction: (input, signal, caller) => {
      validate(input, ["id", "scope", "token", "destination"]);
      return previews.draftAction(input, signal, caller, uploads.resolve);
    },
    fileMedia,
    stop,
    worktreeFor,
  };
}
