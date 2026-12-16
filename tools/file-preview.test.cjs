"use strict";
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");
const { build } = require("esbuild");

async function run() {
  const bundle = await build({
    stdin: {
      resolveDir: join(__dirname, "../editor"),
      contents: `
        import {pdfViewer,renderSideFile,sidePreviewCss} from "./side-file";
        import {markdown} from "./markdown";
        import {imageStrip,setImageLoader} from "./images";
        import {createAttachments,attachmentsCss} from "./attachments";
        const input=document.querySelector("textarea");
        const compose=input.parentElement;
        const control=createAttachments(input,compose,()=>{});
        compose.append(control.node,control.button);
        document.querySelector("style").append(attachmentsCss,sidePreviewCss);
        window.test={pdfViewer,control,renderSideFile,markdown,imageStrip,setImageLoader};
      `,
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
  });
  const executablePath = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((f) => f && existsSync(f));
  const browser = await chromium.launch({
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
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
    const unexpected = [];
    await context.route("**/*", (route) => {
      if (process.env.DEBUG_FILE_PREVIEW)
        console.log("request", route.request().url().slice(0, 120));
      unexpected.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on("worker", (w) => {
      if (process.env.DEBUG_FILE_PREVIEW) console.log("worker", w.url().slice(0, 90));
    });
    page.on("pageerror", (error) => errors.push(error.message));
    if (process.env.DEBUG_FILE_PREVIEW)
      page.on("console", (m) => console.log(m.type(), m.text().slice(0, 240)));
    page.setDefaultTimeout(8000);
    await page.setContent(
      "<style>@page { size:A4; margin:20mm } article{break-before:page}body{font:18px sans-serif}</style><h1>Workspace report</h1><p>한글 본문</p><article>Second page</article>",
    );
    const pdf = await page.pdf({ preferCSSPageSize: true });
    await page.setContent(`<style>
      :root{--bg:white;--fg:#222;--hover:#eee;--muted:#777;--line:#ddd;--app-font:sans-serif}
      .file-pane{height:540px;width:560px}button{display:flex;align-items:center;justify-content:center;border:0;background:transparent;color:inherit}button:hover{background:#eee}
    </style>
    <div class="compose"><textarea></textarea></div><div class="file-pane"></div>`);
    await page.evaluate(() => {
      const NativeWorker = window.Worker;
      window.created = 0;
      window.alive = new Set();
      window.Worker = class extends NativeWorker {
        constructor(...args) {
          super(...args);
          this.addEventListener("error", (e) =>
            console.log("Worker error", e.message, e.filename, e.lineno, e.colno),
          );
          window.created++;
          window.alive.add(this);
        }
        terminate() {
          window.alive.delete(this);
          return super.terminate();
        }
      };
    });
    await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => window.test);
    await page.evaluate(() => {
      const text = [
        "# 문서",
        "<!-- hidden -->",
        "<details>",
        "<summary>접을 **내용**</summary>",
        "",
        "둘째 줄",
        "",
        "<details open><summary>예시</summary>",
        "~~~html",
        "<details><summary>literal</summary>",
        "~~~",
        "</details>",
        "</details>",
        "",
        "## 끝",
        '<details onclick="window.injected=true">',
      ].join("\n");
      const doc = { kind: "text", relative: "guide.md", path: "guide.md", text };
      const rendered = test.renderSideFile(
        doc,
        true,
        { key: "stored", name: doc.relative },
        false,
        () => {},
      );
      const outer = rendered.querySelector(":scope > details");
      if (!outer || outer.open || outer.querySelector("summary strong")?.textContent !== "내용")
        throw Error("Markdown disclosure was shown as markup");
      outer.querySelector("summary").click();
      if (
        !outer.open ||
        !outer.querySelector("details[open]") ||
        outer.querySelector("code")?.textContent !== "<details><summary>literal</summary>" ||
        rendered.querySelector(":scope > h2")?.textContent !== "끝" ||
        rendered.querySelector("[onclick]") ||
        rendered.textContent.includes("hidden")
      )
        throw Error("Unsafe or misplaced disclosure");
    });
    await page.evaluate(() => {
      for (const body of [
        "본문\n".repeat(1650),
        ("paragraph ".repeat(500) + "\n\n").repeat(22),
        "긴".repeat(10001),
        "~~~ts\n" + "const value = 1;\n".repeat(1720) + "~~~",
      ]) {
        const text = "# 문서\n\n" + body + "\n\n## 결론\n\n**끝**";
        const doc = { kind: "text", relative: "guide.md", path: "guide.md", text };
        const rendered = test.renderSideFile(
          doc,
          true,
          { key: "stored", name: doc.relative },
          false,
          () => {},
        );
        if (
          rendered.querySelector("h1")?.textContent !== "문서" ||
          rendered.querySelector("strong")?.textContent !== "끝"
        )
          throw Error("File preview fell back to raw Markdown");
        if (
          body.startsWith("~~~") &&
          !rendered.querySelector("pre code")?.textContent.endsWith("const value = 1;")
        )
          throw Error("Lost a line of fenced code");
        const chat = document.createElement("div");
        test.markdown(chat, text);
        if (chat.querySelector(".plain-block")?.textContent !== text)
          throw Error("Chat bounds changed");
      }
    });
    console.log(
      "PASS long Markdown files keep headings and fenced code while chat limits stay in effect",
    );
    await page.evaluate(() => {
      const content = document.createElement("canvas").toDataURL().split(",")[1];
      window.embedded = [];
      window.orca = {
        plugin: {
          request: async (method, input) => {
            if (method !== "grid.openFile") throw Error(method);
            embedded.push([input.scope, input.href]);
            return { kind: "image", mime: "image/png", content };
          },
        },
      };
      window.showPictures = (scope) => {
        const href = "docs/notes.md";
        const text = ["one", "two", "three", "four", "five"]
          .map((alt) => "![" + alt + "](chart.png)")
          .join("\n\n");
        const preview = test.renderSideFile(
          { kind: "text", path: href, relative: href, text },
          true,
          { id: "example", scope, href },
          false,
          () => {},
        );
        document.querySelector(".file-pane").replaceChildren(preview);
      };
    });
    for (const scope of ["first", "second"]) {
      await page.evaluate((scope) => window.showPictures(scope), scope);
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll(".side-picture img")].filter((img) => img.naturalWidth > 0)
            .length === 4,
      );
      assert.deepEqual(
        await page.locator(".side-picture img").evaluateAll((imgs) => imgs.map((img) => img.alt)),
        ["one", "two", "three", "four"],
      );
      assert.equal(await page.locator(".file-pane [data-file-href]").count(), 5);
    }
    assert.deepEqual(await page.evaluate(() => window.embedded), [
      ["first", "docs/chart.png"],
      ["second", "docs/chart.png"],
    ]);
    await page.evaluate(() => {
      document.querySelector(".file-pane").replaceChildren();
      delete window.orca;
    });
    console.log("PASS duplicate inline images share one read per document and keep each label");
    await page.evaluate(() => {
      window.reads = [];
      const image = document.createElement("canvas").toDataURL();
      test.setImageLoader(
        ({ key }, signal) =>
          new Promise((resolve) => {
            reads.push({ key, signal, finish: () => resolve(image) });
          }),
      );
      window.strip = test.imageStrip(["left", "right"].map((alt) => ({ key: "one", alt })));
      document.querySelector(".file-pane").append(strip);
    });
    await page.waitForFunction(
      () => document.querySelectorAll(".image-tile[aria-busy]").length === 2,
    );
    assert.equal(await page.evaluate(() => reads.length), 1);
    await page.evaluate(() => {
      strip.firstElementChild.style.display = "none";
    });
    await page.waitForFunction(() => !strip.firstElementChild.hasAttribute("aria-busy"));
    assert.equal(await page.evaluate(() => reads[0].signal.aborted), false);
    await page.evaluate(() => {
      strip.firstElementChild.style.display = "";
    });
    await page.waitForFunction(() => strip.firstElementChild.hasAttribute("aria-busy"));
    await page.evaluate(() => reads[0].finish());
    await page.waitForFunction(
      () => [...strip.querySelectorAll("img")].filter((n) => n.naturalWidth > 0).length === 2,
    );
    assert.deepEqual(
      await page.evaluate(() => [...strip.querySelectorAll("img")].map((n) => n.alt)),
      ["left", "right"],
    );
    await page.evaluate(() => {
      strip.remove();
      document.querySelector(".file-pane").append(strip);
    });
    await page.waitForFunction(() => reads.length === 2);
    assert.equal(
      await page.evaluate(() => {
        strip.remove();
        reads[1].finish();
        return reads[1].signal.aborted;
      }),
      true,
    );
    console.log(
      "PASS simultaneous image tiles share a read until the last leaves and request again on remount",
    );
    const open = async (name, mimeType, buffer, modifiers = []) => {
      const picker = page.waitForEvent("filechooser");
      await page.locator(".attachment-trigger").click();
      await (await picker).setFiles({ name, mimeType, buffer });
      await page.locator("button.attachment-file").last().click({ modifiers });
    };
    const md =
      "# 첨부 문서\n\n**원본** [경로](./private.md) ![사진](./private.png)\n\n<script>window.injected = true</script>\n";
    await open("작성 전 문서.md", "text/markdown", Buffer.from(md), ["Alt", "Meta"]);
    const draft = page.locator("dialog[open] .attachment-content");
    await draft.locator("pre, h1").first().waitFor();
    assert.equal(
      await draft.locator("h1").count(),
      1,
      "An unsent Markdown attachment should be formatted",
    );
    assert.equal(await draft.locator("strong").innerText(), "원본");
    assert.equal(await draft.locator("img,script,[data-file-href]").count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.equal(await page.evaluate(() => window.test.control.items()[0].file.text()), md);
    await page.locator(".attachment-preview-close").click();
    await page.evaluate(() => window.test.control.reset([]));
    console.log(
      "PASS unsubmitted Markdown preview preserves the file and ignores local paths and raw HTML",
    );
    await open("예시 보고서 (최종).pdf", "application/pdf", pdf);
    const viewer = page.locator(".grid-pdf");
    await viewer.locator(".page canvas").first().waitFor();
    for (const word of ["한글", "본문"]) await viewer.getByText(word).first().waitFor();
    assert.equal(await viewer.locator(".pdfViewer .page").count(), 2);
    const scale = viewer.locator(".pdf-scale");
    const initial = await scale.innerText();
    await viewer.getByTitle("확대", { exact: true }).click();
    assert.notEqual(await scale.innerText(), initial);
    await viewer.getByTitle("너비에 맞춤", { exact: true }).click();
    assert.equal(await scale.innerText(), initial);
    await viewer.press("Meta+f");
    await viewer.locator("input").fill("Second");
    await viewer.locator(".pdf-count").filter({ hasText: "1 / 1" }).waitFor();
    await viewer.locator("input").press("Escape");
    await viewer.locator("input").waitFor({ state: "hidden" });
    assert.equal(await page.locator("dialog[open]").count(), 1);
    await page.locator(".attachment-preview-close").click();
    await page.waitForFunction(() => !window.alive.size);
    console.log("PASS local two-page PDF, Korean text, zoom and find, worker released on close");
    await page.evaluate(
      (base64) => {
        const bytes = atob(base64);
        window.requests = [];
        window.orca = {
          plugin: {
            request: async (method, input) => {
              if (method !== "grid.fileMedia") throw Error(method);
              window.requests.push(input);
              const offset = input.offset || 0;
              return {
                ticket: "a".repeat(64),
                offset,
                size: bytes.length,
                content: btoa(bytes.slice(offset, offset + 524288)),
              };
            },
          },
        };
        const pane = document.querySelector(".file-pane");
        const file = {
          kind: "unsupported",
          reason: "binary",
          pdf: true,
          relative: "manual.pdf",
          path: "manual.pdf",
        };
        pane.replaceChildren(
          window.test.renderSideFile(
            file,
            true,
            { key: "stored", name: "manual.pdf" },
            false,
            () => {},
          ),
        );
      },
      Buffer.concat([pdf, Buffer.alloc(580000, 32)]).toString("base64"),
    );
    await viewer.locator(".page canvas").first().waitFor();
    for (const word of ["한글", "본문"]) await viewer.getByText(word).first().waitFor();
    assert.deepEqual(await page.evaluate(() => window.requests), [
      { source: { key: "stored" } },
      { ticket: "a".repeat(64), offset: 524288 },
    ]);
    await page.evaluate(() => {
      document.querySelector(".file-pane").style.width = "288px";
    });
    await page.waitForFunction(() => document.querySelector(".page").offsetWidth <= 290);
    await page.evaluate(() => document.querySelector(".file-pane").replaceChildren());
    await page.waitForFunction(() => !window.alive.size);
    assert.equal(await page.evaluate(() => window.created), 2);
    console.log(
      "PASS authenticated attachment ranges, side PDF preview, fit on resize and tab disposal",
    );
    await open("bad.pdf", "application/pdf", Buffer.from("%PDF-1.2 broken"));
    await viewer.getByRole("alert").waitFor();
    await page.waitForFunction(() => !window.alive.size);
    await page.locator(".attachment-preview-close").click();
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log(
      "PASS invalid PDF stops the worker, shows a local error and makes no network requests",
    );
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
