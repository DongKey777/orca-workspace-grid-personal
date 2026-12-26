import { assert, test } from "orca/testing";
import { createTabMemory, surplus } from "./tab-state";

const row = (state: string, updatedAt = 1) => ({ state, updatedAt });

test("the tab shown last is the one a pane falls back to", () => {
  const memory = createTabMemory();
  memory.show(["a", "x"]);
  memory.show(["b", "x"]);
  memory.show(["c", "x"]);
  assert.equal(memory.latest(["a", "b"]), "b");
  memory.show(["a", "x"]);
  assert.equal(memory.latest(["b", "c"]), "c");
  assert.equal(memory.latest(["never"]), undefined);
  assert.equal(memory.latest([]), undefined);
});

test("a background tab is marked when its work ends and until it is shown", () => {
  for (const end of ["done", "idle"]) {
    const memory = createTabMemory();
    memory.observe("a", row("done"));
    assert.equal(memory.finished("a"), false, "it was not working");
    memory.observe("a", row("working", 2));
    assert.equal(memory.finished("a"), false);
    memory.observe("a", row(end, 3));
    assert.equal(memory.finished("a"), true);
    memory.observe("a", row(end, 3));
    assert.equal(memory.finished("a"), true);
    memory.show(["a"]);
    assert.equal(memory.finished("a"), false);
    memory.observe("a", row(end, 3));
    assert.equal(memory.finished("a"), false);
  }
});

test("new work clears the mark, and a failure or a question is not an end", () => {
  const memory = createTabMemory();
  memory.observe("a", row("working"));
  memory.observe("a", row("done", 2));
  memory.observe("a", row("working", 3));
  assert.equal(memory.finished("a"), false);
  memory.observe("a", row("waiting", 4));
  assert.equal(memory.finished("a"), false);
  memory.observe("a", row("done", 5));
  assert.equal(memory.finished("a"), false);
  memory.observe("a", row("working", 6));
  memory.observe("a", row("failed", 7));
  assert.equal(memory.finished("a"), false);
});

test("a question or failure supersedes a finished mark even between polls", () => {
  for (const state of ["waiting", "blocked", "failed"]) {
    const memory = createTabMemory();
    memory.observe("a", row("working"));
    memory.observe("a", row("done", 2));
    memory.observe("a", row(state, 3));
    assert.equal(memory.finished("a"), false, state);
  }
});

test("a failed send marks a background tab until it is shown, whatever the chat does", () => {
  const memory = createTabMemory();
  memory.fail("a");
  memory.observe("a", row("working"));
  memory.observe("a", row("done", 2));
  memory.show(["b"]);
  assert.equal(memory.failed("a"), true);
  memory.show(["a"]);
  assert.equal(memory.failed("a"), false);
});

test("work that the pane saw before the list did still counts once", () => {
  const memory = createTabMemory();
  memory.leaveWorking("a", row("done", 1));
  memory.observe("a", row("done", 1));
  assert.equal(memory.finished("a"), false, "the list is behind");
  memory.observe("a", row("done", 2));
  assert.equal(memory.finished("a"), true, "a short turn ended between two polls");
  memory.leaveWorking("b", row("working", 1));
  memory.observe("b", row("done", 1));
  assert.equal(memory.finished("b"), true);
});

test("the oldest idle entries go first and busy ones never go", () => {
  const kept = new Map(["a", "b", "c", "d"].map((id) => [id, { id, busy: id === "a" }]));
  const gone = (limit: number) => surplus(kept, limit, (item) => item.busy).map(([id]) => id);
  assert.deepEqual(gone(4), []);
  assert.deepEqual(gone(3), ["b"]);
  assert.deepEqual(gone(1), ["b", "c", "d"]);
  assert.deepEqual(gone(0), ["b", "c", "d"]);
  assert.deepEqual(
    surplus(kept, 1, () => true),
    [],
  );
});
