"use strict";
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

function historyHost() {
  const id = "example-chat-0";
  const ownerToken = "owner";
  const activeTurn = "turn";
  const row = (n, done) => ({
    kind: "tool",
    name: "shell",
    itemId: "c" + n,
    sequence: n,
    state: done ? "completed" : "running",
    revision: done ? 2 : 1,
    detail: "echo " + n,
    output: "value " + n,
    turn: activeTurn,
  });
  const grid = window.testGrid;
  const request = orca.plugin.request;
  const earlier = [];
  let last = 100;
  let reads = 0;
  const change = (override = {}) => {
    const next = last + 1;
    const update = {
      id,
      scope: id,
      ownerToken,
      activeTurn,
      from: "v" + last,
      to: "v" + next,
      count: 100,
      first: "c" + (last - 99),
      drop: 1,
      revision: 1,
      rows: [row(last, true), row(next, false)],
      ...override,
    };
    last = next;
    grid.changed({ ids: [id], runs: [update] });
  };
  window.probe = {
    change,
    earlier,
    refuse: false,
    get reads() {
      return reads;
    },
  };
  orca.plugin.request = async (name, input, opts) => {
    if (name === "grid.list") {
      const all = await request(name, input, opts);
      return { sessions: all.sessions.map((s) => ({ ...s, state: "working", ownerToken })) };
    }
    if (name === "grid.visible") window.probe.enabled = input.shellRuns;
    if (name === "grid.read") {
      reads++;
      if (window.probe.refuse) throw { code: "rate_limited", retryAfterMs: 1 };
      return {
        id,
        ownerToken,
        scope: id,
        draftKey: "d",
        activeTurn,
        state: "working",
        live: true,
        liveRevision: "v" + last,
        version: "p" + last,
        entries: Array.from({ length: 100 }, (_, i) => row(last - 99 + i, i < 99)),
        older: "cursor-" + last,
        historyKey: "h",
        truncated: true,
        queue: { key: "a".repeat(64), cards: [] },
      };
    }
    if (name === "grid.older") {
      earlier.push(input.token);
      return {
        id,
        scope: id,
        entries: [{ kind: "message", itemId: "previous", role: "user", text: "이전 기록" }],
      };
    }
    return request(name, input, opts);
  };
}

async function run() {
  const { outputFiles } = await build({
    entryPoints: [
      join(__dirname, process.env.GRID_SOURCE ? "../editor/main.ts" : "../editor/entry.ts"),
    ],
    platform: "browser",
    format: "esm",
    bundle: true,
    write: false,
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath: [
      process.env.CHROME_PATH,
      chromium.executablePath(),
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find((file) => file && existsSync(file)),
    args: ["--use-mock-keychain", "--password-store=basic", "--disable-background-networking"],
  });
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(5000);
    const stream = page.locator('[data-slot="0"] .transcript');
    const status = page.locator('[data-slot="0"] .history-status');
    const input = page.locator('[data-slot="0"] .compose textarea');
    const latest = stream.locator(".tool-latest").last();
    const mount = async () => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      const board = { version: 2, slots: ["example-chat-0"], splits: {} };
      await page.evaluate(mockOrca, {
        saved: { seen: true, "grid.layout.v2.default": JSON.stringify(board) },
        backups: {},
      });
      await page.evaluate(historyHost);
      await page.addScriptTag({ type: "module", content: outputFiles[0].text });
      await latest.filter({ hasText: "echo 100" }).waitFor();
      await page.waitForFunction(() => window.probe.enabled);
      await input.fill("보존할 한국어 초안");
    };
    const wheel = async () => {
      await stream.hover();
      await page.mouse.wheel(0, -120);
    };
    await mount();
    const initial = await page.evaluate(() => probe.reads);
    await page.evaluate(() => probe.change());
    await latest.filter({ hasText: "echo 101" }).waitFor();
    assert.equal(await page.evaluate(() => probe.reads), initial);
    await wheel();
    await stream.getByText("이전 기록", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => probe.earlier), ["cursor-101"]);
    assert.equal(await input.inputValue(), "보존할 한국어 초안");
    console.log("PASS the new first row obtains its own cursor before paging backwards");

    await mount();
    await page.evaluate(() => {
      probe.change();
      probe.refuse = true;
    });
    await latest.filter({ hasText: "echo 101" }).waitFor();
    await wheel();
    await status.filter({ hasText: "다시 시도" }).waitFor();
    assert.deepEqual(await page.evaluate(() => probe.earlier), []);
    const reads = await page.evaluate(() => {
      const total = probe.reads;
      probe.refuse = false;
      probe.change();
      return total;
    });
    await latest.filter({ hasText: "echo 102" }).waitFor();
    assert.equal(await page.evaluate(() => probe.reads), reads, "a short pane must keep following");
    await wheel();
    await stream.getByText("이전 기록", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => probe.earlier), ["cursor-102"]);
    assert.equal(await input.inputValue(), "보존할 한국어 초안");
    console.log("PASS a refused boundary recheck is visible, can retry and keeps following");

    await mount();
    const old = await page.evaluate(() => {
      const reads = probe.reads;
      probe.change({ ownerToken: "retired" });
      return reads;
    });
    await latest.filter({ hasText: "echo 101" }).waitFor();
    assert.equal(await page.evaluate(() => probe.reads), old + 1);
    assert.equal(await input.inputValue(), "보존할 한국어 초안");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    assert.deepEqual(errors, []);
    console.log("PASS owner mismatch falls back to a fresh read without losing the draft");
  } finally {
    await browser.close();
  }
}

run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
