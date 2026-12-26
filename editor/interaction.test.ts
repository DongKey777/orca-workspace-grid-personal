import { assert, test } from "orca/testing";
import { firstNew, paneStatus, sessionStamp } from "./interaction";

test("only an unread completed reply changes the current dot to blue", () => {
  for (const state of ["done", "idle"]) {
    const row = { state, updatedAt: 1 };
    assert.equal(paneStatus(row, undefined, undefined), state);
    assert.equal(paneStatus(row, undefined, 0), "finished");
  }
  for (const state of ["working", "waiting", "blocked", "failed"]) {
    const row = { state, updatedAt: 1 };
    assert.equal(paneStatus(row, undefined, 1), state);
  }
});

test("new history can start and finish a turn before the session list catches up", () => {
  const list = { state: "done", updatedAt: 1 };
  const busy = { state: "working", stamp: sessionStamp(list) };
  assert.equal(paneStatus(list, busy, 0), "working");
  const running = { state: "working", updatedAt: 2 };
  const end = { state: "done", stamp: sessionStamp(running) };
  assert.equal(paneStatus(running, end, 0), "finished");
  assert.equal(paneStatus(running, end, undefined), "done");
  assert.equal(paneStatus({ ...running, updatedAt: 3 }, end, 0), "working");
  assert.equal(paneStatus({ ...list, state: "waiting" }, busy, 0), "waiting");
});

test("the native history's done fallback cannot hide a failure or request in the list", () => {
  for (const state of ["waiting", "blocked", "failed"]) {
    const row = { state, updatedAt: 7 };
    const fallback = { state: "done", stamp: sessionStamp(row) };
    assert.equal(paneStatus(row, fallback, 0), state);
  }
});

test("the unread marker follows a sliding history window and ignores tool completion", () => {
  const examples = ["one", "two", "three"].map((text) => ({ kind: "message", text }));
  assert.equal(firstNew(examples.slice(0, 2), examples.slice(1)), 1);
  assert.equal(firstNew(examples, examples), undefined);
  assert.equal(
    firstNew([{ kind: "tool", state: "running" }], [{ kind: "tool", state: "completed" }]),
    undefined,
  );
  assert.equal(firstNew(examples, examples.concat({ kind: "message", text: "four" })), 3);
});

test("the first reply in an already loaded empty chat is unread when away", () => {
  const mine = { kind: "message", role: "user", itemId: "ask", text: "질문" };
  const reply = { kind: "message", role: "assistant", itemId: "answer", text: "답변" };
  assert.equal(firstNew([], [mine]), undefined);
  assert.equal(firstNew([], [reply]), 0);
  assert.equal(firstNew([], [mine, reply]), 1);
});

test("growing streamed replies mark the same item, but the reader's own messages do not", () => {
  const reply = {
    kind: "message",
    role: "assistant",
    itemId: "assistant",
    sequence: 12,
    text: "첫",
  };
  const mine = { kind: "message", role: "user", itemId: "user", sequence: 13, text: "질문" };
  assert.equal(firstNew([reply], [reply, mine]), undefined);
  assert.equal(firstNew([reply, mine], [{ ...reply, text: "첫 문장" }, mine]), 0);
  assert.equal(firstNew([reply], [{ ...reply, timestamp: 42 }]), undefined);
  assert.equal(
    firstNew(
      [{ ...reply, kind: "tool", state: "running" }],
      [{ ...reply, kind: "tool", state: "done" }],
    ),
    undefined,
  );
});
test("unread follows a journal id across the 100-row boundary and clamps to the oldest surviving reply", () => {
  const rows = Array.from({ length: 130 }, (_, sequence) => ({
    sequence,
    kind: "message",
    role: "assistant",
    itemId: "i" + sequence,
    text: "entry " + sequence,
  }));
  assert.equal(firstNew(rows.slice(0, 100), rows.slice(5, 105), 94), 89);
  assert.equal(firstNew(rows.slice(0, 100), rows.slice(20, 120), 0), 0);
  assert.equal(firstNew(rows.slice(20, 120), rows.slice(10, 120)), undefined);
  assert.equal(
    firstNew(rows.slice(0, 100), [{ ...rows[20], role: "user" }, ...rows.slice(21, 121)], 2),
    1,
  );
});
