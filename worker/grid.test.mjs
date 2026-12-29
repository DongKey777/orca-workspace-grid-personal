// node --test worker/grid.test.mjs uses an in-memory fake, never a real Orca profile.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createGrid, failure } from "./grid.mjs";

const a = "session_A",
  b = "session_B",
  term = "session_T";
const row = (id, updatedAt) => ({
  kind: "chat",
  orcaSessionId: id,
  title: "Same title",
  agent: "codex",
  workspace: "main",
  updatedAt,
  state: "working",
  lastAssistantMessage: "private",
  worktreeId: "/secret/path",
});
const list = () => ({
  agents: [row(a, 30), row(b, 40), row(a, 1), { ...row(term, 50), kind: "terminal" }],
});
const accepted = (id) => ({
  status: "accepted",
  receipt: { kind: "chat", orcaSessionId: id, requestId: "request-id" },
});
const message = () => ({ id: a, text: "--now=1\n$(echo ignored) 오르카", nonce: randomUUID() });

const panel = "grid-test";
const history = (id) => ({ kind: "chat", orcaSessionId: id, entries: [] });

async function prepared(grid) {
  const { ownerToken } = await grid.read({ id: a }, undefined, panel);
  return { ...message(), ownerToken };
}

test("only addressable chats, newest first, deduplicated and no extra CLI fields", async () => {
  const g = createGrid(list);
  const { sessions } = await g.list({});
  assert.deepEqual(
    sessions.map((s) => [s.id, s.updatedAt]),
    [
      [b, 40],
      [a, 30],
    ],
  );
  assert.doesNotMatch(JSON.stringify(sessions), /private|secret/);
});
test("sidebar positions follow each worktree's eligible chats without changing recent order", async () => {
  const g = createGrid(() => ({
    agents: [
      row(term, 91),
      { ...row(term, 90), kind: "terminal" },
      { ...row(b, 1), worktreeId: "old" },
      { ...row(a, 30), paneKey: "private-pane" },
      { ...row("session_C", 50), hostId: "other" },
      row(b, 40),
      row(a, 1),
    ],
  }));
  const { sessions } = await g.list();
  assert.deepEqual(
    sessions.map((s) => [s.id, s.updatedAt, s.sidebarOrder]),
    [
      ["session_C", 50, 0],
      [b, 40, 1],
      [a, 30, 0],
    ],
  );
  assert.doesNotMatch(JSON.stringify(sessions), /private|secret|paneKey|other/);
});

test("activity keeps known chats in place and new chats take their host positions", async () => {
  let agents = [row(a, 20), row(b, 10)];
  const g = createGrid(() => ({ agents }));
  await g.list();
  agents = [{ ...row(b, 50), state: "done" }, row("session_C", 60), row(a, 20)];
  const { sessions } = await g.list({ fresh: true });
  assert.deepEqual(
    sessions.map((s) => [s.id, s.updatedAt, s.sidebarOrder]),
    [
      ["session_C", 60, 1],
      [b, 50, 2],
      [a, 20, 0],
    ],
  );
});

test("a missing or rebound chat takes its host position even at the same activity time", async () => {
  const first = { ...row(a, 10), paneKey: "first" };
  const second = row(b, 20);
  for (const change of ["missing", "pane", "host", "worktree", "runtime"]) {
    let data = { agents: [first, second], runtimeId: "r1" };
    const g = createGrid(() => data);
    await g.list();
    if (change === "missing") {
      data = { ...data, agents: [second], truncated: true };
      assert.equal((await g.list({ fresh: true })).sessions.length, 1);
    }
    const move =
      change === "host" ? { hostId: "other" } : change === "worktree" ? { worktreeId: "next" } : {};
    data = {
      runtimeId: change === "runtime" ? "r2" : "r1",
      agents: [
        { ...second, ...move },
        { ...first, ...move, paneKey: change === "pane" ? "new" : first.paneKey },
      ],
    };
    const { sessions } = await g.list({ fresh: true });
    assert.deepEqual(
      sessions.map((s) => s.sidebarOrder),
      [0, 1],
      change,
    );
  }
});

function sidebarFixture() {
  const values = new Map();
  const writes = [];
  const storage = {
    async get(key) {
      return values.get(key);
    },
    async set(key, value) {
      await new Promise(setImmediate);
      values.set(key, value);
      writes.push([key, value]);
    },
  };
  const first = { ...row(a, 10), hostId: "private-host", paneKey: "first-pane" };
  const second = { ...row(b, 20), hostId: "private-host", paneKey: "second-pane" };
  const data = { runtimeId: "private-runtime", agents: [first, second] };
  const start = () => createGrid(() => data, undefined, undefined, undefined, undefined, storage);
  return { first, second, data, start, values, writes, storage };
}

test("a replacement worker keeps each sidebar order after replies reverse the host listing", async () => {
  const { first, second, data, start, writes } = sidebarFixture();
  const third = { ...first, orcaSessionId: "session_C", worktreeId: "search", paneKey: "third" };
  const fourth = { ...second, orcaSessionId: "session_D", worktreeId: "search", paneKey: "fourth" };
  data.agents.push(third, fourth);
  const grid = start();
  await Promise.all([grid.list(), grid.list({ fresh: true })]);
  data.agents = [{ ...fourth, updatedAt: 60 }, third, { ...second, updatedAt: 50 }, first];
  for (const worker of [grid, start()]) {
    const { sessions } = await worker.list({ fresh: true });
    assert.deepEqual(
      sessions.map((s) => [s.id, s.sidebarOrder]),
      [
        ["session_D", 1],
        [b, 1],
        ["session_C", 0],
        [a, 0],
      ],
    );
  }
  assert.equal(writes.length, 1);
  assert.doesNotMatch(JSON.stringify(writes), /session_|private|secret|pane|Same title|search/);
});

test("only the first turn of a restored local chat takes its new place in Orca", async () => {
  const { first, second, data, start } = sidebarFixture();
  first.hostId = second.hostId = "local";
  data.runtimeStartedAt = 100;
  const order = async (worker, agents) => {
    data.agents = agents;
    const { sessions } = await worker.list({ fresh: true });
    return sessions.sort((l, r) => l.sidebarOrder - r.sidebarOrder).map((s) => s.id);
  };
  const grid = start();
  assert.deepEqual(await order(grid, [first, second]), [a, b]);
  first.updatedAt = 101;
  assert.deepEqual(await order(grid, [second, first]), [b, a]);
  second.updatedAt = 110;
  assert.deepEqual(await order(start(), [first, second]), [a, b]);
  first.updatedAt = 120;
  assert.deepEqual(await order(start(), [second, first]), [a, b]);
});

test("a replacement worker only restores complete, continuously present chat identities", async () => {
  const changes = ["runtime", "host", "worktree", "pane", "replacement", "missing", "disjoint"];
  for (const change of changes) {
    const { first, second, data, start } = sidebarFixture();
    await start().list();
    if (change === "missing" || change === "disjoint") {
      data.agents =
        change === "missing" ? [second] : data.agents.map((s) => ({ ...s, worktreeId: "other" }));
      await start().list();
    }
    if (change === "runtime") data.runtimeId = "new-runtime";
    if (change === "pane") first.paneKey = "new-pane";
    if (change === "replacement") first.orcaSessionId = "replacement";
    data.agents = [second, first];
    for (const chat of data.agents) {
      if (change === "worktree") chat.worktreeId = "other";
      if (change === "host") chat.hostId = "other";
    }
    const { sessions } = await start().list();
    assert.deepEqual(
      sessions.map((s) => s.sidebarOrder),
      [0, 1],
      change,
    );
  }
});

test("incomplete hosts retain order only in memory, and single chats need no handoff", async () => {
  for (const field of ["runtimeId", "hostId", "worktreeId", "paneKey", "agent"]) {
    const { first, second, data, start, writes } = sidebarFixture();
    if (field === "runtimeId") delete data.runtimeId;
    else delete first[field];
    if (field === "hostId" || field === "worktreeId") delete second[field];
    const grid = start();
    await grid.list();
    data.agents.reverse();
    const fresh = await grid.list({ fresh: true });
    assert.deepEqual(
      fresh.sessions.map((s) => s.sidebarOrder),
      [1, 0],
      field,
    );
    assert.deepEqual(
      (await start().list()).sessions.map((s) => s.sidebarOrder),
      [0, 1],
      field,
    );
    assert.equal(writes.length, 0, field);
  }
  const { data, start, writes } = sidebarFixture();
  data.agents.pop();
  await start().list();
  assert.equal(writes.length, 0);
});

test("corrupt or oversized sidebar snapshots fall back to the first host listing", async () => {
  const { data, start, values } = sidebarFixture();
  await start().list();
  const [[key, ids]] = values;
  data.agents.reverse();
  const extra = Array.from({ length: 512 }, (_, i) => i.toString(16).padStart(24, "0"));
  for (const bad of [{ ids }, [...ids, null], [...ids, ids[1]], [...ids, ...extra]]) {
    values.set(key, bad);
    const { sessions } = await start().list();
    assert.deepEqual(
      sessions.map((s) => s.sidebarOrder),
      [0, 1],
    );
  }
});

test("a failed or stalled store cannot block the sidebar or lose in-memory order", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const method of ["get", "set"]) {
    const { data, start, storage } = sidebarFixture();
    storage[method] = async () => {
      if (method === "get") throw Error("offline");
      return new Promise(() => {});
    };
    const grid = start();
    const pending = grid.list();
    await new Promise(setImmediate);
    t.mock.timers.tick(500);
    const result = await Promise.race([pending, new Promise((resolve) => setImmediate(resolve))]);
    assert.equal(result?.sessions.length, 2, method);
    data.agents.reverse();
    const { sessions } = await grid.list({ fresh: true });
    assert.deepEqual(
      sessions.map((s) => s.sidebarOrder),
      [1, 0],
    );
  }
});

test("coalesces list and same-session reads, retaining chronological entries and pending flags", async () => {
  const calls = [];
  const g = createGrid((args) => {
    calls.push(args);
    return args[0] === "list"
      ? list()
      : {
          kind: "chat",
          orcaSessionId: a,
          entries: [
            { kind: "message", role: "user", text: "hello" },
            { kind: "tool", name: "tool", state: "running" },
            { kind: "approval", text: "review", pending: true },
            { kind: "question", text: "q", pending: false },
            { kind: "error", text: "cancelled", shortened: true },
          ],
        };
  });
  const [r] = await Promise.all([g.read({ id: a }), g.read({ id: a }), g.list({})]);
  assert.deepEqual(calls, [["list"], ["read", "orca_session_id:" + a, "--limit", "100"]]);
  assert.deepEqual(
    r.entries.map((e) => e.kind),
    ["message", "tool", "approval", "question", "error"],
  );
  assert.equal(r.entries[2].pending, true);
  assert.equal(r.entries[3].pending, false);
  assert.equal(r.truncated, true);
});
test("wrong-session CLI responses never reach the caller", async () => {
  let wrong = true;
  let sends = 0;
  const g = createGrid(([method]) => {
    if (method === "list") return list();
    if (method === "read") return history(wrong ? b : a);
    sends++;
    return accepted(b);
  });
  await assert.rejects(g.read({ id: a }, undefined, panel), { code: "conflict" });
  wrong = false;
  await assert.rejects(g.send(await prepared(g), undefined, panel), { code: "conflict" });
  assert.equal(sends, 1);
});
test("never sends to a terminal, a disappeared session, or a syntactically invalid target", async () => {
  let current = list();
  const g = createGrid((args) => {
    assert.equal(args[0], "list");
    return current;
  });
  await g.list();
  await assert.rejects(g.send({ ...message(), id: term }), { code: "not_permitted" });
  current = { agents: [] };
  await assert.rejects(g.send(message()), { code: "not_permitted" });
  await assert.rejects(g.send({ ...message(), id: "--text=bad" }), { code: "invalid_params" });
  await assert.rejects(g.send({ ...message(), text: "\0" }), { code: "invalid_params" });
  await assert.rejects(g.send({ ...message(), text: "🤖".repeat(9000) }), { code: "too_large" });
  await assert.rejects(g.send({ ...message(), command: "launch" }), { code: "invalid_params" });
});
test("double submit is one send, flag-like text remains one value, nonce cannot be retargeted", async () => {
  const sends = [];
  const g = createGrid((args) => {
    if (args[0] === "list") return list();
    if (args[0] === "read") return history(a);
    sends.push(args);
    return accepted(a);
  });
  const x = await prepared(g);
  const send = (input) => g.send(input, undefined, panel);
  const [r, other] = await Promise.all([send(x), send({ ...x })]);
  assert.equal(r.accepted, true);
  assert.equal(r.requestId, "request-id");
  assert.deepEqual(r, other);
  await send(x);
  await assert.rejects(g.send(x, undefined, "other"), { code: "conflict" });
  await assert.rejects(send({ ...x, id: b }), { code: "conflict" });
  await assert.rejects(send({ ...x, text: "mutated" }), { code: "conflict" });
  assert.deepEqual(sends, [["send", "orca_session_id:" + a, "--text=" + x.text]]);
});
test("no implicit retries after a send with uncertain outcome", async () => {
  let calls = 0;
  const g = createGrid((args) => {
    if (args[0] === "list") return list();
    if (args[0] === "read") return history(a);
    calls++;
    throw failure("timeout");
  });
  const x = await prepared(g);
  for (let i = 0; i < 2; i++) await assert.rejects(g.send(x, undefined, panel), { code: "timeout" });
  assert.equal(calls, 1);
});
test("cancelling while validating does not start a send", async () => {
  const abort = new AbortController();
  const g = createGrid((args) => {
    assert.equal(args[0], "list");
    abort.abort();
    return list();
  });
  await assert.rejects(g.send(message(), abort.signal), { code: "cancelled" });
});
test("large replies keep newest entries and stay within IPC limit", async () => {
  const g = createGrid((args) =>
    args[0] === "list"
      ? list()
      : {
          kind: "chat",
          orcaSessionId: a,
          entries: [
            ...Array(12).fill({ kind: "message", role: "assistant", text: "가".repeat(120000) }),
            { kind: "message", role: "user", text: "latest" },
          ],
        },
  );
  const r = await g.read({ id: a });
  assert.ok(Buffer.byteLength(JSON.stringify(r)) < 1024 ** 2);
  assert.equal(r.truncated, true);
  assert.equal(r.entries.at(-1).text, "latest");
});
test("simultaneous reads of six sessions do not launch unbounded processes", async () => {
  const ids = Array.from({ length: 6 }, (_, n) => "session_" + n);
  let peak = 0,
    active = 0;
  const g = createGrid(async (args) => {
    if (args[0] === "list") return { agents: ids.map(row) };
    active++;
    peak = Math.max(active, peak);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    return { kind: "chat", orcaSessionId: args[1].split(":")[1], entries: [] };
  });
  const pages = await Promise.all(ids.map((id) => g.read({ id })));
  assert.deepEqual(
    pages.map((x) => x.id),
    ids,
  );
  assert.ok(peak <= 3);
});

test("unchanged reads skip retransmission per caller and include every visible status in the version", async () => {
  const page = {
    kind: "chat",
    orcaSessionId: a,
    state: "working",
    entries: [
      { kind: "message", role: "system", text: "New context" },
      { kind: "approval", text: "Confirm", pending: true },
      { kind: "tool", name: "shell", state: "running" },
    ],
  };
  const g = createGrid((args) => (args[0] === "list" ? list() : page));
  const original = await g.read({ id: a });
  assert.equal(original.entries[0].role, "system");
  const [same, first] = await Promise.all([
    g.read({ id: a, ifVersion: original.version }),
    g.read({ id: a }),
  ]);
  assert.deepEqual(same, { id: a, version: original.version, unchanged: true });
  assert.deepEqual(first, original);
  let before = original.version;
  for (const change of [
    () => (page.entries[2].state = "failed"),
    () => (page.entries[1].pending = false),
    () => (page.state = "done"),
    () => (page.entries[0].text = "Context was cleared"),
    () => (page.limited = true),
  ]) {
    change();
    const next = await g.read({ id: a, ifVersion: before });
    assert.ok(next.entries);
    assert.notEqual(next.version, before);
    before = next.version;
  }
  await assert.rejects(g.read({ id: a, ifVersion: {} }), { code: "invalid_params" });
});

test("a forced inventory refresh removes closed chats from the allowed set immediately", async () => {
  let open = true;
  const g = createGrid((args) => {
    assert.equal(args[0], "list");
    return open ? list() : { agents: [] };
  });
  await g.list();
  open = false;
  assert.deepEqual(await g.list({ fresh: true }), { sessions: [] });
  await assert.rejects(g.read({ id: a }), { code: "not_permitted" });
});

test("older listings show the project without leaking worktree paths or truncating branch labels", async () => {
  const g = createGrid(() => ({
    agents: [
      {
        ...row(a, 2),
        worktreeId: "repo-id::/Users/example/orca/workspaces/samples/feature",
        workspace: "feature/foo",
      },
      {
        ...row(b, 1),
        repo: "C:\\Users\\example\\custom",
        workspace: "/Users/example/custom/checkout",
      },
    ],
  }));
  const { sessions } = await g.list();
  assert.deepEqual(
    sessions.map((s) => [s.project, s.workspace]),
    [
      ["samples", "feature/foo"],
      ["custom", "checkout"],
    ],
  );
  assert.ok(!JSON.stringify(sessions).includes("example"));
});

test("report a host queue receipt and discard its private routing details", async () => {
  const response = accepted(a);
  response.receipt.delivery = "admitted_queued";
  response.receipt.chat = { epoch: "private" };
  const g = createGrid(([method]) =>
    method === "list" ? list() : method === "read" ? history(a) : response,
  );
  assert.deepEqual(await g.send(await prepared(g), undefined, panel), {
    id: a,
    accepted: true,
    requestId: "request-id",
    delivery: "admitted_queued",
  });
});

test("completion checks accept only a receipt issued here for this exact session", async () => {
  const calls = [];
  const grid = createGrid((args) => {
    calls.push(args[0]);
    if (args[0] === "list") return list();
    if (args[0] === "read") return history(a);
    if (args[0] === "send") return accepted(a);
    return { requestId: "request-id", orcaSessionId: a, status: "done", outcome: "success" };
  });
  const input = { id: a, requestId: "request-id" };
  await assert.rejects(grid.wait(input), { code: "not_permitted" });
  await grid.send(await prepared(grid), undefined, panel);
  await assert.rejects(grid.wait({ ...input, id: b }), { code: "not_permitted" });
  assert.deepEqual(await grid.wait(input), { id: a, done: true, outcome: "success" });
  await assert.rejects(grid.wait(input), { code: "not_permitted" });
  assert.deepEqual(calls, ["list", "read", "list", "send", "wait"]);
});

test("distinguish identical workspace labels across projects without leaking routes; report an incomplete listing", async () => {
  const g = createGrid(() => ({
    truncated: true,
    agents: [
      { ...row(a, 31), repo: "app", worktreeId: "repoA::/private/checkout-a" },
      { ...row(b, 21), repo: "app", worktreeId: "repoB::/private/checkout-b" },
    ],
  }));
  const data = await g.list();
  assert.equal(data.partial, true);
  const [left, right] = data.sessions;
  assert.notEqual(left.projectId, right.projectId);
  assert.notEqual(left.disambiguator, right.disambiguator);
  assert.doesNotMatch(JSON.stringify(data), /private|repoA|checkout-/);
});
