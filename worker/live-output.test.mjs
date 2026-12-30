import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setImmediate as turn } from "node:timers/promises";
import { createGrid } from "./grid.mjs";
import { liveContext } from "./native-chat.mjs";
import { createLive } from "./stream.mjs";

const id = "visible-chat";
const panel = "editor-panel";
const sessionId = "native-chat";
const hash = (text) => createHash("sha256").update(text).digest("hex");
const bounded = (head) => ({
  head,
  byteLength: Buffer.byteLength(head),
  digest: hash(head),
  truncated: false,
});
function pane(sid) {
  const d = hash(sid);
  return (
    "structured-agent-session-" +
    sid +
    ":" +
    [
      d.slice(0, 8),
      d.slice(8, 12),
      "4" + d.slice(13, 16),
      "a" + d.slice(17, 20),
      d.slice(20, 32),
    ].join("-")
  );
}

// Exercise the actual list, native write context, per-panel grants and live
// notifications together. The host and the timers are the only fakes.
async function fixture(t, role = "tool-output") {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_700_000_000_000 });
  const tool = role === "tool-output";
  const row = (text, revision) => ({
    itemId: "task",
    revision,
    sequence: 1,
    sequenceIndex: 0,
    observedAt: 250,
    body: tool
      ? {
          kind: "tool-call",
          name: "shell",
          state: "running",
          callId: "c",
          input: { command: "printf hello", cwd: null },
          output: bounded(text),
        }
      : { kind: "message", role, blocks: [{ type: "text", text }] },
  });
  const agent = {
    kind: "chat",
    hostId: "local",
    orcaSessionId: id,
    agent: "codex",
    worktreeId: "repo::path",
    paneKey: pane(sessionId),
  };
  const page = {
    sessionId,
    epoch: "epoch",
    working: true,
    fence: 1,
    liveCursor: { epoch: "epoch", sequence: 1 },
    items: [row("start", 1)],
    actionablePromptIds: [],
    queuedMessages: [],
    submissions: [],
  };
  const host = { runtimeId: "host", agents: [agent] };
  let receive;
  const posts = [];
  const live = createLive(
    {
      panels: {
        post(name, data, route) {
          assert.equal(name, "grid.changed");
          posts.push({ data, route });
        },
      },
    },
    undefined,
    {
      postClock: Date.now,
      setPostTimer: setTimeout,
      clearPostTimer: clearTimeout,
      connect: async () => ({
        credential: "fake",
        appendRules: { textAppend: 1, toolOutputAppend: 1 },
        close() {},
        subscribe(sid, push) {
          receive = push;
          f.initial = () => push({ type: "snapshot", sessionId: sid, page: structuredClone(page) });
          if (!f.defer) f.initial();
          return () => {
            if (receive === push) receive = undefined;
          };
        },
      }),
    },
  );
  t.after(() => live.dispose());
  const f = { agent, page, host, posts, nativeCalls: 0 };
  await live.configure({ action: "connect", code: "orca://pair?code=fake" }, host.runtimeId);
  const grid = createGrid(
    ([name]) => {
      assert.equal(name, "list");
      return f.nextList?.promise ?? structuredClone(host);
    },
    async (_, name) => {
      assert.equal(name, "agentSession.history");
      ++f.nativeCalls;
      const snapshot = structuredClone(page);
      const held = f.nextRead;
      f.nextRead = undefined;
      if (held) await held.promise;
      return { ok: true, page: snapshot };
    },
    live,
  );
  let current = "start";
  const show = (ids = [id], who = panel) => live.show({ ids }, who);
  const refresh = () => grid.list({ fresh: true });
  const read = (who = panel, args) => grid.read({ id, ...args }, undefined, who);
  const append = (suffix, change) => {
    const item = row(current + suffix, tool ? page.items[0].revision + 1 : 1);
    page.items[0] = structuredClone(item);
    if (tool) item.body.output.head = "";
    else item.body.blocks[0].text = "";
    item.textAppend = { from: current.length, text: suffix };
    current += suffix;
    const event = {
      type: "batch",
      sessionId,
      batch: {
        cursor: page.liveCursor,
        items: [item],
        removedItemIds: [],
        submissions: [],
      },
    };
    change?.(item, event);
    receive(event);
  };
  const tick = (ms = 200) => t.mock.timers.tick(ms);
  const take = () => {
    tick();
    assert.equal(posts.length, 1);
    return posts.shift();
  };
  const idOnly = () => assert.deepEqual(take(), { data: { ids: [id] }, route: undefined });
  const inventory = await refresh();
  show();
  return Object.assign(f, { live, refresh, inventory, show, read, append, tick, take, idOnly });
}

test("the targeted shell suffix matches the full page, including UTF-8 and revisions", async (t) => {
  const f = await fixture(t);
  const first = await f.read();
  const same = await f.read(panel, { ifVersion: first.version });
  assert.equal(same.unchanged, true);
  f.append(" 한글");
  f.append(" 💬\n");
  const { data, route } = f.take();
  assert.deepEqual(route, { panel });
  const second = await f.read();
  assert.deepEqual(data, {
    ids: [id],
    appends: [
      {
        id,
        itemId: "task",
        role: "tool-output",
        from: first.liveRevision,
        to: second.liveRevision,
        offset: 5,
        fromRevision: 1,
        revision: 3,
        text: " 한글 💬\n",
      },
    ],
  });
  const next = {
    ...first.entries[0],
    revision: 3,
    output: first.entries[0].output + data.appends[0].text,
  };
  assert.deepEqual(second.entries, [next]);
  assert.equal(f.nativeCalls, 1);
  f.append("fin", (item) => {
    item.body.state = "completed";
  });
  f.idOnly();
});

test("a changed command, unknown metadata or truncated output requires a full projection", async (t) => {
  const f = await fixture(t);
  for (const change of [
    (item) => {
      item.body.input.command = "different";
    },
    (item) => {
      item.body.output.truncated = true;
    },
    (item) => {
      item.body.extra = true;
    },
    (_, event) => {
      event.activity = { text: "new" };
    },
  ]) {
    await f.read();
    f.append("more", change);
    f.idOnly();
  }
});

test("a /clear invalidates the old visible binding without disclosing the pane key", async (t) => {
  const f = await fixture(t);
  const before = f.inventory.sessions[0];
  assert.equal((await f.read()).ownerToken, before.ownerToken);
  assert.match(before.ownerToken, /^[a-f0-9-]{36}$/);
  f.agent.title = "renamed";
  assert.equal((await f.refresh()).sessions[0].ownerToken, before.ownerToken);
  f.agent.paneKey = pane("replaced-chat");
  const after = (await f.refresh()).sessions[0];
  assert.notEqual(after.ownerToken, before.ownerToken);
  assert.equal(after.id, before.id);
  assert(!JSON.stringify(after).includes(f.agent.paneKey));
});

for (const role of ["tool-output", "assistant"]) {
  async function repeatRead(t) {
    const f = await fixture(t, role);
    const initial = await f.read();
    f.tick(2600);
    const hold = (f.nextRead = Promise.withResolvers());
    const poll = f.read(panel, { ifVersion: initial.version });
    await turn();
    assert.equal(f.nativeCalls, 2);
    return { f, initial, hold, poll };
  }

  test(role + " catches up from a repeat read while its tail check is in flight", async (t) => {
    const { f, initial, hold, poll } = await repeatRead(t);
    f.append(" 한글");
    f.append(" 💬");
    hold.resolve();
    const same = await poll;
    assert.equal(same.unchanged, true);
    assert.equal(same.liveRevision, initial.liveRevision);
    const { data, route } = f.take();
    assert.deepEqual(route, { panel });
    const latest = await f.read();
    assert.deepEqual(data.appends, [
      {
        id,
        itemId: "task",
        role,
        offset: 5,
        text: " 한글 💬",
        from: initial.liveRevision,
        to: latest.liveRevision,
        ...(role === "tool-output" ? { fromRevision: 1, revision: 3 } : {}),
      },
    ]);
    const [entry] = latest.entries;
    assert.equal(entry.output ?? entry.text, "start 한글 💬");
    assert.equal(f.nativeCalls, 2);
  });

  test(role + " never replays a late repeat read after an ID-only post", async (t) => {
    const { f, hold, poll } = await repeatRead(t);
    f.append(" pending");
    f.idOnly();
    hold.resolve();
    await poll;
    f.tick();
    assert.deepEqual(f.posts, []);
    const [row] = (await f.read()).entries;
    assert.equal(row.output ?? row.text, "start pending");
  });

  test(role + " rejects a repeat read and its suffix after an owner change", async (t) => {
    const { f, initial, hold, poll } = await repeatRead(t);
    f.append(" private");
    f.agent.paneKey = pane("replacement-chat");
    assert.notEqual((await f.refresh()).sessions[0].ownerToken, initial.ownerToken);
    hold.resolve();
    await assert.rejects(poll, { code: "conflict" });
    f.idOnly();
  });

  test(role + " cannot cross a pending inventory refresh or a removal", async (t) => {
    const f = await fixture(t, role);
    await f.read();
    f.append(" not authorized");
    const pending = (f.nextList = Promise.withResolvers());
    const result = f.refresh();
    f.idOnly();
    pending.resolve({ runtimeId: f.host.runtimeId, agents: [] });
    await result;
    f.idOnly();
    await assert.rejects(f.read(), { code: "not_permitted" });
  });

  test(role + " expires with the native fence, and a fresh read restores appends", async (t) => {
    const f = await fixture(t, role);
    await f.read();
    f.tick(2600);
    f.append(" unconfirmed");
    f.idOnly();
    const verified = await f.read();
    assert.equal(f.nativeCalls, 2);
    f.append(" verified");
    const [patch] = f.take().data.appends;
    assert.equal(patch.from, verified.liveRevision);
    assert.equal(patch.text, " verified");
  });

  for (const second of [false, true]) {
    test(
      role + " refuses a stale full read and suffix after a new fence, second panel " + second,
      async (t) => {
        const f = await fixture(t, role);
        const slow = (f.nextRead = Promise.withResolvers());
        const old = f.read();
        await turn();
        f.tick(2600);
        f.page.fence++;
        if (second) f.show([id], "second");
        const fresh = await f.read(second ? "second" : panel);
        assert.equal(f.nativeCalls, 2);
        if (second) f.show([], "second");
        f.posts.length = 0;
        slow.resolve();
        await assert.rejects(old, { code: "conflict" });
        f.append("old");
        f.idOnly();
        assert.equal((await f.read()).queue.key, fresh.queue.key);
      },
    );
  }

  test(role + " cannot inherit a dropped read after the same panel comes back", async (t) => {
    const f = await fixture(t, role);
    const slow = (f.nextRead = Promise.withResolvers());
    const old = f.read();
    await turn();
    f.show([id], "other");
    f.show([]);
    f.show();
    f.show([], "other");
    slow.resolve();
    await assert.rejects(old, { code: "conflict" });
    f.tick();
    f.posts.length = 0;
    f.append("old");
    f.idOnly();
  });
}

test("a slow but legitimate second panel can still read when the context is unchanged", async (t) => {
  const f = await fixture(t);
  const slow = (f.nextRead = Promise.withResolvers());
  const old = f.read();
  await turn();
  f.tick(2600);
  f.show();
  f.show([id], "second");
  const fresh = await f.read("second");
  slow.resolve();
  const kept = await old;
  assert.equal(kept.queue.key, fresh.queue.key);
  assert.equal(kept.liveRevision, fresh.liveRevision);
  f.posts.length = 0;
  f.append("blocked");
  f.idOnly();
});

test("one later host fence can retire a pending full read before another panel reads", async (t) => {
  const f = await fixture(t);
  const slow = (f.nextRead = Promise.withResolvers());
  const old = f.read();
  await turn();
  f.append("stale", (_, event) => {
    event.fence = ++f.page.fence;
  });
  slow.resolve();
  await assert.rejects(old, { code: "conflict" });
  f.idOnly();
  const next = await f.read();
  f.append("fresh");
  assert.equal(f.take().data.appends[0].from, next.liveRevision);
});

test("narrowing history removes an older command from the permitted window", async (t) => {
  const f = await fixture(t);
  f.page.items.push({
    itemId: "later",
    sequence: 2,
    revision: 1,
    body: { kind: "message", role: "assistant", blocks: [{ type: "text", text: "visible" }] },
  });
  f.page.liveCursor.sequence = 2;
  const original = await f.read();
  assert.equal(original.entries.length, 2);
  const smaller = await f.read(panel, { limit: 1 });
  assert.deepEqual(
    smaller.entries.map((row) => row.itemId),
    ["later"],
  );
  f.append("excluded");
  f.idOnly();
});

test("the same tab ID does not preserve a CLI version after a route change", async () => {
  const agent = { kind: "chat", orcaSessionId: id, paneKey: "original", agent: "codex" };
  const grid = createGrid(([verb]) =>
    verb === "list"
      ? { agents: [agent] }
      : {
          kind: "chat",
          orcaSessionId: id,
          entries: [{ kind: "message", role: "user", text: "same" }],
        },
  );
  const before = await grid.read({ id }, undefined, panel);
  agent.paneKey = "different";
  const owner = (await grid.list({ fresh: true })).sessions[0].ownerToken;
  const after = await grid.read({ id, ifVersion: before.version }, undefined, panel);
  assert.equal(after.ownerToken, owner);
  assert.notEqual(after.ownerToken, before.ownerToken);
  assert.deepEqual(after.entries, before.entries);
});

for (const startsVisible of [true, false]) {
  test(
    "an initial snapshot can supersede in-flight native history, visible " + startsVisible,
    async (t) => {
      const f = await fixture(t);
      f.defer = true;
      if (!startsVisible) f.show([]);
      const slow = (f.nextRead = Promise.withResolvers());
      const pending = [f.read()];
      await turn();
      if (!startsVisible) {
        f.show();
        pending.push(f.read());
        await turn();
      }
      f.page.epoch = f.page.liveCursor.epoch = "replacement";
      f.page.items[0].body.output = bounded("new chat");
      f.initial();
      slow.resolve();
      await Promise.all(pending.map((request) => assert.rejects(request, { code: "conflict" })));
      assert.equal((await f.read()).entries[0].output, "new chat");
    },
  );
}
test("native history stays available before the first snapshot arrives", async (t) => {
  const f = await fixture(t);
  f.defer = true;
  const page = await f.read();
  assert(!page.live);
  assert.equal(page.entries[0].output, "start");
});

test("a delayed opening notice can only be acknowledged by the same authorized page", async (t) => {
  const f = await fixture(t, "assistant");
  f.live.show({ ids: [id], openings: true }, panel);
  f.defer = true;
  const held = (f.nextRead = Promise.withResolvers());
  const opening = f.read();
  await turn();
  f.initial();
  f.tick(160);
  const { data, route } = f.posts.shift();
  assert.deepEqual(route, { panel });
  const token = data.openings[0].token;
  assert.equal(typeof token, "string");
  assert.deepEqual(data, { ids: [id], openings: [{ id, token }] });
  held.resolve();
  const stored = await opening;
  assert(!stored.openingToken);
  const bound = await f.read();
  assert.equal(bound.openingToken, token);
  assert.notEqual(bound.liveRevision, token);
  f.append(" changed");
  const newer = await f.read();
  assert.equal(newer.openingToken, undefined);
  assert.equal(newer.entries.at(-1).text, "start changed");
});

test("a replacement snapshot covered by the conflict retry does not start a third read", async (t) => {
  const f = await fixture(t, "assistant");
  f.defer = true;
  const stale = (f.nextRead = Promise.withResolvers());
  const opening = f.read();
  await turn();
  f.tick(35);
  f.page.fence++;
  f.page.items[0].body.blocks[0].text = "new reply";
  f.initial();
  f.tick(15);
  stale.resolve();
  await assert.rejects(opening, { code: "conflict" });
  const fresh = (f.nextRead = Promise.withResolvers());
  const retry = f.read();
  await turn();
  f.tick(50);
  fresh.resolve();
  const result = await retry;
  assert.equal(result.entries.at(-1).text, "new reply");
  assert.equal(result.live, true);
  f.tick(200);
  assert.deepEqual(f.posts, []);
  assert.equal(f.nativeCalls, 2);
});

test("one cancelled reader cannot start another retry behind a shared fallback", async () => {
  const native = Promise.withResolvers();
  const fallback = Promise.withResolvers();
  let calls = 0, retries = 0;
  const grid = createGrid(
    async ([method]) => {
      if (method === "list") return {
        runtimeId: "host",
        agents: [{
          kind: "chat", hostId: "local", orcaSessionId: id, agent: "codex",
          worktreeId: "repo::path", paneKey: pane(sessionId),
        }],
      };
      assert.equal(method, "read");
      retries++;
      return fallback.promise;
    },
    () => {
      calls++;
      return native.promise;
    },
  );
  await grid.list();
  const controller = new AbortController();
  const cancelled = assert.rejects(grid.read({ id }, controller.signal, panel), { code: "cancelled" });
  const next = grid.read({ id }, undefined, "second");
  await turn();
  controller.abort();
  native.resolve({ ok: false });
  await cancelled;
  await turn();
  const last = grid.read({ id }, undefined, "third");
  await turn();
  fallback.resolve({
    kind: "chat", orcaSessionId: id,
    entries: [{ kind: "message", role: "assistant", text: "same" }],
  });
  for (const response of await Promise.all([next, last])) assert.equal(response.entries[0].text, "same");
  assert.deepEqual({ calls, retries }, { calls: 1, retries: 1 });
});

for (const age of [200, 3000]) {
  test("returning to the same chat after " + age + "ms can use its matching snapshot", async (t) => {
    const f = await fixture(t, "assistant");
    assert.ok((await f.read()).live);
    f.show([]);
    f.tick(age);
    f.posts.length = 0;
    await f.refresh();
    f.show();
    f.defer = true;
    const slow = (f.nextRead = Promise.withResolvers());
    const reading = f.read();
    await turn();
    f.initial();
    f.tick(30);
    slow.resolve();
    const next = await reading;
    assert.ok(next.live && next.liveRevision);
    assert.equal(next.entries.at(-1).text, "start");
    f.tick(200);
    assert.deepEqual(f.posts, []);
    assert.equal(f.nativeCalls, 2);
    if (age === 200) {
      f.tick(2100);
      await f.read();
      assert.equal(f.nativeCalls, 3, "the first approval was not extended by reopening");
    } else {
      await f.read();
      assert.equal(f.nativeCalls, 2, "the completed expired approval was replaced");
    }
  });
}

for (const event of ["pending", "late", "same millisecond", "failed", "newer fence", "new owner"]) {
  test("a native read cannot replace a " + event + " check", async (t) => {
    const f = await fixture(t);
    const held = Promise.withResolvers();
    const target = { runtimeId: "host", sessionId };
    const check = liveContext(() => held.promise);
    const approval = check(target, f.page, 1);
    const start = Date.now();
    if (event === "late") f.tick(20);
    if (event !== "pending") {
      held.resolve({ ok: event !== "failed", page: {
        ...f.page,
        fence: event === "newer fence" ? 2 : 1,
      } });
      await approval;
    }
    if (event !== "same millisecond") f.tick(10);
    const initial = { at: event === "late" ? start : Date.now(), page: f.page };
    const second = check(target, f.page, event === "new owner" ? 2 : 1, initial);
    if (event === "pending") held.resolve({ ok: true, page: f.page });
    assert.equal(await second, null);
    if (event === "pending") assert.ok((await approval).fenceCurrent());
  });
}

for (const cursor of ["liveCursor", "window"]) {
  test("a matching first snapshot shares the pending native read via " + cursor, async (t) => {
    const f = await fixture(t, "assistant");
    if (cursor === "window") {
      f.page.window = { nextCursor: f.page.liveCursor };
      delete f.page.liveCursor;
    }
    f.defer = true;
    const slow = (f.nextRead = Promise.withResolvers());
    const reading = f.read();
    await turn();
    f.initial();
    f.tick(50);
    slow.resolve();
    const first = await reading;
    assert.equal(first.live, true);
    assert.equal(first.entries.at(-1).text, "start");
    assert.ok(first.liveRevision);
    f.tick(200);
    assert.deepEqual(f.posts, []);
    assert.equal(f.nativeCalls, 1);
    f.page.liveCursor ??= f.page.window.nextCursor;
    f.append(" more");
    const { data } = f.take();
    assert.equal(data.appends[0].from, first.liveRevision);
    assert.equal(data.appends[0].text, " more");
    assert.equal(f.nativeCalls, 1);
  });
}

for (const [reason, change] of [
  ["an older cursor", (page) => { page.liveCursor.sequence = 0; }],
  ["different rows at the same cursor", (page) => { page.items[0].body.blocks[0].text = "late"; }],
  ["a different active turn", (page) => { page.latestTurn = { itemId: "new" }; }],
  ["an incoming prompt", (page) => { page.actionablePromptIds.push("new"); }],
  ["a paused queue", (page) => { page.queuePause = { reason: "blocked" }; }],
  ["a missing cursor", (page) => { delete page.liveCursor; }],
]) {
  test("the first native read cannot confirm " + reason, async (t) => {
    const f = await fixture(t, "assistant");
    f.defer = true;
    const slow = (f.nextRead = Promise.withResolvers());
    const reading = f.read();
    await turn();
    change(f.page);
    f.initial();
    slow.resolve();
    const first = await reading;
    assert(!first.liveRevision);
    assert.equal(first.entries.at(-1).text, "start");
    f.idOnly();
    assert.ok((await f.read()).live);
  });
}

test("a large inventory keeps all bindings and order, shortening only oversized titles", async () => {
  const agents = Array.from({ length: 950 }, (_, i) => ({
    kind: "chat",
    hostId: "local",
    worktreeId: "repo::work",
    repo: "repo",
    paneKey: "pane-" + i,
    orcaSessionId: "chat_" + String(i).padStart(8, "0"),
    title: i ? "시".repeat(220) : "짧은 이름",
    state: "done",
    agent: "codex",
    workspace: "main",
    updatedAt: 1_700_000_000_000 - i,
  }));
  const host = { runtimeId: "host", agents: agents.slice(0, 900), truncated: true };
  const grid = createGrid(() => host);
  const first = await grid.list();
  assert.equal(first.sessions[1].title, agents[1].title);
  host.agents = agents;
  const large = await grid.list({ fresh: true });
  assert.equal(large.partial, true);
  assert(Buffer.byteLength(JSON.stringify(large)) <= 850_000);
  assert.deepEqual(
    large.sessions.map((row) => row.id),
    agents.map((row) => row.orcaSessionId),
  );
  assert.deepEqual(
    large.sessions.slice(0, 900).map(({ title, ...row }) => row),
    first.sessions.map(({ title, ...row }) => row),
  );
  assert.equal(large.sessions[0].title, "짧은 이름");
  assert(large.sessions.slice(1).every(({ title }) => /^시+…$/u.test(title)));

  for (const a of agents) a.title = '\u0001\u0002"🖐\n'.repeat(36);
  const special = await grid.list({ fresh: true });
  assert(Buffer.byteLength(JSON.stringify(special)) <= 850_000);
  for (const { title } of special.sessions) {
    assert(title.endsWith("…"));
    assert(title.isWellFormed());
    assert(agents[0].title.startsWith(title.replace(/…$/u, "")));
  }
  host.agents = agents.slice(0, 1);
  agents[0].title = "시".repeat(219) + "💬";
  const short = await grid.list({ fresh: true });
  assert.equal(short.sessions[0].title, "시".repeat(219));
});

test("inventory refuses an oversized mandatory identity set without dropping sessions", async () => {
  const agents = Array.from({ length: 5500 }, (_, i) => ({
    kind: "chat",
    orcaSessionId: "visible_tab_" + i,
    hostId: "local",
    worktreeId: "work",
    agent: "codex",
    title: "",
  }));
  const grid = createGrid(() => ({ runtimeId: "host", agents }));
  await assert.rejects(grid.list(), { code: "too_large" });
});

for (const changed of [true, false]) {
  test(
    "an unleased native read respects a second panel's first snapshot, changed " + changed,
    async (t) => {
      const f = await fixture(t);
      f.defer = true;
      f.show([]);
      const slow = (f.nextRead = Promise.withResolvers());
      const early = f.read();
      await turn();
      f.show([id], "second");
      const visible = f.read("second");
      await turn();
      if (changed) {
        f.page.epoch = f.page.liveCursor.epoch = "replacement";
        f.page.items[0].body.output = bounded("visible response");
      }
      f.initial();
      slow.resolve();
      for (const request of [early, visible]) {
        if (changed) await assert.rejects(request, { code: "conflict" });
        else assert.equal((await request).entries[0].output, "start");
      }
      assert.equal(
        (await f.read("second")).entries[0].output,
        changed ? "visible response" : "start",
      );
    },
  );
}

for (const role of ["assistant", "tool-output"]) {
  test(role + " takes a fresh unchanged native check during the gather interval", async (t) => {
    const f = await fixture(t, role);
    const initial = await f.read();
    f.tick(2500);
    f.append(" one");
    f.append(" two");
    await turn();
    f.tick(12);
    const { data, route } = f.posts.shift();
    const [patch] = data.appends;
    assert.equal(patch.from, initial.liveRevision);
    assert.equal(patch.text, " one two");
    assert.deepEqual(route, { panel });
    assert.equal(f.nativeCalls, 2);
    const full = await f.read();
    assert.equal(full.liveRevision, patch.to);
    assert.equal(f.nativeCalls, 2);
  });

  test(role + " falls back on time and shares a slow native check with the read", async (t) => {
    const f = await fixture(t, role);
    await f.read();
    f.tick(2600);
    const hold = (f.nextRead = Promise.withResolvers());
    f.append(" busy");
    await turn();
    assert.equal(f.nativeCalls, 2);
    f.idOnly();
    const read = f.read();
    await turn();
    assert.equal(f.nativeCalls, 2);
    hold.resolve();
    const result = await read;
    assert.equal(result.entries[0].text ?? result.entries[0].output, "start busy");
    assert.equal(f.nativeCalls, 2);
  });
}

test("a renewal never revives a pending inventory or a retired panel", async (t) => {
  const f = await fixture(t, "assistant");
  await f.read();
  f.tick(2600);
  const hold = (f.nextRead = Promise.withResolvers());
  f.append(" held");
  const inventory = (f.nextList = Promise.withResolvers());
  const refresh = f.refresh();
  hold.resolve();
  await turn();
  f.idOnly();
  inventory.resolve(f.host);
  await refresh;
  await f.read();
  f.tick(2600);
  const slow = (f.nextRead = Promise.withResolvers());
  f.append(" revoked");
  f.show([id], "second");
  f.show([]);
  f.show();
  f.show([], "second");
  slow.resolve();
  await turn();
  f.idOnly();
});

for (const field of ["fence", "epoch", "turn", "pause", "stop", "failure"]) {
  test("renewing cannot extend the prior grant after " + field, async (t) => {
    const f = await fixture(t, "assistant");
    await f.read();
    f.tick(2600);
    if (field === "fence") f.page.fence++;
    if (field === "epoch") f.page.epoch = "new";
    if (field === "pause") f.page.queuePause = { reason: "stopped" };
    if (field === "turn") f.page.latestTurn = { turn: { turnId: "next" } };
    if (field === "stop") f.page.working = false;
    if (field === "failure") f.nextRead = { promise: Promise.reject(Error("no reply")) };
    f.append(" late");
    await turn();
    assert.equal(f.nativeCalls, 2);
    f.idOnly();
  });
}
