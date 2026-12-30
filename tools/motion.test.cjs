"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

function host(count) {
  const sessions = Array.from({ length: 10 }, (_, index) => ({
    id: "example-chat-" + index,
    title: "Session " + index,
    project: "Demo",
    agent: "codex",
    workspace: "branch " + index,
    state: "working",
    updatedAt: 12345,
  }));
  const slots = sessions.slice(0, count).map((s) => s.id);
  testGrid.storage["grid.layout.v2.default"] = JSON.stringify({ version: 2, slots, splits: {} });
  const invoke = orca.plugin.request;
  const rows = Array.from({ length: 42 }, (_, i) => [
    { kind: "message", role: "user", turn: String(i), itemId: "p" + i, text: "Prompt number " + i },
    {
      kind: "message",
      role: "assistant",
      turn: String(i),
      itemId: "a" + i,
      text:
        i === 0
          ? "First loaded answer"
          : "Reply " + i + "\n\n" + "This is a paragraph in the panel. ".repeat(12),
    },
  ]).flat();
  const calls = (testGrid.calls = []);
  testGrid.visibility = "visible";
  document.hasFocus = () => testGrid.visibility === "visible";
  Object.defineProperty(document, "webkitVisibilityState", {
    get: () => testGrid.visibility,
    configurable: true,
  });
  testGrid.show = (value) => {
    testGrid.visibility = value;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  testGrid.emit = (part) => {
    const item = rows.at(-1);
    const patch = {
      id: slots[0],
      itemId: item.itemId,
      from: item.text.slice(-6),
      offset: item.text.length,
      text: part,
      role: item.role,
      to: part.slice(-6),
    };
    item.text += part;
    testGrid.changed({ ids: [slots[0]], appends: [patch] });
  };
  testGrid.snapshot = () => {
    rows.at(-1).text += "\n\n" + "A full page arrived. ".repeat(150);
    testGrid.changed({ ids: [...slots] });
  };
  orca.plugin.request = async (method, input, options) => {
    calls.push([method, input?.id ?? input?.ids ?? input?.action]);
    if (method === "grid.list") return { sessions: structuredClone(sessions) };
    if (method === "grid.visible") return {};
    if (method === "grid.read") {
      const text = rows.at(-1).text;
      if (input.ifVersion === text)
        return { id: input.id, unchanged: true, version: text, liveRevision: text.slice(-6) };
      const original = await invoke(method, input, options);
      return {
        ...original,
        state: "working",
        live: true,
        activeTurn: "41",
        entries: structuredClone(rows),
        liveRevision: text.slice(-6),
        version: text,
      };
    }
    return invoke(method, input, options);
  };
}

function pagedHistory() {
  const id = "example-chat-0";
  const request = orca.plugin.request;
  const row = (n) => ({ kind: "message", role: "assistant", itemId: "m" + n, text: "Row " + n });
  const entries = Array.from({ length: 40 }, (_, i) => row(i));
  const timeline = { id, scope: id, entries, older: "first", state: "working", live: true };
  let next = entries.length;
  testGrid.pages = [];
  testGrid.advance = (mode) => {
    if (mode === "scope") timeline.scope = "new";
    if (mode === "restart") timeline.historyKey = "replacement";
    timeline.entries = [...(mode === "reset" ? [] : timeline.entries.slice(1)), row(next++)];
    timeline.older = "page-" + next;
    testGrid.changed({ ids: [id] });
  };
  orca.plugin.request = async (method, input, options) => {
    if (method === "grid.read") return structuredClone({ ...timeline, version: timeline.older });
    if (method !== "grid.older") return request(method, input, options);
    testGrid.pages.push(input.token);
    return new Promise((resolve) => {
      testGrid.release = () => resolve({ id, scope: id, entries: [row(-1)] });
    });
  };
}

function initialModels() {
  const request = orca.plugin.request;
  const owner = (id) => "owner-" + id;
  const model = (id) => ({ agent: "codex", version: id, model: id, models: [] });
  testGrid.storage["grid.layout.v2.default.focus"] = 0;
  testGrid.individual = [];
  testGrid.groups = [];
  testGrid.drafts = 0;
  orca.plugin.request = async (method, args, options) => {
    if (method === "grid.backup" && args.action === "read") testGrid.drafts++;
    if (method === "grid.options") {
      if (args.ownerToken !== owner(args.id)) throw Error("unbound settings request");
      testGrid.individual.push(args.id);
      return model(args.id);
    }
    if (method === "grid.initialOptions") {
      testGrid.groups.push({ items: args.items, drafts: testGrid.drafts });
      const items = args.items.map((item) => ({ ...item, settings: model(item.id) }));
      items[0].ownerToken = "stale";
      items.pop();
      return { items: items.reverse() };
    }
    const value = await request(method, args, options);
    if (method === "grid.list") {
      for (const session of value.sessions) session.ownerToken = owner(session.id);
    }
    if (method === "grid.read") value.ownerToken = owner(args.id);
    return value;
  };
}

async function run() {
  const { outputFiles } = await build({
    entryPoints: [join(__dirname, "../editor", process.env.GRID_SOURCE ? "main.ts" : "entry.ts")],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath: [
      process.env.CHROME_PATH,
      chromium.executablePath(),
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find((f) => f && existsSync(f)),
    args: [
      "--use-mock-keychain",
      "--password-store=basic",
      "--disable-background-networking",
      "--no-first-run",
      "--disable-extensions",
    ],
  });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1480, height: 884 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (r) => {
      errors.push(r.request().url().slice(0, 60));
      return r.abort();
    });
    const mount = async (count, setup) => {
      await page.goto("data:text/html,<!doctype html><html><body></body></html>");
      await page.evaluate(mockOrca, { saved: { seen: true }, remembered: true, backups: {} });
      await page.evaluate(host, count);
      if (setup) await page.evaluate(setup);
      await page.addScriptTag({ type: "module", content: outputFiles[0].text });
      await page.waitForFunction(
        (n) => document.querySelectorAll(".pane .compose textarea:enabled").length === n,
        count,
      );
    };
    const paint = () =>
      page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    const checkBottom = () =>
      page.waitForFunction(() =>
        [...document.querySelectorAll(".transcript")].every(
          (n) => n.scrollHeight - n.clientHeight - n.scrollTop < 4,
        ),
      );
    await mount(4, () => {
      const read = orca.plugin.request;
      testGrid.resizeErrors = [];
      window.addEventListener("error", (event) => {
        if (event.message.includes("ResizeObserver")) testGrid.resizeErrors.push(event.message);
      });
      testGrid.queueText = "처음";
      orca.plugin.request = async (method, args, options) => {
        const data = await read(method, args, options);
        if (method === "grid.read" && args.id === "example-chat-0") {
          const text = testGrid.queueText;
          const card = { id: "same", text, fingerprint: text, sendable: true };
          return { ...data, version: text, queue: { ...data.queue, cards: [card] } };
        }
        return data;
      };
    });
    const queueRow = page.locator(".queue-row").first();
    await queueRow.waitFor();
    await paint();
    for (const [text, long] of [
      ["길어진 대기 메시지 ".repeat(6), true],
      ["짧은 글", false],
    ]) {
      await page.evaluate((text) => {
        testGrid.queueText = text;
        testGrid.changed({ ids: ["example-chat-0"] });
      }, text);
      await queueRow.getByText(text.trim(), { exact: true }).waitFor();
      await paint();
      assert.equal(await queueRow.locator(".queue-expand").isVisible(), long);
    }
    assert.deepEqual(await page.evaluate(() => testGrid.resizeErrors), []);
    console.log("PASS queue updates reveal overflow controls without a resize loop");
    for (const drag of [true, false]) {
      await mount(2, () => {
        const read = orca.plugin.request;
        orca.plugin.request = async (method, args, options) => {
          const data = await read(method, args, options);
          if (method === "grid.read" && data.entries)
            data.entries.at(-3).text = "[Read the guide](guide.md)";
          return data;
        };
      });
      await page.locator('[data-slot="1"] .compose textarea').focus();
      await page.evaluate(() => testGrid.emit(" latest"));
      const first = page.locator('[data-slot="0"] .transcript');
      const unread = first.locator(".unread");
      await unread.waitFor();
      await checkBottom();
      const link = first.locator('[data-file-href="guide.md"]');
      await link.hover();
      const { y, height } = await link.boundingBox();
      await page.keyboard.down("Meta");
      await page.mouse.down();
      await page.evaluate(() => testGrid.emit(" output during a press".repeat(10)));
      await paint();
      assert.equal((await link.boundingBox()).y, y);
      if (drag) await page.mouse.move(8, y + height / 2, { steps: 3 });
      await page.mouse.up();
      await page.keyboard.up("Meta");
      await paint();
      const opened = await page.evaluate(() => testGrid.files.map((f) => f.href));
      assert.deepEqual(opened, drag ? [] : ["guide.md"]);
      await unread.waitFor({ state: "detached" });
      await page.waitForFunction(() => {
        const node = document.querySelector('[data-slot="0"] .body > .transcript');
        return node.scrollHeight - node.clientHeight - node.scrollTop < 4;
      });
    }
    console.log("PASS marking a pane read respects a link click and a drag away from it");
    await mount(3);
    await checkBottom();
    const pane = page.locator('[data-slot="0"].pane');
    const stream = pane.locator(".transcript");
    const early = stream.locator('[data-message-id="a0"]');
    const late = stream.locator('[data-message-id="a41"]');
    await late.waitFor();
    assert.equal(await early.count(), 0);
    await page.evaluate(() => testGrid.emit(" visible"));
    assert((await late.textContent()).includes("visible"));
    await checkBottom();
    const mark = await stream.evaluate((n) => {
      n.scrollTop = 408;
      const edge = n.getBoundingClientRect().top;
      const row = [...n.children].find(
        (el) => el.dataset.messageId && el.getBoundingClientRect().bottom > edge,
      );
      return { id: row.dataset.messageId, offset: row.getBoundingClientRect().top - edge };
    });
    await early.waitFor({ state: "attached" });
    await paint();
    const offset = await stream.evaluate(
      (n, id) =>
        n.querySelector('[data-message-id="' + id + '"]').getBoundingClientRect().top -
        n.getBoundingClientRect().top,
      mark.id,
    );
    assert(
      Math.abs(offset - mark.offset) <= 1.5,
      "The visible message moved when older rows appeared",
    );
    assert.equal(await stream.locator("[data-message-id]").count(), 84);
    assert.equal(
      await page.evaluate(() => testGrid.calls.filter(([k]) => k === "grid.older").length),
      0,
    );
    const second = page.locator('[data-slot="1"].pane');
    const reading = stream.locator('[data-message-id="p16"]');
    await reading.evaluate((row) => row.scrollIntoView({ block: "center" }));
    await paint();
    const split = await page.locator('[data-grid-divider="1"]').boundingBox();
    const x = split.x + split.width / 2;
    await page.mouse.move(x, 400);
    await page.mouse.down();
    await page.mouse.move(x + 86, 400, { steps: 9 });
    await page.evaluate(() => testGrid.emit(" while reading"));
    await page.mouse.up();
    await paint();
    assert(
      await reading.evaluate((row) => {
        const box = row.getBoundingClientRect();
        const viewport = row.closest(".transcript").getBoundingClientRect();
        return box.top >= viewport.top && box.bottom <= viewport.bottom;
      }),
      "The reader lost their message across a resize",
    );
    const latestGap = await second
      .locator(".transcript")
      .evaluate((n) => n.scrollHeight - n.scrollTop - n.clientHeight);
    assert(latestGap < 5);
    await reading.hover();
    await page.waitForFunction(() => {
      const copy = document.querySelector(
        '[data-slot="0"] [data-message-id="p16"] .hover-strip button',
      );
      if (!copy) return false;
      const rect = copy.getBoundingClientRect();
      return copy.contains(
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
      );
    });
    console.log(
      "PASS resizing keeps the reading location, message actions and the neighboring live edge",
    );
    await second.locator(".find-trigger").click();
    await second.locator(".find-dock input").fill("First loaded answer");
    await second.locator('[data-message-id="a0"]').waitFor({ state: "attached" });
    await page.waitForFunction(
      () => document.querySelector('[data-slot="1"] .transcript').scrollTop < 200,
    );
    await page.keyboard.press("Escape");
    assert.equal(await page.locator('[data-slot="2"] [data-message-id="a0"]').count(), 0);
    console.log(
      "PASS older rows appear without a request, preserve the anchor and remain searchable in their pane",
    );
    const third = page.locator('[data-slot="2"].pane');
    const rememberedTop = await third.locator(".transcript").evaluate((n) => {
      n.scrollTop -= 200;
      return n.scrollTop;
    });
    assert(rememberedTop > 600);
    await paint();
    for (const title of ["Session 3", "Session 2"]) {
      await third.locator(".choose").click();
      await page
        .locator(".picker-name")
        .filter({ hasText: new RegExp("^" + title + "$") })
        .click();
      await third.locator(".compose textarea:enabled").waitFor();
      await paint();
    }
    assert.equal(await third.locator(".transcript").evaluate((n) => n.scrollTop), rememberedTop);
    console.log(
      "PASS switching away from a partially displayed history preserves the reader's scroll position",
    );
    for (const mode of ["overlap", "bottom", "latest", "reset", "scope", "restart"]) {
      await mount(1, pagedHistory);
      await checkBottom();
      await stream.hover();
      await page.mouse.wheel(0, -10000);
      await page.waitForFunction(() => !!testGrid.release);
      const status = pane.locator(".history-status");
      assert(await status.isVisible());
      const first = stream.locator('[data-message-id="m0"]');
      const top = (await first.boundingBox()).y;
      if (mode === "bottom") await page.mouse.wheel(0, 10000);
      if (mode === "latest") await pane.locator(".latest").click();
      const returned = mode === "bottom" || mode === "latest";
      if (returned) {
        await checkBottom();
        await paint();
        assert(await status.isHidden());
      }
      await page.evaluate((mode) => testGrid.advance(mode), mode);
      await stream.getByText("Row 40", { exact: true }).waitFor();
      await page.evaluate(() => testGrid.release());
      await paint();
      assert.deepEqual(await page.evaluate(() => testGrid.pages), ["first"], mode);
      assert(await status.isHidden());
      const retained = mode === "overlap" ? 1 : 0;
      assert.equal(await stream.getByText("Row -1", { exact: true }).count(), retained, mode);
      assert.equal(await first.count(), retained, mode);
      if (retained) {
        assert(Math.abs((await first.boundingBox()).y - top) < 2);
        const older = stream.getByText("Row -1", { exact: true });
        await older.evaluate((el) => getSelection().selectAllChildren(el));
        await page.mouse.wheel(0, 10000);
        await checkBottom();
        await page.evaluate(() => testGrid.advance());
        await stream.getByText("Row 41", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => getSelection().toString()), "Row -1");
        await page.evaluate(() => {
          getSelection().removeAllRanges();
          testGrid.advance();
        });
        await stream.getByText("Row 42", { exact: true }).waitFor();
        assert.equal(await stream.locator("[data-message-id]").count(), 40);
        assert.equal(await older.count(), 0);
        await checkBottom();
        assert.deepEqual(await page.evaluate(() => testGrid.pages), ["first"]);
      }
      if (returned) await checkBottom();
    }
    console.log("PASS live updates keep one overlapping history request and retire stale pages");
    await mount(8);
    await page.waitForFunction(
      () => testGrid.calls.filter(([m]) => m === "grid.options").length >= 8,
    );
    const calls = await page.evaluate(() => testGrid.calls);
    const firstOptions = calls.findIndex(([method]) => method === "grid.options");
    assert.equal(
      calls.slice(0, firstOptions).filter(([method]) => method === "grid.read").length,
      8,
    );
    assert.equal(
      calls
        .slice(0, firstOptions)
        .filter(([method, act]) => method === "grid.backup" && act === "read").length,
      8,
    );
    assert.equal(await page.locator(".pane .compose textarea:enabled").count(), 8);
    console.log(
      "PASS eight histories and their drafts use the first request slots before model refreshes",
    );
    const input = pane.locator(".compose textarea");
    await input.fill("keep this draft");
    await page.evaluate(() => testGrid.show("hidden"));
    await paint();
    const park = await page.evaluate(() => {
      testGrid.emit(" missed");
      return testGrid.calls.filter(([m]) => m === "grid.visible").at(-1)[1];
    });
    assert.deepEqual(park, []);
    assert(!(await late.textContent()).includes("missed"));
    await page.evaluate(() => testGrid.show("visible"));
    await page.waitForFunction(() =>
      document
        .querySelector('[data-slot="0"] [data-message-id="a41"]')
        .textContent.includes("missed"),
    );
    await checkBottom();
    assert.equal(await input.inputValue(), "keep this draft");
    await page.evaluate(() => testGrid.snapshot());
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.pane [data-message-id="a41"]')].every(
        (n) => n.textContent.includes("A full page arrived."),
      ),
    );
    await checkBottom();
    assert.equal(await input.inputValue(), "keep this draft");
    assert.equal(
      await page.evaluate(
        () => testGrid.calls.filter(([m]) => m === "grid.visible").at(-1)[1].length,
      ),
      8,
    );
    assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
    console.log(
      "PASS a hidden webview gives up its live subscription, restores missed text and keeps the draft",
    );
    await page.evaluate(() => {
      const last = document.querySelector('.pane[data-slot="7"]');
      last.querySelector(".maximize").click();
      last.querySelector(".maximize").click();
      last.querySelector(".close").click();
      document.querySelector(".grid-toolbar .add-column").click();
      [...document.querySelectorAll(".picker .result")]
        .find((row) => row.querySelector(".picker-name").textContent === "Session 7")
        .click();
    });
    await page.waitForFunction(
      () => document.querySelectorAll(".pane .compose textarea:enabled").length === 8,
    );
    await paint();
    await page.evaluate(() => testGrid.emit(" after resize"));
    await page.waitForFunction(() =>
      document
        .querySelector('[data-slot="0"] [data-message-id="a41"]')
        .textContent.includes("after resize"),
    );
    await paint();
    const gaps = await page
      .locator(".pane .transcript")
      .evaluateAll((items) => items.map((n) => n.scrollHeight - n.clientHeight - n.scrollTop));
    assert(
      gaps.every((gap) => gap < 5),
      "Lost the latest answer after restoring a column " + gaps,
    );
    console.log(
      "PASS resize and restore in one frame keep every following pane on the latest answer",
    );
    for (const reduce of [false, true]) {
      await page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });
      const result = await page.evaluate(() => {
        const pane = document.querySelector('[data-slot="0"]');
        const view = pane.querySelector(".transcript");
        const zoom = pane.querySelector(".maximize");
        zoom.click();
        const moved = view
          .getAnimations()
          .some((a) => a.effect.getKeyframes().some((frame) => frame.translate));
        const full = pane.clientWidth === document.querySelector(".grid").clientWidth;
        zoom.click();
        pane.querySelector(".choose").click();
        const opened = document
          .querySelector(".picker")
          .getAnimations()
          .some((a) => a.animationName === "grid-reveal");
        return { moved, opened, full };
      });
      assert.deepEqual(result, { moved: !reduce, opened: !reduce, full: true });
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () =>
          !document.querySelector(".picker") &&
          !document.querySelector(".transcript").getAnimations().length,
      );
      assert.equal(await input.inputValue(), "keep this draft");
    }
    console.log(
      "PASS immediate zoom, pane motion, menu entrance, reduced motion and draft retention",
    );
    for (const stalled of [false, true]) {
      await mount(2, () => {
        const request = orca.plugin.request;
        testGrid.earlyReads = 0;
        orca.plugin.request = async (method, args, options) => {
          if (testGrid.resuming) {
            if (method === "grid.visible" && args.ids.length) {
              await new Promise((resolve) => { testGrid.allowVisible = resolve; });
              testGrid.resuming = false;
            }
            if (method === "grid.list") testGrid.listed = true;
            if (method === "grid.read") testGrid.earlyReads++;
          }
          return request(method, args, options);
        };
      });
      await input.fill("keep while resuming");
      await page.evaluate(() => {
        testGrid.show("hidden");
        testGrid.emit(" while away");
        testGrid.resuming = true;
        testGrid.show("visible");
      });
      await page.waitForFunction(() => testGrid.allowVisible && testGrid.listed);
      await paint();
      assert.equal(await page.evaluate(() => testGrid.earlyReads), 0);
      if (!stalled) await page.evaluate(() => testGrid.allowVisible());
      await page.waitForFunction(() =>
        document.querySelector('[data-slot="0"] [data-message-id="a41"]').textContent.includes("while away"),
      );
      if (stalled) await page.evaluate(() => testGrid.allowVisible());
      assert.equal(await input.inputValue(), "keep while resuming");
      assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
    }
    console.log("PASS returning live panes wait for visibility and recover if its reply stalls");
    await mount(1, () => {
      const request = orca.plugin.request;
      let first = true;
      testGrid.hiddenReads = [];
      orca.plugin.request = async (method, args, options) => {
        if (method === "grid.read" && first) {
          first = false;
          testGrid.show("hidden");
          requestAnimationFrame(() => requestAnimationFrame(() => testGrid.show("visible")));
          throw { code: "conflict" };
        }
        if (
          testGrid.visibility === "hidden" &&
          (method === "grid.read" || method === "grid.options" ||
            (method === "grid.backup" && args.action === "read"))
        ) testGrid.hiddenReads.push(method);
        return request(method, args, options);
      };
    });
    await page.waitForFunction(() => testGrid.visibility === "visible");
    assert.deepEqual(await page.evaluate(() => testGrid.hiddenReads), []);
    assert.equal(await page.locator('.pane [data-message-id="a41"]').count(), 1);
    console.log("PASS an interrupted first read retries only after the tab returns");
    await mount(8, initialModels);
    await page.waitForFunction(() =>
      document.querySelectorAll(".pane .chat-context:not([hidden])").length === 8,
    );
    const { groups, individual } = await page.evaluate(() => ({
      groups: testGrid.groups,
      individual: testGrid.individual,
    }));
    assert.equal(groups.length, 1);
    const [{ items, drafts }] = groups;
    assert.equal(drafts, 8);
    assert.equal(new Set(items.map((item) => item.id)).size, 7);
    assert(items.every((item) =>
      item.id !== "example-chat-0" && item.ownerToken === "owner-" + item.id,
    ));
    assert.equal(individual[0], "example-chat-0");
    assert.deepEqual(individual.slice(1).sort(), [items[0].id, items.at(-1).id].sort());
    console.log("PASS focused controls load separately and only missing or stale options retry");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
