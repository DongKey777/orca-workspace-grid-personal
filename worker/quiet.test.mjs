import { assert, test } from "orca/testing";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createQuiet, quietJournal, systemIdle } from "./quiet.mjs";
import { createGrid } from "./grid.mjs";

const A = "repo::/work/한글 프로젝트";
const B = "folder:/work/b";
const enabledKey = "grid.quiet.enabled.v1";
const hash = (id) => createHash("sha256").update(id).digest("hex");
const chats = {
  chat_a_one: ["a".repeat(64), A],
  chat_a_two: ["b".repeat(64), A],
  chat_b_one: ["c".repeat(64), B],
};
const shown = (...ids) => ids.map((id) => ({ id, scope: chats[id][0] }));
const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve));
};

function fixture({ muted = [], journal, off = false } = {}) {
  let now = 1_000_000;
  const jobs = new Map();
  let nextJob = 1;
  const state = {
    muted: new Set(muted),
    calls: [],
    writes: [],
    store: new Map(),
    journal,
    windowFocused: true,
    lastInput: now,
    idleReads: 0,
  };
  if (off) state.store.set(enabledKey, false);
  const ui = () => ({
    ui: {
      notificationsMutedByWorktree: Object.fromEntries([...state.muted].map((id) => [id, true])),
      sidebarWidth: 280,
    },
  });
  async function call(method, params) {
    state.calls.push(method);
    if (state.gate) await state.gate;
    if (state.delay) await new Promise((resolve) => jobs.set(nextJob++, [now + state.delay, resolve]));
    if (state.down) throw Object.assign(Error("unavailable"), { code: "unavailable" });
    if (method === "ui.get") return ui();
    if (method === "window.list") {
      if (state.windowDown) throw Error("window");
      return { windows: [{ windowKey: "main", focused: state.windowFocused }], claims: [] };
    }
    if (method === "ui.setWorkspaceNotificationMuted") {
      state.writes.push([params.worktreeId, params.muted, [...(state.journal ?? [])]]);
      if (params.muted) state.muted.add(params.worktreeId);
      else state.muted.delete(params.worktreeId);
      return ui();
    }
    throw Error("unexpected " + method);
  }
  const storage = {
    get: async (key) => {
      if (state.readDown && key === enabledKey) throw Error("storage");
      return state.store.has(key) ? structuredClone(state.store.get(key)) : null;
    },
    set: async (key, value) => {
      if (state.storageGate) await state.storageGate;
      if (state.storageDown && key === enabledKey) throw Error("storage");
      state.store.set(key, structuredClone(value));
    },
    delete: async (key) => {
      if (state.storageDown && key === enabledKey) throw Error("storage");
      state.store.delete(key);
    },
  };
  const quiet = createQuiet({
    storage,
    journal: {
      load: async () => [...(state.journal ?? [])],
      async save(hashes) {
        if (state.journalDown) throw Error("journal");
        state.journal = hashes.length ? [...hashes] : undefined;
      },
    },
    call,
    worktreeFor: (id, scope) => (chats[id]?.[0] === scope ? chats[id][1] : undefined),
    async idle() {
      state.idleReads++;
      if (state.idleGate) await state.idleGate;
      return state.idleDown ? undefined : (now - state.lastInput) / 1000;
    },
    clock: () => now,
    timers: {
      set(run, ms) {
        const id = nextJob++;
        jobs.set(id, [now + ms, run]);
        return id;
      },
      clear: (id) => jobs.delete(id),
    },
  });
  const frames = new Map();
  function report(ids, { panel = "editor-1", frame, seq, focused = true } = {}) {
    const key = panel + (frame ?? "");
    const current = frames.get(key) ?? { frame: frame ?? randomUUID(), seq: 0 };
    current.seq = seq ?? current.seq + 1;
    frames.set(key, current);
    return quiet.request(
      { action: "report", frame: current.frame, seq: current.seq, focused, chats: shown(...ids) },
      panel,
    );
  }
  return {
    quiet,
    state,
    report,
    set: (on, panel = "editor-1") => quiet.request({ action: "set", enabled: on }, panel),
    status: (panel = "editor-1") => quiet.request({ action: "status" }, panel),
    calls: (method) => state.calls.filter((name) => name === method).length,
    // The person uses the Mac: any key or pointer input anywhere.
    touch() {
      state.lastInput = now;
    },
    async advance(ms) {
      // Step one timer at a time so timers armed by earlier jobs also run in order.
      const end = now + ms;
      for (;;) {
        const due = [...jobs].filter(([, [at]]) => at <= end).sort((x, y) => x[1][0] - y[1][0])[0];
        if (!due) break;
        jobs.delete(due[0]);
        now = Math.max(now, due[1][0]);
        due[1][1]();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

test("on by default: a visible chat mutes its worktree with no switch flipped", async () => {
  const { report, status, state } = fixture();
  assert.deepEqual(await status(), { enabled: true });
  assert.deepEqual(await report(["chat_a_one"]), { enabled: true });
  assert.deepEqual(state.muted, new Set([A]));
  assert.equal(state.store.has(enabledKey), false);
});

test("an unreadable preference mutes nothing, says so, and is read again on the next request", async () => {
  const { report, status, state } = fixture();
  state.readDown = true;
  assert.deepEqual(await report(["chat_a_one"]), { enabled: false, issue: "unavailable" });
  assert.deepEqual(await status(), { enabled: false, issue: "unavailable" });
  assert.deepEqual(state.writes, []);
  state.readDown = false;
  assert.deepEqual(await status(), { enabled: true });
  await report(["chat_a_one"]);
  assert.deepEqual(state.muted, new Set([A]));
});

test("once turned off, it stays off across restarts and touches no Orca setting", async () => {
  const { report, status, state } = fixture({ off: true });
  assert.deepEqual(await status(), { enabled: false });
  assert.deepEqual(await report(["chat_a_one"]), { enabled: false });
  assert.deepEqual(state.calls, []);
});

test("visible worktrees stay muted while shown, journaled first, then restored", async () => {
  const { report, set, state } = fixture();
  assert.deepEqual(await report(["chat_a_one", "chat_b_one"]), { enabled: true });
  assert.deepEqual(state.muted, new Set([A, B]));
  for (const [id, muted, journal] of state.writes) {
    assert.equal(muted, true);
    assert.ok(journal.includes(hash(id)), "the journal names a worktree before Grid mutes it");
  }
  assert.doesNotMatch(JSON.stringify(state.journal), /work/);
  assert.deepEqual(await report([]), { enabled: true });
  assert.deepEqual(state.muted, new Set());
  assert.equal(state.journal, undefined);
});

test("a worktree shown in two panes or two Grid tabs stays muted until the last one hides", async () => {
  const { report, set, state } = fixture();
  await set(true);
  await report(["chat_a_one", "chat_a_two"], { panel: "editor-1" });
  await report(["chat_a_two"], { panel: "editor-2" });
  assert.deepEqual(state.writes.map(([id, muted]) => [id, muted]), [[A, true]]);
  await report(["chat_a_two"], { panel: "editor-1" });
  await report([], { panel: "editor-1" });
  assert.deepEqual(state.muted, new Set([A]));
  await report([], { panel: "editor-2" });
  assert.deepEqual(state.muted, new Set());
});

test("heartbeats with unchanged panes never write and re-read Orca at most every 6 s", async () => {
  const { report, set, state, advance, calls } = fixture();
  await set(true);
  await report(["chat_a_one"]);
  const writes = state.writes.length;
  const reads = calls("ui.get");
  for (let i = 0; i < 6; i++) {
    await advance(3000);
    assert.deepEqual(await report(["chat_a_one"]), { enabled: true });
  }
  assert.equal(state.writes.length, writes);
  assert.equal(calls("ui.get"), reads + 3);
  assert.equal(calls("window.list"), 0, "a focused Grid never asks about windows");
  assert.deepEqual(state.muted, new Set([A]));
});

test("heartbeats with nothing held make no Orca calls", async () => {
  const { report, state, advance } = fixture({ muted: [] });
  await report([]);
  for (let i = 0; i < 4; i++) {
    await advance(3000);
    await report([]);
  }
  assert.deepEqual(state.calls, []);
});

test("an unmute and later re-mute made elsewhere while Grid holds the worktree stays the person's", async () => {
  const { report, state, advance } = fixture();
  await report(["chat_a_one"]);
  state.muted.delete(A);
  await advance(6000);
  await report(["chat_a_one"]);
  assert.deepEqual(state.muted, new Set());
  state.muted.add(A);
  await advance(3000);
  await report(["chat_a_one"]);
  await report([]);
  assert.deepEqual(state.muted, new Set([A]));
  assert.deepEqual(state.writes.map(([id, muted]) => [id, muted]), [[A, true]]);
});

test("an unfocused Grid counts only while an Orca window has focus", async () => {
  const { report, state, advance, calls } = fixture();
  assert.deepEqual(await report(["chat_a_one"], { focused: false }), { enabled: true });
  assert.deepEqual(state.muted, new Set([A]));
  assert.equal(calls("window.list"), 1);
  state.windowFocused = false;
  await advance(1500);
  assert.deepEqual(state.muted, new Set(), "leaving Orca restores within one poll");
  await advance(30_000);
  const polls = calls("window.list");
  await report(["chat_a_one"], { focused: false });
  assert.equal(calls("window.list"), polls + 1, "while away, only reports ask again");
  assert.deepEqual(state.muted, new Set());
  state.windowFocused = true;
  await advance(3000);
  await report(["chat_a_one"], { focused: false });
  assert.deepEqual(state.muted, new Set([A]));
  await report(["chat_a_one"], { focused: true });
  const settled = calls("window.list");
  await advance(1500);
  await advance(1500);
  assert.equal(calls("window.list"), settled, "a focused Grid stops the window poll");
});

test("nobody at the Mac for 3 minutes releases, and coming back mutes again without touching Grid", async () => {
  const { report, state, advance, touch } = fixture();
  await report(["chat_a_one"]);
  assert.deepEqual(state.muted, new Set([A]));
  for (let t = 0; t < 177; t += 3) {
    await advance(3000);
    await report(["chat_a_one"]);
  }
  assert.deepEqual(state.muted, new Set([A]), "held while the last input is under 3 minutes old");
  await advance(3000);
  await report(["chat_a_one"]);
  assert.deepEqual(state.muted, new Set(), "released once the Mac has been idle for 3 minutes");
  for (let i = 0; i < 5; i++) {
    await advance(3000);
    await report(["chat_a_one"]);
  }
  assert.deepEqual(state.muted, new Set());
  touch();
  await advance(3000);
  await report(["chat_a_one"]);
  assert.deepEqual(state.muted, new Set([A]), "the next heartbeat after the person returns mutes again");
});

test("while the person keeps using the Mac, presence is read about once per 3 minutes", async () => {
  const { report, state, advance, touch } = fixture();
  await report(["chat_a_one"]);
  for (let t = 3; t <= 600; t += 3) {
    if (t % 30 === 0) touch();
    await advance(3000);
    await report(["chat_a_one"]);
  }
  assert.deepEqual(state.muted, new Set([A]));
  assert.equal(state.writes.length, 1);
  assert.ok(state.idleReads <= 5, `${state.idleReads} presence reads in 10 minutes`);
});

test("the idle release happens on time even without a report", async () => {
  const { report, state, advance } = fixture();
  await report(["chat_a_one"], { focused: true });
  for (let t = 0; t < 171; t += 9) {
    await advance(9000);
    await report(["chat_a_one"]);
  }
  // The last renewal at 171 s holds the lease until 181 s, so only the presence timer can release at 180 s.
  await advance(9500);
  assert.deepEqual(state.muted, new Set());
});

test("an unknown presence never holds a mute and says so until it can be read", async () => {
  const { report, state, advance, status } = fixture();
  state.idleDown = true;
  assert.deepEqual(await report(["chat_a_one"]), { enabled: true, issue: "unavailable" });
  assert.deepEqual(state.muted, new Set());
  state.idleDown = false;
  await advance(3000);
  assert.deepEqual(await report(["chat_a_one"]), { enabled: true });
  assert.deepEqual(state.muted, new Set([A]));
  assert.deepEqual(await status(), { enabled: true });
});

test("hidden or empty views never read presence", async () => {
  const { report, state, advance } = fixture();
  await report([]);
  await advance(3000);
  await report([]);
  assert.equal(state.idleReads, 0);
});

test("heartbeats never restart a slow mute pass that is already running", async () => {
  const { report, state, advance, calls } = fixture();
  state.delay = 1500;
  const pending = [report(["chat_a_one"])];
  for (let i = 0; i < 6; i++) {
    await advance(3000);
    pending.push(report(["chat_a_one"]));
  }
  assert.deepEqual(state.muted, new Set([A]), "muted within 18 s of 1.5 s calls");
  state.delay = 0;
  await advance(10_000);
  await Promise.all(pending);
  assert.ok(calls("ui.get") <= 6, `${calls("ui.get")} reads`);
});

test("after Orca comes back, a heartbeat retries within seconds instead of waiting out the backoff", async () => {
  const { report, state, advance } = fixture();
  state.down = true;
  await report(["chat_a_one"]);
  for (let t = 0; t < 54; t += 3) {
    await advance(3000);
    await report(["chat_a_one"]);
  }
  state.down = false;
  for (let t = 0; t < 9; t += 3) {
    await advance(3000);
    await report(["chat_a_one"]);
  }
  assert.deepEqual(state.muted, new Set([A]));
});

test("while nobody is at the Mac, Orca's windows are not polled", async () => {
  const { report, state, advance, calls, touch } = fixture();
  await report(["chat_a_one"], { focused: false });
  for (let t = 0; t < 180; t += 3) {
    await advance(3000);
    await report(["chat_a_one"], { focused: false });
  }
  assert.deepEqual(state.muted, new Set());
  await advance(3000);
  const polls = calls("window.list");
  for (let t = 0; t < 30; t += 3) {
    await advance(3000);
    await report(["chat_a_one"], { focused: false });
  }
  assert.equal(calls("window.list"), polls);
  touch();
  await advance(3000);
  await report(["chat_a_one"], { focused: false });
  assert.deepEqual(state.muted, new Set([A]));
});

test("a failed window lookup counts as away", async () => {
  const { report, state } = fixture();
  state.windowDown = true;
  assert.deepEqual(await report(["chat_a_one"], { focused: false }), { enabled: true });
  assert.deepEqual(state.muted, new Set());
  assert.deepEqual(await report(["chat_a_one"], { focused: true }), { enabled: true });
  assert.deepEqual(state.muted, new Set([A]));
});

test("a closed or frozen Grid releases its worktrees when its lease runs out", async () => {
  const { report, set, state, advance } = fixture();
  await set(true);
  await report(["chat_a_one"]);
  await advance(9000);
  assert.deepEqual(state.muted, new Set([A]));
  await advance(2000);
  assert.deepEqual(state.muted, new Set());
  assert.equal(state.journal, undefined);
});

test("an older report from the same Grid cannot bring back a view it already left", async () => {
  const { report, set, state } = fixture();
  await set(true);
  const frame = randomUUID();
  await report([], { frame, seq: 2 });
  await report(["chat_a_one"], { frame, seq: 1 });
  assert.deepEqual(state.writes, []);
});

test("the last two of eight visible chats mute and release their worktrees", async () => {
  const { quiet, state } = fixture();
  const report = { action: "report", frame: randomUUID(), seq: 1, focused: true };
  const unknown = Array.from({ length: 6 }, (_, i) => ({
    id: "unknown_" + i,
    scope: hash(String(i)),
  }));
  const visible = [...unknown, ...shown("chat_a_one", "chat_b_one")];
  await quiet.request({ ...report, chats: visible }, "p");
  assert.deepEqual(state.muted, new Set([A, B]));
  await quiet.request({ ...report, seq: 2, chats: [] }, "p");
  assert.deepEqual(state.muted, new Set());
});

test("unknown chats are ignored and malformed requests are refused", async () => {
  const { quiet, set, state } = fixture();
  await set(true);
  const frame = randomUUID();
  const ok = { action: "report", frame, seq: 1, focused: true, chats: [] };
  await quiet.request({ ...ok, chats: [{ id: "chat_a_one", scope: "f".repeat(64) }] }, "p");
  await quiet.request({ ...ok, seq: 2, chats: [{ id: "chat_other", scope: "a".repeat(64) }] }, "p");
  assert.deepEqual(state.writes, []);
  const chat = { id: "chat_a_one", scope: "a".repeat(64) };
  for (const input of [
    undefined,
    [],
    { action: "status", extra: 1 },
    { action: "set", enabled: "yes" },
    { action: "mute" },
    { ...ok, extra: true },
    { ...ok, focused: 1 },
    { action: "report", frame, seq: 3, chats: [] },
    { ...ok, frame: "not-a-uuid" },
    { ...ok, seq: 1.5 },
    { ...ok, seq: 0 },
    { ...ok, chats: "chat_a_one" },
    { ...ok, chats: Array.from({ length: 9 }, (_, i) => ({ ...chat, id: "grid_chat_" + i })) },
    { ...ok, chats: [{ ...chat, extra: 1 }] },
    { ...ok, chats: [{ ...chat, id: "../x" }] },
    { ...ok, chats: [{ ...chat, scope: "A".repeat(64) }] },
  ])
    await assert.rejects(quiet.request(input, "p"), { code: "invalid_params" });
  assert.deepEqual(state.writes, []);
});

test("a mute the person set in Orca survives Grid showing and hiding it", async () => {
  const { report, set, state } = fixture({ muted: [A] });
  await set(true);
  await report(["chat_a_one", "chat_b_one"]);
  await report([]);
  assert.deepEqual(state.muted, new Set([A]));
  assert.deepEqual(state.writes.map(([id, muted]) => [id, muted]), [
    [B, true],
    [B, false],
  ]);
});

test("turning the switch off restores at once and ignores views reported afterwards", async () => {
  const { report, set, state } = fixture();
  await set(true);
  await report(["chat_a_one"]);
  assert.deepEqual(await set(false), { enabled: false });
  assert.deepEqual(state.muted, new Set());
  assert.equal(state.store.get(enabledKey), false);
  await report(["chat_a_one"]);
  assert.deepEqual(state.muted, new Set());
  assert.deepEqual(await set(true), { enabled: true });
  assert.equal(state.store.has(enabledKey), false);
  await report(["chat_a_one"]);
  assert.deepEqual(state.muted, new Set([A]));
});

test("after a crash, startup restores only the worktrees Grid had muted", async () => {
  const { quiet, state } = fixture({ muted: [A, B], journal: [hash(A)], off: true });
  assert.deepEqual(await quiet.recover(), undefined);
  assert.deepEqual(state.muted, new Set([B]));
  assert.equal(state.journal, undefined);
});

test("stopping the worker restores before it exits and refuses later requests", async () => {
  const { quiet, report, set, state, status } = fixture();
  await set(true);
  await report(["chat_a_one"]);
  await quiet.dispose();
  assert.deepEqual(state.muted, new Set());
  await assert.rejects(status(), { code: "cancelled" });
});

test("an unreachable Orca is reported and retried without another report", async () => {
  const { report, set, state, status, advance } = fixture();
  await set(true);
  state.down = true;
  assert.deepEqual(await report(["chat_a_one"]), { enabled: true, issue: "unavailable" });
  state.down = false;
  await advance(2500);
  assert.deepEqual(state.muted, new Set([A]));
  assert.deepEqual(await status(), { enabled: true });
  state.down = true;
  assert.deepEqual(await report([]), { enabled: true, issue: "restore" });
  state.down = false;
  await advance(2500);
  assert.deepEqual(state.muted, new Set());
  assert.deepEqual(await status(), { enabled: true });
});

test("turning it off still restores when the preference cannot be saved", async () => {
  const { report, set, state } = fixture();
  await set(true);
  await report(["chat_a_one"]);
  state.storageDown = true;
  assert.deepEqual(await set(false), { enabled: false, issue: "unavailable" });
  assert.deepEqual(state.muted, new Set());
});

test("overlapping switch changes end in the last one, in memory and on disk", async () => {
  const { report, set, state, status } = fixture();
  await report(["chat_a_one"]);
  let release;
  state.storageGate = new Promise((resolve) => (release = resolve));
  const off = set(false);
  const on = set(true);
  await settle();
  state.storageGate = undefined;
  release();
  assert.deepEqual(await off, { enabled: false });
  assert.deepEqual(await on, { enabled: true });
  assert.deepEqual(await status(), { enabled: true });
  assert.equal(state.store.has(enabledKey), false);
});

test("a restore whose journal update fails is retried until the journal is clear", async () => {
  const { report, state, advance, status } = fixture();
  await report(["chat_a_one"]);
  state.journalDown = true;
  assert.deepEqual(await report([]), { enabled: true, issue: "restore" });
  assert.deepEqual(state.muted, new Set());
  state.journalDown = false;
  await advance(2500);
  assert.equal(state.journal, undefined);
  assert.deepEqual(await status(), { enabled: true });
});

test("when reports overlap an Orca change, the newest view wins", async () => {
  const { report, set, state } = fixture();
  await set(true);
  let release;
  state.gate = new Promise((resolve) => (release = resolve));
  const first = report(["chat_a_one"]);
  await settle();
  const second = report(["chat_b_one"]);
  state.gate = undefined;
  release();
  assert.deepEqual(await first, { enabled: true });
  assert.deepEqual(await second, { enabled: true });
  assert.deepEqual(state.muted, new Set([B]));
  assert.deepEqual(state.journal, [hash(B)]);
});

test("the grid names a worktree only for a chat scope it delivered to a pane", async () => {
  const sessionId = "native_chat";
  const h = createHash("sha256").update(sessionId).digest("hex");
  const leaf = [h.slice(0, 8), h.slice(8, 12), "4" + h.slice(13, 16), "a" + h.slice(17, 20), h.slice(20, 32)];
  const agent = {
    kind: "chat",
    agent: "codex",
    hostId: "local",
    orcaSessionId: "visible_chat",
    worktreeId: A,
    paneKey: "structured-agent-session-" + sessionId + ":" + leaf.join("-"),
  };
  const page = { sessionId, fence: 1, epoch: "epoch-a", items: [], actionablePromptIds: [] };
  const grid = createGrid(
    async ([verb]) => {
      if (verb === "list") return { agents: [agent], runtimeId: "runtime-a" };
      throw Error("unexpected CLI " + verb);
    },
    async (_runtime, method) => {
      if (method === "agentSession.history") return { ok: true, page };
      throw Error("unexpected " + method);
    },
  );
  assert.equal(grid.worktreeFor("visible_chat", "a".repeat(64)), undefined);
  const { scope } = await grid.read({ id: "visible_chat" });
  assert.match(scope, /^[a-f0-9]{64}$/);
  assert.equal(grid.worktreeFor("visible_chat", scope), A);
  assert.equal(grid.worktreeFor("visible_chat", "0".repeat(64)), undefined);
  assert.equal(grid.worktreeFor("other_chat", scope), undefined);
  agent.worktreeId = B;
  await grid.list({ fresh: true });
  assert.equal(grid.worktreeFor("visible_chat", scope), undefined);
});

test("the journal is a private file of hashes in Grid's own plugin data folder", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "grid-quiet-")));
  try {
    const profile = join(temp, "profile");
    await mkdir(profile, { mode: 0o700 });
    const journal = quietJournal({ profile, root: join(temp, "plugin") });
    const file = join(profile, "plugins-data", "local.workspace-grid", "grid-quiet-v1", "owned.json");
    assert.deepEqual(await journal.load(), []);
    await journal.save([hash(A)]);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), [hash(A)]);
    assert.equal((await lstat(file)).mode & 0o777, 0o600);
    assert.equal((await lstat(join(file, ".."))).mode & 0o777, 0o700);
    assert.deepEqual(await journal.load(), [hash(A)]);
    await journal.save([]);
    await assert.rejects(lstat(file), { code: "ENOENT" });
    assert.deepEqual(await journal.load(), []);
    await journal.save([]);
    await writeFile(file, "not json", { mode: 0o600 });
    await assert.rejects(journal.load());
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("the Mac's idle time comes from the HID system as seconds", async () => {
  const seconds = await systemIdle();
  assert.equal(typeof seconds, "number");
  assert.ok(Number.isFinite(seconds) && seconds >= 0, String(seconds));
});
