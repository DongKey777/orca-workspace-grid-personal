import { assert, test } from "orca/testing";
import { appendToolOutput } from "./tool-output";
import type { Entry } from "./transcript";
import type { ReplyAppend } from "./protocol";

const command: Entry = {
  kind: "tool",
  name: "shell",
  itemId: "cmd",
  state: "running",
  detail: "printf progress",
  output: "한글😀",
  revision: 4,
};
const patch: ReplyAppend = {
  id: "visible-chat",
  role: "tool-output",
  itemId: "cmd",
  offset: 4,
  text: "\r\n  OK ",
  from: "frame-a",
  to: "frame-b",
  fromRevision: 4,
  revision: 5,
};

test("a shell suffix preserves Unicode, whitespace and edits at the same revision", () => {
  for (const revision of [4, 5]) {
    const next = appendToolOutput(command, { ...patch, revision });
    assert.deepEqual(next, { ...command, revision, output: "한글😀\r\n  OK " });
  }
  assert.equal(command.output, "한글😀");
});

test("only the exact, uncut running command can consume a shell suffix", () => {
  for (const change of [
    { kind: "message" },
    { name: "bash" },
    { state: "completed" },
    { itemId: "other" },
    { revision: 5 },
    { shortened: true },
    { hostTruncated: true },
    { agentKey: "child" },
    { file: "README" },
    { changed: [{ path: "README", deleted: false }] },
    { images: [] },
  ])
    assert.equal(appendToolOutput({ ...command, ...change }, patch), undefined);
  for (const change of [
    { itemId: "other" },
    { text: "" },
    { from: patch.to },
    { revision: 3 },
    { revision: 4.5 },
    { offset: 3 },
    { fromRevision: 5 },
    { text: "x".repeat(11997) },
    { unexpected: true },
  ])
    assert.equal(appendToolOutput(command, { ...patch, ...change }), undefined);
  const atLimit = appendToolOutput(command, { ...patch, text: "x".repeat(11996) });
  assert.equal(atLimit?.output?.length, 12000);
});
