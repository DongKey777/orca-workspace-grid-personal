import { assert, test } from "orca/testing";
import { createHash } from "node:crypto";
import { createGrid } from "./grid.mjs";
import { replyAppend, retainLiveItems, shellStep } from "./live-append.mjs";
import { nativeHistory } from "./native-chat.mjs";
import { createAgentSessionTextAppendReader } from "./stream-text.mjs";
import { mergeEvent } from "./stream.mjs";

const sessionId = "unit_chat_0000";
const epoch = "ep-0";
const target = { sessionId, agent: "codex", runtimeId: "runtime-0", worktreeId: "repo::test" };
const hash = (text) => createHash("sha256").update(text).digest("hex");
const output = (head) => ({
  head,
  byteLength: Buffer.byteLength(head),
  digest: hash(head),
  truncated: false,
});
function command(itemId, sequence) {
  return {
    itemId,
    sequence,
    revision: 1,
    observedAt: 1700000000000 + sequence * 300,
    turnScope: { kind: "turn", turnItemId: "t-19" },
    body: {
      kind: "tool-call",
      name: "shell",
      state: "running",
      callId: itemId,
      input: { command: "echo " + itemId, cwd: null },
      output: output("출력 " + itemId),
    },
  };
}

// Same live payload as a completed command and a new command in the stream
// fixture. The preceding messages are deliberately not shell rows.
function fixture(size = 97, added = 1) {
  const prefix = Array.from({ length: size - 1 }, (_, i) => ({
    itemId: "item-" + i,
    sequence: i + 1,
    revision: 1,
    body: { kind: "message", role: "assistant", blocks: [{ type: "text", text: "이전 " + i }] },
  }));
  const prior = command("live-0", size);
  const before = {
    sessionId,
    epoch,
    working: true,
    fence: 1,
    items: prefix.concat(prior),
    queuedMessages: [],
    actionablePromptIds: [],
    submissions: [],
    hasOlder: false,
    latestTurn: { itemId: "t-19", turn: { startedAt: 1, state: "running", turnId: "turn0" } },
    liveCursor: { epoch, sequence: size },
    liveRevision: "before",
  };
  const closed = structuredClone(prior);
  closed.revision++;
  closed.body.state = "completed";
  const items = [closed];
  for (let i = 1; i <= added; i++) {
    const item = command("cmd-0-" + i, size + i);
    if (i < added) item.body.state = "completed";
    items.push(item);
  }
  const event = {
    type: "batch",
    sessionId,
    working: true,
    fence: 1,
    hostNow: 1700000003000,
    latestTurn: structuredClone(before.latestTurn),
    actionablePromptIds: [],
    batch: {
      cursor: { epoch, sequence: size + added },
      items,
      removedItemIds: [],
      submissions: [],
    },
  };
  return { before, event, prior, closed, next: items.at(-1) };
}

function merge({ before, event }) {
  const after = mergeEvent(before, event);
  if (after) after.liveRevision = "after";
  return after;
}

// Feed the same synthetic journal to the regular owner check, nativeHistory
// and 100-entry grid.read projection, including its real byte and cursor logic.
function reader() {
  const h = hash(sessionId);
  const leaf = [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
  const agent = {
    kind: "chat",
    agent: target.agent,
    worktreeId: target.worktreeId,
    hostId: "local",
    orcaSessionId: sessionId,
    paneKey: "structured-agent-session-" + sessionId + ":" + leaf,
  };
  let page;
  const grid = createGrid(
    async ([verb]) => {
      assert.equal(verb, "list");
      return { runtimeId: target.runtimeId, agents: [agent] };
    },
    async (_, method) => {
      assert.equal(method, "agentSession.history");
      return { ok: true, page };
    },
    { watch: () => page, reconcile() {} },
  );
  return (source) => {
    page = source;
    return grid.read({ id: sessionId, limit: 100 }, undefined, "test-panel");
  };
}

async function verify(f) {
  const { before, event } = f;
  const after = merge(f);
  const step = shellStep(before, after, event);
  assert.ok(step);
  assert.equal(replyAppend(before, after, event), undefined);
  const read = reader();
  const old = await read(before);
  const current = await read(after);
  const raw = await nativeHistory(
    assert.fail,
    target,
    sessionId,
    100,
    { bind: () => assert.fail },
    after,
  );
  assert.equal(raw.activeTurn, current.activeTurn);
  assert.equal(current.activeTurn, old.activeTurn);
  assert.equal(current.turnKey, old.turnKey);
  assert.equal(current.activity, old.activity);
  assert.deepEqual(current.queue, old.queue);
  const rows = current.entries.slice(-event.batch.items.length);
  assert.deepEqual(step, {
    from: before.liveRevision,
    to: after.liveRevision,
    turnItemId: before.latestTurn.itemId,
    revision: f.prior.revision,
    rows: rows.map(({ turn, ...row }) => {
      assert.equal(turn, raw.activeTurn);
      return row;
    }),
  });
  const reconstructed = old.entries
    .slice(0, -1)
    .concat(step.rows.map((row) => ({ ...row, turn: old.activeTurn })))
    .slice(-100);
  assert.deepEqual(reconstructed, current.entries);
  assert.equal(!!current.older, before.items.length + step.rows.length - 1 > 100);
  return step;
}

test("shell steps match full reads across the display and journal boundaries", async () => {
  for (const [size, count] of [
    [1, 1],
    [97, 1],
    [99, 1],
    [100, 1],
    [105, 32],
    [225, 1],
  ]) {
    const f = fixture(size, count);
    assert.equal(retainLiveItems(f.before.items), f.before.items);
    const after = merge(f);
    assert.equal(after.items.length, size === 225 ? 200 : size + count);
    await verify(f);
  }
});

test("a trimmed turn can change an otherwise identical retained entry", async () => {
  const f = fixture(225);
  const turn = f.before.items[0];
  turn.body = { kind: "turn", state: "completed", startedAt: 1000, completedAt: 3000 };
  const child = f.before.items[170];
  child.turnScope = { kind: "turn", turnItemId: turn.itemId };
  const read = reader();
  const after = merge(f);
  const retained = async (page) =>
    (await read(page)).entries.find((e) => e.itemId === child.itemId);
  assert.deepEqual((await retained(f.before)).settled, { seconds: 2, outcome: "done" });
  assert.equal((await retained(after)).settled, undefined);
  assert.equal(shellStep(f.before, after, f.event), undefined);
});

test("hidden journal records can make the visible window shorter than the row count", async () => {
  const f = fixture(225);
  for (const item of f.before.items.slice(1, 155))
    item.body = { kind: "status", turnLifecycle: true, text: "bookkeeping" };
  const read = reader();
  const after = merge(f);
  const old = await read(f.before);
  const current = await read(after);
  assert(old.entries.length < 100);
  assert.equal(old.entries[0].itemId, "item-0");
  assert.equal(current.entries[0].itemId, "item-155");
  assert.equal(shellStep(f.before, after, f.event), undefined);
});

test("a final decoded output and an empty new shell match the canonical projection", async () => {
  const f = fixture();
  const decode = createAgentSessionTextAppendReader({ textAppend: 1, toolOutputAppend: 1 });
  decode({ type: "snapshot", page: f.before });
  const base = f.prior.body.output.head;
  const extra = " 완료 💬";
  f.closed.body.output = { ...output(base + extra), head: "" };
  f.closed.textAppend = { from: base.length, text: extra };
  f.closed.body.exitCode = 0;
  f.closed.body.durationMs = 500;
  delete f.next.body.output;
  f.next.body.input = { cmd: "ls", workdir: "/not-forwarded" };
  f.event = decode(f.event);
  const step = await verify(f);
  assert.equal(step.rows[0].output, base + extra);
  assert.equal(step.rows[1].detail, "ls");
  assert(!("output" in step.rows[1]));
  assert(!JSON.stringify(step).includes("not-forwarded"));
});

test("shell steps keep only display fields, with optional input and no early output", async () => {
  const f = fixture(110, 3);
  delete f.prior.body.output;
  f.closed.body.output = { head: "last" };
  f.event.batch.items[1].body.input = "pwd";
  delete f.next.body.input;
  delete f.next.body.output;
  const step = await verify(f);
  assert.equal(step.rows[1].detail, "pwd");
  assert(!("detail" in step.rows.at(-1)));
  assert.equal(shellStep(f.before, merge(f), { ...f.event, type: "reset" }), undefined);
});

test("an empty bounded initial output is checked, then omitted as in a normal read", async () => {
  const f = fixture();
  f.next.body.output = output("");
  const step = await verify(f);
  assert(!("output" in step.rows[1]));
  f.next.body.output.digest = hash("wrong");
  assert.equal(shellStep(f.before, merge(f), f.event), undefined);
});

test("a completion without a new running command takes the regular read path", () => {
  const f = fixture(97, 0);
  const after = merge(f);
  assert.equal(shellStep(f.before, after, f.event), undefined);
  assert.equal(replyAppend(f.before, after, f.event), undefined);
});

test("absent and explicitly cleared queue publications are different", async () => {
  const f = fixture();
  delete f.before.queuedMessages;
  f.event.queuedMessages = null;
  const read = reader();
  assert.equal((await read(f.before)).queue, undefined);
  const after = merge(f);
  assert.deepEqual((await read(after)).queue.cards, []);
  assert.equal(shellStep(f.before, after, f.event), undefined);
  f.before.queuedMessages = null;
  await verify(f);
});

test("a shell step cannot cross a frame or unrelated journal change", () => {
  const cases = {
    "other session": (f) => (f.event.sessionId = "another-session"),
    "foreign item": (f) => (f.next.sessionId = "another-session"),
    "other epoch": (f) => (f.event.batch.cursor.epoch = "new"),
    "wrong cursor": (f) => f.event.batch.cursor.sequence++,
    "future cursor field": (f) => (f.event.batch.cursor.future = true),
    "future batch field": (f) => (f.event.batch.future = true),
    "future event field": (f) => (f.event.future = true),
    "bad host time": (f) => (f.event.hostNow = Infinity),
    "idle session": (f) => (f.event.working = false),
    "new fence": (f) => f.event.fence++,
    "new turn": (f) => (f.event.latestTurn.itemId = "t-20"),
    "child leader": (f) => (f.before.latestTurn.agentId = f.event.latestTurn.agentId = "child"),
    "wrong turn": (f) => (f.next.turnScope.turnItemId = "t-18"),
    "no turn": (f) => delete f.closed.turnScope,
    "non-running turn": (f) =>
      (f.before.latestTurn.turn.state = f.event.latestTurn.turn.state = "done"),
    activity: (f) => (f.event.activity = { text: "busy" }),
    "task now hidden": (f) => (f.before.backgroundTasks = { state: "monitoring" }),
    "cleared tasks": (f) => (f.event.backgroundTasks = null),
    queue: (f) => (f.event.queuedMessages = [{ messageId: "a" }]),
    paused: (f) => (f.event.queuePause = { reason: "paused" }),
    question: (f) => (f.event.actionablePromptIds = ["question"]),
    suggestion: (f) => (f.event.promptSuggestion = { text: "unexpected" }),
    removal: (f) => (f.event.batch.removedItemIds = ["item-0"]),
    submission: (f) => (f.event.batch.submissions = [{ clientMessageId: "sent" }]),
  };
  for (const [name, change] of Object.entries(cases)) {
    const f = fixture();
    change(f);
    assert.equal(shellStep(f.before, merge(f), f.event), undefined, name);
  }
});

test("untrusted shell shapes and conflicting identities require a read", () => {
  const cases = {
    gap: (f) => f.next.sequence++,
    sibling: (f) => (f.next.sequenceIndex = 1),
    reorder: (f) => f.event.batch.items.reverse(),
    "old id": (f) => (f.next.itemId = "item-0"),
    "duplicate id": (f) => (f.next.itemId = f.prior.itemId),
    "duplicate call": (f) => (f.next.body.callId = f.prior.body.callId),
    "oversized id": (f) => (f.next.itemId = "a".repeat(513)),
    "control id": (f) => (f.next.itemId = "a\nb"),
    "no advancement": (f) => (f.closed.revision = f.prior.revision),
    "mismatched call": (f) => (f.closed.body.callId = "other"),
    "different command": (f) => (f.closed.body.input.command = "pwd"),
    child: (f) => (f.next.agentId = "child"),
    truncated: (f) => (f.next.body.output.truncated = true),
    shortened: (f) => (f.prior.shortened = true),
    "wrong bytes": (f) => f.next.body.output.byteLength--,
    "corrupt prior": (f) => (f.prior.body.output.digest = hash("other")),
    "corrupt close": (f) => (f.closed.body.output.head += "!"),
    "unknown output": (f) => (f.next.body.output.data = "extra"),
    "long output": (f) => (f.next.body.output = output("나".repeat(12001))),
    "long input": (f) => (f.next.body.input.command = "a".repeat(6001)),
    file: (f) => (f.next.body.input.path = "/no"),
    image: (f) => (f.closed.body.outputImagePaths = ["/no.png"]),
    MCP: (f) => (f.next.body.mcpIdentity = "foreign"),
    "incomplete close": (f) => (f.closed.body.state = "running"),
    "no running shell": (f) => (f.next.body.state = "completed"),
    "unrecognized item": (f) => (f.next.hidden = true),
    "other tool": (f) => (f.next.body.name = "read"),
  };
  for (const [name, change] of Object.entries(cases)) {
    const f = fixture();
    change(f);
    assert.equal(shellStep(f.before, merge(f), f.event), undefined, name);
  }
  const many = fixture(97, 33);
  assert.equal(shellStep(many.before, merge(many), many.event), undefined);
});

test("only the exact journal merge can authorize a transition", () => {
  const f = fixture();
  const after = merge(f);
  for (const changed of [
    { ...after, items: after.items.slice(1) },
    { ...after, items: after.items.with(0, structuredClone(after.items[0])) },
    { ...after, items: after.items.with(-1, structuredClone(after.items.at(-1))) },
    { ...after, liveRevision: f.before.liveRevision },
    { ...after, hostNow: 0 },
    { ...after, hasOlder: true },
    { ...after, fence: 2 },
    { ...after, hasNewer: true },
  ])
    assert.equal(shellStep(f.before, changed, f.event), undefined);
});
