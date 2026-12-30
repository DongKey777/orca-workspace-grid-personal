import { assert, test } from "orca/testing";
import { nativeHistory } from "./native-chat.mjs";
import { mergeEvent } from "./stream.mjs";
import { createParentWindow } from "./parent-window.mjs";

const target = {
  sessionId: "native_session", runtimeId: "runtime", worktreeId: "tree",
  generation: 1, agent: "codex",
};
const { sessionId } = target;
const epoch = "epoch";
const turn = { kind: "turn", state: "running", userItemId: "prompt", turnId: "run" };
const text = (text, role = "assistant") => ({ kind: "message", role, blocks: [{ type: "text", text }] });
const row = (sequence, itemId, body) => ({
  itemId, sequence, revision: 1, body, turnScope: { kind: "turn", turnItemId: "turn" },
});
const child = (n) => ({
  ...row(n, "step-" + n, text("activity " + n)), agentId: "agent-" + (n % 13),
});
const notices = Array.from({ length: 13 }, (_, i) =>
  row(i + 4, "notice-" + i, {
    kind: "message", role: "system",
    blocks: [{ type: "subagent", id: "agent-" + i, label: "agent", groupId: "group" }],
  }));
const subagentRoster = notices.map(({ itemId, sequence, revision }, i) => ({
  itemId, sequence, revision, entry: { id: "agent-" + i, label: "agent", state: "working" },
}));
const records = [
  row(1, "prompt", text("prompt", "user")), row(2, "turn", turn), row(3, "first", text("first")),
  ...notices, row(17, "second", text("second")), row(18, "third", text("third")),
  ...Array.from({ length: 581 }, (_, i) => child(19 + i)), row(600, "latest", text("latest")),
];
const tail = {
  sessionId, epoch, fence: 1, working: true, direction: "tail", hasOlder: true,
  latestTurn: { itemId: "turn", turn }, actionablePromptIds: [], queuedMessages: [],
  items: records.slice(-400), subagentRoster, liveCursor: { epoch, sequence: 600 },
};
const snapshot = (page) => mergeEvent(null, { type: "snapshot", sessionId, page });
const history = (rows) => async (runtimeId, method, { direction, cursor, limit }) => {
  assert.equal(runtimeId, target.runtimeId);
  assert.equal(method, "agentSession.history");
  assert.equal(direction, "before");
  const earlier = rows.filter((item) => item.sequence < cursor.sequence);
  return { ok: true, page: {
    sessionId, epoch, direction, items: earlier.slice(-limit), hasOlder: earlier.length > limit,
  } };
};

test("a child-heavy tail keeps five parent messages and the thirteen original announcements", async () => {
  const read = createParentWindow(history(records));
  const page = await read(target, snapshot(tail), 100);
  const projection = await nativeHistory(target, "chat", page, {
    images: { bind: () => () => {} }, live: true,
  });
  assert.deepEqual(
    projection.entries.filter((e) => e.kind === "message").map((e) => e.text),
    ["prompt", "first", "second", "third", "latest"],
  );
  const groups = projection.entries.flatMap((e) => e.roster ?? []).map((agent) => agent.groupKey);
  assert.equal(groups.length, 13);
  assert.ok(groups[0]);
  assert.equal(new Set(groups).size, 1);
  assert.deepEqual(page.items, records);
});

function advance(previous, items = [], removedItemIds = []) {
  const sequence = Math.max(previous.liveCursor.sequence, ...items.map((row) => row.sequence));
  return mergeEvent(previous, {
    type: "batch", sessionId,
    batch: { cursor: { epoch, sequence }, items, removedItemIds, submissions: [] },
  }, true);
}

test("a child-only tail advances past 2000 records without reading the same prefix again", async () => {
  const all = [...records, ...Array.from({ length: 1550 }, (_, i) => child(i + 601))];
  const requests = [];
  const read = createParentWindow((...args) => {
    requests.push(args[2].cursor.sequence);
    return history(all)(...args);
  });
  let live = snapshot(tail);
  for (let end = 600; end <= 2100; end += 100) {
    if (end > 600) live = advance(live, all.slice(end - 100, end));
    const page = await read(target, live, 100);
    assert.equal(page.items[0]?.itemId, "prompt");
    assert.equal(page.items.length, end);
    assert.equal(page.items.at(-1)?.sequence, end);
    assert.equal(page.currentTail, live);
  }
  assert.deepEqual(requests, [201]);
  requests.length = 0;
  const cold = await read({ ...target, generation: 2 }, live, 100);
  assert.equal(cold.items[0].itemId, "prompt");
  assert.equal(cold.items.length, 2100);
  assert.ok(requests.length > 1 && requests.length <= 10);
});

test("off-page edits and removals win over history, even at an unchanged cursor", async () => {
  const read = createParentWindow(history(records));
  const initial = snapshot(tail);
  const old = await read(target, initial, 100);
  const revised = { ...records[2], revision: 2, body: text("corrected") };
  const changed = advance(initial, [revised], ["notice-1", "second"]);
  const page = await read(target, changed, 100);
  assert.equal(page.items.find((row) => row.itemId === "first")?.body.blocks[0].text, "corrected");
  assert.ok(!page.items.some((row) => ["notice-1", "second"].includes(row.itemId)));
  assert.equal(page.items[0]?.itemId, "prompt");
  assert.equal(old.superseded(), true);
  const next = await read(target, advance(changed, [child(601)]), 100);
  assert.ok(!next.items.some((row) => ["notice-1", "second"].includes(row.itemId)));
  assert.equal(next.items.length, 599);
});

test("a same-epoch reset discards old parent rows and retires their delivery proof", async () => {
  let source = records;
  const read = createParentWindow((...args) => history(source)(...args));
  const first = snapshot(tail);
  const old = await read(target, first, 100);
  source = source.filter((r) => r.itemId !== "first");
  const next = mergeEvent(first, { type: "reset", sessionId, page: tail });
  const page = await read(target, next, 100);
  assert.ok(!page.items.some((r) => r.itemId === "first"));
  assert.equal(old.superseded(), true);
  assert.equal(page.items[0]?.itemId, "prompt");
});

test("live updates ahead of the continuous history window cannot hide their siblings", async () => {
  for (const window of [undefined, { oldest: { epoch, sequence: 201 } }]) {
    const read = createParentWindow(history(records));
    const changed = { ...notices[3], revision: 2 };
    const page = await read(target, {
      ...tail, window, items: [records[1], changed, notices[9], ...tail.items],
    }, 100);
    assert.equal(page.items.length, records.length);
    assert.deepEqual(page.items.map((r) => r.itemId), records.map((r) => r.itemId));
    assert.equal(page.items.find((row) => row.itemId === changed.itemId).revision, 2);
  }
});

test("a long child-only flood keeps sparse parents and an exclusive cursor into every skipped step", async () => {
  const all = [...records, ...Array.from({ length: 5100 }, (_, i) => child(i + 601))];
  const read = createParentWindow(history(all));
  let live = snapshot({ ...tail, items: all.slice(-400), liveCursor: { epoch, sequence: 5700 } });
  for (const last of [5700, 5701]) {
    const page = await read(target, live, 100);
    assert.equal(page.hasOlder, true);
    assert.ok(page.contiguousStart > 600);
    const parents = page.items.filter((row) => !row.agentId);
    assert.deepEqual(parents, records.filter((row) => !row.agentId));
    const steps = page.items.filter((row) => row.agentId);
    assert.equal(steps[0].sequence, page.contiguousStart);
    assert.equal(steps.length, last - page.contiguousStart + 1);
    assert.ok(steps.length <= 4096 + live.items.length);
    live = advance(live, [child(last + 1)]);
  }
  live = advance(live, [], ["notice-1", "third"]);
  const removed = await read(target, live, 100);
  assert.ok(!removed.items.some((row) => ["notice-1", "third"].includes(row.itemId)));
  const reset = mergeEvent(live, {
    type: "reset", sessionId, page: { ...tail, items: [child(11)], hasOlder: false },
  });
  assert.equal(await read(target, reset, 100), reset);
  assert.ok(removed.superseded());
});

test("ordinary tails and already-visible parent anchors need no history requests", async () => {
  let calls = 0;
  const read = createParentWindow(() => { calls++; });
  for (const page of [
    { ...tail, hasOlder: false },
    { ...tail, items: [records.at(-1)] },
    { ...tail, items: records.slice(0, 100) },
    { ...tail, items: [...records.slice(0, 3), child(30)], subagentRoster: [] },
  ]) assert.equal(await read(target, page, 100), page);
  assert.equal(calls, 0);
});

test("a stalled or foreign page leaves the original current control state and cursor intact", async () => {
  const before = await history(records)(target.runtimeId, "agentSession.history", {
    direction: "before", limit: 200, cursor: { epoch, sequence: 201 },
  });
  for (const bad of [
    { sessionId: "foreign" }, { epoch: "new" }, { direction: "tail" },
    { items: [{ ...records[0], sequence: -1 }] },
    { items: [child(201)] }, { items: [child(15), child(10)] },
    { items: [] }, { items: [{ sequence: 3, itemId: "bad" }] },
    { items: [records[0], records[0]] },
  ]) {
    const read = createParentWindow(async () => ({ ...before, page: { ...before.page, ...bad } }));
    assert.equal(await read(target, tail, 100), tail);
  }
  const read = createParentWindow(async () => ({
    ok: true, page: {
      ...before.page, fence: 55, working: false, actionablePromptIds: ["old"],
      latestTurn: null, queuedMessages: [{ messageId: "other" }],
    },
  }));
  const page = await read(target, tail, 100);
  assert.equal(page.currentTail, tail);
  assert.equal(page.fence, tail.fence);
  assert.equal(page.working, tail.working);
  assert.equal(page.latestTurn, tail.latestTurn);
  assert.equal(page.actionablePromptIds, tail.actionablePromptIds);
  assert.equal(page.queuedMessages, tail.queuedMessages);
});

test("a reader can cancel a coalesced fill without affecting the other reader's next refresh", async () => {
  const wait = Promise.withResolvers();
  let calls = 0;
  const read = createParentWindow(async (...args) => {
    calls++;
    await wait.promise;
    return history(records)(...args);
  });
  const live = snapshot(tail);
  const first = read(target, live, 100);
  const controller = new AbortController();
  const second = read(target, live, 100, controller.signal);
  controller.abort();
  await assert.rejects(second, { code: "cancelled" });
  wait.resolve();
  assert.equal((await first).items.length, 600);
  const refreshed = await read(target, advance(live, [child(601)]), 100);
  assert.equal(refreshed.items.length, 601);
  assert.equal(calls, 1);
});

test("a reset during a pending backfill revokes it before publication", async () => {
  const wait = Promise.withResolvers();
  const read = createParentWindow(async (...args) => {
    await wait.promise;
    return history(records)(...args);
  });
  const live = snapshot(tail);
  const pending = read(target, live, 100);
  mergeEvent(live, { type: "reset", sessionId, page: { ...tail, epoch: "new" } });
  wait.resolve();
  const result = await pending;
  assert.ok(result.superseded());
  assert.equal(result.items, live.items);
});

test("the first live trim keeps the warm parent turn without waiting for native storage", async () => {
  let requests = 0;
  const read = createParentWindow(() => { requests++; });
  const start = snapshot({
    ...tail, hasOlder: false, items: records.slice(0, 400), liveCursor: { epoch, sequence: 400 },
    subagentRoster: [],
  });
  assert.equal(await read(target, start, 100), start);
  const latest = advance(start, records.slice(400));
  const page = await read(target, latest, 100);
  assert.equal(page.items.length, records.length);
  assert.equal(page.hasOlder, false);
  assert.equal(requests, 0);
});

test("a page of announcements alone does not exhaust the parent limit", async () => {
  const read = createParentWindow(history(records));
  const page = await read(target, { ...tail, items: notices, subagentRoster: [] }, 2);
  assert.equal(page.items[0].itemId, "prompt");
  assert.equal(page.items.length, 16);
});

test("a lone upsert of the prompt cannot hide the rest of the parent history", async () => {
  const read = createParentWindow(history(records));
  const initial = snapshot({ ...tail, window: { oldest: { epoch, sequence: 201 } } });
  await read(target, initial, 100);
  const latest = advance(initial, [{ ...records[0], revision: 2 }]);
  const page = await read(target, latest, 100);
  assert.equal(page.items.length, 600);
  assert.equal(page.items[0].revision, 2);
  assert.equal(page.hasOlder, false);
});

test("a moved parent item appears only once at the new sequence", async () => {
  const read = createParentWindow(history(records));
  const initial = snapshot(tail);
  await read(target, initial, 100);
  const moved = { ...records[2], revision: 2, sequence: 601 };
  const page = await read(target, advance(initial, [moved]), 100);
  assert.deepEqual(page.items.filter((row) => row.itemId === moved.itemId), [moved]);
});

test("the actual evicted rows include same-revision edits between reads and in the last batch", async () => {
  for (const simultaneous of [true, false]) {
    const read = createParentWindow(history(records));
    let live = snapshot(tail);
    await read(target, live, 100);
    const edit = { ...tail.items[0], body: text("corrected") };
    const next = Array.from({ length: 101 }, (_, i) => child(i + 601));
    if (simultaneous) live = advance(live, [edit, ...next]);
    else {
      live = advance(live, next.slice(0, 100));
      await read(target, live, 100);
      live = advance(live, [edit]);
      live = advance(live, next.slice(100));
    }
    const page = await read(target, live, 100);
    assert.deepEqual(page.items.find((row) => row.itemId === edit.itemId), edit);
  }
});

test("stored history rechecks its prefix when the same tail row changes in place", async () => {
  const all = records.slice();
  let calls = 0;
  const read = createParentWindow((...args) => { calls++; return history(all)(...args); });
  const stored = () => read(target, { ...tail, items: all.slice(-400) }, 100);
  await stored();
  all[2] = { ...all[2], body: text("revised"), revision: 2 };
  all[599] = { ...all[599], body: text("updated") };
  const page = await stored();
  assert.equal(page.items[2].revision, 2);
  for (let i = 0; i < 10; i++) {
    all[599] = { ...all[599], body: text("streaming " + i) };
    assert.equal((await stored()).items.at(-1).body.blocks[0].text, "streaming " + i);
  }
  assert.equal(calls, 2);
});

test("an old edit before a visible prompt cannot move the manual history cursor past a gap", async () => {
  let calls = 0;
  const read = createParentWindow(() => { calls++; });
  const prompt = row(201, "prompt", text("visible", "user"));
  const initial = snapshot({
    ...tail, items: [prompt, ...tail.items.slice(1)], subagentRoster: [],
    window: { oldest: { epoch, sequence: 201 } },
  });
  const latest = advance(initial, [{ ...records[2], revision: 2 }]);
  const page = await read(target, latest, 100);
  assert.equal(page.contiguousStart, 201);
  assert.equal(page.items[0].revision, 2);
  assert.equal(calls, 0);
});

test("a deleted item can re-enter the live journal and survive the next trim", async () => {
  const read = createParentWindow(history(records));
  const first = snapshot(tail);
  await read(target, first, 100);
  const removed = advance(first, [], ["first"]);
  await read(target, removed, 100);
  const restored = advance(removed, [row(601, "first", text("restored"))]);
  const trimmed = advance(restored, Array.from({ length: 500 }, (_, i) => child(i + 602)));
  const page = await read(target, trimmed, 100);
  assert.equal(page.items.find((r) => r.itemId === "first")?.sequence, 601);
});

test("off-page correction pressure does not permanently disable the parent window", async () => {
  const all = [...records, ...Array.from({ length: 4700 }, (_, i) => child(i + 601))];
  const live = snapshot({
    ...tail, liveCursor: { epoch, sequence: 5300 }, items: all.slice(-400),
  });
  const updates = all.slice(600, 4800).map((item) => ({ ...item, revision: 2 }));
  const next = advance(live, updates);
  const page = await createParentWindow(history(all))(target, next, 100);
  assert.equal(page.items[0]?.itemId, "prompt");
  assert.equal(page.items.at(-1)?.sequence, 5300);
});

test("an out-of-window prompt cannot hide absent roster sources on hosts without a window cursor", async () => {
  const read = createParentWindow(history(records));
  const items = [{ ...records[0], revision: 2 }, notices[2], ...tail.items];
  const page = await read(target, { ...tail, items }, 100);
  assert.equal(page.items.length, 600);
  assert.equal(page.items[0].revision, 2);
});
