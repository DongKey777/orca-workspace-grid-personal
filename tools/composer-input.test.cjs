"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");

async function run() {
  const bundle = await build({
    stdin: {
      contents: `
        import {attachmentsCss,createAttachments} from "./attachments";
        import {imagesCss} from "./images";
        import {sidePreviewCss} from "./side-file";
        import {withUploads} from "./upload";
        import {visualEdge} from "./composer-input";
        const input=document.querySelector("textarea");
        const wrap=input.parentElement;
        const control=createAttachments(input,wrap.parentElement,()=>{});
        wrap.append(control.node,control.button);
        document.querySelector("style").append(attachmentsCss,imagesCss,sidePreviewCss);
        window.fixture={control,input,visualEdge,createAttachments,withUploads};
        input.focus();
      `,
      resolveDir: join(__dirname, "../editor"),
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
  });
  const executablePath = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((f) => f && existsSync(f));
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: [
      "--use-mock-keychain",
      "--password-store=basic",
      "--disable-background-networking",
      "--disable-extensions",
      "--no-first-run",
    ],
  });
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(`
      <style>textarea{white-space:break-spaces;overflow-wrap:break-word;width:216px;font:14px/20px ui-monospace;padding:4px 8px}</style>
      <div class="pane">
        <div class="transcript"></div>
        <div class="compose"><textarea></textarea></div>
      </div>
    `);
    await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => !!window.fixture, null, { timeout: 5000 });
    for (const [text, pos, end, first, last] of [
      ["", 0, 0, true, true],
      ["abc", 0, 1, false, false],
      ["brief", 2, 2, true, true],
      ["ab\ncd", 2, 2, true, false],
      ["ab\ncd", 3, 3, false, true],
      ["ab\ncd\nef", 4, 4, false, false],
      ["abcdefghijklmnopqrstuvwxyz".repeat(8), 2, 2, true, false],
      ["한글".repeat(66), 80, 80, false, false],
      ["한글".repeat(66), 132, 132, false, true],
      ["한글\n".repeat(6), 18, 18, false, true],
    ]) {
      const actual = await page.evaluate(
        ([text, pos, end]) => {
          const { input, visualEdge } = window.fixture;
          input.value = text;
          input.setSelectionRange(pos, end);
          return [visualEdge(input, "start"), visualEdge(input, "end")];
        },
        [text, pos, end],
      );
      assert.deepEqual(actual, [first, last]);
    }
    console.log("PASS history recall at visual edges, soft wraps and selections");

    const state = () =>
      page.evaluate(async () => {
        const { input, control } = window.fixture;
        const items = await Promise.all(
          control.items().map(async (item) => ({
            pasted: item.pastedText === true,
            text: await item.file.text(),
            name: item.file.name,
          })),
        );
        return {
          text: input.value,
          items,
          warning: control.node.querySelector(".attachment-warning").textContent,
        };
      });
    await page.evaluate(() => {
      const { input, control } = window.fixture;
      input.value = "기존 초안";
      input.setSelectionRange(1, 3);
      control.reset([{ kind: "new", file: new File(["abc"], "a.txt") }]);
    });
    const long = "가".repeat(39999) + "끝";
    await page.keyboard.insertText(long);
    let result = await state();
    assert.equal(result.text, "기존 초안");
    assert.equal(result.items.length, 2);
    assert.equal(result.items[0].text, "abc");
    assert.equal(result.items[1].pasted, true);
    assert.equal(result.items[1].text, long);
    assert.equal(result.warning, "");

    await page.evaluate(() => {
      const { input } = window.fixture;
      const data = new DataTransfer();
      data.setData("text/plain", "ab한".repeat(6000));
      input.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
      input.dispatchEvent(
        new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
      );
    });
    result = await state();
    assert.equal(result.text, "기존 초안");
    assert.equal(result.items.length, 4);
    assert.equal(new Set(result.items.map((i) => i.name)).size, 4);
    assert.equal(result.items[2].text, "ab한".repeat(6000));
    assert.equal(result.items[3].text, "ab한".repeat(6000));
    console.log(
      "PASS 40,000-character insertion, paste and drop preserve all text, files and draft",
    );

    await page.evaluate(() => {
      const { input, control } = window.fixture;
      control.setDisabled(true);
      input.value = "first";
      input.setSelectionRange(0, 5);
    });
    await page.keyboard.insertText(long);
    result = await state();
    assert.equal(result.text, "first" + long);
    assert.equal(result.items.length, 4);
    assert.match(result.warning, /16,000/);
    const alert = page.getByRole("alert");
    assert.match(await alert.innerText(), /원문을 넣었어요.*16,000/);
    await page.evaluate(() => {
      const { input, control } = window.fixture;
      input.value = "";
      control.setDisabled(false);
      control.reset([]);
    });
    await page.keyboard.insertText("A".repeat(16000));
    assert.equal(await alert.count(), 0);
    await page.keyboard.insertText("B");
    result = await state();
    assert.equal(result.text, "A".repeat(16000) + "B");
    assert.match(result.warning, /16,000/);
    assert.match(await alert.innerText(), /^메시지가 16,000/);
    await page.keyboard.press("Backspace");
    assert.equal((await state()).warning, "");
    assert.equal(await alert.count(), 0);
    const allowed = await page.evaluate(() => {
      const { input } = window.fixture;
      return input.dispatchEvent(
        new InputEvent("beforeinput", {
          inputType: "insertCompositionText",
          isComposing: true,
          data: "조합",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.ok(allowed);
    assert.equal((await state()).items.length, 0);
    console.log("PASS disabled attachment fallback, overflow warning and IME ownership");

    const paste = (text, files, selector = "textarea") =>
      page.evaluate(
        ([text, files, selector]) => {
          const data = new DataTransfer();
          data.setData("text/plain", text);
          for (const [name, type, source] of files) {
            const bytes = Uint8Array.from(atob(source), (ch) => ch.charCodeAt(0));
            data.items.add(new File([bytes], name, { type }));
          }
          document
            .querySelector(selector)
            .dispatchEvent(
              new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
            );
        },
        [text, files, selector],
      );
    const png = [
      "image.png",
      "image/png",
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    ];
    const report = ["최종 보고서.docx", "application/octet-stream", "UEsDBAA="];
    await page.evaluate(() => {
      const { input } = window.fixture;
      input.value = "앞 선택 뒤";
      input.setSelectionRange(2, 4);
    });
    await paste("본문", [png]);
    await paste("file:///docs/" + encodeURIComponent(report[0]), [report]);
    result = await state();
    assert.deepEqual(
      {
        text: result.text,
        caret: await page.locator("textarea").evaluate((input) => input.selectionStart),
        files: result.items.map((item) => item.name),
        cards: await page.locator(".attachment-item button[aria-haspopup=dialog]").count(),
      },
      { text: "앞 본문 뒤", caret: 4, files: ["image.png", report[0]], cards: 2 },
    );
    console.log(
      "PASS mixed paste replaces selected text and Finder file labels stay out of the prompt",
    );
    const dialog = page.getByRole("dialog");
    const preview = (name) => page.getByRole("button", { name, exact: false });
    const escape = async () => {
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden", timeout: 2000 });
    };
    await preview(report[0]).click({ modifiers: ["Meta", "Shift"] });
    assert.match(await dialog.innerText(), /기본 앱/);
    await escape();
    await preview("image.png").focus();
    await page.keyboard.press("Enter");
    await dialog.locator("img").evaluate((image) => image.decode());
    await page.keyboard.press("+");
    assert.equal(await dialog.getByRole("button", { name: "화면에 맞추기" }).isEnabled(), true);
    await escape();
    await page.evaluate(() => {
      const { input, control } = window.fixture;
      control.reset([]);
      input.value = "";
    });
    await paste(long, [png]);
    assert.equal((await state()).text, "");
    await preview("붙여넣은 텍스트").click();
    await dialog.locator("pre").waitFor({ timeout: 2000 });
    assert.equal(await dialog.locator("pre").textContent(), long);
    await page.evaluate(() => window.fixture.control.reset([]));
    assert.equal(await dialog.count(), 0);
    console.log(
      "PASS draft image, binary file and pasted text stay local and close on session change",
    );

    const [jpeg, webp] = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      return ["image/jpeg", "image/webp"].map((type) => canvas.toDataURL(type).split(",")[1]);
    });
    const stem = "한".repeat(65);
    const photos = [
      ["capture.png", "image/png", jpeg],
      ["original.JPEG", "image/jpeg", jpeg],
      ["reverse.jpg", "image/jpeg", png[2]],
      [stem + "z.png", "image/png", webp],
    ];
    await paste("", photos);
    await page
      .locator(".attachment-tiles .image-tile img")
      .nth(photos.length - 1)
      .waitFor();
    const copies = await page.evaluate(async (photos) => {
      const { control, withUploads } = window.fixture;
      const names = [];
      const bytes = [];
      window.orca = {
        plugin: {
          async request(method, input) {
            if (method !== "grid.upload") throw Error(method);
            if (input.action === "start") names.push(input.name);
            if (input.action === "append") {
              bytes.push(input.content === photos[bytes.length][2]);
              return { received: atob(input.content).length };
            }
            return { token: String(names.length) };
          },
        },
      };
      await withUploads(
        "example",
        control.items(),
        async () => {},
        async () => {},
      );
      delete window.orca;
      const mime = await Promise.all(
        Array.from(control.node.querySelectorAll("img"), async (img) => {
          await img.decode();
          return (await (await fetch(img.src)).blob()).type;
        }),
      );
      return { names, bytes, mime, originals: control.items().map((item) => item.file.name) };
    }, photos);
    assert.deepEqual(copies, {
      names: ["capture.jpg", "original.JPEG", "reverse.png", stem + ".webp"],
      bytes: photos.map(() => true),
      mime: ["image/jpeg", "image/jpeg", "image/png", "image/webp"],
      originals: photos.map(([name]) => name),
    });
    await page.evaluate(() => window.fixture.control.reset([]));
    console.log("PASS mismatched images keep their bytes and get the right preview and copy names");

    const choose = async (...files) => {
      const pick = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "파일 첨부" }).click();
      await (await pick).setFiles(files);
    };
    const source = "<script>throw 1</script>한국어";
    await choose(
      { name: "문서.html", mimeType: "text/html", buffer: Buffer.from(source) },
      { name: "목록.csv", mimeType: "text/csv", buffer: Buffer.from('번호,과일\n1,"배, 사과"') },
      { name: "sample.other", mimeType: "", buffer: Buffer.from([0x41, 0, 0x42]) },
    );
    await preview("문서.html").click();
    assert.equal(await dialog.locator("pre").textContent(), source);
    assert.equal(await dialog.locator("script").count(), 0);
    await escape();
    await preview("목록.csv").click();
    assert.equal(await dialog.locator("tbody td").last().textContent(), "배, 사과");
    await escape();
    await preview("sample.other").click();
    await dialog.getByText(/기본 앱/).waitFor({ timeout: 2000 });
    await escape();
    await page.getByRole("button", { name: "첨부파일 삭제" }).last().click();
    assert.deepEqual(
      (await state()).items.map((i) => i.name),
      ["문서.html", "목록.csv"],
    );
    await page.evaluate(() => window.fixture.control.reset([]));
    console.log(
      "PASS picked HTML stays literal, CSV uses a table, binary bytes stay out of the text viewer",
    );

    const picker = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "파일 첨부" }).click();
    await picker;
    await page.evaluate(() => {
      const field = document.querySelector('input[type="file"]');
      window.fixture.control.reset([]);
      const old = new DataTransfer();
      old.items.add(new File(["stale"], "previous.md"));
      field.files = old.files;
      field.dispatchEvent(new Event("change"));
    });
    assert.equal((await state()).items.length, 0);
    const wav = Buffer.from(
      "524946462c00000057415645666d74201000000001000100401f0000401f00000100080064617461080000008080808080808080",
      "hex",
    );
    await choose({ name: "효과음.wav", mimeType: "audio/wav", buffer: wav });
    await preview("효과음.wav").click();
    const audio = dialog.locator("audio[controls]");
    await page.waitForFunction(() => document.querySelector("audio")?.readyState > 0, null, {
      timeout: 3000,
    });
    const src = await audio.evaluate((player) => player.src);
    assert.match(src, /^blob:/);
    assert.equal(await audio.evaluate((player) => player.paused), true);
    await escape();
    await page.waitForFunction(
      (url) =>
        fetch(url).then(
          () => false,
          () => true,
        ),
      src,
      { timeout: 2000 },
    );
    await page.evaluate(() => window.fixture.control.reset([]));
    console.log(
      "PASS old picker events are ignored and local audio stays paused until play and releases on close",
    );

    const widePng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAgAEAAAABCAIAAADnlmZBAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAdklEQVR4nO3BIQEAAAACIP1/2uQLoAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4AYANQACIjg/fQAAAABJRU5ErkJggg==",
      "base64",
    );
    await choose({ name: "wide.png", mimeType: "image/png", buffer: widePng });
    await preview("wide.png").click();
    await dialog.getByText(/기본 앱/).waitFor({ timeout: 1500 });
    assert.equal((await state()).items[0].name, "wide.png");
    await escape();
    await page.evaluate(() => window.fixture.control.reset([]));
    console.log("PASS a 32,769-pixel image remains attached without a preview");

    const drop = (name, selector = ".compose") =>
      page.evaluate(
        ([name, selector]) => {
          const data = new DataTransfer();
          data.items.add(new File(["# " + name], name));
          for (const type of ["dragover", "drop"])
            document
              .querySelector(selector)
              .dispatchEvent(
                new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }),
              );
        },
        [name, selector],
      );
    await drop("초안.md");
    const hover = async () =>
      page.evaluate(() => {
        const data = new DataTransfer();
        data.items.add(new File(["draft"], "draft.txt"));
        document
          .querySelector(".transcript")
          .dispatchEvent(
            new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }),
          );
        return document.querySelector("[data-native-chat-drop-overlay]")?.textContent;
      });
    assert.match(await hover(), /채팅/);
    await page.evaluate(() => document.dispatchEvent(new DragEvent("dragend")));
    assert.equal(await page.locator("[data-native-chat-drop-overlay]").count(), 0);
    await page.evaluate(() => {
      const { createAttachments, control } = window.fixture;
      const queue = document.createElement("div");
      queue.className = "queue-compose";
      const field = document.createElement("textarea");
      const edit = createAttachments(field, queue, () => {});
      queue.append(field, edit.node, edit.button);
      document.querySelector(".pane").append(queue);
      edit.reset([
        { kind: "stored", name: "queue.docx", key: "owned", index: 0 },
        { kind: "stored", name: "queue.pdf", index: 1 },
      ]);
      window.fixture.edit = edit;
      control.setDisabled(true);
    });
    await drop("보류.txt");
    await page.evaluate(() => window.fixture.control.setDisabled(false));
    await drop("추가.md", ".queue-compose");
    const queued = page.locator(".queue-compose");
    await queued.locator("textarea").focus();
    assert.match(await hover(), /이 메시지/);
    await drop("활성.md", ".transcript");
    assert.equal(await page.locator("[data-native-chat-drop-overlay]").count(), 0);
    await paste("메모", [png], ".transcript");
    assert.equal(await queued.locator("textarea").inputValue(), "메모");
    assert.equal(await queued.getByRole("button", { name: /활성.md/ }).count(), 1);
    assert.equal(await queued.getByRole("button", { name: /image.png/ }).count(), 1);
    assert.equal(await queued.getByRole("button", { name: /queue.pdf/ }).count(), 0);
    const granted = queued.getByRole("button", { name: /queue.docx/ });
    assert.equal(await granted.getAttribute("data-attachment-key"), "owned");
    assert.equal(await granted.getAttribute("data-attachment-name"), "queue.docx");
    assert.deepEqual(
      (await state()).items.map((i) => i.name),
      ["초안.md"],
    );
    await queued.getByRole("button", { name: /추가.md/ }).click({ modifiers: ["Alt", "Meta"] });
    assert.equal(await dialog.getByRole("heading", { level: 1 }).textContent(), "추가.md");
    assert.equal(
      await page.evaluate(() =>
        window.fixture.edit
          .items()
          .find((item) => item.file?.name === "추가.md")
          .file.text(),
      ),
      "# 추가.md",
    );
    await page.evaluate(() => window.fixture.edit.dispose());
    assert.equal(await dialog.count(), 0);
    console.log(
      "PASS queue attachment grants stay scoped, drops respect the target and disabled state",
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error.message.slice(0, 400));
  process.exitCode = 1;
});
