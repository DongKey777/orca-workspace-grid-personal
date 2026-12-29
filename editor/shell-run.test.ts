import { assert, test } from "orca/testing";
import { applyShellRun, type ShellRun } from "./shell-run";
import type { Entry } from "./transcript";

function sample(count = 3, added = 2) {
  const shell = (sequence: number, state: string): Entry => ({
    kind: "tool",
    name: "shell",
    itemId: "item" + sequence,
    sequence,
    turn: "turn",
    state,
    revision: 2,
    detail: "echo " + sequence,
  });
  const entries = Array.from({ length: count }, (_, i) =>
    i === count - 1
      ? shell(i, "running")
      : { kind: "message", itemId: "item" + i, sequence: i, text: "초안" },
  );
  const run: ShellRun = {
    id: "chat",
    scope: "scope",
    ownerToken: "owner",
    activeTurn: "turn",
    from: "prior",
    to: "next",
    first: "item0",
    count,
    drop: Math.max(0, count + added - 100),
    revision: 2,
    rows: Array.from({ length: added + 1 }, (_, i) =>
      shell(count - 1 + i, i === added ? "running" : "completed"),
    ),
  };
  run.rows[0].revision = 3;
  run.rows[0].output = "완료 😀\r\n";
  return { entries, run };
}

test("shell runs replace the last command and preserve the exact retained history", () => {
  for (const [count, added] of [
    [1, 1],
    [3, 2],
    [99, 2],
    [100, 1],
    [100, 32],
  ]) {
    const { entries, run } = sample(count, added);
    const next = applyShellRun(entries, run);
    assert.deepEqual(next, [...entries.slice(run.drop, -1), ...run.rows]);
    for (let i = run.drop; i < count - 1; i++) assert.equal(next?.[i - run.drop], entries[i]);
    assert.equal(entries[count - 1].state, "running");
    assert.equal(entries[count - 1].output, undefined);
  }
});

test("a shell run must be anchored to the entire old window, including expired IDs", () => {
  const { entries, run } = sample(100, 2);
  for (const change of [
    { count: 99 },
    { first: "item2" },
    { drop: 1 },
    { revision: 1 },
    { id: "" },
    { scope: null },
    { ownerToken: "" },
    { activeTurn: "different" },
    { scope: "x\0y" },
    { from: "old\n" },
    { to: " " },
    { from: "" },
    { to: run.from },
    { question: {} },
    { rows: null },
    { rows: run.rows.slice(1) },
    { rows: [run.rows[0]] },
  ])
    assert.equal(applyShellRun(entries, { ...run, ...change } as ShellRun), undefined);
  for (const change of [
    { itemId: "item0" },
    { sequence: 0 },
    { sequence: -1 },
    { kind: "subagent" },
    { agentKey: "child" },
    { pending: true },
  ]) {
    const changed = entries.slice();
    changed[1] = { ...changed[1], ...change };
    assert.equal(applyShellRun(changed, run), undefined);
  }
  for (const change of [
    { state: "completed" },
    { turn: undefined },
    { hostTruncated: true },
    { file: "file" },
  ]) {
    const changed = entries.slice();
    changed[99] = { ...changed[99], ...change };
    assert.equal(applyShellRun(changed, run), undefined);
  }
  const huge = sample(100, 33);
  assert.equal(applyShellRun(huge.entries, huge.run), undefined);
  const expanded = sample(101);
  assert.equal(applyShellRun(expanded.entries, expanded.run), undefined);
});

test("shell runs reject malformed, reordered or unsupported rows without partial changes", () => {
  const { entries, run } = sample(100);
  const original = structuredClone(entries);
  for (const change of [
    { itemId: "item0" },
    { itemId: "item101" },
    { itemId: "x".repeat(513) },
    { itemId: " ID" },
    { itemId: "a\nb" },
    { detail: "bad\0" },
    { output: "bad\0" },
    { kind: "message" },
    { name: "search" },
    { state: "running" },
    { turn: "other" },
    { revision: 0 },
    { revision: 1.5 },
    { sequence: 99 },
    { sequence: 102 },
    { detail: "d".repeat(6001) },
    { output: "o".repeat(12001) },
    { output: null },
    { file: "readme" },
    { shortened: false },
    { images: [] },
    { pending: true },
  ]) {
    const rows = run.rows.slice();
    rows[1] = { ...rows[1], ...change } as Entry;
    assert.equal(applyShellRun(entries, { ...run, rows }), undefined);
  }
  for (const change of [
    { itemId: "other" },
    { detail: "changed" },
    { revision: 1 },
    { revision: 2 },
  ]) {
    const rows = [{ ...run.rows[0], ...change }, ...run.rows.slice(1)];
    assert.equal(applyShellRun(entries, { ...run, rows }), undefined);
  }
  run.rows[2].state = "completed";
  assert.equal(applyShellRun(entries, run), undefined);
  assert.deepEqual(entries, original);
});

test("completed shell output may change but cannot disappear or mutate through the packet", () => {
  const { entries, run } = sample(1, 1);
  entries[0].output = "before";
  run.rows[1].itemId = "x".repeat(512);
  run.rows[1].detail = "가".repeat(6000);
  run.rows[1].output = "😀".repeat(6000);
  const result = applyShellRun(entries, run);
  assert.deepEqual(result, run.rows);
  delete run.rows[0].output;
  assert.equal(result?.[0].output, "완료 😀\r\n");
  assert.equal(applyShellRun(entries, run), undefined);
  delete entries[0].output;
  assert.deepEqual(applyShellRun(entries, run), run.rows);
});

test("invalid messages and missing source rows cause a clean resync", () => {
  const { entries, run } = sample();
  for (const invalid of [null, undefined, 0, "row", [], {}]) {
    assert.equal(applyShellRun(entries, invalid as ShellRun), undefined);
    assert.equal(applyShellRun(invalid as Entry[], run), undefined);
    assert.equal(applyShellRun([invalid as Entry, ...entries.slice(1)], run), undefined);
    const rows = [run.rows[0], run.rows[1], invalid as Entry];
    assert.equal(applyShellRun(entries, { ...run, rows }), undefined);
  }
  assert.equal(applyShellRun(entries, Object.create(run)), undefined);
  const invalid = Object.defineProperty({ ...run }, "rows", {
    get: () => {
      throw Error("accessed a getter");
    },
  });
  assert.equal(applyShellRun(entries, invalid), undefined);
});
