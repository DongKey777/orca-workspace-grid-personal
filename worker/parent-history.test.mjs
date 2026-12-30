import { assert, test } from "orca/testing";
import { createGrid } from "./grid.mjs";

const id = "parent_chat";
const sessionId = "parent_session";
const agent = {
  kind: "chat",
  hostId: "local",
  agent: "codex",
  orcaSessionId: id,
  worktreeId: "project",
  paneKey: `structured-agent-session-${sessionId}:8b1a8cca-c024-48e2-a071-4a526aa92e14`,
};

function conversation(live) {
  const items = [];
  const roster = [];
  const turn = { kind: "turn", turnId: "run", state: "running", startedAt: 1, userItemId: "row-1" };
  function append(body, agentId) {
    const sequence = items.length + 1;
    const row = {
      itemId: "row-" + sequence,
      sequence,
      revision: 1,
      turnScope: { kind: "turn", turnItemId: "row-2" },
      body,
      ...(agentId && { agentId }),
    };
    items.push(row);
    return row;
  }
  const say = (text, role = "assistant") =>
    append({ kind: "message", role, blocks: [{ type: "text", text }] });
  function announceUntil(count) {
    while (roster.length < count) {
      const n = roster.length + 1;
      const entry = { id: "child-" + n, label: "Review " + n, state: "working" };
      const { itemId, sequence, revision, body } = say("Agent started", "system");
      body.blocks.push({ type: "subagent", groupId: "review-group", ...entry });
      roster.push({ itemId, sequence, revision, entry });
    }
  }
  function activityUntil(end) {
    while (items.length < end) {
      const child = roster[items.length % roster.length];
      append(
        {
          kind: "tool-call",
          name: "shell",
          callId: "call-" + items.length,
          state: "completed",
          output: { head: "x".repeat(2700) },
        },
        child.entry.id,
      );
    }
  }
  say("Start", "user");
  append(turn);
  say("Plan");
  announceUntil(8);
  activityUntil(200);
  announceUntil(13);
  say("Reviewing");
  activityUntil(300);
  say("Checking");
  activityUntil(599);
  say("Summary");

  function page({ direction = "tail", limit = 200, cursor } = {}) {
    const end = cursor ? cursor.sequence - 1 : items.length;
    // Child activity can extend a 200-item tail to 400 rows. The initial snapshot
    // includes five announcements. The other eight roster entries lack the group.
    const size = direction === "tail" && limit === 200 ? 400 : limit;
    const start = Math.max(0, end - size);
    return {
      sessionId,
      epoch: "epoch",
      fence: 1,
      working: true,
      latestTurn: { itemId: "row-2", turn },
      liveCursor: { epoch: "epoch", sequence: items.length },
      actionablePromptIds: [],
      queuedMessages: [],
      direction,
      hasOlder: start > 0,
      hasNewer: end < items.length,
      items: items.slice(start, end),
      subagentRoster: roster.filter((row) => row.sequence <= start),
    };
  }
  const grid = createGrid(
    async () => ({ runtimeId: "local", agents: [agent] }),
    async (_, method, params) => {
      assert.equal(method, "agentSession.history");
      assert.equal(params.sessionId, sessionId);
      return { ok: true, page: page(params) };
    },
    live ? { watch: () => page(), reconcile() {} } : undefined,
  );
  return { grid, say };
}

for (const live of [false, true]) {
  const source = live ? "live" : "stored";
  test(`${source} parent messages and sibling group survive a child burst`, async () => {
    const { grid, say } = conversation(live);
    const messages = ["Start", "Plan", "Reviewing", "Checking", "Summary"];
    async function read(expected, ifVersion) {
      const view = await grid.read({ id, ifVersion }, undefined, "panel");
      assert.equal(!!view.live, live);
      const rows = view.entries;
      assert.deepEqual(rows.filter((r) => r.kind === "message").map((r) => r.text), expected);
      assert.ok(Buffer.byteLength(JSON.stringify(view)) < 1024 * 1024);
      assert.equal(rows.findIndex((r) => r.roster), 2);
      const members = rows.flatMap((r) => r.roster ?? []);
      assert.deepEqual(
        members.map((m) => m.label),
        Array.from({ length: 13 }, (_, i) => "Review " + (i + 1)),
      );
      const group = members[0].groupKey;
      assert.ok(group);
      assert.ok(members.every((m) => m.groupKey === group));
      const keys = new Set(members.map((m) => m.key));
      assert.equal(keys.size, 13);
      assert.deepEqual(new Set(rows.filter((r) => r.agentKey).map((r) => r.agentKey)), keys);
      return { group, version: view.version };
    }
    const initial = await read(messages);
    say("Update");
    const updated = await read([...messages, "Update"], initial.version);
    assert.equal(updated.group, initial.group);
  });
}

test("a sibling announcement does not use up the parent's last message slot", async () => {
  const { grid } = conversation(true);
  const { entries } = await grid.read({ id, limit: 5 }, undefined, "panel");
  assert.deepEqual(
    entries.filter((row) => row.kind === "message").map((row) => row.text),
    ["Start", "Plan", "Reviewing", "Checking", "Summary"],
  );
  assert.equal(entries.flatMap((row) => row.roster ?? []).length, 13);
});
