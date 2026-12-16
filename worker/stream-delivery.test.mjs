import { assert, test } from "orca/testing";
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

async function fixture(t, ids = [left], synchronous = false, appendRules) {
  const timers = manualClock();
  const retry = manualClock();
  const receivers = new Map();
  const posts = [];
  const live = createLive(
    {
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
  await live.configure({ action: "connect", code: "orca://pair?code=fake" }, "host");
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
  return { live, timers, retry, posts, frame, confirmed, append, update, snapshot, ready, end };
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
