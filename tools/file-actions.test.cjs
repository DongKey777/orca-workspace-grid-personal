"use strict";
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { copyFile, realpath, writeFile, mkdir, mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright");
const { build } = require("esbuild");
const { mockOrca } = require("./ui-smoke.cjs");

async function run() {
  const { createChatLinks } = await import("../worker/chat-links.mjs");
  const { openChatFile, resolveChatFile } = await import("../worker/file-open.mjs");
  const { createPreviews } = await import("../worker/attachment-preview.mjs");
  const { createUploads } = await import("../worker/uploads.mjs");
  const { createFileMedia } = await import("../worker/file-media.mjs");
  const { imageService } = await import("../worker/images.mjs");
  const { chatScope } = await import("../worker/native-chat.mjs");
  const { formatFile } = await import("../worker/file-refs.mjs");
  const id = "example-chat-0",
    sessionId = "example-session",
    epoch = "fixture-epoch",
    caller = "grid";
  const base = await realpath(await mkdtemp(join(tmpdir(), "grid-actions-")));
  const previous = process.env.ORCA_USER_DATA_PATH;
  const root = join(base, "project"),
    profile = join(base, "profile");
  process.env.ORCA_USER_DATA_PATH = profile;
  let browser;
  try {
    await mkdir(root);
    const worktreeId = "main::" + root;
    const target = { runtimeId: "runtime", sessionId, worktreeId };
    const scope = chatScope(target, epoch);
    const targetFor = async (slot) => (assert.equal(slot, id), target);
    const doc = "학습 자료 (최종).docx";
    const files = [
      "manual.txt",
      "archive.zip",
      "new.scene",
      "movie.webm",
      "code.ts",
      "page.html",
      doc,
      "table.ods",
      "voice.wav",
      "without-extension",
    ];
    for (const file of files)
      await writeFile(join(root, file), file === doc ? "PK\u0003\u0004\u0000" : "Example");
    await writeFile(join(root, "readme.md"), "[문서](<./" + doc + ">)\n");
    const guide =
      "# 시작하기\n\n| 파일 | 상태 |\n| --- | --- |\n| [예제](sample.MD) | **준비** |\n\n<!-- keep -->\n";
    await writeFile(join(root, "guide.md"), guide);
    await writeFile(join(root, "sample.MD"), "# 예제 문서\n\nTest\n");
    const outside = join(base, "다른 프로젝트 (실습)");
    const outsideDoc = join(outside, "보고서 (초안 (최종)).docx");
    const draft = join(outside, ".git", "local-drafts", "review.md");
    await mkdir(join(outside, ".git", "local-drafts"), { recursive: true });
    await writeFile(draft, "Review only");
    await writeFile(outsideDoc, "PK\x03\x04\0");
    const otherTree = { id: "other::" + outside, path: outside, hostId: "local" };
    const calls = [],
      tabs = [],
      launches = [],
      staged = new Map();
    const store = async (name, bytes, uploadId = randomUUID()) => {
      const dir = join(profile, "agent-session-attachments", uploadId);
      await mkdir(dir, { recursive: true });
      const path = join(dir, name);
      await writeFile(path, bytes);
      return path;
    };
    const pixel =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1XcAAAAASUVORK5CYII=";
    const rpc = async (runtime, method, args) => {
      assert.equal(runtime, target.runtimeId);
      calls.push(method);
      if (method === "agentSession.item") {
        const entry = entries.find((e) => e.itemId === args.itemId);
        return {
          item: {
            itemId: entry.itemId,
            revision: entry.revision,
            body: {
              kind: "message",
              role: entry.role,
              blocks: [{ type: "text", text: entry.text }],
            },
          },
        };
      }
      if (method === "files.resolveTerminalPath") {
        const absolutePath = args.pathText;
        assert.ok(absolutePath === outsideDoc || absolutePath === draft);
        const relativePath = absolutePath.slice(outside.length + 1);
        return {
          worktree: otherTree.id,
          isDirectory: false,
          exists: true,
          absolutePath,
          relativePath,
          openTarget: {
            provider: "local",
            kind: "worktree-file",
            absolutePath,
            relativePath,
          },
        };
      }
      if (method === "files.readChatImage" || method === "agentSessionAttachment.read")
        return { isBinary: true, isImage: true, content: pixel, mimeType: "image/png" };
      if (method === "agentSession.history") return { ok: true, page: { sessionId, epoch } };
      if (method === "agentSessionAttachment.uploadStart") {
        const uploadId = randomUUID();
        staged.set(uploadId, { ...args, bytes: Buffer.alloc(0) });
        return { uploadId };
      }
      const entry = staged.get(args.uploadId);
      if (method === "agentSessionAttachment.uploadAppend") {
        entry.bytes = Buffer.concat([entry.bytes, Buffer.from(args.contentBase64, "base64")]);
        return { receivedBytes: entry.bytes.length };
      }
      if (method === "agentSessionAttachment.uploadCommit") {
        entry.path = await store(entry.name, entry.bytes, args.uploadId);
        return entry;
      }
      if (method === "agentSessionAttachment.uploadAbort") return {};
      throw Error("Unexpected host method: " + method);
    };
    const cli = async (args) => {
      if (args[3] === "id:" + otherTree.id) return { worktree: otherTree };
      if (args[0] === "worktree")
        return { worktree: { id: worktreeId, hostId: "local", path: root } };
      if (args[0] === "tab") {
        tabs.push(args);
        return { browserPageId: "opened" };
      }
      throw Error("Unexpected CLI command");
    };
    const launch = async (args) => {
      launches.push(args);
      if (args[0].endsWith("new.scene")) throw Error("No handler");
    };
    const gridWorkspace = async () => "grid";
    const pictures = imageService(rpc, targetFor);
    const previews = createPreviews(rpc, targetFor, launch, {
      gridWorkspace,
      cli,
      imageFile: pictures.file,
    });
    const uploads = createUploads(rpc, targetFor);
    const media = createFileMedia(async (source, signal, panel) => {
      if (source.key) return previews.storedFile(source.key, signal, panel);
      const { file } = await resolveChatFile(source, signal, targetFor, rpc, cli, panel);
      return { path: file, attachment: false };
    });
    const stored = await store("보낸 문서.docx", "PK\u0003\u0004\u0000");
    const queued = await store("대기 중.pptx", "PK\u0003\u0004\u0000");
    const html = await store("첨부.html", "<h1>safe</h1>");
    const bind = previews.bind(target, id, epoch);
    const card = {
      kind: "message",
      role: "user",
      ...bind([stored, html].map(formatFile).join(" ")),
    };
    const [queueFile] = bind(formatFile(queued)).files;
    const imagePath = join(root, "figure (1).png");
    await writeFile(imagePath, Buffer.from(pixel, "base64"));
    const picture = await store("photo.png", Buffer.from(pixel, "base64"));
    card.images = [picture, imagePath].map((path) =>
      pictures.bind(target, id, epoch)({ path }, { itemId: "picture" }),
    );
    const entries = [
      card,
      {
        kind: "message",
        role: "assistant",
        itemId: "sample-answer",
        revision: 1,
        text:
          ':codex-file-citation{path="' +
          join(root, doc) +
          '" purpose="output"}\n\n' +
          [
            "[원본](<./" + doc + ">)",
            "[파일 URI](file://" + encodeURI(join(root, doc)) + ")",
            "[문서 내부](readme.md)",
            "[검토 문서](" + draft + ")",
            "[시작 문서](guide.md)",
            "[예제 보기](sample.MD)",
            "[예제 행](sample.MD#L3C1)",
            "[자료 미리보기](manual.pdf)",
            "[캡처](capture.png)",
            "[다른 프로젝트](" + outsideDoc + ")",
            ...files.filter((f) => f !== doc).map((f) => "[" + f + "](./" + f + ")"),
          ].join(" · "),
      },
      {
        kind: "message",
        role: "assistant",
        itemId: "sandbox-answer",
        revision: 1,
        text: [
          "[샌드박스 문서](sandbox:" + encodeURI(outsideDoc) + ")",
          "[원격 문서](sandbox://remote/file.md)",
          "[잘못된 경로](sandbox:/tmp/%2E%2E/file.md)",
        ].join(" · "),
      },
      {
        kind: "tool",
        name: "Diff",
        state: "completed",
        changed: [{ path: join(root, doc), deleted: false }],
      },
    ];
    const queue = {
      key: "a".repeat(64),
      cards: [
        {
          id: "item-1",
          fingerprint: "b".repeat(64),
          editable: true,
          removable: true,
          text: "대기",
          files: [queueFile.name],
          fileKeys: [queueFile.key],
        },
      ],
    };
    pictures.grant(caller, { id, scope, entries, queue });
    previews.grant(caller, { id, scope, entries, queue });
    const changes = { messages: createChatLinks(rpc) };
    changes.messages.grant(caller, { id, scope, entries });
    const mediaRequests = [];
    const handlers = {
      "grid.image": (a) => pictures.read(a, undefined, caller),
      "grid.openFile": (a) =>
        openChatFile(a, undefined, targetFor, rpc, cli, { gridWorkspace, launch, caller, changes }),
      "grid.attachmentAction": (a) => previews.action(a, undefined, caller),
      "grid.fileMedia": (a) => {
        mediaRequests.push(a);
        return media(a, undefined, caller);
      },
      "grid.preview": (a) => previews.read(a, undefined, caller),
      "grid.draftAction": (a) => previews.draftAction(a, undefined, caller, uploads.resolve),
      "grid.upload": (a) => uploads.upload(a, undefined, caller),
    };
    const bundle =
      process.env.GRID_SOURCE &&
      (await build({
        entryPoints: [join(__dirname, "../editor/main.ts")],
        bundle: true,
        write: false,
        platform: "browser",
        format: "esm",
      }));
    const executablePath = [
      process.env.CHROME_PATH,
      chromium.executablePath(),
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find((f) => f && existsSync(f));
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        "--use-mock-keychain",
        "--password-store=basic",
        "--disable-background-networking",
        "--disable-extensions",
        "--no-first-run",
      ],
    });
    const page = await browser.newPage({
      offline: true,
      serviceWorkers: "block",
      viewport: { width: 1280, height: 850 },
    });
    const errors = [];
    page.setDefaultTimeout(6500);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setContent(
      '<style>@page{size:A4;margin:24mm}body{font:18px sans-serif}</style><h1>Project notes</h1><p>한글 미리보기</p><p style="break-before:page">Review</p>',
    );
    await writeFile(join(root, "manual.pdf"), await page.pdf({ preferCSSPageSize: true }));
    const jpeg = Buffer.from(
      await page.evaluate(
        () => document.createElement("canvas").toDataURL("image/jpeg").split(",")[1],
      ),
      "base64",
    );
    const jpegComment = Buffer.alloc(65537);
    jpegComment.writeUInt32BE(0xfffeffff);
    await writeFile(
      join(root, "capture.png"),
      Buffer.concat([jpeg.subarray(0, 2), ...Array(8).fill(jpegComment), jpeg.subarray(2)]),
    );
    const wav = Buffer.alloc(16044);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    await writeFile(join(root, "voice.wav"), wav);
    await copyFile(join(__dirname, "browser/fixtures/three-colors.webm"), join(root, "movie.webm"));
    const origin = "https://grid.invalid";
    const csp =
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        errors.push("Unexpected external URL");
        return route.abort();
      }
      const headers = { "Content-Security-Policy": csp };
      if (url.pathname === "/editor/index.html")
        return route.fulfill({
          headers,
          contentType: "text/html",
          body: "<!doctype html><html lang=ko><body></body></html>",
        });
      if (!/^\/editor\/[\w-]+\.(?:woff2|mjs)$/.test(url.pathname)) return route.abort();
      return route.fulfill({
        headers,
        path: join(process.env.GRID_TEST_ROOT || join(__dirname, ".."), url.pathname),
        contentType: url.pathname.endsWith(".mjs") ? "text/javascript" : "font/woff2",
      });
    });
    const capture = async (name, element) => {
      if (process.env.GRID_CAPTURE)
        await element.screenshot({
          path: join(process.env.GRID_CAPTURE, name + ".png"),
          animations: "disabled",
        });
    };
    await page.exposeFunction("gridFileTest", async (method, payload) => {
      try {
        return { result: await handlers[method](payload) };
      } catch (e) {
        return { error: { code: e.code, message: e.message } };
      }
    });
    await page.goto(origin + "/editor/index.html");
    await page.evaluate(mockOrca, { saved: { seen: true }, backups: {} });
    await page.evaluate(
      ({ timeline, id, methods }) => {
        const request = orca.plugin.request;
        testGrid.liveId = id;
        testGrid.timeline = timeline;
        testGrid.waiting = 0;
        orca.plugin.request = async (method, input) => {
          if (!methods.includes(method)) return request(method, input);
          testGrid.waiting++;
          try {
            const response = await window.gridFileTest(method, input);
            if (response.error) throw response.error;
            return response.result;
          } finally {
            testGrid.waiting--;
          }
        };
      },
      {
        timeline: { scope, version: "file-actions", entries, queue, state: "done" },
        id,
        methods: Object.keys(handlers),
      },
    );
    if (bundle) await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    else await page.addScriptTag({ type: "module", url: origin + "/editor/runtime.mjs" });
    const pane = page.locator('[data-slot="0"]');
    await pane.locator(".pick").click();
    await page.locator(".picker .result").filter({ hasText: "First" }).click();
    const input = pane.locator(".compose textarea");
    await input.fill("유지할 초안");
    const text = (name) => pane.getByText(name, { exact: true }).first();
    const original = text("원본");
    const pressed = { modifiers: ["Shift", "Meta"] };
    const done = () =>
      page.waitForFunction(
        () => testGrid.waiting === 0 && !document.querySelector("[data-opening-file]"),
      );
    const check = async (node, expected) => {
      const before = launches.length;
      await node.click(pressed);
      await done();
      assert.equal(launches.length, before + 1);
      assert.deepEqual(
        launches.at(-1).map((v) => v.normalize()),
        expected,
      );
    };
    await original.waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(launches.length, 0);
    await original.evaluate((node) => node.click());
    const sandbox = pane.getByRole("link", { name: "샌드박스 문서", exact: true });
    assert.equal(await sandbox.count(), 1);
    assert.equal(await pane.getByRole("link", { name: /원격 문서|잘못된 경로/ }).count(), 0);
    await sandbox.evaluate((node) => node.click());
    await done();
    assert.equal(calls.filter((name) => name === "agentSession.history").length, 0);
    assert.equal(calls.includes("files.resolveTerminalPath"), false);
    await check(sandbox, [outsideDoc]);
    console.log("PASS local sandbox link waits for a user click and checks its message");
    const path = join(root, doc);
    await check(text("다른 프로젝트"), [outsideDoc]);
    console.log(
      "PASS cross-workspace document opens from an actual message anchor with nested parentheses",
    );
    await check(text(path), [path]);
    await check(original, [path]);
    await check(text("파일 URI"), [path]);
    await check(pane.locator(".file-row").first(), [path]);
    await check(text("보낸 문서.docx"), [stored]);
    await check(text(queueFile.name), [queued]);
    const imageTiles = pane.locator(".image-tile");
    for (const [index, file] of [picture, imagePath].entries()) {
      const tile = imageTiles.nth(index);
      await tile.locator("img").waitFor();
      await check(tile, [file]);
      assert.equal(await page.locator(".image-viewer[open]").count(), 0);
    }
    await imageTiles.first().click();
    await page.locator(".image-viewer[open]").waitFor();
    await page.keyboard.press("Escape");
    const keyboardStart = launches.length;
    await original.press("Shift+Meta+Enter");
    await done();
    assert.deepEqual(
      launches.at(-1).map((v) => v.normalize()),
      [path],
    );
    assert.equal(launches.length, keyboardStart + 1);
    console.log(
      "PASS image attachment and workspace screenshot keep the gallery and honor the system shortcut",
    );
    console.log(
      "PASS Cmd+Shift+click on quoted output, Markdown, file URI, changed row, upload and queue",
    );
    for (const file of files.filter((f) => f !== doc)) {
      const reveal = file === "archive.zip" || file === "code.ts";
      await check(text(file), [...(reveal ? ["-R"] : []), join(root, file)]);
    }
    await page.locator(".file-tab.active").filter({ hasText: "new.scene" }).waitFor();
    console.log(
      "PASS media, unknown and extensionless files, Finder for scripts/archives, fallback on OS failure",
    );
    const menu = page.locator("[data-link-action-popover]");
    const side = page.locator(".file-pane");
    await original.click();
    await menu.locator('[data-destination="editor"]').click();
    const fallback = side.getByRole("button", { name: "기본 앱으로 열기", exact: true });
    await capture("document", side);
    await fallback.click();
    await done();
    assert.equal(launches.at(-1)[0].normalize(), path);
    await original.click({ button: "right" });
    await menu.locator('[data-destination="finder"]').click();
    await done();
    assert.deepEqual(
      launches.at(-1).map((v) => v.normalize()),
      ["-R", path],
    );
    await text("보낸 문서.docx").click({ modifiers: ["Meta"] });
    await side.locator(".file-tab.active").filter({ hasText: "보낸 문서.docx" }).waitFor();
    await fallback.click();
    await done();
    assert.equal(launches.at(-1)[0].normalize(), stored);
    await text("첨부.html").click({ modifiers: ["Meta"] });
    await done();
    assert.equal(tabs.length, 1);
    assert.equal(decodeURI(tabs[0][4]).normalize(), "--url=file://" + html);
    await text("문서 내부").click({ modifiers: ["Meta"] });
    await side.locator('[data-mode="preview"]').click();
    await check(side.getByText("문서", { exact: true }), [path]);
    await side.getByRole("button", { name: "파일 옵션" }).click();
    await side.getByRole("menuitem", { name: "기본 앱으로 열기" }).click();
    await done();
    assert.deepEqual(launches.at(-1), [join(root, "readme.md")]);
    await text("자료 미리보기").click({ modifiers: ["Meta"] });
    await side.locator(".grid-pdf canvas").first().waitFor();
    await side.getByText("미리보기", { exact: true }).last().waitFor();
    await capture("pdf", side);
    const activeTab = side.locator(".file-tab.active .file-select");
    const pdf = await side.locator(".grid-pdf").elementHandle();
    const initial = mediaRequests.length;
    await activeTab.click();
    assert.equal(await pdf.evaluate((node) => node.isConnected), true);
    assert.equal(mediaRequests.length, initial);
    const width = await side.evaluate((node) => node.offsetWidth);
    const grip = await side.locator(".file-divider").boundingBox();
    const x = grip.x + grip.width / 2;
    const y = grip.y + grip.height / 3;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 45, y);
    await page.waitForFunction((w) => document.querySelector(".file-pane").offsetWidth > w, width);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await side.evaluate((node) => node.offsetWidth), width);
    assert.equal(await pdf.evaluate((node) => node.isConnected), true);
    assert.equal(mediaRequests.length, initial);
    await pdf.dispose();
    await text("voice.wav").click({ modifiers: ["Meta"] });
    await page.waitForFunction(() => document.querySelector(".file-pane audio")?.duration === 1);
    await side.locator("audio").evaluate((node) => (node.currentTime = 0.5));
    await activeTab.click();
    assert.equal(await side.locator("audio").evaluate((node) => node.currentTime), 0.5);
    console.log(
      "PASS reselecting a file keeps its PDF and audio position, Escape cancels resizing",
    );
    await text("movie.webm").click({ modifiers: ["Meta"] });
    await page.waitForFunction(() => {
      const video = document.querySelector(".file-pane video");
      return !!(video && (video.videoWidth > 0 || video.error));
    });
    assert.deepEqual(
      await side
        .locator("video")
        .evaluate((video) => [video.videoWidth, video.videoHeight, video.error?.code ?? 0]),
      [16, 16, 0],
    );
    console.log(
      "PASS offline plugin CSP, two-page PDF, PCM audio and recorded VP8 video via the worker",
    );
    await text("캡처").click({ modifiers: ["Meta"] });
    const sideImage = side.locator(".file-media img.side-image");
    await sideImage.waitFor();
    assert.deepEqual(
      await sideImage.evaluate(async (img) => {
        await img.decode();
        return [(await (await fetch(img.src)).blob()).type, img.naturalWidth, img.naturalHeight];
      }),
      ["image/jpeg", 300, 150],
    );
    console.log("PASS the side pane opens a large JPEG named .png with its actual type");
    assert.equal(await input.inputValue(), "유지할 초안");
    console.log(
      "PASS ordinary and context menu, binary preview actions, stored HTML, nested Markdown and intact draft",
    );
    const asPreview = { modifiers: ["Alt", "Meta"] };
    const previewMode = side.locator('[data-mode="preview"][aria-pressed="true"]');
    const rendered = side.locator(".file-content > .side-markdown");
    const opened = launches.length;
    await text("시작 문서").click({ modifiers: ["Meta"] });
    await side.locator(".side-markdown h1, .monaco-editor").first().waitFor();
    assert.equal(await previewMode.count(), 1, "Unsupported rich Markdown should open in preview");
    assert.equal(await rendered.locator("h1").textContent(), "시작하기");
    assert.equal(await rendered.locator("table strong").textContent(), "준비");
    await rendered.getByRole("link", { name: "예제", exact: true }).click(asPreview);
    await rendered.getByRole("heading", { name: "예제 문서" }).waitFor();
    assert.equal(await previewMode.count(), 1);
    const tabCount = await side.locator(".file-tab").count();
    await side.locator('[data-mode="source"]').click();
    await side.locator(".monaco-editor").waitFor();
    await text("예제 보기").click(asPreview);
    await previewMode.waitFor();
    assert.equal(await rendered.locator("h1").textContent(), "예제 문서");
    assert.equal(await side.locator(".file-tab").count(), tabCount);
    await text("예제 행").click({ modifiers: ["Meta"] });
    await side.locator('[data-mode="source"][aria-pressed="true"]').waitFor();
    await text("예제 보기").press("Alt+Meta+Enter");
    await previewMode.waitFor();
    assert.equal(await side.locator(".file-tab").count(), tabCount);
    assert.equal(launches.length, opened);
    await check(text("시작 문서"), [join(root, "guide.md")]);
    assert.equal(await input.inputValue(), "유지할 초안");
    console.log(
      "PASS Markdown preview on rich fallback, nested and existing links, line jump and system open",
    );
    const review = text("검토 문서");
    const dialog = page.getByRole("dialog", { name: "보호된 폴더의 문서를 열까요?" });
    const prior = launches.length;
    await review.click({ modifiers: ["Meta"] });
    await side.getByText("Review only", { exact: false }).first().waitFor();
    await side.getByText("읽기 전용", { exact: true }).waitFor();
    assert.equal(await side.locator(".pane-external, .file-save, [data-mode=rich]").count(), 0);
    await review.click(pressed);
    assert.equal((await dialog.locator("code").textContent()).normalize(), draft);
    await page.keyboard.press("Escape");
    await done();
    await review.click(pressed);
    await dialog.getByRole("button", { name: "취소" }).click();
    await done();
    assert.equal(launches.length, prior);
    await review.click(pressed);
    await dialog.getByRole("button", { name: "기본 앱으로 열기" }).click();
    await done();
    assert.deepEqual(
      launches.slice(prior).map(([file]) => file.normalize()),
      [draft],
    );
    await side.getByRole("button", { name: "파일 옵션" }).click();
    assert.equal(await side.getByRole("menuitem", { name: "Finder에서 보기" }).count(), 0);
    await side.getByRole("menuitem", { name: "기본 앱으로 열기" }).click();
    await dialog.getByRole("button", { name: "취소" }).click();
    assert.equal(launches.length, prior + 1);
    console.log("PASS Git Markdown read-only preview, Escape, cancel and confirmed system open");
    const picker = page.waitForEvent("filechooser");
    await pane.locator(".compose .attachment-trigger").click();
    await (
      await picker
    ).setFiles({
      name: doc,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from("PK\x03\x04"),
    });
    const chip = pane.locator(".compose .attachment-file");
    await chip.click();
    await menu.waitFor();
    await capture("draft-menu", menu);
    assert.equal(staged.size, 0);
    await menu.locator('[data-destination="editor"]').click();
    const button = page.locator("dialog[open] .attachment-open");
    await button.waitFor();
    assert.equal(staged.size, 0);
    await page.keyboard.press("Escape");
    await chip.click(pressed);
    await done();
    assert.equal(staged.size, 1);
    assert.equal(launches.at(-1)[0].normalize(), [...staged.values()][0].path);
    await chip.click({ modifiers: ["Meta"] });
    await button.click();
    await button.waitFor({ state: "hidden" });
    await done();
    assert.equal(staged.size, 1, "duplicate draft copy");
    assert.equal(launches.at(-1)[0].normalize(), [...staged.values()].at(-1).path);
    assert.equal(await input.inputValue(), "유지할 초안");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    assert.deepEqual(errors, []);
    console.log(
      "PASS explicit local draft open, no message sent, no staging when showing the menu",
    );
  } finally {
    await browser?.close();
    if (previous === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = previous;
    await rm(base, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
