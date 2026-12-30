import { assert, test } from "orca/testing";
import { createHash } from "node:crypto";
import * as transport from "./stream-client.mjs";
import { createLive } from "./stream.mjs";

const left = "left-chat";
const right = "right-chat";
const panel = "panel";
const target = (id) => ({ sessionId: id, worktreeId: "local-tree", runtimeId: "host" });
const cursor = { epoch: "one", sequence: 1 };
const row = (text) => ({
  itemId: "reply",
  sequence: 1,
  revision: 1,
  body: { kind: "message", role: "assistant", blocks: [{ type: "text", text }] },
});

function manualClock() {
  let now = 0;
  let handle = 0;
  const timers = new Map();
  function first() {
    return [...timers.values()].sort((a, b) => a.at - b.at)[0];
  }
  function fire(at) {
    const timer = first();
    assert.ok(timer);
    timers.delete(timer.id);
    now = at;
    timer.callback();
  }
  return {
    now: () => now,
    set(callback, delay) {
      const id = handle++;
      timers.set(id, { id, callback, at: now + delay });
      return id;
    },
    clear: (id) => timers.delete(id),
    pending: () => [...timers.values()],
    first,
    fire,
    advance(ms) {
      const until = now + ms;
      while (first()?.at <= until) fire(first().at);
      now = until;
    },
  };
}

async function fixture(t, ids = [left], synchronous = false, appendRules, restore = false) {
  const timers = manualClock();
  const retry = manualClock();
  const receivers = new Map();
  const posts = [];
  const live = createLive(
    {
      ...(restore ? {
        grantedCapabilities: ["secrets:own"],
        storage: { get: async () => true },
        host: { call: async () => ({ status: "os-keyring" }) },
        secrets: { get: async () => "grid-local-v1:synthetic" },
      } : {}),
      panels: { post: (name, data, route) => posts.push({ at: timers.now(), name, data, route }) },
    },
    undefined,
    {
      clock: retry.now,
      setTimer: retry.set,
      clearTimer: retry.clear,
      postClock: timers.now,
      setPostTimer: timers.set,
      clearPostTimer: timers.clear,
      connect: async () => ({
        credential: "test-only",
        appendRules,
        subscribe(id, receive) {
          receivers.set(id, receive);
          if (synchronous) snapshot(id);
          return () => receivers.delete(id);
        },
        close() {},
      }),
    },
  );
  t.after(() => live.dispose());
  if (!restore) await live.configure({ action: "connect", code: "orca://pair?code=fake" }, "host");
  live.show({ ids }, panel);
  const frame = (id) => live.watch(id, target(id), panel);
  const confirmed = (id) => live.confirmedFrame(id, target(id), panel);
  const snapshot = (id, type = "snapshot", text = "첫", items = [row(text)]) =>
    receivers.get(id)({
      type,
      sessionId: id,
      fence: 1,
      working: true,
      page: { sessionId: id, epoch: cursor.epoch, liveCursor: cursor, items },
    });
  const update = (id, fields, items = []) =>
    receivers.get(id)({
      type: "batch",
      sessionId: id,
      ...fields,
      batch: { cursor, items, removedItemIds: [], submissions: [] },
    });
  const append = (id, text) => {
    const from = frame(id).items[0].body.blocks[0].text.length;
    update(id, {}, [{ ...row(""), textAppend: { from, text } }]);
  };
  for (const id of ids) {
    const initial = frame(id);
    if (synchronous) assert.ok(initial?.liveRevision);
    else snapshot(id);
  }
  function ready() {
    timers.advance(200);
    assert.deepEqual(
      posts.map((p) => p.data),
      [{ ids }],
    );
    posts.length = 0;
    for (const id of ids) live.confirm(id, panel, frame(id));
  }
  const end = (id) => receivers.get(id)({ type: "end" });
  return {
    live, timers, retry, posts, receivers, frame, confirmed, append, update, snapshot, ready, end,
  };
}

async function opening(t, { restore = false, sync = false, both = false } = {}) {
  const f = await fixture(t, [], sync, undefined, restore);
  const ids = both ? [left, right] : [left];
  const targets = new Map(ids.map((id) => [id, target(id)]));
  const { live } = f;
  live.reconcile("host", targets, () => true);
  live.show({ ids, verify: true }, panel);
  const ticket = live.beginRead(left, panel);
  const first = live.watch(left, targets.get(left), panel, ticket);
  const connected = () => live.configure({ action: "status" }, "host");
  return { ...f, ticket, first, connected, targets };
}

test("restoring a connection subscribes only the chat already requested by its sole reader", async (t) => {
  const f = await opening(t, { restore: true, both: true });
  assert.equal(f.first, undefined);
  assert.equal(f.receivers.size, 0);
  await f.connected();
  assert.deepEqual([...f.receivers.keys()], [left]);
  f.timers.advance(12);
  assert.deepEqual(f.posts.shift().data, { ids: [right] });
  f.snapshot(left);
  f.timers.advance(70);
  const initial = f.ticket.snapshot();
  assert.equal(initial, f.frame(left));
  f.live.confirm(left, panel, initial, f.ticket);
  f.ticket.finish();
  f.timers.advance(300);
  assert.deepEqual(f.posts, []);
  assert.equal(f.confirmed(left), initial);
});

test("a completed history keeps the subscription request but cannot claim the later snapshot", async (t) => {
  const f = await opening(t, { restore: true });
  f.ticket.finish();
  await f.connected();
  f.timers.advance(20);
  assert.deepEqual(f.posts, []);
  f.snapshot(left);
  assert.equal(f.ticket.snapshot(), undefined);
  f.timers.advance(12);
  assert.deepEqual(f.posts.shift().data, { ids: [left] });
});

test("a first stream failure cannot defer the recovery read", async (t) => {
  const f = await opening(t, { restore: true });
  await f.connected();
  f.end(left);
  f.timers.advance(12);
  assert.deepEqual(f.posts.shift().data, { ids: [left] });
  assert.equal(f.ticket.snapshot(), undefined);
  f.retry.advance(750);
  f.snapshot(left);
  assert.equal(f.ticket.snapshot(), undefined);
  f.timers.advance(134);
  assert.deepEqual(f.posts.shift().data, { ids: [left] });
});

test("a restored socket which never sends its snapshot still wakes the reader", async (t) => {
  const f = await opening(t, { restore: true });
  await f.connected();
  f.timers.advance(134);
  assert.deepEqual(f.posts.map((p) => p.data), [{ ids: [left] }]);
  assert.equal(f.ticket.snapshot(), undefined);
});

for (const [reason, retire] of [
  ["a new request", (f) => f.live.beginRead(left, panel)],
  ["expiry", (f) => f.retry.advance(30001)],
  ["offline", (f) => f.live.offline()],
  ["a newer owner", (f) =>
    f.live.reconcile("host", new Map([[left, { ...target(left), generation: 2 }]]), () => true)],
  ["an inventory row rebound in place", (f) => {
    f.targets.get(left).sessionId = right;
    f.live.reconcile("host", f.targets, () => true);
  }],
  ["closing and reopening the same pane", (f) => {
    f.live.show({ ids: [] }, panel);
    f.live.show({ ids: [left] }, panel);
  }],
  ["a stale inventory", (f) => f.live.reconcile("host", f.targets, () => false)],
  ["a second panel", (f) => f.live.show({ ids: [left] }, "other")],
  ["a hidden pane", (f) => f.live.show({ ids: [] }, panel)],
]) {
  test("a connection restored after " + reason + " cannot start the old subscription", async (t) => {
    const f = await opening(t, { restore: true });
    retire(f);
    await f.connected();
    assert.equal(f.receivers.size, 0);
  });
}

for (const sync of [true, false]) {
  test((sync ? "a synchronous" : "a late") + " initial snapshot can be covered by its exact read", async (t) => {
    const f = await opening(t, { sync });
    if (!sync) f.snapshot(left);
    const initial = f.ticket.snapshot();
    assert.equal(initial, f.frame(left));
    f.timers.advance(80);
    assert.deepEqual(f.posts, []);
    f.live.confirm(left, panel, initial, f.ticket, {
      room: 850000,
      current: () => true,
      entries: [{ itemId: "reply", kind: "message", role: "assistant", text: "첫" }],
    });
    f.ticket.finish();
    assert.equal(f.ticket.snapshot(), undefined);
    f.append(left, " 갱신");
    f.timers.advance(12);
    assert.equal(f.posts.shift().data.appends[0].text, " 갱신");
  });
}

test("an unrelated post cannot flush the pending snapshot and a failed read releases it", async (t) => {
  const f = await opening(t, { both: true });
  f.snapshot(left);
  f.frame(right);
  f.snapshot(right);
  f.timers.advance(12);
  assert.deepEqual(f.posts.shift().data, { ids: [right] });
  f.ticket.finish();
  f.ticket.finish();
  f.timers.advance(56);
  assert.deepEqual(f.posts.shift().data, { ids: [left] });
  assert.equal(f.ticket.snapshot(), undefined);
  f.timers.advance(200);
  assert.deepEqual(f.posts, []);
});

test("a pending read cannot indefinitely hold a first snapshot", async (t) => {
  const f = await opening(t);
  f.snapshot(left);
  f.timers.advance(133);
  assert.deepEqual(f.posts, []);
  f.timers.advance(1);
  assert.deepEqual(f.posts.shift().data, { ids: [left] });
  assert.equal(f.ticket.snapshot(), undefined);
});

test("a neighbor's earlier post leaves the conflict retry time to claim its snapshot", async (t) => {
  const f = await opening(t, { both: true });
  f.snapshot(left);
  f.frame(right);
  f.snapshot(right);
  f.timers.advance(10);
  f.ticket.finish();
  f.timers.advance(2);
  assert.deepEqual(f.posts.shift().data, { ids: [right] });
  f.timers.advance(4);
  const retry = f.live.beginRead(left, panel);
  const next = f.live.watch(left, f.targets.get(left), panel, retry);
  f.timers.advance(60);
  f.live.confirm(left, panel, next, retry);
  retry.finish();
  f.timers.advance(300);
  assert.deepEqual(f.posts, []);
  assert.equal(f.confirmed(left), next);
});

for (const [reason, revoke] of [
  ["a replacement frame", (f) => f.snapshot(left, "reset", "교체")],
  ["a new revision", (f) => f.update(left, { fence: 2 })],
  ["loss of the stream", (f) => f.end(left)],
  ["a new read", (f) => f.live.beginRead(left, panel)],
  ["an offline host", (f) => f.live.offline()],
  ["a second panel", (f) => f.live.show({ ids: [left] }, "other")],
  ["a stale inventory", (f) => f.live.reconcile("host", f.targets, () => false)],
]) {
  test("the first snapshot cannot mask " + reason, async (t) => {
    const f = await opening(t);
    f.snapshot(left);
    f.timers.advance(18);
    revoke(f);
    assert.equal(f.ticket.snapshot(), undefined);
    f.timers.advance(134);
    assert.deepEqual(f.posts.map((p) => p.data), [{ ids: [left] }]);
  });
}

test("command output deltas require both host capabilities", () => {
  const text = "agent-session.text-append.v1";
  const tools = "agent-session.tool-output-append.v1";
  assert.deepEqual(transport.appendCapabilities([]), {});
  assert.deepEqual(transport.appendCapabilities([tools]), {});
  assert.deepEqual(transport.appendCapabilities([text]), { textAppend: 1 });
  assert.deepEqual(transport.appendCapabilities([text, tools]), {
    textAppend: 1,
    toolOutputAppend: 1,
  });
});

const command = (head, state = "running") => ({
  itemId: "command",
  sequence: 2,
  revision: 1,
  body: { kind: "tool-call", name: "shell", state, output: { head } },
});

test("interleaved command and reply appends preserve both outputs through completion", async (t) => {
  const f = await fixture(t, [left], false, { textAppend: 1, toolOutputAppend: 1 });
  f.snapshot(left, "snapshot", "", [row("첫"), command("one")]);
  f.ready();
  f.update(left, {}, [
    { ...row(""), textAppend: { from: 1, text: " 번째" } },
    { ...command(""), textAppend: { from: 3, text: " two" } },
  ]);
  assert.deepEqual(f.frame(left)?.items, [row("첫 번째"), command("one two")]);
  f.update(left, {}, [{ ...command("", "completed"), textAppend: { from: 7, text: "!" } }]);
  assert.deepEqual(f.frame(left)?.items, [row("첫 번째"), command("one two!", "completed")]);
  f.timers.advance(200);
  assert.deepEqual(
    f.posts.map((p) => p.data),
    [{ ids: [left] }],
  );
  assert.deepEqual(f.retry.pending(), []);
});

test("a reset drops tool bases and retry rebuilds them from the next snapshot", async (t) => {
  const f = await fixture(t, [left], false, { textAppend: 1, toolOutputAppend: 1 });
  f.update(left, {}, [command("old")]);
  f.snapshot(left, "reset");
  const append = { ...command(""), textAppend: { from: 3, text: "!" } };
  f.update(left, {}, [append]);
  assert.equal(f.frame(left), null);
  f.retry.advance(750);
  f.snapshot(left, "snapshot", "", [command("new")]);
  f.update(left, {}, [append]);
  assert.deepEqual(f.frame(left)?.items, [command("new!")]);
});

test("reply-only hosts keep sending complete tool outputs", async (t) => {
  const f = await fixture(t, [left], false, { textAppend: 1 });
  f.update(left, {}, [command("one")]);
  f.append(left, " 번째");
  f.update(left, {}, [command("one two", "completed")]);
  assert.deepEqual(f.frame(left).items, [row("첫 번째"), command("one two", "completed")]);
});

test("all eight visible chats receive live text and a ninth is rejected", async (t) => {
  const ids = Array.from({ length: 8 }, (_, i) => "grid-chat-" + i);
  const { live, ready, append, timers, posts } = await fixture(t, ids);
  ready();
  assert.throws(() => live.show({ ids: [...ids, "grid-chat-8"] }, panel), {
    code: "invalid_params",
  });
  for (const id of ids) append(id, " update " + id);
  timers.advance(200);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].data.ids, ids);
  assert.deepEqual(
    posts[0].data.appends.map(({ id, text }) => [id, text]),
    ids.map((id) => [id, " update " + id]),
  );
});

test("synchronous snapshots already delivered to the sole panel need no follow-up read", async (t) => {
  const f = await fixture(t, [left, right], true);
  const stale = f.timers.first();
  f.live.confirm(left, panel, f.frame(left));
  assert.equal(f.timers.pending().length, 1);
  f.live.confirm(right, panel, f.frame(right));
  assert.deepEqual(f.timers.pending(), []);
  stale.callback();
  f.timers.advance(200);
  assert.deepEqual(f.posts, []);
  f.append(right, " after read");
  f.timers.advance(12);
  assert.equal(f.posts[0].data.appends[0].text, " after read");
});

test("a read of one synchronous snapshot leaves the unconfirmed neighbor queued", async (t) => {
  const f = await fixture(t, [left, right], true);
  f.live.confirm(left, panel, f.frame(left));
  f.timers.advance(12);
  assert.deepEqual(
    f.posts.map((p) => p.data),
    [{ ids: [right] }],
  );
});

for (const [reason, change] of [
  ["a newer frame", (f) => f.update(left, { fence: 2 })],
  ["an expired lease", (f) => f.retry.advance(30001)],
  ["a second panel", (f) => f.live.show({ ids: [left] }, "other")],
  ["an offline host", (f) => f.live.offline()],
  ["a replaced owner", (f) => f.live.reconcile("host", new Map([[left, target("other")]]))],
]) {
  test("confirmation cannot hide a pending refresh with " + reason, async (t) => {
    const f = await fixture(t, [left], true);
    const original = f.frame(left);
    change(f);
    f.live.confirm(left, panel, original);
    f.timers.advance(200);
    assert.deepEqual(
      f.posts.map((p) => p.data),
      [{ ids: [left] }],
    );
  });
}

test("the first announcement gathers 12ms of work and an early timer cannot break the 56ms gap", async (t) => {
  const { live, timers, retry, posts, frame, append } = await fixture(t, [left, right]);
  assert.equal(timers.first()?.at, 12);
  assert.equal(timers.pending().length, 1);
  timers.fire(11);
  assert.deepEqual(posts, []);
  assert.equal(timers.first().at, 12);
  timers.advance(1);
  assert.deepEqual(posts.shift(), {
    at: 12,
    name: "grid.changed",
    data: { ids: [left, right] },
    route: undefined,
  });
  live.confirm(left, panel, frame(left));
  append(left, " 번");
  timers.advance(9);
  append(left, "째");
  timers.fire(67);
  assert.deepEqual(posts, []);
  timers.advance(1);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].at, 68);
  assert.equal(posts[0].data.appends[0].text, " 번째");
  assert.deepEqual(posts[0].route, { panel });
  assert.deepEqual(retry.pending(), []);
});

test("a quiet pane preempts a pending refresh without losing the last structural update", async (t) => {
  const { ready, timers, posts, frame, confirmed, append, update } = await fixture(t, [
    left,
    right,
  ]);
  ready();
  update(left, { activity: { text: "phase 1" } });
  timers.advance(12);
  assert.equal(posts.shift().at, 212);
  update(left, { activity: { text: "phase 2" } });
  const old = timers.first();
  assert.equal(old.at, 346);
  timers.advance(8);
  append(right, " 결과");
  assert.equal(timers.first().at, 268);
  assert.equal(timers.pending().length, 1);
  old.callback();
  assert.equal(timers.pending().length, 1);
  timers.advance(48);
  const response = posts.shift();
  assert.equal(response.at, 268);
  assert.deepEqual(response.data.ids, [right]);
  assert.equal(response.data.appends[0].text, " 결과");
  assert.equal(confirmed(right), frame(right));
  timers.advance(75);
  update(left, { fence: 2, activity: { text: "final" } });
  timers.advance(3);
  assert.deepEqual(posts, [
    {
      at: 346,
      name: "grid.changed",
      data: { ids: [left] },
      route: undefined,
    },
  ]);
  assert.equal(frame(left).activity.text, "final");
  assert.equal(confirmed(left), undefined);
  assert.deepEqual(timers.pending(), []);
});

test("mixed changes target only proven text and invalidate all other changed sessions", async (t) => {
  const { ready, timers, posts, frame, confirmed, append, update } = await fixture(t, [
    left,
    right,
  ]);
  ready();
  append(left, " pre-reset");
  update(left, { queuedMessages: [{ messageId: "queued" }] });
  timers.advance(4);
  append(right, " visible");
  timers.advance(8);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].data.ids, [left, right]);
  assert.deepEqual(posts[0].route, { panel });
  assert.deepEqual(
    posts[0].data.appends.map((item) => item.id),
    [right],
  );
  assert.equal(confirmed(left), undefined);
  assert.equal(confirmed(right), frame(right));
});

for (const [reason, revoke] of [
  ["lease expires", ({ retry }) => retry.advance(30001)],
  ["second panel appears", ({ live }) => live.show({ ids: [left] }, "other")],
  ["panel leaves", ({ live }) => live.show({ ids: [] }, panel)],
  ["runtime goes offline", ({ live }) => live.offline()],
  [
    "session changes",
    ({ live }) => live.reconcile("host", new Map([[left, target("replacement")]])),
  ],
  ["reset replaces the frame", ({ snapshot }) => snapshot(left, "reset", "new turn")],
]) {
  test("pending text stays private when " + reason, async (t) => {
    const f = await fixture(t);
    f.ready();
    f.append(left, " private");
    revoke(f);
    f.timers.advance(200);
    assert.equal(f.posts.length, 1);
    assert.deepEqual(f.posts[0].data, { ids: [left] });
    assert.equal(f.posts[0].route, undefined);
    assert.equal(f.confirmed(left), undefined);
  });
}

test("rapid pane replacements drain 1,920 long IDs without exceeding the post limit", async (t) => {
  const ids = Array.from({ length: 1920 }, (_, i) => String(i).padStart(128, "a"));
  const f = await fixture(t, ids.slice(0, 8));
  // Let every chat become dirty before the first delivery timer runs.
  for (let i = 8; i < ids.length; i += 8) {
    const view = ids.slice(i, i + 8);
    f.live.show({ ids: view }, panel);
    for (const id of view) {
      f.frame(id);
      f.snapshot(id);
    }
  }
  const seen = new Set();
  let previous = -Infinity;
  while (seen.size < ids.length) {
    f.timers.advance(seen.size ? 56 : 12);
    assert.equal(f.posts.length, 1);
    const { at, data, route } = f.posts.shift();
    assert.ok(at - previous >= 56);
    previous = at;
    assert.equal(route, undefined);
    assert.equal(data.appends, undefined);
    assert.ok(Buffer.byteLength(JSON.stringify(data)) < 240 * 1024);
    assert.ok(data.ids.length > 0);
    for (const id of data.ids) {
      assert.ok(!seen.has(id));
      seen.add(id);
    }
  }
  assert.deepEqual(seen, new Set(ids));
  assert.deepEqual(f.timers.pending(), []);
});

test("oversized UTF-8 appends use an ID-only update and never confirm undelivered text", async (t) => {
  const { ready, append, confirmed, timers, posts } = await fixture(t);
  ready();
  append(left, "한".repeat(90000));
  timers.advance(200);
  assert.deepEqual(
    posts.map((item) => item.data),
    [{ ids: [left] }],
  );
  assert.equal(confirmed(left), undefined);
});

test("an oversized reply does not suppress or delay a small neighboring append", async (t) => {
  const f = await fixture(t, [left, right]);
  f.ready();
  f.append(left, "한".repeat(90000));
  f.append(right, " 작음");
  f.timers.advance(12);
  const [{ data, route }] = f.posts;
  assert.ok(Buffer.byteLength(JSON.stringify(data)) < 240 * 1024);
  assert.deepEqual(data.ids, [left, right]);
  assert.deepEqual(
    data.appends.map((item) => item.id),
    [right],
  );
  assert.deepEqual(route, { panel });
  assert.equal(f.confirmed(left), undefined);
  assert.equal(f.confirmed(right), f.frame(right));
});

test("one displaced suffix can catch up next post without holding a small neighbor", async (t) => {
  const small = "tiny-chat";
  const f = await fixture(t, [left, right, small]);
  f.ready();
  const from = f.frame(right).liveRevision;
  const suffix = "나".repeat(14000);
  f.append(left, "가".repeat(70000));
  f.append(right, suffix);
  f.append(small, " 작음");
  f.timers.advance(12);
  const first = f.posts.shift();
  assert.deepEqual(first.data.ids, [left, small]);
  assert.deepEqual(first.data.appends.map((p) => p.id), [left, small]);
  assert.ok(Buffer.byteLength(JSON.stringify(first.data)) < 240 * 1024);
  assert.equal(f.confirmed(right), undefined);
  f.append(right, " 끝");
  f.timers.advance(55);
  assert.deepEqual(f.posts, []);
  f.timers.advance(1);
  const last = f.posts.shift();
  assert.equal(last.at - first.at, 56);
  assert.deepEqual(last.route, { panel });
  assert.deepEqual(last.data.ids, [right]);
  assert.equal(last.data.appends[0].text, suffix + " 끝");
  assert.equal(last.data.appends[0].from, from);
  assert.equal(f.confirmed(right), f.frame(right));
  assert.deepEqual(f.timers.pending(), []);
});

test("a suffix too large on its own or outside its grant never waits for a retry", async (t) => {
  const huge = "huge-chat";
  const f = await fixture(t, [left, right, huge]);
  f.ready();
  f.live.beginRead(right, panel);
  f.append(left, "가".repeat(70000));
  f.append(right, "나".repeat(14000));
  f.append(huge, "한".repeat(84000));
  f.timers.advance(12);
  const { data } = f.posts.shift();
  assert.deepEqual(data.ids, [left, right, huge]);
  assert.deepEqual(data.appends.map((p) => p.id), [left]);
  assert.deepEqual(f.timers.pending(), []);
});

for (const [reason, invalidate] of [
  ["lease expiry", (f) => f.retry.advance(30001)],
  ["a new read", (f) => f.live.beginRead(right, panel)],
  ["a hidden pane", (f) => f.live.show({ ids: [left] }, panel)],
  ["a second panel", (f) => f.live.show({ ids: [right] }, "other")],
  ["a reset", (f) => f.snapshot(right, "reset", "new turn")],
  ["a larger merged suffix", (f) => f.append(right, "가".repeat(70000))],
]) {
  test("a deferred suffix downgrades to one ID after " + reason, async (t) => {
    const f = await fixture(t, [left, right]);
    f.ready();
    f.append(left, "가".repeat(70000));
    f.append(right, "나".repeat(14000));
    f.timers.advance(12);
    assert.deepEqual(f.posts.shift().data.ids, [left]);
    invalidate(f);
    f.timers.advance(200);
    assert.deepEqual(f.posts, [
      { at: 268, name: "grid.changed", data: { ids: [right] }, route: undefined },
    ]);
    assert.deepEqual(f.timers.pending(), []);
  });
}

test("a failed retry cannot revive during the 134ms read cooldown", async (t) => {
  const f = await fixture(t, [left, right]);
  f.ready();
  f.update(right, { fence: 2 });
  f.timers.advance(12);
  const notice = f.posts.shift();
  assert.deepEqual(notice.data, { ids: [right] });
  let current = true;
  const ticket = f.live.beginRead(right, panel);
  const base = f.frame(right);
  f.append(left, "가".repeat(70000));
  f.append(right, "나".repeat(14000));
  f.live.confirm(right, panel, base, ticket, {
    room: 850000,
    current: () => current,
    entries: [{ itemId: "reply", kind: "message", role: "assistant", text: "첫" }],
  });
  f.timers.advance(56);
  assert.deepEqual(f.posts.shift().data.ids, [left]);
  current = false;
  f.timers.advance(56);
  assert.deepEqual(f.posts, []);
  current = true;
  f.timers.advance(22);
  const retry = f.posts.shift();
  assert.equal(retry.at - notice.at, 134);
  assert.deepEqual(retry.data, { ids: [right] });
  assert.deepEqual(f.timers.pending(), []);
});

test("a second overflow falls back to IDs and rotates first choice on the next burst", async (t) => {
  const ids = Array.from({ length: 8 }, (_, i) => "burst-pane-" + i);
  const f = await fixture(t, ids);
  f.ready();
  const hits = new Map(ids.map((id) => [id, 0]));
  for (let wave = 0; wave < 2; wave++) {
    for (const id of ids) f.append(id, "가".repeat(33000));
    f.timers.advance(300);
    assert.equal(f.posts.length, 2);
    const [first, last] = f.posts.splice(0);
    assert.equal(last.at - first.at, 56);
    assert.deepEqual([...first.data.ids, ...last.data.ids].sort(), ids);
    for (const { data } of [first, last]) {
      assert.ok(Buffer.byteLength(JSON.stringify(data)) < 240 * 1024);
      assert.equal(data.appends.length, 2);
      for (const patch of data.appends) hits.set(patch.id, hits.get(patch.id) + 1);
    }
    assert.deepEqual(f.timers.pending(), []);
    for (const id of ids) f.live.confirm(id, panel, f.frame(id));
  }
  assert.deepEqual([...hits.values()], ids.map(() => 1));
});

test("a throttled session posts its last update even if new batches never pause", async (t) => {
  const { ready, update, timers, posts, frame } = await fixture(t);
  ready();
  for (let n = 1; n <= 120; n++) {
    update(left, { fence: n + 1 });
    timers.advance(5);
  }
  timers.advance(200);
  assert.deepEqual(
    posts.map((post) => post.at),
    [212, 346, 480, 614, 748, 882],
  );
  assert.equal(frame(left).fence, 121);
  assert.deepEqual(timers.pending(), []);
});

test("an interrupted subscription retries on its own clock while posts continue", async (t) => {
  const { ready, end, timers, retry, posts, snapshot, frame } = await fixture(t);
  ready();
  end(left);
  assert.equal(frame(left), null);
  assert.equal(retry.first().at, 750);
  timers.advance(1000);
  assert.deepEqual(
    posts.map((p) => p.at),
    [212],
  );
  assert.equal(retry.first().at, 750);
  retry.advance(750);
  snapshot(left);
  timers.advance(12);
  assert.deepEqual(
    posts.map((p) => p.at),
    [212, 1212],
  );
  assert.deepEqual(retry.pending(), []);
});

test("continuous text and a delayed timer respect every ten-second window without dropping the tail", async (t) => {
  const { ready, timers, posts, append, confirmed, frame } = await fixture(t);
  ready();
  for (let i = 0; i < 3100; i++) {
    append(left, "가");
    if (i === 1000) timers.fire(timers.now() + 1300);
    timers.advance(5);
  }
  timers.advance(200);
  assert.ok(posts.length > 200);
  for (let i = 1; i < posts.length; i++) {
    assert.ok(posts[i].at - posts[i - 1].at >= 56);
    if (i >= 200) assert.ok(posts[i].at - posts[i - 200].at >= 10000);
  }
  assert.equal(posts.map((p) => p.data.appends[0].text).join(""), "가".repeat(3100));
  assert.equal(confirmed(left), frame(left));
  assert.deepEqual(timers.pending(), []);
});

test("dispose cancels a pending post, including a late callback from the cancelled timer", async (t) => {
  const { timers, live, posts } = await fixture(t);
  const stale = timers.first();
  live.dispose();
  assert.deepEqual(timers.pending(), []);
  stale.callback();
  timers.advance(1000);
  assert.deepEqual(posts, []);
});

test("live tail edits keep the prior frame intact and respect moves and stale revisions", async (t) => {
  const { ready, update, frame, timers, posts } = await fixture(t);
  ready();
  const lead = { ...row("prefix"), itemId: "prefix", sequence: 0 };
  update(left, {}, [lead]);
  const first = frame(left);
  update(left, {}, [{ ...row("replacement"), revision: 2 }]);
  const second = frame(left);
  assert.equal(first.items[1].body.blocks[0].text, "첫");
  assert.equal(second.items[1].body.blocks[0].text, "replacement");
  update(left, { activity: { text: "checking" } }, [row("stale")]);
  assert.deepEqual(frame(left).items, second.items);
  assert.equal(frame(left).activity.text, "checking");
  update(left, { queuedMessages: [{ messageId: "now" }] });
  assert.deepEqual(frame(left).items, second.items);
  assert.equal(frame(left).queuedMessages[0].messageId, "now");
  update(left, {}, [{ ...row("moved"), revision: 3, sequence: 0, sequenceIndex: -1 }]);
  assert.equal(frame(left).items[0].itemId, "reply");
  update(left, {}, [{ ...row("last"), revision: 4 }]);
  assert.equal(frame(left).items[1].itemId, "reply");
  timers.advance(200);
  assert.deepEqual(
    posts.map((p) => p.data),
    [{ ids: [left] }],
  );
});

test("a slow initial read can catch up with a contiguous reply without re-reading the page", async (t) => {
  const f = await fixture(t, [left, right]);
  f.timers.advance(12);
  const first = f.frame(left);
  f.live.confirm(right, panel, f.frame(right));
  f.posts.length = 0;
  f.append(left, " 두");
  f.append(right, " ready");
  f.timers.advance(70);
  assert.deepEqual(f.posts.shift().data.ids, [right]);
  f.append(left, " 번째");
  f.live.show({ ids: [left, right] }, panel);
  f.live.confirm(left, panel, first);
  assert.equal(f.confirmed(left), undefined);
  f.timers.advance(120);
  assert.deepEqual(
    f.posts.map(({ route, data }) => [route, data]),
    [
      [
        { panel },
        {
          ids: [left],
          appends: [
            {
              id: left,
              itemId: "reply",
              role: "assistant",
              from: first.liveRevision,
              to: f.frame(left).liveRevision,
              offset: 1,
              text: " 두 번째",
            },
          ],
        },
      ],
    ],
  );
  assert.equal(f.confirmed(left), f.frame(left));
});

for (const [reason, invalidate] of [
  ["a copied snapshot", (f, first) => ({ ...first })],
  ["a reset", (f) => f.snapshot(left, "reset")],
  ["a structural change", (f) => f.update(left, { fence: 9 })],
  [
    "a second viewer",
    (f) => {
      f.live.show({ ids: [left] }, "other");
    },
  ],
  ["an interrupted subscription", (f) => f.end(left)],
]) {
  test("an in-flight read cannot authorize a late append with " + reason, async (t) => {
    const f = await fixture(t);
    f.timers.advance(12);
    const first = f.frame(left);
    f.posts.length = 0;
    f.append(left, " pending");
    const base = invalidate(f, first) ?? first;
    f.live.confirm(left, panel, base);
    f.timers.advance(200);
    assert.deepEqual(
      f.posts.map((p) => p.data),
      [{ ids: [left] }],
    );
    assert.equal(f.confirmed(left), undefined);
  });
}

test("a pending read can follow appends but not a replacement in the same epoch", async (t) => {
  const f = await fixture(t);
  const ticket = f.live.beginRead(left, panel);
  const before = f.frame(left);
  f.append(left, " next");
  assert.ok(ticket.current(before, before, true));
  assert.ok(ticket.current(before, before, false));
  f.snapshot(left, "snapshot", "replacement");
  assert.equal(ticket.current(before, before, true), false);
  assert.equal(ticket.current(before, before, false), false);
});

test("reset replaces a sorted journal and the next edit normalizes the replacement", async (t) => {
  const f = await fixture(t);
  f.ready();
  f.append(left, " answer");
  const first = { ...row("initial"), itemId: "first", sequence: 0 };
  f.snapshot(left, "reset", undefined, [row("old"), first, row("latest")]);
  f.update(left, {}, [row("revised")]);
  const prior = f.frame(left);
  assert.deepEqual(prior.items, [first, row("revised")]);
  const earlier = { ...first, body: row("edited").body };
  f.update(left, {}, [earlier]);
  assert.deepEqual(prior.items, [first, row("revised")]);
  assert.deepEqual(f.frame(left).items, [earlier, row("revised")]);
});

test("a pending read cannot be rebound to a replacement panel watching the same chat", async (t) => {
  const f = await fixture(t);
  f.timers.advance(12);
  f.posts.length = 0;
  const first = f.frame(left);
  f.append(left, " late text");
  f.live.show({ ids: [left] }, "other");
  f.live.show({ ids: [] }, panel);
  f.live.confirm(left, "other", first);
  f.timers.advance(200);
  assert.deepEqual(
    f.posts.map((p) => p.data),
    [{ ids: [left] }],
  );
  assert.equal(f.live.confirmedFrame(left, target(left), "other"), undefined);
});

test("a late row cannot change the next append base, including an equal-revision live edit", async (t) => {
  const f = await fixture(t, [left], false, { textAppend: 1, toolOutputAppend: 1 });
  const latest = { ...command("now"), revision: 2 };
  f.snapshot(left, "snapshot", "", [row("첫"), command("old")]);
  f.ready();
  f.update(left, {}, [latest]);
  f.update(left, { activity: { text: "progress" } }, [command("old")]);
  assert.equal(f.frame(left).activity.text, "progress");
  assert.deepEqual(f.frame(left).items, [row("첫"), latest]);
  f.update(left, {}, [
    { ...command(""), revision: 3, textAppend: { from: 3, text: "!" } },
    { ...row("새"), revision: 2 },
    row("옛"),
    { ...row(""), revision: 2, textAppend: { from: 1, text: " 글" } },
  ]);
  assert.deepEqual(f.frame(left)?.items, [
    { ...row("새 글"), revision: 2 },
    { ...command("now!"), revision: 3 },
  ]);
  assert.deepEqual(f.retry.pending(), []);
});

test("a lower-revision delta cannot change the offset for the current row", async (t) => {
  const f = await fixture(t);
  f.ready();
  f.update(left, {}, [{ ...row("current"), revision: 3 }]);
  f.update(left, {}, [{ ...row(""), textAppend: { from: 7, text: "old" } }]);
  f.update(left, {}, [{ ...row(""), revision: 3, textAppend: { from: 7, text: "!" } }]);
  assert.deepEqual(f.frame(left)?.items, [{ ...row("current!"), revision: 3 }]);
  assert.deepEqual(f.retry.pending(), []);
});

test("deletion retires the append base and a fresh snapshot can start again", async (t) => {
  const f = await fixture(t);
  f.ready();
  f.receivers.get(left)({
    type: "batch",
    sessionId: left,
    batch: { cursor, items: [], removedItemIds: ["reply"], submissions: [] },
  });
  assert.deepEqual(f.frame(left).items, []);
  f.update(left, {}, [{ ...row(""), textAppend: { from: 1, text: " stale" } }]);
  assert.equal(f.frame(left), null);
  f.retry.advance(750);
  f.snapshot(left, "snapshot", "새");
  f.append(left, " 글");
  assert.deepEqual(f.frame(left).items, [row("새 글")]);
});

test("reusing a deleted id starts a new base, even when both edits are in one batch", async (t) => {
  const f = await fixture(t);
  f.ready();
  f.update(left, {}, [{ ...row("older"), revision: 8 }]);
  f.receivers.get(left)({
    type: "batch",
    sessionId: left,
    batch: {
      cursor,
      removedItemIds: ["reply"],
      submissions: [],
      items: [row("fresh"), { ...row(""), textAppend: { from: 5, text: "!" } }],
    },
  });
  assert.deepEqual(f.frame(left).items, [row("fresh!")]);
  f.append(left, " next");
  assert.deepEqual(f.frame(left).items, [row("fresh! next")]);
});

test("an append cannot resurrect a row evicted from the current history window", async (t) => {
  const f = await fixture(t);
  f.ready();
  const finished = Array.from({ length: 225 }, (_, i) => ({
    ...row("done"),
    itemId: "finished-" + i,
    sequence: i + 2,
    body: { ...row("done").body, completedAt: 100 },
  }));
  f.update(left, {}, finished);
  assert.ok(!f.frame(left).items.some((item) => item.itemId === "reply"));
  f.update(left, {}, [{ ...row(""), textAppend: { from: 1, text: " stale" } }]);
  assert.equal(f.frame(left), null);
});

test("a damaged output append with the right length needs a clean subscription", async (t) => {
  const f = await fixture(t, [left], false, { textAppend: 1, toolOutputAppend: 1 });
  f.snapshot(left, "snapshot", "", [command("진행")]);
  f.ready();
  const item = command("");
  item.body.output = {
    head: "",
    truncated: false,
    byteLength: Buffer.byteLength("진행 중"),
    digest: createHash("sha256").update("진행 중").digest("hex"),
  };
  f.update(left, {}, [{ ...item, textAppend: { from: 2, text: " 전" } }]);
  assert.equal(f.frame(left), null);
  f.retry.advance(750);
  f.snapshot(left, "snapshot", "", [command("진행")]);
  f.update(left, {}, [{ ...item, textAppend: { from: 2, text: " 중" } }]);
  assert.equal(f.frame(left).items[0].body.output.head, "진행 중");
});

for (const [field, previous, replacement] of [
  ["agent", "codex", "claude"],
  ["generation", 3, 4],
]) {
  test("replacement by " + field + " retires the old receiver even with the same chat id", async (t) => {
    const f = await fixture(t);
    const before = { ...target(left), [field]: previous };
    const after = { ...target(left), [field]: replacement };
    f.live.reconcile("host", new Map([[left, before]]));
    f.live.watch(left, before, panel);
    f.snapshot(left, "snapshot", "old");
    f.live.confirm(left, panel, f.live.watch(left, before, panel));
    const late = f.receivers.get(left);
    f.live.reconcile("host", new Map([[left, after]]));
    assert.equal(f.live.confirmedFrame(left, after, panel), undefined);
    assert.equal(f.live.watch(left, after, panel), null);
    f.snapshot(left, "snapshot", "fresh");
    late({
      type: "snapshot",
      sessionId: left,
      page: { sessionId: left, epoch: "one", items: [row("late")] },
    });
    assert.deepEqual(f.live.watch(left, after, panel).items, [row("fresh")]);
    assert.equal(f.live.watch(left, before, panel), undefined);
  });
}
