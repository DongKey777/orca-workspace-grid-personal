import { assert, test } from "orca/testing";
import { createChatLinks } from "./chat-links.mjs";
import { chatScope } from "./native-chat.mjs";

const panel = "front";
const target = { runtimeId: "local-worker", sessionId: "native-chat-a", worktreeId: "work-a" };
const id = "chat-a";
const scope = chatScope(target, "a");
const path = "/work/test/작업 공간/과제 (1차 (검토))/보고서 (초안).docx";
const href = encodeURI(path);
const itemId = "reply-1";
const entry = (text, role = "assistant") => ({ kind: "message", itemId, revision: 3, role, text });
function message(text, role = "assistant") {
  return { itemId, revision: 3, body: { kind: "message", role, blocks: [{ type: "text", text }] } };
}

function fixture(text, role = "assistant") {
  const state = { item: message(text, role), calls: [] };
  const links = createChatLinks(async (runtime, method, args) => {
    state.calls.push([runtime, method, args]);
    await state.beforeReply?.();
    return { item: state.item };
  });
  const grant = (entries, fields = {}, earlier = false) =>
    links.grant(panel, { id, scope, entries, ...fields }, earlier);
  const verify = (href, fields = {}, caller = panel, signal) =>
    links.verify(caller, { id, scope, href, fromMessage: itemId, ...fields }, target, signal);
  grant([entry(text, role)]);
  return { grant, verify, state, links };
}

test("authored destinations preserve Korean, nested parentheses, quotes and explicit parent paths", async () => {
  for (const [text, destination] of [
    ["[문서 읽기](" + path + ")", href],
    ["[문서](" + href + ")", path],
    ["[문서](<file://" + href + ">)", path],
    ["[문서](<sandbox:" + href + "#L3C1>)", "file://" + href],
    ["[문서](SANDBOX:" + href + ")", "sandbox:" + path],
    ["[문서](" + href + "#L8C2-L12C4)", path + ":8:2"],
    ["[보고서](../다른 자료/초안 (검토 (1차)).md)", "../다른 자료/초안 (검토 (1차)).md"],
    ["\x60" + path + "\x60", path],
    ["\x60'" + path + "'\x60", path],
    ["확인 '" + path + "' 부탁합니다", path],
    [':codex-file-citation{path="' + path + '" purpose="output"}', path],
    ['"file:///work/notes%20(2).md#L8C2"', "/work/notes (2).md"],
    ["이 파일 /work/한글%20메모.md:3:5 확인", "/work/한글 메모.md"],
    ["[상대](../sibling/a.md)", "../sibling/a.md"],
    ["파일 /other/project/test.md 확인", "/other/project/test.md"],
  ]) {
    for (const role of ["assistant", "user"]) {
      const { verify, state } = fixture(text, role);
      assert.equal(await verify(destination), true, role + " " + text);
      assert.deepEqual(state.calls, [
        [target.runtimeId, "agentSession.item", { sessionId: target.sessionId, itemId }],
      ]);
    }
  }
});

test("only directly clicked local Markdown images in the primary message have an anchor", async () => {
  const image = "/work/test/참고 자료/사진 (초안).png";
  const text = "![미리보기](" + encodeURI(image) + ")";
  const { verify, state } = fixture(text);
  assert.equal(await verify(image), true);
  assert.equal(await verify(image, { fromMessage: undefined }), false);
  state.item.body.blocks = [{ type: "image-ref", path: image }];
  assert.equal(await verify(image), false);
  for (const nested of [
    "[" + text + "](https://example.org)",
    "[thumb " + text + "](/work/outer.md)",
    "![external](https://example.org" + image + ")",
    "![data](data:image/png," + image + ")",
  ])
    assert.equal(await fixture(nested).verify(image), false, nested);
});

test("only the exact delivered destination can be verified, excluding code and web URLs", async () => {
  const file = "/other/report.md";
  for (const text of [
    "[x](" + file + ".bak)",
    "[x](/prefix" + file + ")",
    "[" + file + "](https://example.com)",
    "https://example.com?q=" + file,
    "data:text/plain,src=" + file,
    "ftp://host?q=" + file,
    "[x](https://example.com?q=" + file + ")",
    "[x](" + file + "?query)",
    "[x](" + file + "#wrong)",
    "[x](" + file + ":0)",
    "[x](" + file + "#L9-L2)",
    "[x](" + file + ":01)",
    "[![alt](" + file + ")](https://example.org)",
    '<img src="' + file + '">',
    'cat "' + file + '"',
    "> \x60\x60\x60sh\n> " + file + "\n> \x60\x60\x60",
    ':codex-file-citation{path="/work/safe.md" purpose="' + file + '"}',
    "[x](" + file + "#L2C4-L2C1)",
    "[x](" + file + ":9007199254740992)",
    "[x](/other%2freport.md)",
    "[x](file://host" + file + ")",
    "[x](sandbox://host" + file + ")",
    "[x](sandbox://" + file + ")",
    "[x](sandbox:/tmp/%2E%2E" + file + ")",
    "[x](sandbox:" + file + "?query)",
    "\x60cat " + file + "\x60",
    "\x60\x60\x60shell\ncat " + file + "\n\x60\x60\x60",
    "~~~text\n[x](" + file + ")\n~~~",
    "~~~\n" + file,
    "[unclosed](" + file,
    "참조 " + file + ".old",
    "앞 /another" + file,
    "단순한 설명",
  ]) {
    const { verify } = fixture(text);
    assert.equal(await verify(file), false, text);
  }
  const { verify } = fixture("[file](../sibling/a.md)");
  for (const href of ["/sibling/a.md", "../sibling/a.md.old", "%2e%2e/sibling/a.md"])
    assert.equal(await verify(href), false);
  const traversal = "../nested/../../sibling/a.md";
  assert.equal(await fixture("[x](" + traversal + ")").verify(traversal), false);
});

test("panel, epoch, entry ID and publication are required even when the native item has a link", async () => {
  const text = "[문서](" + href + ")";
  const { verify, state, grant } = fixture(text);
  assert.equal(await verify(href, {}, "another"), false);
  for (const fields of [
    { scope: chatScope(target, "b") },
    { fromMessage: undefined },
    { fromMessage: "another" },
    { fromMessage: true },
    { id: "another" },
    { fromChange: true },
  ])
    assert.equal(await verify(href, fields), false);
  assert.equal(await verify(href, {}, panel, AbortSignal.abort()), false);
  grant([entry("다른 메시지")]);
  assert.equal(await verify(href), false);
  assert.deepEqual(state.calls, []);
  grant([entry(text)]);
  assert.equal(await verify(href), true);
  grant([], { scope: chatScope(target, "next") });
  assert.equal(await verify(href), false);
});

test("a streaming update must retain this destination, role, identity and nondecreasing revision", async () => {
  const text = "[문서](" + href + ")";
  const { state, verify, grant } = fixture(text);
  state.item = { ...message("결과\n" + text + "\n완료 [추가](/other/new.md)"), revision: 4 };
  assert.equal(await verify(path), true);
  assert.equal(await verify("/other/new.md"), false);
  for (const item of [
    undefined,
    { ...message(text), revision: 2 },
    { ...message(text), itemId: "other" },
    { ...message(text), agentId: "another-agent" },
    { ...message(text), deleted: true },
    { ...message(text), revision: 4, body: { kind: "message", role: "assistant", blocks: [] } },
    message(text, "user"),
    message(text, "system"),
    message(text, "reasoning"),
    { ...message(text), body: { kind: "tool-call", name: "shell", input: { cmd: text } } },
  ]) {
    state.item = item;
    assert.equal(await verify(href), false);
  }
  state.item = message(text);
  state.beforeReply = () => grant([]);
  assert.equal(await verify(href), false);
  grant([entry(text)]);
  state.beforeReply = () => {
    throw Error("transport down");
  };
  assert.equal(await verify(href), false);
});

test("older publications survive tail refreshes only in the same panel scope", async () => {
  const text = "[문서](" + href + ")";
  const { verify, grant } = fixture(text);
  grant([]);
  assert.equal(await verify(href), false);
  grant([entry(text)], {}, true);
  grant([]);
  assert.equal(await verify(href), true);
  grant([], { scope: chatScope(target, "replacement") });
  grant([entry(text)], {}, true);
  assert.equal(await verify(href), false);
});

test("a completed local Read rechecks the structured argument, ignoring shell and output text", async () => {
  const { verify, grant, state } = fixture("");
  const row = { kind: "tool", itemId, revision: 3, state: "completed", name: "Read", file: path };
  const body = { kind: "tool-call", state: "completed", name: "Read", input: { file_path: path } };
  grant([row]);
  state.item = { itemId, revision: 3, body };
  assert.equal(await verify(href), true);
  grant([{ kind: "tool", itemId, revision: 3, file: path }]);
  assert.equal(await verify(href), true);
  for (const fields of [
    { name: "shell" },
    { name: "Write" },
    { state: "failed" },
    { endedAs: "cancelled" },
    { mcpIdentity: "plugin" },
    { input: { path: "/another" }, output: { head: path } },
    { input: { path, command: "cat " + path } },
  ]) {
    state.item.body = { ...body, ...fields };
    assert.equal(await verify(href), false);
  }
  state.item.body = body;
  for (const fields of [
    { name: "shell" },
    { agentKey: "child" },
    { state: "failed" },
    { file: undefined },
  ]) {
    grant([{ ...row, ...fields }]);
    assert.equal(await verify(href), false);
  }
});

test("a link added by a delivered live append works before the next full read", async () => {
  const link = "/different/live.md";
  const value = "응답 중 [자료](" + link + ")";
  const updated = message(value);
  let frame = { sessionId: target.sessionId, epoch: "a", items: [updated] };
  const service = createChatLinks(
    async () => ({ item: updated }),
    (slot, owner, caller) => {
      assert.equal(slot, id);
      assert.equal(caller, panel);
      assert.equal(owner, target);
      return frame;
    },
  );
  service.grant(panel, { id, scope, entries: [entry("응답 중")] });
  const open = () => service.verify(panel, { id, scope, fromMessage: itemId, href: link }, target);
  assert.equal(await open(), true);
  frame.epoch = "after-clear";
  assert.equal(await open(), false);
  frame = undefined;
  assert.equal(await open(), false);
});
