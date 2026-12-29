import { assert, test } from "orca/testing";
import { createChatLinks } from "./chat-links.mjs";
import { replyAppend } from "./live-append.mjs";
import { chatScope } from "./native-chat.mjs";
import { createLive } from "./stream.mjs";

const id = "test-slot";
const panel = "test-panel";
const target = { runtimeId: "fixture", sessionId: "session-a", worktreeId: "work-a" };
const { sessionId } = target;
const cursor = { epoch: "one", sequence: 7 };
const item = (text) => ({
  itemId: "reply",
  revision: 2,
  sequence: 7,
  body: { kind: "message", role: "assistant", blocks: [{ type: "text", text }] },
});
const metadata = {
  fence: 3,
  working: true,
  activity: { text: "작성 중" },
  backgroundTasks: { tasks: [] },
  latestTurn: { itemId: "turn", turn: { state: "running" } },
  queuedMessages: [{ messageId: "queued" }],
  queuePause: null,
  actionablePromptIds: [],
  asyncQuestionsSkippedThrough: "first",
};
const snapshot = () => ({
  type: "snapshot",
  sessionId,
  page: {
    sessionId,
    epoch: cursor.epoch,
    liveCursor: { ...cursor },
    items: [item("첫")],
    submissions: [],
    hasOlder: false,
  },
  ...structuredClone(metadata),
});
const batch = (fields = {}, changes = {}) => ({
  type: "batch",
  sessionId,
  batch: { cursor: { ...cursor }, items: [], removedItemIds: [], submissions: [], ...changes },
  ...fields,
});
const append = (from, text) => batch({}, { items: [{ ...item(""), textAppend: { from, text } }] });

async function fixture(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  let receive;
  const posted = [];
  const live = createLive({ panels: { post: (...args) => posted.push(args) } }, undefined, {
    postClock: Date.now,
    setPostTimer: setTimeout,
    clearPostTimer: clearTimeout,
    connect: async () => ({
      credential: "fixture",
      subscribe(session, push) {
        assert.equal(session, sessionId);
        receive = push;
        return () => {};
      },
      close() {},
    }),
  });
  t.after(() => live.dispose());
  await live.configure({ action: "connect", code: "orca://pair?code=fake" }, target.runtimeId);
  live.show({ ids: [id] }, panel);
  const current = () => live.watch(id, target, panel);
  const confirm = (page) => live.confirm(id, panel, page);
  const confirmed = () => live.confirmedFrame(id, target, panel);
  const flush = () => {
    t.mock.timers.tick(200);
    return posted.splice(0);
  };
  current();
  receive(snapshot());
  assert.deepEqual(flush(), [["grid.changed", { ids: [id] }]]);
  return { live, current, confirm, confirmed, receive, flush };
}

test("reply appends preserve interior whitespace and require an exact raw prefix", () => {
  function patch(previous, next) {
    const event = batch({}, { items: [item(next)] });
    const before = { ...snapshot().page, working: true, liveRevision: "a", items: [item(previous)] };
    const after = { ...before, liveRevision: "b", items: event.batch.items };
    return replyAppend(before, after, event);
  }
  const prefix = "\uFEFF  첫😀\n\t";
  const delta = { from: "a", to: "b", itemId: "reply", role: "assistant", offset: 3 };
  assert.deepEqual(patch(prefix, prefix + "둘  "), { ...delta, text: "\n\t둘" });
  assert.deepEqual(patch(prefix, prefix + " "), { ...delta, text: "" });
  assert.equal(patch(prefix, "첫😀\n\t둘"), undefined);
  assert.equal(patch(" \n", " \n첫"), undefined);
});

test("a same-cursor heartbeat between real text appends preserves one targeted update", async (t) => {
  const { current, confirm, confirmed, receive, flush } = await fixture(t);
  const base = current();
  confirm(base);
  receive(append(1, " 번"));
  receive(batch({ hostNow: 42, ...structuredClone(metadata) }));
  assert.equal(current().hostNow, 42);
  assert.equal(confirmed(), undefined);
  receive(append(3, "째"));
  const next = current();
  assert.equal(next.items[0].body.blocks[0].text, "첫 번째");
  assert.deepEqual(flush(), [
    [
      "grid.changed",
      {
        ids: [id],
        appends: [
          {
            id,
            role: "assistant",
            itemId: "reply",
            from: base.liveRevision,
            to: next.liveRevision,
            offset: 1,
            text: " 번째",
          },
        ],
      },
      { panel },
    ],
  ]);
  assert.equal(confirmed(), current());
});

test("an unchanged batch preserves an in-flight read but never confirms newer text", async (t) => {
  const { current, confirm, confirmed, receive, flush } = await fixture(t);
  const pending = current();
  receive(batch({ hostNow: 81 }));
  confirm(pending);
  assert.equal(confirmed(), current());
  receive(batch());
  receive(batch({ ...structuredClone(metadata), promptSuggestion: null, hostNow: 83 }));
  assert.equal(current().hostNow, 83);
  assert.equal(current().liveRevision, pending.liveRevision);
  assert.equal(confirmed(), current());
  assert.deepEqual(flush(), []);
  receive(append(1, " 번째"));
  receive(batch({ hostNow: 90 }));
  assert.equal(pending.hostNow, 83);
  confirm(pending);
  assert.equal(confirmed(), undefined);
  flush();
  assert.equal(confirmed(), current());
  t.mock.timers.tick(30_000);
  assert.equal(confirmed(), undefined);
});

test("heartbeats do not grant an unseen file link or renew a dropped panel", async (t) => {
  const { live, current, confirm, receive, flush } = await fixture(t);
  const scope = chatScope(target, cursor.epoch);
  const href = "/another/project/report.md";
  const links = createChatLinks(async () => ({ item: current().items[0] }), live.confirmedFrame);
  links.grant(panel, {
    id,
    scope,
    entries: [{ itemId: "reply", revision: 2, kind: "message", role: "assistant", text: "첫" }],
  });
  const verify = () => links.verify(panel, { id, scope, fromMessage: "reply", href }, target);
  confirm(current());
  receive(append(1, " [자료](" + href + ")"));
  receive(batch({ hostNow: 22 }));
  assert.equal(await verify(), false);
  flush();
  assert.equal(await verify(), true);
  receive(batch({ hostNow: 35 }));
  assert.equal(await verify(), true);
  live.show({ ids: ["other-chat"] }, "other-panel");
  assert.equal(await verify(), true);
  live.show({ ids: [] }, "other-panel");
  assert.equal(await verify(), true);
  live.show({ ids: [] }, panel);
  receive(batch({ hostNow: 50 }));
  assert.equal(await verify(), false);
});

test("a changed field, journal payload, reset or unrecognized wire field still invalidates the frame", async (t) => {
  const { current, confirm, confirmed, receive, flush } = await fixture(t);
  for (const event of [
    batch({ activity: { text: "다음" } }),
    batch({ backgroundTasks: { tasks: [{ id: "task-a" }] } }),
    batch({ queuedMessages: [] }),
    batch({ queuePause: { reason: "paused" } }),
    batch({ actionablePromptIds: ["question"] }),
    batch({ asyncQuestionsSkippedThrough: "next" }),
    batch({ fence: 4 }),
    batch({ latestTurn: { itemId: "turn", turn: { state: "completed" } } }),
    batch({ working: false }),
    batch({ promptSuggestion: { id: "hint", text: "계속하기" } }),
    batch({ promptSuggestion: null }),
    batch({ unknown: true }),
    batch({}, { extra: 1 }),
    batch({}, { cursor: { ...cursor, extra: 1 } }),
    batch({}, { submissions: [{ clientMessageId: "a" }] }),
    batch({}, { removedItemIds: ["reply"] }),
    batch({}, { items: [item("새 응답")] }),
    batch({}, { cursor: { ...cursor, sequence: 8 } }),
    snapshot(),
    { ...snapshot(), type: "reset" },
  ]) {
    const before = current();
    confirm(before);
    receive(event);
    assert.notEqual(current().liveRevision, before.liveRevision, JSON.stringify(event));
    assert.equal(confirmed(), undefined);
    assert.deepEqual(flush(), [["grid.changed", { ids: [id] }]]);
  }
});

for (const [reason, event] of [
  ["wrong session", batch({ sessionId: "other" })],
  ["wrong epoch", batch({}, { cursor: { ...cursor, epoch: "reset" } })],
  ["older cursor", batch({}, { cursor: { ...cursor, sequence: 6 } })],
]) {
  test("an empty batch still invalidates the subscription with " + reason, async (t) => {
    const { current, confirm, confirmed, receive, flush } = await fixture(t);
    confirm(current());
    receive(event);
    assert.equal(confirmed(), undefined);
    assert.equal(current(), null);
    assert.deepEqual(flush(), [["grid.changed", { ids: [id] }]]);
  });
}
