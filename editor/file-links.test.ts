import { test, assert } from "orca/testing";
import { detectedFiles, fileHref, openFileError } from "./file-links";
import { linkNativeChatFilePaths, routeNativeChatHref, type LinkNode } from "./native-file-links.mjs";

test("native detection keeps every Korean character, space, bracket and extension in a file reference", () => {
  const citation = "/work/자료/한글 초안 (검토용).docx";
  for (const path of [
    citation,
    citation.normalize("NFD"),
    "/work/README",
    "/work/lesson.capture",
    "docs/recording.webm",
  ]) {
    const text = ':codex-file-citation{path="' + path + '" purpose="output"}';
    const parts = detectedFiles(text);
    assert.equal(parts.map((p) => p.text).join(""), text);
    assert.deepEqual(
      parts.flatMap((p) => (p.href ? [p.href] : [])),
      [path],
    );
  }
  for (const path of [
    "report.docx",
    "photo.AVIF",
    "audio.m4a",
    "video.mp4",
    "paper.pptx",
    "archive.zip",
    "folder/report.odp",
    "draft.hwpx",
  ])
    assert.equal(fileHref(path, "code"), path);
  for (const path of ["invoices/file.user-defined", "/projects/notes", "./samples/data.7z"]) {
    const parts = detectedFiles("참조 " + path + " 확인 부탁해");
    assert.deepEqual(
      parts.flatMap((p) => (p.href ? [p.href] : [])),
      [path],
    );
  }
});

test("native inline links keep line numbers without promoting an unsafe path", () => {
  const path = "file:///work/notes%20(2).md#L8C2";
  assert.deepEqual(
    detectedFiles('"' + path + '"').filter((p) => p.href),
    [{ text: path, href: path }],
  );
  assert.equal(fileHref("<./docs/a file.docx>", "link"), "./docs/a file.docx");
  for (const raw of [
    '"../x.docx"',
    '"file://host/1.docx"',
    '"https://example.org/docs/file.docx"',
    '"/work/%2e%2e/path.docx"',
    '"/work/a%2Fb.docx"',
  ])
    assert.deepEqual(
      detectedFiles(raw).filter((p) => p.href),
      [],
      raw,
    );
});

test("markdown, code and prose keep local references with line positions", () => {
  for (const raw of [
    "file:///project/한글%20문서.md#L2C3",
    "file:///src/%ED%95%9C%23.ts#L12C4",
    "docs/a%3Fb.md",
    "./src/main.ts:8:4",
    "~/notes.md",
    "src/(main)/app.tsx",
    "README.md:3",
    "Dockerfile:7",
    "LICENSE",
    "docs/a.md#L1-L2",
    "docs/a.md#L2C3-L7C9",
  ]) {
    for (const kind of ["code", "link", "prose"] as const) assert.equal(fileHref(raw, kind), raw);
  }
  assert.equal(fileHref("docs/how to use.md", "link"), "docs/how to use.md");
  assert.equal(fileHref("docs/special", "tool"), "docs/special");
  for (const raw of ["v1.2.3", "console.log", "npm run test", "github.com", "foo.bar"])
    assert.equal(fileHref(raw, "code"), undefined);
});

test("single-slash sandbox links use the local file route and preserve encoded locations", () => {
  assert.equal(fileHref("sandbox:/tmp/guide.md", "link"), "file:///tmp/guide.md");
  assert.equal(
    fileHref("<SANDBOX:/tmp/한글%20문서.md#L12C4>", "link"),
    "file:///tmp/한글%20문서.md#L12C4",
  );
  assert.deepEqual(routeNativeChatHref("sandbox:/tmp/한글%20문서.md#L12C4"), {
    kind: "file",
    pathText: "/tmp/한글 문서.md",
    line: 12,
    column: 4,
  });
});

test("the native link callback prefers the written path before trying the chat folder", () => {
  const value = "project/guide.md:12:4";
  for (const path of ["project/guide.md", "guide.md"]) {
    const tree: LinkNode = { type: "root", children: [{ type: "inlineCode", value }] };
    linkNativeChatFilePaths(
      tree,
      ({ pathText }) => pathText === path || pathText === "guide.md",
      false,
      "project",
    );
    assert.deepEqual(routeNativeChatHref(tree.children![0].url), {
      kind: "file",
      pathText: path + ":12:4",
      line: null,
      column: null,
    });
  }
});

test("unsafe and ambiguous links stay inert in the editor", () => {
  for (const raw of [
    "sandbox:relative.md",
    "sandbox://host/file.md",
    "sandbox:///tmp/file.md",
    "sandbox:/tmp/../file.md",
    "sandbox:/tmp/%2e%2E/file.md",
    "sandbox:/%2Fhost/file.md",
    "sandbox:/%5Chost/file.md",
    "sandbox:/tmp/agent-session-attachments/example/doc.md",
    "sandbox:/tmp/file.md?query",
    "sandbox:/tmp/file.md#section",
    "sandbox:/tmp/file.md#L0",
    "sandbox:/https://host/file.md",
    "sandbox:/D:/work/report.png",
    "file://host/test.txt",
    "//host/x.ts",
    "http://site.test/a.md",
    "data:text/plain,README.md",
    "javascript:alert(1)",
    "orca://pair",
    "x/../a.ts",
    "src/%2e%2e/secret.txt",
    "a%00.md",
    "bad\\a.md",
    "path/file.ts:0",
    "a.md#L0",
    "a.md?query",
    "a.md#section",
    "/agent-session-attachments/example/doc.md",
    "/a/",
    "docs/./../a.md",
  ]) {
    for (const kind of ["code", "link", "prose", "tool"] as const)
      assert.equal(fileHref(raw, kind), undefined, raw);
  }
  assert.match(openFileError({ code: "not_permitted", message: "file_outside" }), /작업 공간/);
  assert.match(
    openFileError({ code: "not_permitted", message: "file_unregistered" }),
    /작업 공간에 추가/,
  );
  assert.match(openFileError({ code: "action_failed", message: "file_missing" }), /찾을 수/);
});

test("file errors distinguish a busy or disconnected host from an unsupported path", () => {
  assert.match(openFileError({ code: "rate_limited" }), /요청/);
  assert.match(openFileError({ code: "timeout" }), /시간/);
  assert.match(openFileError({ code: "unavailable" }), /연결/);
});
