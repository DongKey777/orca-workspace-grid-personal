import { test } from "node:test";
import assert from "node:assert/strict";
import { createGrid } from "./grid.mjs";
import { createLive } from "./stream.mjs";

const panel = "only-panel";
const id = "unit_chat_0001";
const sid = "host_chat_0001";
const epoch = "live-epoch";
const turn = { itemId: "turn-a", turn: { state: "running", turnId: "a", startedAt: 1 } };

function tool(n, done = false, text = "안녕 " + n) {
  return {
    itemId: "tool-" + n,
    sequence: n,
    revision: done ? 2 : 1,
    turnScope: { kind: "turn", turnItemId: turn.itemId },
    body: {
      kind: "tool-call",
      name: "shell",
      state: done ? "completed" : "running",
      input: { command: "echo " + n, cwd: null },
      output: { head: text },
    },
  };
}
async function fixture(
  t,
  {
    initial = 1, opt = true, limit = 100, verify = false, activities = false, hook, refusePost,
    windowCursor = false,
  } = {},
) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1700000000000 });
  const agent = {
    kind: "chat",
    hostId: "local",
    orcaSessionId: id,
    agent: "codex",
    worktreeId: "project::dir",
    paneKey: "structured-agent-session-" + sid + ":c869e166-89d6-4434-ac0c-f112196c08ce",
  };
  const host = { runtimeId: "host", agents: [agent] };
  let seq = initial;
  const page = {
    sessionId: sid,
    epoch,
    working: true,
    fence: 1,
    hasOlder: false,
    latestTurn: turn,
    liveCursor: { epoch, sequence: seq },
    actionablePromptIds: [],
    queuedMessages: [],
    items: Array.from({ length: initial }, (_, i) => tool(i + 1, i + 1 < initial)),
  };
  if (windowCursor) {
    page.window = { nextCursor: page.liveCursor };
    delete page.liveCursor;
  }
  const posts = [];
  let push;
  const live = createLive(
    {
      panels: {
        post(name, data, to) {
          assert.equal(name, "grid.changed");
          assert(Buffer.byteLength(JSON.stringify(data)) <= 240 * 1024);
          if (refusePost?.()) throw new Error("simulated post refusal");
          posts.push({ data, to });
        },
      },
    },
    undefined,
    {
      postClock: () => {
        hook?.();
        return Date.now();
      },
      setPostTimer: setTimeout,
      clearPostTimer: clearTimeout,
      connect: async () => ({
        credential: "fixture",
        close() {},
        subscribe(sessionId, send) {
          assert.equal(sessionId, sid);
          push = send;
          send({ type: "snapshot", sessionId, page: structuredClone(page) });
          return () => {};
        },
      }),
    },
  );
  t.after(() => live.dispose());
  const grid = createGrid(
    async () => structuredClone(host),
    async (runtime, method, input) => {
      assert.equal(method, "agentSession.history");
      assert.equal(input.sessionId, sid);
      return { ok: true, page: structuredClone(page) };
    },
    live,
  );
  await live.configure({ action: "connect", code: "orca://pair?code=synthetic" }, host.runtimeId);
  await grid.list({ fresh: true });
  live.show({ ids: [id], shellRuns: opt, verify, activities }, panel);
  const read = () => grid.read({ id, limit }, undefined, panel);
  const first = await read();
  assert.equal(first.entries.at(-1)?.itemId, "tool-" + seq);
  const tick = (ms = 180) => t.mock.timers.tick(ms);
  function receive(items, extras = {}) {
    const cursor = { epoch, sequence: seq };
    page.liveCursor = cursor;
    page.items = page.items.filter((r) => !items.some((i) => i.itemId === r.itemId)).concat(items);
    push({
      type: "batch",
      sessionId: sid,
      batch: { items: structuredClone(items), removedItemIds: [], submissions: [], cursor },
      ...extras,
    });
  }
  function next(extras = {}) {
    const closed = tool(seq, true);
    closed.revision = page.items.at(-1).revision + 1;
    closed.body.output.head = page.items.at(-1).body.output.head;
    receive([closed, tool(++seq)], extras);
  }
  function separate(between, extras = {}) {
    const closed = tool(seq, true, page.items.at(-1).body.output.head);
    closed.revision = page.items.at(-1).revision + 1;
    receive([closed], extras);
    between?.();
    receive([tool(++seq)]);
  }
  function append(text) {
    const prior = page.items.at(-1);
    const updated = tool(seq, false, prior.body.output.head + text);
    updated.revision = prior.revision + 1;
    receive([updated]);
  }
  function reply() {
    receive([{
      itemId: "reply",
      sequence: ++seq,
      revision: 1,
      turnScope: { kind: "turn", turnItemId: turn.itemId },
      body: { kind: "message", role: "assistant", blocks: [{ type: "text", text: "첫 답변" }] },
    }]);
  }
  function take() {
    tick();
    assert.equal(posts.length, 1);
    return posts.shift();
  }
  return {
    first,
    read,
    tick,
    next,
    separate,
    append,
    reply,
    take,
    posts,
    host,
    live,
    agent,
    grid,
    page,
    push,
    receive,
  };
}

// Status changes normally precede the first text of a new reply.
const progress = (text) => ({ activity: { turnId: turn.turn.turnId, text } });

test("the first status can match the window cursor when no live cursor was supplied", async (t) => {
  const f = await fixture(t, { activities: true, windowCursor: true });
  f.receive([], progress("작성 중"));
  f.tick(12);
  assert.equal(f.posts.shift().data.appends?.[0].role, "activity");
  f.tick(48);
  f.reply();
  f.tick(12);
  assert.deepEqual(f.posts.shift().data, { ids: [id] });
});

test("a full read cannot carry activity across turns or accept another turn's label", async (t) => {
  const f = await fixture(t, { activities: true });
  f.receive([], progress("이전 작업"));
  f.take();
  f.receive([], { latestTurn: { itemId: "turn-b", turn: { ...turn.turn, turnId: "b" } } });
  assert.notEqual((await f.read()).activity, "이전 작업");
  f.receive([], progress("다른 작업"));
  assert.notEqual((await f.read()).activity, "다른 작업");
  f.receive([], { activity: { text: "이전 버전의 알림" } });
  assert.equal((await f.read()).activity, "이전 버전의 알림");
});

test("an activity update leaves the next full read available to the new reply", async (t) => {
  const f = await fixture(t, { activities: true, verify: true });
  const { ownerToken, scope, activeTurn, liveRevision: from } = f.first;
  f.receive([], progress("Drafting a response"));
  f.tick(12);
  const { data, to } = f.posts.shift();
  assert.deepEqual(to, { panel });
  assert.ok(data.appends?.[0].to);
  assert.deepEqual(data, {
    ids: [id],
    appends: [{
      id, ownerToken, scope, activeTurn, from, to: data.appends[0].to,
      role: "activity", text: "Drafting a response",
    }],
  });
  assert.notEqual(data.appends[0].to, from);
  f.tick(48);
  f.reply();
  f.tick(12);
  assert.deepEqual(f.posts.splice(0), [{ data: { ids: [id] }, to: undefined }]);
  const latest = await f.read();
  assert.equal(latest.entries.at(-1).text, "첫 답변");
  assert.equal(latest.activity, "Drafting a response");
  f.tick(600);
  assert.deepEqual(f.posts, []);
});

test("only the latest activity is delivered and its revision is checked once", async (t) => {
  const f = await fixture(t, { activities: true, verify: true });
  f.receive([], progress("시작"));
  f.receive([], progress("답".repeat(300)));
  const { data, to } = f.take();
  assert.deepEqual(to, { panel });
  const [patch] = data.appends;
  assert.equal(patch.text, "답".repeat(256));
  assert.equal(patch.from, f.first.liveRevision);
  f.tick(800);
  assert.deepEqual(f.posts.splice(0), [
    { data: { ids: [id], checks: [{ id, revision: patch.to }] }, to: { panel } },
  ]);
  const after = await f.read();
  assert.equal(after.liveRevision, patch.to);
  assert.equal(after.activity, patch.text);
  assert.deepEqual(after.entries, f.first.entries);
});

test("a delivered activity preserves the projected command and output chain", async (t) => {
  const f = await fixture(t, { activities: true });
  f.receive([], progress("실행 중"));
  const [status] = f.take().data.appends;
  f.append(" 추가");
  const [append] = f.take().data.appends;
  assert.equal(append.from, status.to);
  f.next();
  const [run] = f.take().data.runs;
  assert.equal(run.from, append.to);
  const latest = await f.read();
  assert.equal(latest.liveRevision, run.to);
  assert.deepEqual(latest.entries, run.rows);
});

test("new text arriving during the initial gather uses one immediate full read", async (t) => {
  const f = await fixture(t, { activities: true });
  f.receive([], progress("작성 중"));
  f.tick(11);
  f.reply();
  f.tick(1);
  assert.deepEqual(f.posts, [{ data: { ids: [id] }, to: undefined }]);
  assert.equal((await f.read()).entries.at(-1).text, "첫 답변");
});

for (const [reason, extra, change] of [
  ["unrecognized metadata", { unknown: true }],
  ["retry", { activity: { ...progress("retry").activity, retry: { attempt: 1 } } }],
  ["other turn", { activity: { turnId: "old", text: "private" } }],
  ["missing turn", { activity: { text: "private" } }],
  ["turn end", { working: false }],
  ["empty label", progress("  ")],
  ["control character", progress("bad\0label")],
  ["approval", { actionablePromptIds: ["item"] }],
  ["changed fence", { fence: 2 }],
  ["queued message", { queuedMessages: [{ messageId: "queue-1" }] }],
  ["read before publication", {}, (f) => f.live.beginRead(id, panel)],
  ["hidden panel", {}, (f) => f.live.show({ ids: [] }, panel)],
  ["another panel", {}, (f) => f.live.show({ ids: [id], activities: true }, "other")],
  ["revoked opt-in", {}, (f) => f.live.show({ ids: [id], shellRuns: true }, panel)],
  ["connection loss", {}, (f) => f.live.offline()],
  ["another command", {}, (f) => f.next()],
  ["output suffix", {}, (f) => f.append("tail")],
]) {
  test("activity requires a full read with " + reason, async (t) => {
    const f = await fixture(t, { activities: true });
    f.receive([], { ...progress("작성 중"), ...extra });
    change?.(f);
    assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
  });
}

test("an activity received during an open read cannot borrow the previous grant", async (t) => {
  const f = await fixture(t, { activities: true });
  f.live.beginRead(id, panel);
  f.receive([], progress("작성 중"));
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
});

test("clearing activity reads the command label from native history", async (t) => {
  const f = await fixture(t, { activities: true });
  f.receive([], progress("작성 중"));
  f.take();
  f.receive([], { activity: null });
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
  assert.equal((await f.read()).activity, "Running a command");
});

test("a stale row filtered from the wire cannot become a progress patch", async (t) => {
  const f = await fixture(t, { activities: true });
  f.receive([{ ...tool(1, false, "discarded"), revision: 0 }], progress("작성 중"));
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
  assert.deepEqual((await f.read()).entries, f.first.entries);
});

test("the first empty batch can reorder a freshly read snapshot", async (t) => {
  const f = await fixture(t, { activities: true, initial: 2 });
  f.push({ type: "reset", sessionId: sid, page: { ...f.page, items: [...f.page.items].reverse() } });
  const before = await f.read();
  f.receive([], progress("작성 중"));
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
  assert.notDeepEqual((await f.read()).entries, before.entries);
});

test("activities require an opted-in panel with a full projection", async (t) => {
  const f = await fixture(t, { limit: 50, activities: true });
  f.receive([], progress("작성 중"));
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
  f.live.show({ ids: [id], shellRuns: true }, panel);
  await f.grid.read({ id }, undefined, panel);
  f.receive([], progress("다른 작업"));
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
});

test("a failed activity post never grants its revision to a later output", async (t) => {
  let attempts = 0;
  const f = await fixture(t, { activities: true, refusePost: () => ++attempts === 1 });
  f.receive([], progress("작성 중"));
  f.tick(12);
  f.append("tail");
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
  assert.equal(attempts, 2);
});

test("bounded targeted command updates equal a fresh read across a 100-row shift", async (t) => {
  const f = await fixture(t, { initial: 99 });
  let before = f.first;
  for (let i = 0; i < 8; i++) {
    f.next();
    const { data, to } = f.take();
    assert.deepEqual(to, { panel });
    assert.deepEqual(data.ids, [id]);
    assert.equal(data.runs.length, 1);
    const [r] = data.runs;
    assert.deepEqual(
      Object.keys(r).sort(),
      [
        "id",
        "ownerToken",
        "scope",
        "activeTurn",
        "first",
        "count",
        "drop",
        "revision",
        "from",
        "to",
        "rows",
      ].sort(),
    );
    assert.equal(r.ownerToken, before.ownerToken);
    assert.equal(r.activeTurn, before.activeTurn);
    assert.equal(r.scope, before.scope);
    assert.equal(r.from, before.liveRevision);
    assert.equal(r.drop, i === 0 ? 0 : 1);
    assert.equal(r.count, before.entries.length);
    assert.equal(r.first, before.entries[0].itemId);
    assert.equal(r.revision, before.entries.at(-1).revision);
    const after = await f.read();
    const applied = before.entries.slice(r.drop, -1).concat(r.rows);
    assert.deepEqual(applied, after.entries);
    assert.equal(JSON.stringify(applied), JSON.stringify(after.entries));
    assert.equal(r.to, after.liveRevision);
    before = after;
  }
});

test("a burst spans completions and output suffixes without disclosing control fields", async (t) => {
  const f = await fixture(t);
  f.append(" 1");
  f.next();
  f.append(" 2");
  f.next();
  f.append(" 3");
  const { data, to } = f.take();
  assert.deepEqual(to, { panel });
  const [r] = data.runs;
  assert.equal(r.from, f.first.liveRevision);
  assert.equal(r.revision, 1);
  assert.equal(r.rows.length, 3);
  assert(!JSON.stringify(r).includes("turn-a"));
  f.append(" 이어짐");
  const change = f.take();
  assert.deepEqual(change.to, { panel });
  assert.equal(change.data.appends[0].from, r.to);
  assert.equal(change.data.appends[0].offset, r.rows.at(-1).output.length);
  assert.equal(change.data.appends[0].text, " 이어짐");
  const latest = await f.read();
  assert.deepEqual(latest.entries.slice(0, -1), r.rows.slice(0, -1));
  assert.equal(latest.entries.at(-1).output, r.rows.at(-1).output + " 이어짐");
});

test("separately delivered completions join only the immediately following start", async (t) => {
  const f = await fixture(t);
  f.append(" tail");
  f.separate(() => f.tick(2));
  f.separate();
  f.append(" last");
  const { data, to } = f.take();
  assert.deepEqual(to, { panel });
  const [run] = data.runs;
  const latest = await f.read();
  assert.equal(run.from, f.first.liveRevision);
  assert.equal(run.to, latest.liveRevision);
  assert.deepEqual(run.rows, latest.entries);
});

for (const condition of ["metadata", "read", "owner", "late"]) {
  test("a separate shell change takes the ordinary read path after " + condition, async (t) => {
    const f = await fixture(t);
    f.separate(
      () => {
        if (condition === "read") f.live.beginRead(id, panel);
        if (condition === "owner") f.live.show({ ids: [id], shellRuns: true }, "other");
        if (condition === "late") f.tick(100);
      },
      condition === "metadata" ? { activity: { text: "changed" } } : undefined,
    );
    f.tick(200);
    assert(f.posts.length);
    for (const p of f.posts) assert.deepEqual(p, { data: { ids: [id] }, to: undefined });
  });
}

for (const [what, settings, change] of [
  ["older panel", { opt: false }, () => {}],
  ["small history", { limit: 30 }, () => {}],
  ["second panel", {}, ({ live }) => live.show({ ids: [id], shellRuns: true }, "other")],
  ["hidden", {}, ({ live }) => live.show({ ids: [] }, panel)],
  ["lease disabled", {}, ({ live }) => live.show({ ids: [id] }, panel)],
  ["offline", {}, ({ live }) => live.offline()],
  [
    "new owner",
    {},
    async (f) => {
      f.agent.worktreeId = "other::dir";
      await f.grid.list({ fresh: true });
    },
  ],
  ["stale approval", {}, (f) => f.tick(4000)],
]) {
  test("command rows not delivered to " + what, async (t) => {
    const f = await fixture(t, settings);
    if (what === "stale approval") change(f);
    f.next();
    if (what !== "stale approval") await change(f);
    f.tick(200);
    for (const post of f.posts) {
      assert.deepEqual(post.data, { ids: [id] });
      assert.equal(post.to, undefined);
    }
    assert(f.posts.length);
  });
}
test("an intervening read or action cannot authorize a pending run", async (t) => {
  const f = await fixture(t);
  f.next();
  f.live.beginRead(id, panel);
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
  await f.read();
  f.next({ actionablePromptIds: ["private"] });
  assert.deepEqual(f.take(), { data: { ids: [id] }, to: undefined });
});

for (const kind of ["run", "append", "activity"]) {
  test("check only the newest revision after a quiet period of " + kind + " updates", async (t) => {
    const f = await fixture(t, { verify: true, activities: true });
    let final;
    for (let i = 0; i < 6; i++) {
      if (kind === "run") f.next();
      else if (kind === "activity") f.receive([], progress("진행 " + i));
      else f.append(" suffix");
      const { data } = f.take();
      final = (data.runs ?? data.appends)[0].to;
    }
    f.tick(550);
    assert.deepEqual(f.posts.splice(0), [
      { data: { ids: [id], checks: [{ id, revision: final }] }, to: { panel } },
    ]);
    f.tick(3000);
    assert.deepEqual(f.posts, []);
  });
  test("a grant expiring while packing the " + kind + " cannot release its body", async (t) => {
    let clocks;
    const f = await fixture(t, {
      activities: true,
      hook() {
        if (clocks !== undefined && ++clocks === 2) t.mock.timers.setTime(Date.now() + 4);
      },
    });
    f.tick(2487);
    if (kind === "run") f.next();
    else if (kind === "activity") f.receive([], progress("작성 중"));
    else f.append(" more");
    clocks = 0;
    f.tick(12);
    assert.equal(Date.now(), 1700000002503);
    assert.deepEqual(f.posts, [{ data: { ids: [id] }, to: undefined }]);
  });
}

for (const reason of ["reread", "multi-panel", "disabled", "close"]) {
  test("cancel the idle check on " + reason, async (t) => {
    const f = await fixture(t, { verify: true });
    f.next();
    f.take();
    if (reason === "reread") await f.read();
    if (reason === "multi-panel") {
      f.live.show({ ids: [id], verify: true }, "other");
      f.live.show({ ids: [] }, "other");
    }
    if (reason === "disabled") f.live.show({ ids: [id], shellRuns: true }, panel);
    if (reason === "close") f.live.dispose();
    f.tick(1000);
    assert.deepEqual(f.posts, []);
  });
}

test("a missing final invalidation gets one ID-only retry, without a new grant", async (t) => {
  const f = await fixture(t, { verify: true });
  f.next({ activity: { text: "another state" } });
  const notice = { data: { ids: [id] }, to: undefined };
  assert.deepEqual(f.take(), notice);
  f.tick(600);
  assert.deepEqual(f.posts.splice(0), [notice]);
  f.tick(5000);
  assert.deepEqual(f.posts, []);
});

test("a refused post is recovered by ID and never advances the unsent revision", async (t) => {
  let attempts = 0;
  const f = await fixture(t, { refusePost: () => ++attempts === 1 });
  f.next();
  f.tick(20);
  f.append("more");
  f.tick(100);
  assert.deepEqual(f.posts, [{ data: { ids: [id] }, to: undefined }]);
  assert.equal(attempts, 2);
});

test("permanent post refusal stops retrying until another real update", async (t) => {
  let attempts = 0;
  const f = await fixture(t, { verify: true, refusePost: () => ++attempts });
  f.next();
  for (let i = 0; i < 20; i++) f.tick(200);
  assert.equal(attempts, 2);
});

// A burst in one pane and a fresh command in another can have different
// soft deadlines. A single global post interval still applies to both.
test("busy panes share an eligible post and do not alternate entire frames", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1700000000000 });
  const ids = ["first-busy", "second-busy"];
  const targets = new Map(
    ids.map((sessionId) => [sessionId, { sessionId, runtimeId: "host", worktreeId: "project" }]),
  );
  const posts = [];
  const handles = new Map();
  const live = createLive(
    {
      panels: {
        post(name, data, to) {
          posts.push({ time: Date.now(), name, data, to });
        },
      },
    },
    undefined,
    {
      postClock: Date.now,
      setPostTimer: setTimeout,
      clearPostTimer: clearTimeout,
      connect: async () => ({
        credential: "fixture",
        close() {},
        subscribe(sessionId, push) {
          handles.set(sessionId, push);
          push({
            type: "snapshot",
            sessionId,
            page: {
              sessionId,
              epoch,
              working: true,
              latestTurn: turn,
              fence: 1,
              items: [tool(1)],
              liveCursor: { epoch, sequence: 1 },
              actionablePromptIds: [],
              queuedMessages: [],
            },
          });
          return () => handles.delete(sessionId);
        },
      }),
    },
  );
  t.after(() => live.dispose());
  await live.configure({ action: "connect", code: "orca://pair?code=fixture" }, "host");
  live.show({ ids, shellRuns: true }, panel);
  live.reconcile("host", targets, () => true);
  for (const key of ids) {
    const ticket = live.beginRead(key, panel);
    const frame = live.watch(key, targets.get(key), panel);
    live.confirm(key, panel, frame, ticket, {
      entries: [
        {
          itemId: "tool-1",
          sequence: 1,
          revision: 1,
          kind: "tool",
          name: "shell",
          state: "running",
          turn: "active",
        },
      ],
      renew() {},
      current: () => true,
      room: 400000,
      view: { activeTurn: "active", scope: "scope-" + key, ownerToken: "owner-" + key },
    });
  }
  function burst(key, n) {
    for (let i = n; i < n + 2; i++) {
      handles.get(key)({
        type: "batch",
        sessionId: key,
        batch: {
          cursor: { epoch, sequence: i + 1 },
          items: [tool(i, true), tool(i + 1)],
          removedItemIds: [],
          submissions: [],
        },
      });
    }
  }
  burst(ids[0], 1);
  t.mock.timers.tick(12);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].data.runs[0].rows.length, 3);
  burst(ids[0], 3);
  burst(ids[1], 1);
  t.mock.timers.tick(55);
  assert.equal(posts.length, 1);
  t.mock.timers.tick(1);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1].to, { panel });
  assert.deepEqual(
    posts[1].data.runs.map((r) => r.id),
    ids,
  );
  assert.deepEqual(
    posts[1].data.runs.map((r) => r.rows.at(-1).sequence),
    [5, 3],
  );
  burst(ids[0], 5);
  burst(ids[1], 3);
  t.mock.timers.tick(82);
  assert.equal(posts.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual(
    posts[2].data.runs.map((r) => r.id),
    ids,
  );
  assert.equal(posts[2].time - posts[1].time, 83);
});
