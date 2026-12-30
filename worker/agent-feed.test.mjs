import { assert, test } from "orca/testing";
import { createAgentFeeds, trimAgentFeeds } from "./agent-feed.mjs";
import { createHistoryDetails } from "./history-detail.mjs";
import { nativeHistory } from "./native-chat.mjs";

const id = "test_chat";
const panel = "panel";
const sessionId = "test_session";
function child(sequence, output = "text", agentId = "hidden-child") {
  return {
    itemId: "row-" + sequence, sequence, revision: 1, agentId,
    turnScope: { kind: "turn", turnItemId: "turn" },
    body: { kind: "tool-call", name: "shell", output: { head: output } },
  };
}

function fixture() {
  const state = {
    target: { runtimeId: "runtime", worktreeId: "tree", sessionId, agent: "codex", generation: 1 },
    epoch: "epoch",
    calls: [],
    items: new Map(),
  };
  async function native(_, method, params) {
    state.calls.push(method);
    assert.equal(params.sessionId, sessionId);
    if (method === "agentSession.item") return { item: state.items.get(params.itemId) };
    assert.equal(method, "agentSession.history");
    if (params.direction === "before") {
      assert.equal(params.cursor.epoch, state.epoch);
      assert.ok(params.limit > 0 && params.limit <= 200);
      const items = [...state.items.values()]
        .filter((row) => row.sequence < params.cursor.sequence)
        .sort((a, b) => a.sequence - b.sequence)
        .slice(-params.limit);
      return { ok: true, page: { sessionId, epoch: state.epoch, direction: "before", items } };
    }
    assert.equal(params.direction, "tail");
    assert.equal(params.limit, 1);
    await state.block?.();
    return { ok: true, page: { sessionId, epoch: state.epoch, items: [] } };
  }
  const targetFor = async () => state.target;
  const details = createHistoryDetails(native, targetFor);
  const feeds = createAgentFeeds(native, targetFor, details);
  async function publish(items, { earlier = false, retained, start, caller = panel } = {}) {
    for (const item of items) state.items.set(item.itemId, item);
    const page = { sessionId, epoch: state.epoch, fence: 1, working: true, items };
    const raw = await nativeHistory(state.target, id, page, {
      images: { bind: () => () => {} }, feeds, live: true,
    });
    const entries = raw.entries.filter((row) => start === undefined || row.sequence >= start);
    const source = raw.agentFeeds && trimAgentFeeds(raw.agentFeeds, entries, start !== undefined);
    const { scope } = raw;
    const result = { id, scope, entries };
    details.grant(caller, result, earlier, retained);
    feeds.grant(caller, result, state.target, earlier, retained, source);
    const marker = entries.find((row) => row.agentFeed);
    const read = (params, owner = caller, signal) =>
      feeds.read({ id, scope, token: marker?.agentFeed, offset: 0, ...params }, signal, owner);
    const detail = ({ itemId, revision }, params) =>
      details.read({ id, scope, itemId, revision, offset: 0, ...params }, undefined, caller);
    return { entries, marker, read, detail };
  }
  return { state, publish };
}

test("collapsed feeds skip child bodies and control-only children", async () => {
  const { publish, state } = fixture();
  const output = child(1);
  let rendered = 0;
  output.body.input = { toJSON() { rendered++; return { value: "private argument" }; } };
  const control = {
    ...child(2, "", "other"),
    body: {
      kind: "message", role: "assistant",
      blocks: [
        { type: "image-ref", id: "private-image" },
        { type: "tool-call", name: "request_user_input_async", input: "private question" },
      ],
    },
  };
  const image = {
    ...child(3, "", "image-only"),
    body: {
      kind: "message", role: "user",
      blocks: [{ type: "image-ref", id: "private-image" }, { type: "text", text: "[Image #1]" }],
    },
  };
  const { entries, marker, read } = await publish([output, control, image]);
  assert.equal(rendered, 0);
  assert.equal(state.calls.length, 0);
  assert.equal(entries.length, 1);
  assert.doesNotMatch(JSON.stringify(entries), /private|hidden-child/);
  const result = await read();
  assert.equal(rendered, 1);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].detail, '{"value":"private argument"}');
  assert.equal(result.entries[0].turn, marker.turn);
  assert.equal(result.entries[0].recallable, false);
});

test("only a changed child's token rotates on a same-revision live edit", async () => {
  const { publish } = fixture();
  const items = [child(1, "first"), child(2, "second", "other")];
  const initial = await publish(items);
  const same = await publish(structuredClone(items));
  assert.deepEqual(same.entries, initial.entries);
  const next = await publish([child(1, "third"), structuredClone(items[1])]);
  assert.notEqual(next.marker.agentFeed, initial.marker.agentFeed);
  assert.equal(next.entries[1].agentFeed, initial.entries[1].agentFeed);
  await assert.rejects(initial.read(), { code: "not_permitted" });
  assert.equal((await next.read()).entries[0].output, "third");
});

test("hidden rows page by encoded bytes and only returned rows grant details across refreshes", async () => {
  const { publish, state } = fixture();
  const items = Array.from({ length: 48 }, (_, i) => child(i, "\u0003한".repeat(2500)));
  const full = "한".repeat(190000);
  items[0] = child(0, full);
  const view = await publish(items);
  await assert.rejects(view.detail(items[0]), { code: "not_permitted" });
  let part = await view.read();
  assert.ok(part.next > 0 && part.next < items.length);
  await assert.rejects(view.detail(items[part.next]), { code: "not_permitted" });
  const actual = [];
  for (;;) {
    assert.ok(Buffer.byteLength(JSON.stringify(part)) <= 240000);
    actual.push(...part.entries);
    if (part.next === undefined) break;
    part = await view.read({ offset: part.next });
  }
  assert.deepEqual(actual.map((row) => row.itemId), items.map((item) => item.itemId));
  assert.ok(actual.every((row) => row.shortened));
  const first = await view.detail(items[0]);
  assert.ok(first.total > first.content.length);
  const refreshed = await publish([...structuredClone(items), child(48, "more")]);
  const second = await view.detail(items[0], { offset: first.content.length, digest: first.digest });
  assert.equal(JSON.parse(first.content + second.content).output, full);
  await assert.rejects(view.read(), { code: "not_permitted" });
  await refreshed.detail(items.at(-1));
  await publish([child(0, "replaced")]);
  await assert.rejects(view.detail(items[0]), { code: "not_permitted" });
  assert.equal(state.calls.filter((method) => method === "agentSession.item").length, 2);
});

test("a clip separates adjacent feeds and retained details end with the browsing window", async () => {
  const { publish } = fixture();
  const root = { ...child(3), agentId: null, itemId: "parent" };
  const items = [child(1, "x".repeat(5000)), child(2), root, child(3), child(4)];
  const tail = await publish(items, { start: 3 });
  assert.deepEqual((await tail.read()).entries.map((row) => row.sequence), [3, 4]);
  const older = await publish(items.slice(0, 2), { earlier: true });
  assert.deepEqual((await older.read()).entries.map((row) => row.sequence), [1, 2]);
  const retained = new Set([older.marker.itemId]);
  await publish(items, { start: 3, retained });
  await older.detail(items[0]);
  assert.deepEqual((await tail.read()).entries.map((row) => row.sequence), [3, 4]);
  await publish(items, { start: 3, retained: new Set() });
  await assert.rejects(older.read(), { code: "not_permitted" });
  await assert.rejects(older.detail(items[0]), { code: "not_permitted" });
});

test("foreign, malformed, stale and revoked reads cannot release child activity", async () => {
  const { publish, state } = fixture();
  const view = await publish([child(1)]);
  await assert.rejects(view.read({}, "other"), { code: "not_permitted" });
  await assert.rejects(view.read({ scope: "b".repeat(64) }), { code: "not_permitted" });
  await assert.rejects(view.read({ token: "b".repeat(64) }), { code: "not_permitted" });
  await assert.rejects(view.read({}, panel, AbortSignal.abort()), { code: "cancelled" });
  for (const params of [{ offset: -1 }, { offset: 1 }, { token: "bad" }, { agentId: "hidden-child" }])
    await assert.rejects(view.read(params), { code: "invalid_params" });
  assert.equal(state.calls.length, 0);
  const target = state.target;
  state.target = { ...target, generation: 2 };
  await assert.rejects(view.read(), { code: "conflict" });
  state.target = target;
  state.epoch = "cleared";
  await assert.rejects(view.read(), { code: "conflict" });
  state.epoch = "epoch";
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  state.block = () => { waiting.resolve(); return release.promise; };
  const pending = view.read();
  await waiting.promise;
  await publish([]);
  release.resolve();
  await assert.rejects(pending, { code: "not_permitted" });
});

test("concurrent disclosures share the current epoch check", async () => {
  const { publish, state } = fixture();
  const view = await publish([child(1), child(2, "next", "other")]);
  const parts = await Promise.all(view.entries.map((marker) => view.read({ token: marker.agentFeed })));
  assert.deepEqual(parts.map((part) => part.entries[0].sequence), [1, 2]);
  assert.deepEqual(state.calls, ["agentSession.history"]);
});

test("a new generation cannot finish an old child's large detail transfer", async () => {
  const { publish, state } = fixture();
  const item = child(1, "x".repeat(190000));
  const view = await publish([item]);
  await view.read();
  const first = await view.detail(item);
  state.target = { ...state.target, generation: 2 };
  await assert.rejects(
    view.detail(item, { digest: first.digest, offset: first.content.length }),
    { code: "not_permitted" },
  );
});

test("a full latest range still allows a manually loaded earlier feed after refresh", async () => {
  const { publish } = fixture();
  const recent = Array.from({ length: 4096 }, (_, i) => child(i + 10));
  const latest = await publish(recent);
  const earlier = await publish([child(1)], { earlier: true });
  assert.equal((await earlier.read()).entries[0].sequence, 1);
  const refreshed = await publish(recent, { retained: new Set([earlier.marker.itemId]) });
  assert.equal(refreshed.marker.agentFeed, latest.marker.agentFeed);
  assert.equal((await earlier.read()).entries[0].sequence, 1);
});

test("an updated older marker retires the superseded token", async () => {
  const { publish } = fixture();
  const latest = await publish([child(2)]);
  const earlier = await publish([child(1, "old")], { earlier: true });
  const update = await publish([child(1, "new")], { earlier: true });
  assert.equal((await update.read()).entries[0].output, "new");
  assert.equal((await latest.read()).entries[0].sequence, 2);
  await assert.rejects(earlier.read(), { code: "not_permitted" });
});

test("a supplemented page cannot promote earlier prompts or background work to current controls", async () => {
  const currentTail = {
    sessionId, epoch: "epoch", fence: 2, working: false, actionablePromptIds: [],
    queuedMessages: [], items: [child(3)],
  };
  const older = [
    {
      itemId: "notice", sequence: 1, revision: 1,
      body: {
        kind: "message", role: "system",
        blocks: [{ type: "subagent", id: "older", state: "working", background: true }],
      },
    },
    {
      itemId: "approval", sequence: 2, revision: 1,
      body: { kind: "approval", title: "expired", resolution: { state: "pending" } },
    },
  ];
  const page = {
    ...currentTail, items: [...older, ...currentTail.items], currentTail,
    contiguousStart: 3, fence: 1, working: true, actionablePromptIds: ["approval"],
  };
  const target = { runtimeId: "rt", sessionId, agent: "codex", generation: 1 };
  const questions = { view(_, page) { assert.equal(page, currentTail); } };
  const view = await nativeHistory(target, id, page, {
    images: { bind: () => () => {} }, questions, live: true,
  });
  assert.equal(view.state, "done");
  assert.equal(view.fence, 2);
  assert.equal(view.firstSequence, 3);
  assert.equal(view.entries.find((row) => row.kind === "approval").pending, false);
  assert.deepEqual(view.workers, []);
});

test("older activity beyond the raw cache reloads one shared page with exact row permissions", async () => {
  const { publish, state } = fixture();
  await publish([child(10)]);
  const earlier = await publish(
    [child(4, "first"), child(5, "second", "other")],
    { earlier: true },
  );
  await publish([child(2, "x".repeat(7 * 1024 * 1024))], { earlier: true });
  await publish([child(1, "y".repeat(7 * 1024 * 1024))], { earlier: true });
  assert.equal(state.calls.length, 0);
  state.items.set("row-3", child(3, "unpublished"));
  const parts = await Promise.all(earlier.entries.map((row) => earlier.read({ token: row.agentFeed })));
  assert.deepEqual(parts.flatMap((part) => part.entries.map((row) => row.output)), ["first", "second"]);
  assert.deepEqual(state.calls, ["agentSession.history", "agentSession.history"]);
  state.items.set("row-4", { ...child(4, "replacement"), revision: 2 });
  await assert.rejects(earlier.read(), { code: "conflict" });
  state.items.set("row-4", child(4, "wrong agent", "other"));
  await assert.rejects(earlier.read(), { code: "conflict" });
});

test("a resumed pane keeps details and rejects same-revision edits to evicted rows", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { publish, state } = fixture();
  const item = child(3, "x".repeat(5000));
  const latest = await publish([item]);
  await latest.read();
  const earlier = await publish([child(1, "x".repeat(5000)), child(2)], { earlier: true });
  t.mock.timers.tick(120001);
  const resumed = await publish([structuredClone(item)], {
    retained: new Set([earlier.marker.itemId]),
  });
  assert.equal(resumed.marker.agentFeed, latest.marker.agentFeed);
  assert.equal(JSON.parse((await latest.detail(item)).content).output.length, 5000);
  state.items.set("row-2", child(2, "different output"));
  await assert.rejects(earlier.read(), { code: "conflict" });
  await assert.rejects(earlier.detail(child(1)), { code: "not_permitted" });
  state.items.set("row-2", child(2));
  assert.equal((await earlier.read()).entries.length, 2);
});

test("cancellation stops only one reader of a shared epoch proof", async () => {
  const { publish, state } = fixture();
  const view = await publish([child(1), child(2, "other", "second")]);
  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  state.block = () => { pending.resolve(); return release.promise; };
  const controller = new AbortController();
  const leaving = view.read({}, panel, controller.signal);
  const staying = view.read({ token: view.entries[1].agentFeed });
  await pending.promise;
  controller.abort();
  await assert.rejects(leaving, { code: "cancelled" });
  release.resolve();
  assert.equal((await staying).entries[0].output, "other");
  assert.equal(state.calls.length, 1);
});
