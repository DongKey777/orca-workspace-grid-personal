"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");

const policy =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; " +
  "media-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; " +
  "frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

async function test() {
  const bundle = await build({
    stdin: {
      contents: 'export * from "./transcript";',
      resolveDir: join(__dirname, "../editor"),
    },
    bundle: true,
    write: false,
    platform: "browser",
    globalName: "transcript",
    format: "iife",
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath: [
      process.env.CHROME_PATH,
      chromium.executablePath(),
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find((p) => p && existsSync(p)),
    args: ["--use-mock-keychain", "--password-store=basic", "--disable-background-networking"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 940 },
      offline: true,
      serviceWorkers: "block",
    });
    const errors = [];
    const calls = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) => {
      if (r.request().url() !== "https://grid.test/") {
        errors.push(r.request().url());
        return r.abort();
      }
      return r.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": policy },
        body: '<!doctype html><html class="light"><body><main class="transcript"></main></body></html>',
      });
    });
    await page.goto("https://grid.test/");
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const reply = {
      itemId: "chart-message",
      kind: "message",
      role: "assistant",
      text: 'Above\n\n::orca-visual{file="one.html" title="Steps"}\n\nBetween\n\n::orca-visual{file="two.html"}\n\nBelow',
      visuals: [
        { line: 2, file: "one.html", title: "Steps" },
        { line: 6, file: "two.html", title: null },
      ],
    };
    const html =
      "<!doctype html><html><style>main{height:180px}</style><main><button>0</button></main>" +
      '<script>const b=document.querySelector("button");b.onclick=()=>{b.textContent++;' +
      'document.querySelector("main").style.height="260px"}</script></html>';
    const revision = "ab".repeat(16);
    let failNext = true;
    await page.exposeFunction("readVisual", (name, input) => {
      calls.push({ name, input });
      if (input.file === "local.html") {
        const content =
          '<img alt="local" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=">' +
          '<script>document.body.dataset.executed = "yes"<\/script>';
        return { revision, offset: 0, total: content.length, content, isolated: true };
      }
      if (input.file === "inconsistent.html" && failNext) {
        if (!input.offset)
          return {
            revision,
            offset: 0,
            total: html.length,
            content: html.slice(0, 40),
            isolated: true,
          };
        failNext = false;
        return { revision, offset: 40, total: html.length, content: html.slice(40) };
      }
      const end = input.file === "two.html" && !input.offset ? 90 : html.length;
      return {
        revision,
        offset: input.offset,
        total: html.length,
        content: html.slice(input.offset, end),
      };
    });
    await page.evaluate((entry) => {
      window.orca = { plugin: { request: window.readVisual } };
      const stream = document.querySelector("main");
      const options = {
        context: { id: "chat", scope: "workspace" },
        state: "done",
        truncated: false,
      };
      window.draw = (item, scope = "workspace") =>
        transcript.renderTranscript(stream, [item], { ...options, context: { id: "chat", scope } });
      window.draw(entry);
    }, reply);
    const frames = page.locator(".reply iframe");
    await frames
      .nth(1)
      .waitFor({ state: "attached", timeout: 3000 })
      .catch(() => {});
    assert.equal(await frames.count(), 2, "Expected both inline visuals in the assistant reply");
    assert.doesNotMatch(await page.locator(".reply").innerText(), /::orca-visual/);
    const first = frames.first().contentFrame();
    await first.locator("button").click({ timeout: 2500 });
    assert.equal(await first.locator("button").innerText(), "1");
    assert.equal(await frames.nth(1).contentFrame().locator("button").innerText(), "0");
    await page.waitForFunction(() => document.querySelector("iframe").clientHeight >= 260);
    assert.equal(await frames.first().getAttribute("sandbox"), "allow-scripts");
    assert.equal(await frames.first().getAttribute("title"), "Steps");
    assert.deepEqual(
      await first.locator("button").evaluate(() => {
        let isolated = false;
        try {
          void parent.document;
        } catch {
          isolated = true;
        }
        return [isolated, typeof window.orca, typeof window.require, window.origin];
      }),
      [true, "undefined", "undefined", "null"],
    );
    assert.equal(calls.length, 3);
    for (const { name, input } of calls) {
      assert.equal(name, "grid.visual");
      assert.equal(input.id, "chat");
      assert.equal(input.scope, "workspace");
      assert.equal(input.itemId, reply.itemId);
      if (input.offset) assert.equal(input.revision, revision);
    }
    await page.evaluate((entry) => {
      window.draw(entry);
      document.documentElement.className = "dark";
    }, reply);
    await first.locator("html.dark").waitFor({ state: "attached", timeout: 2000 });
    assert.equal(await first.locator("button").innerText(), "1");
    await page.evaluate((entry) => window.draw({ ...entry, role: "user" }), reply);
    assert.equal(await page.locator("iframe").count(), 0);
    await page.evaluate((entry) => window.draw({ ...entry, visuals: undefined }), reply);
    assert.equal(await page.locator("iframe").count(), 0);
    assert.match(await page.locator(".reply").innerText(), /::orca-visual/);
    assert.equal(calls.length, 3);
    async function single(file) {
      await page.evaluate(
        ({ reply, file }) =>
          window.draw({
            ...reply,
            text: '::orca-visual{file="' + file + '"}',
            visuals: [{ line: 0, file, title: null }],
          }),
        { reply, file },
      );
    }
    await single("local.html");
    const local = frames.first().contentFrame();
    await local.locator("img").waitFor({ timeout: 2000 });
    assert.equal(await local.locator("img").evaluate((img) => img.naturalWidth), 1);
    assert.equal(await local.locator("body").getAttribute("data-executed"), null);
    await single("inconsistent.html");
    const retry = page.locator("workspace-grid-visual button");
    await retry.waitFor({ timeout: 2500 });
    assert.equal(await frames.count(), 0);
    await retry.click();
    await frames.first().contentFrame().locator("button").waitFor({ timeout: 2000 });
    assert.deepEqual(errors, []);
    console.log(
      "PASS two interactive visuals, chunked read, isolation, theme, local images and retry",
    );
  } finally {
    await browser.close();
  }
}

test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
