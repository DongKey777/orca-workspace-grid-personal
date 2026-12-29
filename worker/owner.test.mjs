import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createGrid } from "./grid.mjs";

const id = "visible_chat";
const panel = "panel";
function fixture() {
  const sessionId = "native_chat";
  const h = createHash("sha256").update(sessionId).digest("hex");
  const leaf = [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
  const row = {
    agent: "codex",
    kind: "chat",
    hostId: "local",
    worktreeId: "one",
    orcaSessionId: id,
    paneKey: "structured-agent-session-" + sessionId + ":" + leaf,
  };
  const page = {
    sessionId,
    epoch: "a",
    fence: 4,
    items: [],
    working: false,
    queuedMessages: [],
    actionablePromptIds: [],
  };
  const writes = [];
  const state = { agents: [row] };
  const grid = createGrid(
    async ([method]) => {
      assert.equal(method, "list");
      await state.delay;
      return { runtimeId: "runtime", agents: state.agents };
    },
    async (_, method, input) => {
      if (method === "agentSession.history") {
        await state.beforeHistory?.();
        return { ok: true, page };
      }
      if (method === "agentSession.options") return { conversationCommands: ["clear"] };
      if (method === "agentSessionAttachment.uploadStart") return { uploadId: randomUUID() };
      if (method === "agentSessionAttachment.uploadCommit")
        return {
          path: "/tmp/agent-session-attachments/" + input.uploadId + "/file.txt",
          name: "file.txt",
          byteLength: 0,
        };
      writes.push(method);
      if (method === "agentSession.send")
        return {
          ok: true,
          value: { clientMessageId: "a", submission: { dispatchState: "pending" } },
        };
      if (method === "agentSession.conversationCommand")
        return { ok: true, value: { command: input.command, state: "completed" } };
      throw Error("Unexpected mutation");
    },
  );
  const read = (caller = panel) => grid.read({ id }, undefined, caller);
  const send = (key, attachments = [], caller = panel) =>
    grid.sendFiles({ id, key, nonce: randomUUID(), text: "draft", attachments }, undefined, caller);
  const clear = (key) =>
    grid.slash(
      { id, key, nonce: randomUUID(), command: "clear", confirmed: true, argument: "" },
      undefined,
      panel,
    );
  const refresh = () => grid.list({ fresh: true });
  async function replace(change) {
    if (change === "gap") {
      state.agents = [];
      await refresh();
      state.agents = [row];
    }
    if (change === "worktree") row.worktreeId = "two";
    if (change === "agent") row.agent = "claude";
    await refresh();
  }
  return { grid, writes, state, page, read, send, clear, refresh, replace };
}

test("an unchanged epoch and fence cannot authorize a previous owner, even across a worker restart", async () => {
  for (const change of ["agent", "worktree", "gap", "restart"]) {
    let f = fixture();
    const first = await f.read();
    if (change === "restart") f = fixture();
    else await f.replace(change);
    const fresh = await f.read("new panel");
    await assert.rejects(f.send(first.queue.key), { code: "conflict" });
    await assert.rejects(f.clear(first.queue.key), { code: "conflict" });
    assert.deepEqual(f.writes, []);
    if (change !== "worktree") assert.equal(fresh.draftKey, first.draftKey);
    await f.send(fresh.queue.key, [], "new panel");
    await f.clear(fresh.queue.key);
    assert.deepEqual(f.writes, ["agentSession.send", "agentSession.conversationCommand"]);
  }
});

test("a replaced owner cannot pass a pending history read", async () => {
  for (const action of ["send", "clear"]) {
    for (const change of ["agent", "gap"]) {
      const f = fixture();
      const { queue } = await f.read();
      f.state.beforeHistory = () => f.replace(change);
      await assert.rejects(f[action](queue.key), { code: "conflict" });
      assert.deepEqual(f.writes, []);
    }
  }
});

test("sends and commands await a concurrent inventory and recheck the destination before dispatch", async () => {
  for (const action of ["send", "clear"]) {
    for (const change of ["same", "agent", "closed", "failed"]) {
      const f = fixture();
      const { queue } = await f.read();
      const release = Promise.withResolvers();
      const started = Promise.withResolvers();
      let refresh;
      f.state.beforeHistory = () => {
        f.state.delay = release.promise;
        refresh = f.refresh();
        started.resolve();
      };
      const pending = f[action](queue.key);
      await started.promise;
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(f.writes, []);
      if (change === "agent") f.state.agents[0].agent = "claude";
      if (change === "closed") f.state.agents = [];
      if (change === "failed") {
        release.reject(Error("offline"));
        await assert.rejects(refresh, /offline/);
        await assert.rejects(pending, /offline/);
      } else {
        release.resolve();
        await refresh;
        if (change === "same") assert.equal((await pending).accepted, true);
        else
          await assert.rejects(pending, {
            code: change === "agent" ? "conflict" : "not_permitted",
          });
      }
      assert.equal(f.writes.length, change === "same" ? 1 : 0);
    }
  }
});

test("an expired inventory forces a fresh owner check before slow native actions", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  for (const replace of [false, true]) {
    const f = fixture();
    const { queue } = await f.read();
    f.state.beforeHistory = () => {
      t.mock.timers.tick(7000);
      if (replace) f.state.agents[0].agent = "claude";
    };
    if (replace) await assert.rejects(f.send(queue.key), { code: "conflict" });
    else assert.equal((await f.send(queue.key)).accepted, true);
    assert.equal(f.writes.length, replace ? 0 : 1);
  }
});

test("a fresh send cannot attach a file committed for a retired chat", async () => {
  for (const change of ["agent", "worktree", "gap"]) {
    const f = fixture();
    const upload = (params) => f.grid.upload({ id, ...params }, undefined, panel);
    const { token } = await upload({ action: "start", name: "file.txt", size: 0 });
    await upload({ action: "commit", token });
    await f.replace(change);
    const { queue } = await f.read();
    await assert.rejects(f.send(queue.key, [token]), { code: "not_permitted" });
    assert.deepEqual(f.writes, []);
  }
});

test("a reappearing question keeps its draft but invalidates the previous answer key", async () => {
  const f = fixture();
  f.page.items = [
    {
      itemId: "q",
      revision: 1,
      body: {
        kind: "question",
        question: "Continue?",
        options: [{ id: "yes", label: "Yes" }],
        resolution: { state: "pending" },
      },
    },
  ];
  f.page.actionablePromptIds = ["q"];
  const { question } = await f.read();
  await f.replace("gap");
  const { question: fresh } = await f.read();
  assert.equal(question.draftKey, fresh.draftKey);
  const answer = (key) =>
    f.grid.answer(
      { id, key, action: "answer", answers: [{ selected: [0] }], nonce: randomUUID() },
      undefined,
      panel,
    );
  await assert.rejects(answer(question.key), { code: "conflict" });
  f.state.beforeHistory = () => f.replace("agent");
  await assert.rejects(answer(fresh.key), { code: "conflict" });
  assert.deepEqual(f.writes, []);
});

test("CLI send requires a matching read by this panel even after the visible tab is reused", async () => {
  const agent = { kind: "chat", orcaSessionId: id, agent: "codex", paneKey: "old" };
  let sent = 0;
  const g = createGrid(async ([method]) => {
    if (method === "list") return { agents: [agent], runtimeId: "host" };
    if (method === "read") return { kind: "chat", orcaSessionId: id, entries: [] };
    assert.equal(method, "send");
    sent++;
    return { status: "accepted", receipt: { kind: "chat", orcaSessionId: id } };
  });
  const send = (ownerToken, caller = panel) =>
    g.send({ id, ownerToken, nonce: randomUUID(), text: "x" }, undefined, caller);
  const read = () => g.read({ id }, undefined, panel);
  const prior = await read();
  await assert.rejects(g.send({ id, nonce: randomUUID(), text: "missing grant" }), {
    code: "conflict",
  });
  await assert.rejects(send(undefined), { code: "conflict" });
  await assert.rejects(send(prior.ownerToken, "other"), { code: "conflict" });
  agent.paneKey = "new";
  await assert.rejects(send(prior.ownerToken), { code: "conflict" });
  const fresh = await read();
  await assert.rejects(send(prior.ownerToken), { code: "conflict" });
  assert.equal(sent, 0);
  await send(fresh.ownerToken);
  assert.equal(sent, 1);
});

test("eight queued CLI sends yield to a refresh and forward only still-current owners", {
  timeout: 5000,
}, async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  for (const expired of [false, true])
    for (const replace of [false, true]) {
      const agents = Array.from({ length: 8 }, (_, i) => ({
        kind: "chat",
        orcaSessionId: "cli_chat_" + i,
        agent: "codex",
        paneKey: "pane_" + i,
      }));
      const occupied = Promise.withResolvers();
      const release = Promise.withResolvers();
      const sent = [];
      let lists = 0;
      const grid = createGrid(async ([method, address]) => {
        if (method === "list") {
          lists++;
          return { agents, runtimeId: "host" };
        }
        const id = address.split(":")[1];
        if (method === "read") return { kind: "chat", orcaSessionId: id, entries: [] };
        assert.equal(method, "send");
        sent.push(id);
        if (sent.length === 3) occupied.resolve();
        await release.promise;
        return { status: "accepted", receipt: { kind: "chat", orcaSessionId: id } };
      });
      const requests = await Promise.all(
        agents.map(async ({ orcaSessionId: id }) => ({
          id,
          text: "sample",
          nonce: randomUUID(),
          ownerToken: (await grid.read({ id }, undefined, panel)).ownerToken,
        })),
      );
      const replies = Promise.allSettled(requests.map((r) => grid.send(r, undefined, panel)));
      await occupied.promise;
      const stale = agents.find((a) => !sent.includes(a.orcaSessionId));
      if (replace) stale.paneKey = "other";
      if (expired) t.mock.timers.tick(7000);
      const refresh = expired ? undefined : grid.list({ fresh: true });
      release.resolve();
      await refresh;
      const results = await replies;
      for (const [i, result] of results.entries()) {
        if (replace && requests[i].id === stale.orcaSessionId)
          assert.equal(result.reason.code, "conflict");
        else assert.equal(result.value.accepted, true);
      }
      assert.equal(lists, 3);
      assert.equal(sent.length, replace ? 7 : 8);
      assert.equal(new Set(sent).size, sent.length);
      assert.equal(sent.includes(stale.orcaSessionId), !replace);
    }
});
