import { assert, test } from "orca/testing";
import { shellOverlap, toolSummary, turnDuration, type Entry } from "./transcript";
import { webLink } from "./markdown";

test("tool groups show counts, active call and failures separately", () => {
  const data = toolSummary([
    { kind: "tool", name: "exec_command", state: "failed" },
    { kind: "tool", name: "shell", state: "completed" },
    { kind: "tool", name: "mcp__apps__lookup", state: "running" },
  ]);
  assert.equal(data.sentence, "명령 2개 실행 중 및 연동 1개 사용 중");
  assert.equal(data.failed, 1);
  assert.equal(data.latest, "mcp__apps__lookup");
  assert.equal(data.succeeded, false);
});
test("an interrupted call is distinct from success", () => {
  const stopped = toolSummary([{ kind: "tool", name: "github/search", state: "interrupted" }]);
  assert.equal(stopped.interrupted, 1);
  assert.equal(stopped.succeeded, false);
  assert.equal(stopped.latest, "");
  assert.equal(toolSummary([{ kind: "tool", name: "shell", state: "completed" }]).succeeded, true);
});
test("links only accept absolute HTTP(S) destinations without user information", () => {
  assert.equal(webLink("https://example.org/docs?key=one"), "https://example.org/docs?key=one");
  assert.equal(webLink("http://localhost:3000"), "http://localhost:3000/");
  for (const url of [
    "javascript:alert(1)",
    "file:///tmp/private",
    "data:text/html,example",
    "//example.org",
    "https://a:b@example.org",
    "https://bad\\site",
    "http://",
    "http://ex\nample.org",
  ])
    assert.equal(webLink(url), null);
});

test("a settled shell call shows its command while live summaries keep the last input", () => {
  const command = {
    kind: "tool",
    name: "exec_command",
    state: "completed",
    detail: "echo waiting",
    output: "waiting",
  };
  const settled = toolSummary([command], false);
  assert.equal(settled.sentence, "echo waiting");
  assert.equal(settled.succeeded, true);
  assert.equal(settled.latest, "");
  const live = toolSummary([command], true);
  assert.equal(live.sentence, "명령 1개 실행 중");
  assert.equal(live.latest, "echo waiting");
  assert.equal(live.succeeded, false);
});

test("a mixed run keeps integration arguments separate from the result", () => {
  const detail = '{"pr_number":336}';
  const run = toolSummary(
    [
      { kind: "tool", name: "shell", state: "completed" },
      {
        kind: "tool",
        name: "codex_apps/github.fetch_pr_comments",
        state: "running",
        detail,
        output: "<img src=x onerror=alert(1)>",
      },
    ],
    true,
  );
  assert.equal(run.icon, "tool");
  assert.equal(run.latest, "codex_apps/github.fetch_pr_comments " + detail);
  assert.equal(run.lines[1].output, "<img src=x onerror=alert(1)>");
  assert.equal(run.sentence, "명령 1개 실행 중 및 연동 1개 사용 중");
});

test("stale running calls do not claim success after the turn", () => {
  const run = toolSummary([{ kind: "tool", name: "shell", state: "running" }], false);
  assert.equal(run.succeeded, false);
  assert.equal(run.latest, "");
});

test("turn clock formats elapsed time on the native second, minute and hour boundaries", () => {
  assert.equal(turnDuration(-1), "0s");
  assert.equal(turnDuration(25.99), "25s");
  assert.equal(turnDuration(60), "1m 0s");
  assert.equal(turnDuration(3665), "1h 1m 5s");
});

function commands(first: number, last: number): Entry[] {
  return Array.from({ length: last - first + 1 }, (_, index) => {
    const sequence = first + index;
    return {
      kind: "tool",
      name: "shell",
      itemId: "job" + sequence,
      turn: "same",
      sequence,
      state: sequence === last ? "running" : "completed",
      detail: "task " + sequence,
      output: "line " + sequence,
      revision: sequence === last ? 1 : 2,
    };
  });
}

test("a growing or sliding shell run keeps only the unchanged overlap", () => {
  const before = commands(1, 100);
  assert.deepEqual(shellOverlap(before, commands(1, 103), false), { drop: 0, keep: 99 });
  assert.deepEqual(shellOverlap(before, commands(2, 101), true), { drop: 1, keep: 98 });
  assert.deepEqual(shellOverlap(before, commands(12, 111), true), { drop: 11, keep: 88 });
  assert.equal(shellOverlap(before, commands(2, 101), false), undefined);
  assert.equal(shellOverlap(before, commands(2, 100), true), undefined);
  assert.equal(shellOverlap(before, commands(100, 199), true), undefined);
  assert.equal(shellOverlap(before, commands(101, 200), true), undefined);
});

test("shell reuse rejects ambiguous order, stale rows and richer tool data", () => {
  for (const change of [
    { itemId: undefined },
    { itemId: "job4" },
    { sequence: undefined },
    { sequence: 4 },
    { turn: "other" },
    { state: "failed" },
    { output: "rewritten" },
    { detail: "another command" },
    { revision: 3 },
    { name: "search" },
    { shortened: true },
    { hostTruncated: true },
    { file: "docs/file.md" },
    { changed: [{ path: "docs/file.md" }] },
    { agentKey: "child" },
  ]) {
    const after = commands(2, 6);
    Object.assign(after[1], change);
    assert.equal(shellOverlap(commands(1, 5), after, true), undefined);
  }
  const before = commands(1, 5);
  const after = commands(2, 6);
  after[4].itemId = "job1";
  assert.equal(shellOverlap(before, after, true), undefined);
  before[0].itemId = "job2";
  assert.equal(shellOverlap(before, commands(2, 6), true), undefined);
});
