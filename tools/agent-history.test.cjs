"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

function history(mode) {
  const grid = window.testGrid;
  const id = "example-chat-0";
  const row = (n) => ({
    kind: "message", role: "assistant", turn: "run", itemId: "m" + n, text: "Answer " + n,
  });
  const agents = Array.from({ length: 16 }, (_, i) => ({
    kind: "subagent", agentKey: "child" + i, agentLabel: "Worker " + i,
    itemId: "a" + i, turn: "run", text: "Step " + i,
  }));
  const rows = Array.from({ length: 42 }, (_, i) => row(i));
  const prompt = { ...row("user"), role: "user", text: "Read this" };
  const latest = {
    id, scope: id, live: true, state: "working", activeTurn: "run", draftKey: "draft",
    queue: { key: "a".repeat(64), cards: [] },
    entries: mode === "messages" ? [...rows, prompt] : [prompt, ...agents],
    older: "prior", historyKey: "history",
  };
  if (mode === "overlap") latest.entries = [prompt, ...rows];
  if (mode === "deferred") {
    latest.entries = [{ ...agents[0], agentFeed: "a".repeat(64) }, ...rows, prompt];
    delete latest.older;
  }
  if (mode === "cluster") {
    const children = agents.slice(0, 13).map((agent, i) => ({
      ...agent, agentGroupKey: "batch", agentFeed: i.toString(16).repeat(64),
    }));
    const roster = children.map(({ agentKey: key, agentLabel: label }) => ({ key, label, groupKey: "batch" }));
    latest.entries = [{ kind: "subagent", itemId: "notice", roster }, ...children, ...rows];
    delete latest.older;
  }
  grid.pages = [];
  grid.feeds = [];
  let version = 1;
  grid.refresh = (change) => {
    if (change === "revise") latest.entries[1].agentFeed = "f".repeat(64);
    if (change === "move") latest.entries = [rows[0], prompt, ...rows.slice(1)];
    if (change === "ordinary") latest.entries = [prompt];
    if (change === "reenter")
      latest.entries = [prompt, ...rows, { ...agents[0], agentFeed: "b".repeat(64) }];
    if (change === "replace") {
      rows[22] = { ...rows[22], text: "Updated message" };
      latest.entries = [row(-2), row(-1), ...rows, prompt];
    }
    if (change === "group")
      latest.entries = [prompt, ...agents.map((a) => ({ ...a, agentGroupKey: "batch" }))];
    if (change === "grow")
      latest.entries.push(...rows.map((_, i) => row(100 + i)));
    version++;
    if (change !== "move") latest.activity = "Revision " + version;
    grid.changed({ ids: [id] });
  };
  const request = orca.plugin.request;
  orca.plugin.request = async (method, input, options) => {
    if (method === "grid.read" && input.id === id)
      return input.ifVersion === String(version)
        ? { id, version: String(version), unchanged: true }
        : structuredClone({ ...latest, version: String(version) });
    if (method === "grid.agentRows") {
      if (mode === "overlap") {
        grid.feeds.push(input.token);
        return { entries: [agents[0]] };
      }
      return new Promise((resolve, reject) => {
        const { signal } = options;
        const entries = Array.from({ length: 40 }, (_, i) => ({
          ...agents[0], role: "assistant", itemId: "step" + i, text: "Step " + i,
        }));
        grid.feeds.push({ signal, release: (count) => resolve({ entries: entries.slice(0, count) }) });
        signal.addEventListener("abort", () => reject(Error("cancelled")), { once: true });
      });
    }
    if (method === "grid.older") {
      grid.pages.push(input.token);
      if (mode === "overlap")
        return { id, scope: id, entries: [{ ...agents[0], agentFeed: "a".repeat(64) }] };
      if (mode === "empty" && input.token !== "manual")
        return { id, scope: id, entries: [prompt], older: input.token === "prior" ? "next" : "manual" };
      if (mode === "error" && grid.pages.length === 1) throw { code: "invalid_params" };
      return new Promise((resolve) => {
        grid.release = () => resolve({ id, scope: id, entries: rows, older: "next" });
      });
    }
    return request(method, input, options);
  };
}

test("history continuity", async (t) => {
  const bundle = await build({
    entryPoints: [join(__dirname, "../editor", process.env.GRID_SOURCE ? "main.ts" : "entry.ts")],
    platform: "browser", format: "esm", bundle: true, write: false,
  });
  const browser = await chromium.launch({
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
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const pane = page.locator('.pane[data-slot="0"]');
    const stream = pane.locator(".transcript");
    const input = pane.locator(".compose textarea");
    const paint = () => page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const gap = () => stream.evaluate((s) => s.scrollHeight - s.clientHeight - s.scrollTop);
    const pages = () => page.evaluate(() => testGrid.pages);
    const mount = async (mode, split = false) => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      const board = { version: 2, slots: ["example-chat-0"], splits: {} };
      if (split) board.slots.push("example-chat-1");
      await page.evaluate(mockOrca, {
        saved: { seen: true, "grid.layout.v2.default": JSON.stringify(board) }, backups: {},
      });
      await page.evaluate(history, mode);
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await stream.locator(".working").waitFor();
      await paint();
      assert.deepEqual(await pages(), []);
      assert.ok(await stream.evaluate((s) => s.scrollTop > 0));
      assert.ok(await gap() < 2);
    };
    const refresh = async (action, revision = 2) => {
      await page.evaluate((change) => testGrid.refresh(change), action);
      if (action === "move")
        await stream.locator('[data-item-id="m0"] + [data-item-id="muser"]').waitFor();
      else await stream.locator(".working").filter({ hasText: "Revision " + revision }).waitFor({
        state: "attached",
      });
      await paint();
    };

    await t.test("replaced message keeps its position and neighboring selection", async () => {
      await mount("messages");
      const anchor = stream.locator('[data-item-id="m22"]');
      await anchor.evaluate((row) => {
        const s = row.closest(".transcript");
        s.scrollTop += row.getBoundingClientRect().top - s.getBoundingClientRect().top + 5;
        getSelection().selectAllChildren(row.nextElementSibling.querySelector(".prose"));
      });
      await paint();
      const y = (await anchor.boundingBox()).y;
      await refresh("replace");
      const shift = (await anchor.boundingBox()).y - y;
      assert.ok(Math.abs(shift) < 2, "reading position moved by " + shift);
      assert.equal(await page.evaluate(() => String(getSelection())), "Answer 23");
      assert.deepEqual(await pages(), []);
    });

    await t.test("following survives a layout change with reused messages", async () => {
      await mount("messages");
      await refresh("move");
      assert.ok(await gap() < 2, "lost the live edge after rearranging existing messages");
    });

    await t.test("a marker returning to the latest window supersedes its older token", async () => {
      await mount("overlap");
      await stream.evaluate((s) => { s.scrollTop = 0; });
      const member = stream.locator('[data-agent="child0"]');
      await member.waitFor({ state: "attached" });
      await refresh("reenter");
      await member.locator("summary").click();
      await member.locator(".agent-step").first().waitFor();
      assert.deepEqual(await page.evaluate(() => testGrid.feeds), ["b".repeat(64)]);
    });

    await t.test("collapsed agents fill one viewport and keep following without disturbing preedit", async () => {
      await mount("collapse");
      await input.fill("보존할 한국어 초안");
      await input.evaluate((n) => {
        n.setSelectionRange(2, 6);
        n.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      });
      await refresh("group");
      assert.equal(await stream.locator(":scope > .agent-cluster").count(), 1);
      assert.deepEqual(await pages(), ["prior"]);
      await page.evaluate(() => testGrid.release());
      await stream.getByText("Answer 0", { exact: true }).waitFor();
      await paint();
      assert.ok(await stream.evaluate((s) => s.scrollTop > 0));
      assert.ok(await gap() < 2);
      await refresh("tick", 3);
      assert.deepEqual(await pages(), ["prior"]);
      assert.ok(await stream.evaluate((s) => s.scrollTop > 0));
      assert.ok(await gap() < 2);
      await stream.evaluate((s) => s.scrollTop -= 120);
      await paint();
      await stream.evaluate((s) => s.scrollTop = s.scrollHeight);
      await paint();
      await refresh("tick", 4);
      assert.ok(await stream.evaluate((s) => s.scrollTop > 0), "returning left a short viewport");
      assert.deepEqual(await pages(), ["prior"]);
      assert.deepEqual(
        await input.evaluate((n) => [n.value, n === document.activeElement, n.selectionStart, n.selectionEnd]),
        ["보존할 한국어 초안", true, 2, 6],
      );
      await refresh("grow", 5);
      await refresh("tick", 6);
      assert.equal(await stream.locator('[data-item-id="m0"]').count(), 0);
      assert.ok(await gap() < 2);
      assert.deepEqual(await pages(), ["prior"]);
    });
    await t.test("an empty run stops and an upward gesture continues at the next page", async () => {
      await mount("empty");
      await refresh("group");
      assert.deepEqual(await pages(), ["prior", "next"]);
      await refresh("tick", 3);
      await refresh("tick", 4);
      assert.deepEqual(await pages(), ["prior", "next"]);
      await stream.dispatchEvent("wheel", { deltaY: -20 });
      await paint();
      assert.deepEqual(await pages(), ["prior", "next", "manual"]);
      await page.evaluate(() => testGrid.release());
      await stream.locator('[data-item-id="m0"]').waitFor();
    });
    await t.test("failed automatic reads wait for a manual retry", async () => {
      await mount("error");
      await refresh("group");
      await refresh("tick", 3);
      assert.deepEqual(await pages(), ["prior"]);
      assert.match(await page.locator(".history-status:visible").textContent(), /다시 시도/);
      await stream.dispatchEvent("wheel", { deltaY: -20 });
      await page.waitForFunction(() => !!testGrid.release);
      assert.deepEqual(await pages(), ["prior", "prior"]);
      await page.evaluate(() => testGrid.release());
      await stream.locator('[data-item-id="m0"]').waitFor();
      assert.ok(await page.locator(".history-status").isHidden());
    });
    await t.test("only a visible short pane accepts an automatic page", async () => {
      await mount("collapse");
      await stream.evaluate((s) => s.style.visibility = "hidden");
      await refresh("group");
      assert.deepEqual(await pages(), []);
      await stream.evaluate((s) => s.style.removeProperty("visibility"));
      await refresh("tick", 3);
      assert.deepEqual(await pages(), ["prior"]);
      await refresh("grow", 4);
      await page.evaluate(() => testGrid.release());
      await paint();
      assert.deepEqual(await pages(), ["prior"]);
      assert.equal(await stream.locator('[data-item-id="m0"]').count(), 0);
      assert.ok(await gap() < 2);
    });
    await t.test("a selection defers filling and overlapping snapshots share a single page", async () => {
      await mount("collapse");
      await refresh("ordinary");
      assert.deepEqual(await pages(), []);
      await stream.locator(".prompt-bubble").evaluate((n) => getSelection().selectAllChildren(n));
      await refresh("group", 3);
      assert.equal(await page.evaluate(() => String(getSelection())), "Read this");
      assert.deepEqual(await pages(), []);
      await page.evaluate(() => getSelection().removeAllRanges());
      await refresh("tick", 4);
      assert.deepEqual(await pages(), ["prior"]);
      await refresh("tick", 5);
      await page.evaluate(() => testGrid.release());
      await stream.locator('[data-item-id="m0"]').waitFor();
      await paint();
      assert.deepEqual(await pages(), ["prior"]);
      assert.ok(await gap() < 2);
    });
    await t.test("a delayed disclosure above the viewport preserves the selected message", async () => {
      await mount("deferred");
      await stream.locator(".agent-log > summary").click();
      await page.waitForFunction(() => testGrid.feeds.length === 1);
      const anchor = stream.locator('[data-item-id="m22"]');
      await anchor.evaluate((row) => {
        const s = row.closest(".transcript");
        s.scrollTop += row.getBoundingClientRect().top - s.getBoundingClientRect().top + 5;
        getSelection().selectAllChildren(row.querySelector(".prose"));
      });
      await paint();
      const y = (await anchor.boundingBox()).y;
      await page.evaluate(() => testGrid.feeds[0].release());
      await stream.locator(".agent-step").last().waitFor();
      await paint();
      assert.ok(Math.abs((await anchor.boundingBox()).y - y) < 2);
      assert.equal(await page.evaluate(() => String(getSelection())), "Answer 22");
    });
    await t.test("zoom and a parked webview suspend loads and resume unchanged history", async () => {
      await mount("deferred", true);
      const aborted = () => page.evaluate(() => testGrid.feeds.map((f) => f.signal.aborted));
      const zoom = page.locator('.pane[data-slot="1"] .maximize');
      await stream.locator(".agent-log > summary").click();
      await page.waitForFunction(() => testGrid.feeds.length === 1);
      await zoom.click();
      assert.deepEqual(await aborted(), [true]);
      await zoom.click();
      await page.waitForFunction(() => testGrid.feeds.length === 2);
      await page.evaluate(() => {
        document.hasFocus = () => false;
        testGrid.visibility = (value) => {
          Object.defineProperty(document, "webkitVisibilityState", { value, configurable: true });
          document.dispatchEvent(new Event("visibilitychange"));
        };
        testGrid.visibility("hidden");
      });
      assert.deepEqual(await aborted(), [true, true]);
      await page.evaluate(() => testGrid.visibility("visible"));
      await page.waitForFunction(() => testGrid.feeds.length === 3);
      await page.evaluate(() => testGrid.feeds[2].release());
      await stream.locator(".agent-step").last().waitFor();
      assert.deepEqual(await aborted(), [true, true, false]);
    });
    await t.test("an open group anchors the selected worker as an earlier member grows", async () => {
      await mount("cluster");
      await stream.locator(".agent-cluster > summary").click();
      await stream.locator('[data-agent="child0"] > summary').click();
      await page.waitForFunction(() => testGrid.feeds.length === 1);
      await page.evaluate(() => testGrid.feeds[0].release(1));
      await stream.locator(".agent-step").waitFor();
      const anchor = stream.locator('[data-agent="child6"]');
      await anchor.evaluate((row) => {
        const s = row.closest(".transcript");
        s.scrollTop += row.getBoundingClientRect().top - s.getBoundingClientRect().top + 5;
        getSelection().selectAllChildren(row.querySelector(".agent-name"));
      });
      await paint();
      const y = (await anchor.boundingBox()).y;
      await refresh("revise");
      await page.waitForFunction(() => testGrid.feeds.length === 2);
      assert.ok(Math.abs((await anchor.boundingBox()).y - y) < 2, "pending worker moved the selection");
      await page.evaluate(() => testGrid.feeds[1].release());
      await stream.locator(".agent-step").nth(39).waitFor();
      await paint();
      assert.ok(Math.abs((await anchor.boundingBox()).y - y) < 2, "loaded worker moved the selection");
      assert.equal(await page.evaluate(() => String(getSelection())), "Worker 6");
    });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
