import { assert, test } from "orca/testing";
import { createHash } from "node:crypto";
import { createGrid } from "./grid.mjs";
import { replyAppend } from "./live-append.mjs";
import { mergeEvent } from "./stream.mjs";
import { createAgentSessionTextAppendReader } from "./stream-text.mjs";

const id = "visible_chat";
const sessionId = "native_chat";
const panel = "panel-a";
const itemId = "reply";
const file = "chart.html";
const directive = '::orca-visual{file="chart.html" title=" 사용량 "}';
const row = (text, role = "assistant", key = itemId, sequence = 10) => ({
  itemId: key,
  sequence,
  revision: 1,
  body: { kind: "message", role, blocks: [{ type: "text", text }] },
});
const digest = (text) => createHash("sha256").update(text).digest("hex");
function document(html, bom = "") {
  return {
    ok: true,
    path: "/private/host-only/chart.html",
    html,
    sizeBytes: Buffer.byteLength(bom + html),
    revision: digest(bom + html).slice(0, 32),
  };
}

function fixture(items = [row(directive)]) {
  const h = digest(sessionId);
  const leaf = [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
  const state = {
    agent: {
      kind: "chat",
      hostId: "local",
      agent: "codex",
      orcaSessionId: id,
      worktreeId: "work-a",
      paneKey: "structured-agent-session-" + sessionId + ":" + leaf,
    },
    page: { sessionId, epoch: "epoch-a", fence: 2, working: false, items, actionablePromptIds: [] },
    html: document("<h1>차트</h1>"),
    calls: [],
  };
  const grid = createGrid(
    async () => ({ agents: [state.agent], runtimeId: "runtime-a" }),
    async (runtime, method, params) => {
      assert.equal(runtime, "runtime-a");
      assert.equal(params.sessionId, sessionId);
      if (method === "agentSession.history") {
        if (params.direction === "before") return { ok: true, page: state.before };
        return { ok: true, page: state.page };
      }
      assert.equal(method, "agentSession.readVisual");
      state.calls.push(params);
      return state.html;
    },
  );
  const read = (caller = panel) => grid.read({ id }, undefined, caller);
  const visual = (scope, fields = {}, caller = panel, signal) =>
    grid.visual({ id, scope, itemId, file, offset: 0, ...fields }, signal, caller);
  return { grid, state, read, visual };
}

test("two top-level visual directives retain source text and normalized line numbers", async () => {
  const other = '   ::orca-visual{title=" " future="ok" file="차트-2.html"}\t';
  const raw = "\n \r\n  소개\r\n" + directive + "\r두 번째\n" + other + "\r\n";
  const { state, read } = fixture([row(raw)]);
  const page = await read();
  assert.equal(page.entries[0].text, raw.trim());
  assert.deepEqual(page.entries[0].visuals, [
    { line: 1, file, title: "사용량" },
    { line: 3, file: "차트-2.html", title: null },
  ]);
  assert.deepEqual(state.calls, []);
});

test("indentation before trimming, nested Markdown, unsafe names and non-assistant roles stay literal", async () => {
  const cases = [
    "    " + directive,
    "\t" + directive,
    "prefix " + directive,
    directive + " suffix",
    "> " + directive,
    "- " + directive,
    "- item\n\n  " + directive,
    "1. list\n   " + directive,
    "\x60\x60\x60html\n" + directive + "\n\x60\x60\x60",
    "~~~~\n" + directive + "\n~~~\n" + directive,
    '::orca-visual{file="../chart.html"}',
    '::orca-visual{file="nul.html"}',
    '::orca-visual{file="chart.html" file="other.html"}',
    '::orca-visual{file="a.HTML"}',
    '::orca-visual{file="chart.html" title="' + "a".repeat(121) + '"}',
    '::orca-visual{file="chart.html" extra="x\\y"}',
    '::orca-webhook{hook="wh_fake"}',
    directive + " ".repeat(512),
  ];
  const entries = cases.map((text, i) => row(text, "assistant", "row-" + i, i + 1));
  entries.push(
    row(directive, "user", "user"),
    row(directive, "system", "notice"),
    row(directive, "reasoning", "thought"),
    { ...row(directive, "assistant", "child"), agentId: "child" },
  );
  const { read, visual, state } = fixture(entries);
  const page = await read();
  assert.equal(page.entries.length, entries.length);
  for (const entry of page.entries) {
    assert.equal(entry.visuals, undefined, entry.itemId);
    await assert.rejects(visual(page.scope, { itemId: entry.itemId }), { code: "not_permitted" });
  }
  assert.deepEqual(state.calls, []);
});

test("only the first eight visible directives can authorize a visual read", async () => {
  const text = Array.from(
    { length: 9 },
    (_, n) => '::orca-visual{file="chart-' + n + '.html"}',
  ).join("\n");
  const { read, visual } = fixture([row(text)]);
  const page = await read();
  assert.equal(page.entries[0].visuals.length, 8);
  assert.equal(page.entries[0].text, text);
  await assert.rejects(visual(page.scope, { file: "chart-8.html" }), { code: "not_permitted" });
  assert.equal((await visual(page.scope, { file: "chart-7.html" })).content, "<h1>차트</h1>");
});

test("only the delivered panel, chat, item, scope and bare filename reach the visual host", async () => {
  const { state, read, visual } = fixture();
  const { scope } = await read();
  for (const patch of [
    { id: "other_chat" },
    { scope: "b".repeat(64) },
    { itemId: "other" },
    { file: "other.html" },
    { file: "../chart.html" },
    { path: "/work/test" },
    { offset: -1 },
  ])
    await assert.rejects(visual(scope, patch));
  await assert.rejects(visual(scope, {}, "other-panel"), { code: "not_permitted" });
  await assert.rejects(visual(scope, {}, panel, AbortSignal.abort()), { code: "cancelled" });
  assert.deepEqual(state.calls, []);
  assert.deepEqual(await visual(scope), {
    offset: 0,
    total: state.html.html.length,
    content: state.html.html,
    revision: state.html.revision,
  });
  assert.deepEqual(state.calls, [{ sessionId, file }]);
  state.page.items = [];
  await read();
  await assert.rejects(visual(scope), { code: "not_permitted" });
});

test("owner changes, clear and revocation during a pending host read cannot release HTML", async () => {
  for (const change of ["owner", "epoch", "panel"]) {
    const { state, read, visual } = fixture();
    const { scope } = await read();
    if (change === "owner") state.agent.worktreeId = "work-b";
    if (change === "epoch") state.page.epoch = "new-epoch";
    if (change !== "panel") {
      await assert.rejects(visual(scope));
      assert.deepEqual(state.calls, []);
      continue;
    }
    let finish;
    state.html = new Promise((resolve) => {
      finish = resolve;
    });
    const pending = visual(scope);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(state.calls.length, 1);
    state.page.items = [];
    await read();
    finish(document("revoked"));
    await assert.rejects(pending, { code: "not_permitted" });
  }
});

test("earlier pages survive a tail refresh only within their original scope", async () => {
  const { grid, state, read, visual } = fixture([row("새 답변", "assistant", "new")]);
  state.page.hasOlder = true;
  state.before = {
    ...state.page,
    direction: "before",
    hasOlder: false,
    items: [row(directive, "assistant", itemId, 2)],
  };
  const { scope, older } = await read();
  const page = await grid.older({ id, token: older }, undefined, panel);
  assert.equal(page.entries[0].visuals[0].file, file);
  await read();
  assert.equal((await visual(scope)).content, state.html.html);
  state.page.epoch = "after-clear";
  await read();
  await assert.rejects(visual(scope));
});

test("UTF-16 pages preserve surrogate pairs, verify the host digest, and enforce 512 KiB", async () => {
  const { state, read, visual } = fixture();
  const { scope } = await read();
  const html = "x".repeat(119999) + "😀" + "한".repeat(120000);
  state.html = document(html);
  const first = await visual(scope);
  assert.equal(first.content.length, 119999);
  assert.equal(first.total, html.length);
  let joined = first.content;
  while (joined.length < first.total) {
    const chunk = await visual(scope, { offset: joined.length, revision: first.revision });
    assert.equal(chunk.offset, joined.length);
    assert.equal(chunk.revision, first.revision);
    assert.ok(chunk.content.length <= 120000 && chunk.content.isWellFormed());
    assert.ok(Buffer.byteLength(JSON.stringify(chunk)) < 1024 * 1024);
    joined += chunk.content;
  }
  assert.equal(joined, html);
  await assert.rejects(visual(scope, { offset: 120000, revision: first.revision }));
  await assert.rejects(visual(scope, { offset: 1 }));
  state.html = document("new content");
  await assert.rejects(visual(scope, { offset: 1, revision: first.revision }), {
    code: "conflict",
  });
  state.html = { ...document("html"), revision: "a".repeat(32) };
  await assert.rejects(visual(scope));
  state.html = document("문서", "\uFEFF");
  assert.equal((await visual(scope)).content, "문서");
  state.html = document("a".repeat(512 * 1024 + 1));
  await assert.rejects(visual(scope), { code: "too_large" });
});

test("streamed directives require fresh projection while ordinary text still appends", () => {
  function patch(before, delta) {
    const decode = createAgentSessionTextAppendReader({});
    const cursor = { epoch: "a", sequence: 10 };
    const first = mergeEvent(
      null,
      decode({
        type: "snapshot",
        sessionId,
        page: {
          sessionId,
          epoch: "a",
          working: true,
          liveCursor: cursor,
          items: [row(before)],
        },
      }),
    );
    first.liveRevision = "a";
    const event = decode({
      type: "batch",
      sessionId,
      batch: {
        cursor,
        submissions: [],
        removedItemIds: [],
        items: [{ ...row(""), textAppend: { from: before.length, text: delta } }],
      },
    });
    const last = mergeEvent(first, event);
    last.liveRevision = "b";
    return replyAppend(first, last, event);
  }
  assert.equal(patch("첫", " 번째").text, " 번째");
  assert.equal(patch("도표:\n", directive), undefined);
  assert.equal(patch("도표:\n::orca-vis", 'ual{file="chart.html"}'), undefined);
  assert.equal(patch("도표:\n" + directive, "\n"), undefined);
  assert.equal(patch("도표:\n" + directive, " trailing text"), undefined);
  assert.equal(patch("일반 문장", '\n::orca-webhook{hook="wh_x"}').text.startsWith("\n"), true);
});

test("a streaming tail becomes a visual only at a line boundary or when the reply finishes", async () => {
  for (const [suffix, ready] of [
    ["::orca-vis", false],
    [directive, false],
    [directive + "\n", true],
  ]) {
    const { state, read } = fixture([row("Intro\n\n" + suffix)]);
    state.page.working = true;
    const { entries } = await read();
    assert.equal(entries[0].text, ready ? "Intro\n\n" + directive : "Intro");
    assert.equal(!!entries[0].visuals, ready);
  }
  const { read } = fixture([row("Intro\n\n" + directive)]);
  assert.equal((await read()).entries[0].visuals[0].line, 2);
});
