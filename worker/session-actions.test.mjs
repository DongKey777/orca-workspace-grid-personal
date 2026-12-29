import { assert, test } from "orca/testing";
import { createHash } from "node:crypto";
import { createSessionActions } from "./session-actions.mjs";
import { fingerprint } from "./queue-model.mjs";
import { createGrid } from "./grid.mjs";
import { identity } from "./worktree-catalog.mjs";

function fixture() {
  const id = "visible_chat";
  const target = {
    runtimeId: "runtime",
    sessionId: "native_chat",
    worktreeId: "project::/example",
    agent: "codex",
  };
  const page = { sessionId: target.sessionId, epoch: "epoch", fence: 1 };
  const calls = [];
  const state = { supported: true };
  const request = createSessionActions(
    async (host, method, fields) => {
      assert.equal(host, target.runtimeId);
      if (method === "agentSession.history") return { ok: true, page };
      calls.push([method, fields]);
      if (method === "agentSession.createSupport") return { supported: state.supported };
      if (method === "session.tabs.list") {
        assert.deepEqual(fields, { worktree: "id:" + target.worktreeId });
        if (state.failed) throw Error("not available");
        return { worktree: target.worktreeId, ...state.tabs };
      }
      if (method === "agentSession.create") {
        if (state.timeout) throw Error("timeout");
        return { ok: true, value: { sessionId: fields.envelope.sessionId } };
      }
      if (method === "agentSession.rename") return { applied: true, name: fields.name };
      throw Error("Unexpected call");
    },
    async (_id, _signal, fresh) => {
      assert.equal(fresh, true);
      return target;
    },
  );
  const run = (action, args = {}, caller = "panel") =>
    request({ id, action, ...args }, undefined, caller);
  return { run, page, calls, state, target, overlay: request.overlay };
}

test("session menu uses the bound local workspace and creates a chat without a message", async () => {
  const { run, calls } = fixture();
  const { key, token } = await run("info");
  assert.equal(
    key,
    createHash("sha256")
      .update(JSON.stringify(["runtime", "native_chat", "epoch", 1]))
      .digest("hex"),
  );
  const { created } = await run("create", { token });
  const fields = { worktree: "id:project::/example", agent: "codex" };
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ["agentSession.createSupport", fields]);
  const [method, { envelope, ...actual }] = calls[1];
  assert.equal(method, "agentSession.create");
  assert.deepEqual(actual, fields);
  assert.equal(envelope.sessionId, created);
  assert.equal(envelope.expectedRuntimeFence, null);
  assert.equal(envelope.payloadFingerprint, fingerprint(method, created, fields));
});

test("rename validates the same menu, panel, worktree and chat before dispatch", async () => {
  const { run, calls, page, target } = fixture();
  const { token } = await run("info");
  for (const name of ["", "\n", "a\nb", " trailing ", "x".repeat(129)])
    await assert.rejects(run("rename", { token, name }));
  for (const extra of [
    { id: "other_chat" },
    { sessionId: "forged_session" },
    { worktree: "active" },
    { operation: "bad" },
  ])
    await assert.rejects(run("rename", { token, name: "새 제목", ...extra }));
  await assert.rejects(run("rename", { token, name: "새 제목" }, "other-panel"));
  page.epoch = "other";
  await assert.rejects(run("rename", { token, name: "새 제목" }));
  const next = await run("info");
  target.worktreeId = "different";
  await assert.rejects(run("create", { token: next.token }));
  assert.equal(calls.length, 0);
  const latest = await run("info");
  await run("rename", { token: latest.token, name: "새 제목" });
  assert.deepEqual(calls, [["agentSession.rename", { sessionId: "native_chat", name: "새 제목" }]]);
});

test("a reused row cannot issue or use a menu grant for a different owner", async () => {
  const { run, calls, target } = fixture();
  const ownerToken = "9bc05005-931d-44e3-97fd-229951a0e2b2";
  const replaced = "ab3da6ad-bbeb-4d4b-a7bc-e8af2b84c4aa";
  target.ownerToken = ownerToken;
  await assert.rejects(run("info"), { code: "conflict" });
  await assert.rejects(run("info", { ownerToken: replaced }), { code: "conflict" });
  const { token } = await run("info", { ownerToken });
  target.ownerToken = replaced;
  await assert.rejects(run("rename", { token, name: "old menu" }), { code: "conflict" });
  assert.deepEqual(calls, []);
  const current = await run("info", { ownerToken: replaced });
  await run("rename", { token: current.token, name: "current menu" });
  assert.deepEqual(calls, [["agentSession.rename", { sessionId: "native_chat", name: "current menu" }]]);
});

test("menu grants cannot expire during a delayed refresh and still mutate a session", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { run, target, calls } = fixture();
  target.whenCurrent = (_signal, dispatch) => {
    t.mock.timers.tick(5 * 60_000 + 1);
    return dispatch();
  };
  for (const action of ["rename", "create"]) {
    const { token } = await run("info");
    const params = action === "rename" ? { token, name: "new title" } : { token };
    await assert.rejects(run(action, params), { code: "conflict" });
  }
  assert.deepEqual(calls.map(([method]) => method), ["agentSession.createSupport"]);
});

test("an unsupported or uncertain launch cannot fall back or replay", async () => {
  const { run, state, calls } = fixture();
  state.supported = false;
  await assert.rejects(run("create", { token: (await run("info")).token }));
  state.supported = true;
  state.timeout = true;
  const { token } = await run("info");
  await assert.rejects(run("create", { token }));
  await assert.rejects(run("create", { token }));
  assert.equal(calls.filter(([m]) => m === "agentSession.create").length, 1);
});

test("a confirmed empty tab stays selectable until agent list publishes it", async () => {
  const { run, state, overlay, calls, target } = fixture();
  const source = {
    worktreeId: target.worktreeId,
    hostId: "local",
    workspace: "main",
    repo: "project",
    orcaSessionId: "visible_chat",
    kind: "chat",
  };
  const data = { runtimeId: target.runtimeId, agents: [source] };
  const { created } = await run("create", { token: (await run("info")).token });
  const tab = {
    type: "agent-session",
    sessionId: created,
    agent: "codex",
    title: "Codex Chat",
    id: "agent-session:" + created,
  };
  state.tabs = { tabs: [tab, { ...tab, sessionId: "unrelated" }] };
  const augmented = await overlay(data);
  assert.equal(augmented.agents.length, 2);
  const empty = augmented.agents[1];
  assert.equal(empty.orcaSessionId, created);
  assert.equal(empty.worktreeId, target.worktreeId);
  assert.equal(empty.workspace, "main");
  assert.equal(empty.repo, "project");
  const digest = createHash("sha256").update(created).digest("hex");
  assert.equal(
    empty.paneKey,
    "structured-agent-session-" +
      created +
      ":" +
      digest.slice(0, 8) +
      "-" +
      digest.slice(8, 12) +
      "-4" +
      digest.slice(13, 16) +
      "-a" +
      digest.slice(17, 20) +
      "-" +
      digest.slice(20, 32),
  );
  assert.equal(data.agents.length, 1);
  tab.title = "renamed";
  assert.equal((await overlay(data)).agents[1].title, "renamed");
  const count = calls.length;
  const listed = { ...data, agents: [source, { ...empty, state: "working" }] };
  assert.equal(await overlay(listed), listed);
  assert.equal(await overlay(data), data);
  assert.equal(calls.length, count);
});

test("a closed, ambiguous or foreign chat is never synthesized", async () => {
  for (const mode of [
    "foreign-runtime",
    "other-workspace",
    "wrong-agent",
    "duplicate",
    "closed",
    "unavailable",
    "lineage",
  ]) {
    const { run, state, overlay, target } = fixture();
    const { created } = await run("create", { token: (await run("info")).token });
    const tab = { type: "agent-session", sessionId: created, agent: target.agent, title: "Empty" };
    state.tabs = { tabs: [tab] };
    const data = { runtimeId: target.runtimeId, agents: [] };
    const first = (await overlay(data)).agents[0];
    assert.equal(first.orcaSessionId, created);
    if (mode === "foreign-runtime") data.runtimeId = "other";
    if (mode === "other-workspace") state.tabs.worktree = "another";
    if (mode === "wrong-agent") tab.agent = "claude";
    if (mode === "duplicate") state.tabs.tabs.push(tab);
    if (mode === "closed") state.tabs.tabs = [];
    if (mode === "unavailable") state.failed = true;
    if (mode === "lineage") data.agents.push({ ...first, orcaSessionId: "old_alias" });
    const next = await overlay(data);
    if (mode === "unavailable") assert.deepEqual(next, { ...data, truncated: true });
    else assert.equal(next, data);
    if (mode === "closed") {
      state.tabs.tabs = [tab];
      assert.equal(await overlay(data), data);
    }
  }
});

test("reconcile all new chats in a workspace with a single tab read", async () => {
  const { run, state, overlay, target, calls } = fixture();
  const tabs = [];
  for (let i = 0; i < 3; i++) {
    const { created } = await run("create", { token: (await run("info")).token });
    tabs.push({
      type: "agent-session",
      sessionId: created,
      agent: target.agent,
      title: "New " + i,
    });
  }
  state.tabs = { tabs };
  const data = await overlay({ runtimeId: target.runtimeId, agents: [] });
  assert.equal(data.agents.length, 3);
  assert.equal(calls.filter(([method]) => method === "session.tabs.list").length, 1);
});

test("concurrent tab reads preserve creation order when workspace responses arrive out of order", async () => {
  const runtimeId = "runtime";
  const tabs = new Map();
  const replies = [];
  const api = createSessionActions(async (_, method, { worktree, agent, envelope }) => {
    if (method === "agentSession.create") {
      const { sessionId } = envelope;
      tabs.set(worktree, { type: "agent-session", sessionId, agent });
      return { ok: true, value: { sessionId } };
    }
    const result = { worktree: worktree.slice(3), tabs: [tabs.get(worktree)] };
    return new Promise((resolve) => {
      replies.push(() => resolve(result));
      if (replies.length === 3) for (const finish of replies.reverse()) setImmediate(finish);
    });
  });
  const ids = [];
  const agents = [];
  for (const worktreeId of ["a", "b", "c"]) {
    const { created } = await api.createChat({ runtimeId, worktreeId }, "codex");
    ids.push(created);
    agents.push({ hostId: "local", worktreeId, workspace: "Group " + worktreeId });
  }
  const data = await api.overlay({ runtimeId, agents });
  const extra = data.agents.slice(agents.length);
  assert.deepEqual(extra.map((a) => a.orcaSessionId), ids);
  assert.deepEqual(extra.map((a) => a.workspace), ["Group a", "Group b", "Group c"]);
});

function emptyWorkspace(worktreeId, state = {}) {
  const target = {
    runtimeId: "runtime",
    worktreeId,
    worktreeInstanceId: "private-instance",
    identityKey: state.identityKey,
    repoId: "repo",
    repo: "Store",
    workspace: "search",
  };
  const settings = { defaultTuiAgent: "codex", disabledTuiAgents: ["pi"] };
  const installed = ["codex", "claude", "pi", "gemini", "unknown"];
  const supported = new Set(["codex", "claude"]);
  const agents = [];
  const tabs = state.tabs ?? [];
  const creates = [];
  const grid = createGrid(
    async (args) => {
      assert.deepEqual(args, ["list"]);
      return { runtimeId: target.runtimeId, agents };
    },
    async (runtimeId, method, params) => {
      assert.equal(runtimeId, target.runtimeId);
      if (method === "preflight.installedAgents") {
        assert.deepEqual(params, { worktreeId, worktreeHostId: "local" });
        return { agents: installed, settings };
      }
      const selector = target.identityKey ? "identity:" + target.identityKey : "id:" + worktreeId;
      assert.equal(params.worktree, selector);
      if (method === "agentSession.createSupport")
        return { supported: supported.has(params.agent), seedOptions: { model: "private" } };
      if (method === "session.tabs.list") {
        state.tabReads = (state.tabReads ?? 0) + 1;
        if (state.tabError) throw Object.assign(Error(state.tabError), { code: state.tabError });
        return {
          worktree: state.returnedWorkspace ?? worktreeId,
          tabs: state.malformed ? undefined : tabs,
          agentSessionsUnverifiable: state.unverified,
        };
      }
      if (method !== "agentSession.create") throw Error("Unexpected call " + method);
      creates.push(params);
      const { sessionId } = params.envelope;
      tabs.push({ type: "agent-session", sessionId, agent: params.agent });
      if (state.replyLost) throw Object.assign(new Error("timeout"), { code: "timeout" });
      return { ok: true, value: { sessionId } };
    },
    undefined,
    undefined,
    undefined,
    state.storage,
    undefined,
    undefined,
    state.load,
  );
  return { grid, target, agents, installed, settings, supported, creates };
}

test("a workspace can open its first chat and list it before the first turn", async () => {
  for (const worktreeId of ["repo::/example/tree", "folder:group"]) {
    const { grid, target, agents, creates } = emptyWorkspace(worktreeId);
    assert.deepEqual((await grid.list()).sessions, []);
    assert.deepEqual(await grid.creationAgents(target), [
      { id: "codex", name: "Codex", default: true },
      { id: "claude", name: "Claude", default: false },
    ]);
    const { created } = await grid.createChat(target, "claude");
    assert.equal(creates.length, 1);
    const [{ envelope, ...fields }] = creates;
    assert.deepEqual(fields, { worktree: "id:" + worktreeId, agent: "claude" });
    assert.equal(envelope.sessionId, created);
    assert.equal(envelope.payloadFingerprint, fingerprint("agentSession.create", created, fields));
    const listed = await grid.list();
    assert.equal(listed.sessions.length, 1);
    const [row] = listed.sessions;
    assert.equal(row.id, created);
    assert.equal(row.agent, "claude");
    assert.equal(row.project, "Store");
    assert.equal(row.projectId, identity("local", target.repoId));
    assert.equal(row.workspace, "search");
    assert.equal(row.workspaceId, identity("local", worktreeId));
    assert.ok(!JSON.stringify(listed).includes(worktreeId));
    agents.push({ kind: "terminal", worktreeId, hostId: "local" });
    assert.deepEqual((await grid.list({ fresh: true })).sessions, [row]);
  }
});

test("an incomplete tab check drops authority but leaves a new chat eligible for a brief recheck", async () => {
  for (const cause of ["timeout", "unavailable", "malformed", "unverified"]) {
    const state = { tabs: [] };
    const { grid, target } = emptyWorkspace("folder:group", state);
    const { created } = await grid.createChat(target, "codex");
    const first = await grid.list();
    assert.equal(first.sessions[0].id, created);
    assert.ok(!first.partial);
    const tab = state.tabs[0];
    if (cause === "unverified") {
      state.tabs.length = 0;
      state.unverified = true;
    } else if (cause === "malformed") state.malformed = true;
    else state.tabError = cause;
    const missing = await grid.list({ fresh: true });
    assert.deepEqual(missing, { sessions: [], partial: true }, cause);
    assert.equal(state.tabReads, 2);
    await assert.rejects(grid.read({ id: created }), { code: "not_permitted" });
    if (cause === "unverified") state.tabs.push(tab);
    state.tabError = undefined;
    state.malformed = false;
    const recovered = await grid.list({ fresh: true });
    assert.ok(!recovered.partial);
    assert.equal(recovered.sessions[0].id, created);
    assert.notEqual(recovered.sessions[0].ownerToken, first.sessions[0].ownerToken);
    state.unverified = false;
    state.tabs.length = 0;
    assert.deepEqual(await grid.list({ fresh: true }), { sessions: [] });
    const reads = state.tabReads;
    state.tabs.push(tab);
    assert.deepEqual(await grid.list({ fresh: true }), { sessions: [] });
    assert.equal(state.tabReads, reads, "a confirmed close retires the tab lookup");
  }
});

test("a failed workspace lookup keeps verified peers and does not mask an explicit denial", async () => {
  const runtimeId = "runtime";
  const tabs = new Map();
  let error;
  const api = createSessionActions(async (_, method, { worktree, agent, envelope }) => {
    if (method === "agentSession.create") {
      const { sessionId } = envelope;
      tabs.set(worktree, { type: "agent-session", sessionId, agent });
      return { ok: true, value: { sessionId } };
    }
    assert.equal(method, "session.tabs.list");
    if (error && worktree === "id:b") throw Object.assign(Error(error), { code: error });
    return { worktree: worktree.slice(3), tabs: [tabs.get(worktree)] };
  });
  const first = await api.createChat({ runtimeId, worktreeId: "a" }, "codex");
  await api.createChat({ runtimeId, worktreeId: "b" }, "codex");
  const data = { runtimeId, agents: [{ orcaSessionId: "listed_chat" }] };
  assert.equal((await api.overlay(data)).agents.length, 3);
  for (error of ["timeout", "not_permitted", "conflict"]) {
    const result = await api.overlay(data);
    assert.equal(!!result.truncated, error === "timeout");
    assert.deepEqual(result.agents.map((a) => a.orcaSessionId), ["listed_chat", first.created]);
  }
  assert.equal(data.agents.length, 1);
  assert.ok(!data.truncated);
});

test("chat creation rechecks installed, enabled and supported agents before dispatch", async () => {
  const { grid, target, installed, settings, supported, creates } = emptyWorkspace("folder:group");
  await grid.creationAgents(target);
  settings.disabledTuiAgents.push("codex");
  installed.splice(installed.indexOf("claude"), 1);
  supported.add("unknown");
  for (const agent of ["codex", "claude", "unknown", "gemini", "", undefined]) {
    await assert.rejects(grid.createChat(target, agent), { code: "not_permitted" });
  }
  assert.deepEqual(await grid.creationAgents(target), []);
  assert.deepEqual(creates, []);
});

test("an accepted create with a lost reply is matched by workspace, agent and UUID only", async () => {
  const id = "repo::/private/tree";
  const state = { identityKey: "wt2:local:instance", replyLost: true, tabs: [] };
  const { grid, target, creates } = emptyWorkspace(id, state);
  await grid.creationAgents(target);
  const { created } = await grid.createChat(target, "codex");
  assert.equal(creates.length, 1);
  const [{ envelope, ...fields }] = creates;
  assert.deepEqual(fields, { worktree: "identity:" + state.identityKey, agent: "codex" });
  assert.equal(envelope.payloadFingerprint, fingerprint("agentSession.create", created, fields));
  assert.equal((await grid.list()).sessions[0].id, created);
  state.returnedWorkspace = "repo::/different";
  await assert.rejects(grid.createChat(target, "codex"), { code: "timeout" });
  assert.equal(creates.length, 2);
  assert.deepEqual((await grid.list({ fresh: true })).sessions, []);
  state.returnedWorkspace = id;
  assert.equal((await grid.list({ fresh: true })).sessions.length, 2);
  await assert.rejects(grid.createChat(target, "codex", undefined, () => {
    throw Object.assign(new Error("changed"), { code: "conflict" });
  }), { code: "conflict" });
  assert.equal(creates.length, 2);
});

test("an inventory outage cannot overwrite the saved empty chats before a successful retry", async () => {
  const id = "repo::/example";
  const data = new Map();
  let attempts = 0;
  const state = {
    storage: {
      get: async (key) => data.get(key),
      set: async (key, value) => data.set(key, value),
    },
    tabs: [],
    async load() {
      if (++attempts === 1) throw Error("busy");
      return [target];
    },
  };
  const { grid, target } = emptyWorkspace(id, state);
  const first = await grid.createChat(target, "claude");
  const saved = data.get("grid.emptyChats.v1");
  const restarted = emptyWorkspace(id, state).grid;
  assert.deepEqual((await restarted.list()).sessions, []);
  assert.deepEqual(data.get("grid.emptyChats.v1"), saved);
  const recovered = await restarted.list({ fresh: true });
  assert.deepEqual(recovered.sessions.map((s) => s.id), [first.created]);
  assert.equal(attempts, 2);
  const next = emptyWorkspace(id, state).grid;
  attempts = 0;
  const second = await next.createChat(target, "codex");
  assert.deepEqual(data.get("grid.emptyChats.v1"), saved);
  const rows = (await next.list({ fresh: true })).sessions.map((s) => s.id);
  assert.deepEqual(rows.sort(), [first.created, second.created].sort());
  assert.equal(data.get("grid.emptyChats.v1").length, 2);
});

test("an unresponsive inventory does not stall later polls or retry in a loop", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let attempts = 0;
  let reject;
  const load = () => {
    if (++attempts === 1) return new Promise((_, fail) => { reject = fail; });
    throw Error("still offline");
  };
  const storage = {
    get: async () => [["a".repeat(64), "b".repeat(64), 1]],
    set: () => assert.fail("cannot replace an unread inventory"),
  };
  const reader = createSessionActions(undefined, undefined, storage, load);
  const data = { runtimeId: "runtime", agents: [{ orcaSessionId: "unchanged" }] };
  const first = reader.overlay(data);
  await new Promise(setImmediate);
  t.mock.timers.tick(250);
  assert.equal(await first, data);
  assert.equal(await reader.overlay(data), data);
  assert.equal(attempts, 1);
  reject(Error("timeout"));
  await new Promise(setImmediate);
  await reader.overlay(data);
  await reader.overlay(data);
  assert.equal(attempts, 2);
  t.mock.timers.tick(15_000);
  await reader.overlay(data);
  assert.equal(attempts, 3);
});

test("a worker restart rebinds only empty Grid chats in a verified workspace", async () => {
  const id = "repo::/private/path";
  const values = new Map();
  let loads = 0;
  const state = {
    tabs: [],
    storage: {
      get: async (key) => values.get(key),
      set: async (key, value) => values.set(key, value),
    },
    async load(runtimeId) {
      assert.equal(runtimeId, "runtime");
      loads++;
      return [{ ...target, workspace: "renamed" }];
    },
  };
  const { grid, target } = emptyWorkspace(id, state);
  await grid.list();
  assert.equal(loads, 0);
  const { created } = await grid.createChat(target, "codex");
  assert.doesNotMatch(JSON.stringify([...values]), /Store|search|private|codex|runtime/);
  assert.ok(!JSON.stringify([...values]).includes(created));
  const snapshot = [...values];
  state.tabs.push({ type: "agent-session", sessionId: "other_session", agent: "codex" });
  const restored = emptyWorkspace(id, state).grid;
  const { sessions } = await restored.list();
  assert.deepEqual(sessions.map((s) => s.id), [created]);
  assert.equal(sessions[0].workspace, "renamed");
  assert.equal(state.tabReads, 1);
  await restored.list({ fresh: true });
  assert.equal(loads, 1);
  state.tabs.shift();
  assert.deepEqual((await restored.list({ fresh: true })).sessions, []);
  await emptyWorkspace(id, state).grid.list();
  assert.equal(loads, 1);
  for (const changes of [
    { worktreeInstanceId: "replacement" },
    { worktreeId: "repo::/private/other" },
    { runtimeId: "foreign" },
  ]) {
    const bad = emptyWorkspace(id, {
      storage: { get: async (key) => new Map(snapshot).get(key), set() {} },
      load: async () => [{ ...target, ...changes }],
      tabs: [{ type: "agent-session", sessionId: created, agent: "codex" }],
    }).grid;
    assert.deepEqual((await bad.list()).sessions, []);
  }
});

test("empty chat recovery bounds storage and concurrent tab reads and retires listed chats", async () => {
  const runtimeId = "runtime";
  const targets = Array.from({ length: 65 }, (_, i) => ({
    runtimeId,
    worktreeId: "folder:" + i,
  }));
  const tabs = new Map();
  const values = new Map();
  const storage = {
    get: async (key) => values.get(key),
    set: async (key, value) => values.set(key, value),
  };
  let reads = 0, active = 0, peak = 0;
  const native = async (host, method, { worktree, agent, envelope }) => {
    assert.equal(host, runtimeId);
    if (method === "agentSession.create") {
      const { sessionId } = envelope;
      tabs.set(worktree, { type: "agent-session", sessionId, agent });
      return { ok: true, value: { sessionId } };
    }
    assert.equal(method, "session.tabs.list");
    reads++;
    peak = Math.max(peak, ++active);
    await new Promise(setImmediate);
    active--;
    return { worktree: worktree.slice(3), tabs: [tabs.get(worktree)] };
  };
  const start = () => createSessionActions(native, undefined, storage, async () => targets);
  const first = start();
  for (const target of targets) await first.createChat(target, "codex");
  assert.equal([...values.values()][0].length, 64);
  const next = start();
  const data = await next.overlay({ runtimeId, agents: [] });
  assert.equal(data.agents.length, 64);
  assert.ok(!data.agents.some((row) => row.worktreeId === targets[0].worktreeId));
  assert.ok(peak <= 3);
  assert.equal(reads, 64);
  assert.equal(await next.overlay(data), data);
  assert.deepEqual((await start().overlay({ runtimeId, agents: [] })).agents, []);
  assert.equal(reads, 64);
});
