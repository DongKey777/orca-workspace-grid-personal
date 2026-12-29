"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

const key = "grid.layout.v2.default";
const [first, second, third] = ["example-chat-0", "example-chat-1", "example-chat-2"];

async function run() {
  const bundle = await build({
    entryPoints: [
      join(__dirname, process.env.GRID_SOURCE ? "../editor/main.ts" : "../editor/entry.ts"),
    ],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
  });
  const executablePath = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((path) => path && existsSync(path));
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
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const mount = async (slots, { groups = [], readOnly = false, delayList = false } = {}) => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      const saved = {
        seen: true,
        [key]: JSON.stringify({ version: 2, slots, splits: {} }),
        [key + ".tabs"]: JSON.stringify({ version: 1, groups }),
      };
      await page.evaluate(mockOrca, { saved, backups: {} });
      await page.evaluate(async ({ readOnly, delayList }) => {
        (await orca.document.session()).readOnly = readOnly;
        const request = orca.plugin.request;
        const ready = delayList && new Promise((resolve) => (testGrid.resumeList = resolve));
        testGrid.toggles = 0;
        testGrid.answers = [];
        orca.plugin.request = async (method, input, options) => {
          if (method === "grid.list" && ready) await ready;
          if (method === "grid.toggle") {
            testGrid.toggles++;
            return { outcome: "returned" };
          }
          if (method === "grid.answer") {
            testGrid.answers.push(input);
            return { accepted: true };
          }
          if (method === "grid.catalog")
            return input.part === "scan"
              ? { part: "scan", skills: [] }
              : {
                  part: "session",
                  commands: [{ name: "review" }],
                  sessionSkills: [],
                  goals: false,
                  modes: false,
                  mcpPanel: false,
                };
          const result = await request(method, input, options);
          if (method === "grid.read" && input.id === testGrid.asks) {
            const options = [{ label: "하나" }, { label: "둘" }];
            const questions = [{ title: "질문", options, multi: false, allowText: true }];
            return { ...result, version: "q", question: { key: "q", kind: "async", questions } };
          }
          return result;
        };
      }, { readOnly, delayList });
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await page.locator(".grid .pane").first().waitFor();
      if (!readOnly && slots[0] && !delayList) await pane(0).locator(".compose textarea:enabled").waitFor();
    };
    const pane = (i) => page.locator(`.grid .pane[data-slot="${i}"]`);
    const composer = (i) => pane(i).locator(".compose textarea");
    const press = (...codes) =>
      codes.reduce(
        (done, code) => done.then(() => page.keyboard.press("Meta+Alt+" + code)),
        Promise.resolve(),
      );
    const focused = (locator) => locator.and(page.locator(":focus")).waitFor();
    const tabs = (i) =>
      pane(i)
        .locator(".tab")
        .evaluateAll((nodes) =>
          nodes.map((n) => (n.matches(".on") ? "*" : "") + n.querySelector(".clip").textContent),
        );
    const panes = () => page.locator(".grid .pane:visible").count();
    const note = page.locator("body>.status");
    const hints = page.locator(".hold-line");
    const hold = async () => {
      await page.keyboard.down("Meta");
      await page.keyboard.down("Alt");
    };
    const release = async () => {
      await page.keyboard.up("Alt");
      await page.keyboard.up("Meta");
    };
    const search = page.locator(".picker input");
    const pickerTitle = page.locator(".picker-title");
    const layoutKeys = ["KeyO", "KeyJ", "KeyU", "KeyY", "Shift+KeyN", "Digit0", "Shift+Digit0"];

    await mount([first, third], { groups: [[first, second]] });
    await composer(0).fill("작성 중인 초안");
    await composer(0).evaluate((input) => input.setSelectionRange(1, 3));
    await press("Period");
    await focused(composer(0));
    assert.deepEqual(await tabs(0), ["First", "*Second"]);
    await press("Period");
    assert.deepEqual(await tabs(0), ["*First", "Second"]);
    await press("KeyK");
    await focused(search);
    // Nothing but the picker reacts while it is open.
    await press("Digit2", "Minus", "KeyE", "KeyL", "KeyS", ...layoutKeys, "Enter");
    await focused(search);
    await page.keyboard.press("Escape");
    await focused(composer(0));
    assert.deepEqual(
      await composer(0).evaluate((input) => [input.selectionStart, input.selectionEnd]),
      [1, 3],
    );
    await press("Minus");
    assert.deepEqual(await tabs(0), ["*Second"]);
    await press("Shift+Minus");
    assert.equal(await panes(), 1);
    await press("KeyZ");
    await press("KeyZ");
    assert.deepEqual([await tabs(0), await tabs(1)], [["*First", "Second"], ["*Third"]]);
    await press("KeyZ");
    assert.equal(await note.textContent(), "되돌릴 채팅이 없어요.");
    await press("Digit2");
    await focused(composer(1));
    await page.keyboard.press("Control+Alt+ArrowLeft");
    await focused(composer(0));
    await press("Digit8");
    await focused(composer(0));
    await press("KeyS");
    await focused(search);
    assert.equal(await pickerTitle.textContent(), "오른쪽 칸에 세션 선택⌘⌥S");
    await page.keyboard.press("Escape");
    await focused(pane(1).locator(".choose"));
    await press("Minus", "Digit1", "KeyE");
    await focused(page.locator(".session-rail input"));
    await press("KeyE", "KeyL");
    assert.equal(await page.locator(".layout-menu").count(), 1);
    await press("Digit3");
    await page.keyboard.press("Escape");
    await focused(composer(0));
    await press("Slash");
    const sheet = page.locator(".shortcut-sheet");
    assert.equal(await sheet.locator("dt").count(), 17);
    for (const [label, chord] of [
      ["오른쪽 끝에 칸 추가", "⌘⌥O"],
      ["칸 전체 빼기", "⌘⌥J"],
      ["균등하게 나누기", "⌘⌥U"],
      ["한 줄로 펼치기", "⌘⌥Y"],
    ]) {
      const row = sheet.locator("dl > div").filter({ hasText: label });
      assert.equal(await row.locator("dd").textContent(), chord);
    }
    await press("Slash");
    await focused(composer(0));
    assert.equal(await panes(), 2);
    assert.equal(await composer(0).inputValue(), "작성 중인 초안");
    console.log("PASS every shortcut from the composer, with the focus and the draft in place");

    await press("Enter");
    assert.equal(await panes(), 1);
    await page.keyboard.press("Control+Alt+Enter");
    assert.equal(await panes(), 2);
    await composer(0).fill("");
    await page.keyboard.type("/rev");
    await page.getByRole("option").first().waitFor();
    await press("Enter");
    assert.equal(await panes(), 1);
    assert.equal(await composer(0).inputValue(), "/rev");
    await composer(0).fill("");
    await page.keyboard.press("Meta+KeyF");
    await page.keyboard.type("문서");
    await pane(0).locator(".find-count").filter({ hasText: "1 / " }).waitFor();
    await press("Enter");
    assert.equal(await panes(), 2);
    assert.match(await pane(0).locator(".find-count").textContent(), /^1 \/ /);
    await page.evaluate((id) => {
      testGrid.asks = id;
      testGrid.changed({ ids: [id] });
    }, first);
    const choice = pane(0).locator("[data-native-chat-question-card] button").first();
    await choice.waitFor();
    for (const code of ["Digit1", "Digit2", "Enter", "Enter"]) {
      await choice.focus();
      await press(code);
    }
    // A plain digit answers after a moment.
    await page.waitForTimeout(300);
    const quiet = await page.evaluate(() => [testGrid.answers, testGrid.sends, testGrid.stops]);
    assert.deepEqual(quiet, [[], [], []]);
    console.log("PASS no shortcut sends, answers, searches or picks a command");

    await mount([first, third], { groups: [[first, second]] });
    const cdp = await context.newCDPSession(page);
    const compose = (text) =>
      cdp.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
    const commit = (text) => cdp.send("Input.insertText", { text });
    await composer(0).click();
    await compose("하");
    await press("Period", "KeyN", "KeyS", ...layoutKeys, "Minus", "Enter", "Digit2");
    await hold();
    await page.waitForTimeout(500);
    assert.equal(await hints.count(), 0);
    await release();
    assert.deepEqual([await tabs(0), await panes()], [["*First", "Second"], 2]);
    await focused(composer(0));
    await commit("한");
    assert.equal(await composer(0).inputValue(), "한");
    console.log("PASS a syllable in the making keeps every key");

    // Chrome on a Mac says 229 for a key that goes to the input method first.
    // Both events of a real press carry the same time. Chrome works it out anew for every event a
    // test sends, and the two can come out 0.1 ms apart.
    await page.evaluate(() => {
      const { get } = Object.getOwnPropertyDescriptor(Event.prototype, "timeStamp");
      let last = 0;
      Object.defineProperty(KeyboardEvent.prototype, "timeStamp", {
        get() {
          const time = get.call(this);
          if (Math.abs(time - last) > 0.15) last = time;
          return last;
        },
      });
    });
    const composing = async (code, commits, keyCode, modifiers = 5) => {
      const press = { type: "rawKeyDown", code, modifiers, timestamp: Date.now() / 1000 };
      const down = (windowsVirtualKeyCode) =>
        cdp.send("Input.dispatchKeyEvent", { ...press, windowsVirtualKeyCode });
      await compose("글");
      await down(229);
      await (commits ? commit("글") : compose("그"));
      if (keyCode) await down(keyCode);
      await page.evaluate(() => new Promise((done) => setTimeout(done)));
    };
    await composing("Period", true);
    await focused(composer(0));
    assert.deepEqual(await tabs(0), ["First", "*Second"]);
    assert.equal(await composer(0).inputValue(), "");
    await composing("Period", true, 190);
    await focused(composer(0));
    assert.deepEqual(await tabs(0), ["*First", "Second"]);
    assert.equal(await composer(0).inputValue(), "한글");
    await composing("Digit2", true);
    await focused(composer(1));
    assert.deepEqual([await composer(0).inputValue(), await composer(1).inputValue()], ["한글글", ""]);
    await composing("Digit1", false);
    await page.waitForTimeout(150);
    await commit("그");
    await focused(composer(1));
    assert.equal(await composer(1).inputValue(), "그");
    await composing("KeyG", true, 71);
    assert.equal(await page.evaluate(() => testGrid.toggles), 1);
    await press("Period", "Digit1", "Period");
    assert.equal(await composer(0).inputValue(), "글");
    await press("Period");
    await composer(0).fill("");
    console.log("PASS a shortcut in the middle of a syllable runs once, after the syllable");

    const box = async () => JSON.stringify(await composer(1).boundingBox());
    const before = await box();
    await press("Digit2", "Period");
    assert.equal(await note.textContent(), "이 칸에는 다른 탭이 없어요.");
    assert.equal(await box(), before);
    await press("Digit1");
    await hold();
    await hints.waitFor();
    assert.equal(await box(), before);
    const chips = await page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-hint]"))
        .filter((n) => n.checkVisibility() && getComputedStyle(n, "::before").content !== "none")
        .map((n) => (n.closest(".pane")?.dataset.number ?? "grid") + n.dataset.hintKey),
    );
    assert.deepEqual(chips.sort(), ["1-", "1.", "gridE", "1K", "gridL", "1N", "1↩", "gridO"].sort());
    const heldKeys = await hints.locator("kbd").allTextContents();
    for (const key of ["N", "O", "J", "S", "U"]) assert.ok(heldKeys.includes(key), key);
    assert.ok(!heldKeys.includes("Y"), "already in a row");
    await page.keyboard.down("KeyG");
    await page.keyboard.down("KeyG");
    await page.keyboard.up("KeyG");
    assert.equal(await hints.count(), 0);
    await release();
    assert.equal(await page.evaluate(() => testGrid.toggles), 2);
    await press("KeyL");
    await hold();
    await page.waitForTimeout(500);
    assert.equal(await hints.count(), 0);
    await release();
    await page.keyboard.press("Escape");
    await note.waitFor({ state: "hidden", timeout: 6000 });
    console.log("PASS hints and notes come and go without moving anything");

    await mount([first, third], { groups: [[first, second]] });
    await composer(0).focus();
    await compose("글");
    await cdp.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown", code: "Minus", modifiers: 5, windowsVirtualKeyCode: 229,
    });
    await composer(1).click();
    await page.evaluate(() => new Promise((done) => setTimeout(done)));
    assert.equal(await panes(), 2);
    assert.deepEqual(await tabs(0), ["*First", "Second"]);
    await focused(composer(1));
    console.log("PASS clicking another pane during composition cancels a pending removal");

    await mount([first, null], { groups: [[first, second]], readOnly: true });
    await press("Period", "KeyN", "KeyS", ...layoutKeys, "Minus", "Shift+Minus");
    assert.deepEqual([await tabs(0), await panes()], [["*First", "Second"], 2]);
    assert.equal(await page.locator(".picker").count(), 0);
    await press("Digit2", "Enter");
    assert.equal(await pane(1).isVisible(), true);
    assert.equal(await panes(), 1);
    await press("Enter", "KeyL");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".layout-menu").count(), 0);
    await hold();
    await hints.waitFor();
    assert.deepEqual(await hints.locator("kbd").allTextContents(), ["1–8", "/"]);
    await release();
    console.log("PASS a read-only board only moves around");

    await page.setViewportSize({ width: 992, height: 640 });
    const loading = [first, second, "other-chat-1", "other-chat-2", "other-chat-3"];
    await mount([first, third], { groups: [loading], delayList: true });
    await press("Period");
    await page.keyboard.press("Space");
    assert.equal(await page.locator(".picker").count(), 0);
    await page.evaluate(() => testGrid.resumeList());
    await focused(composer(0));
    assert.equal((await tabs(0))[1], "*Second");
    const add = await pane(0).locator(".new-tab").boundingBox();
    const last = await pane(0).locator(".tab:visible").last().boundingBox();
    assert.ok(last.x + last.width <= add.x, "the find button pushes a tab over the add button");
    await page.setViewportSize({ width: 1280, height: 720 });
    console.log("PASS typing while the first session list loads cannot open the picker");

    // The chat that pane 2 shows was closed in Orca.
    const full = [first, ...Array.from({ length: 61 }, (_, i) => "other-chat-" + i)];
    await mount([first, "closed-chat"], { groups: [full, ["closed-chat", second]] });
    assert.equal((await tabs(0)).length, 62);
    await pane(1).locator(".pick").waitFor();
    assert.deepEqual(await tabs(1), ["*세션 다시 선택", "Second"]);
    assert.ok(await pane(1).locator(".new-tab").isHidden());
    await press("Digit2", "KeyN");
    await focused(search);
    assert.equal(await pickerTitle.textContent(), "세션 선택⌘⌥N");
    await page.locator(".picker .result").filter({ hasText: "Third" }).click();
    await focused(composer(1));
    assert.deepEqual(await tabs(1), ["*Third", "Second"]);
    assert.ok(await pane(1).locator(".new-tab").isVisible());
    console.log("PASS a new session takes the place of a closed one");

    await mount([first, third], { groups: [[first, second]] });
    const addPane = page.locator(".grid-toolbar .add-column");
    assert.equal(await addPane.getAttribute("aria-keyshortcuts"), "Meta+Alt+O");
    assert.equal(await addPane.getAttribute("title"), "오른쪽 끝에 칸 추가 (⌘⌥O)");
    await page.locator(".grid-toolbar .layout-trigger").focus();
    await page.keyboard.press("Tab");
    await focused(addPane);
    assert.match(await addPane.evaluate((el) => getComputedStyle(el, "::before").content), /⌘⌥O/);
    const divider = page.locator('[data-grid-divider="1"]');
    assert.match(await divider.getAttribute("title"), /⌘⌥U/);
    await divider.press("Shift+ArrowRight");
    const width = async (index) => (await pane(index).boundingBox()).width;
    assert.ok((await width(0)) > (await width(1)) + 1);
    const original = await width(0);
    await press("Shift+Digit0");
    assert.equal(await width(0), original, "one row must not reset existing widths");
    await press("KeyL", "Shift+Digit0", "KeyN");
    const preset = page.locator(".layout-menu .preset-input");
    await preset.fill("작업 배치");
    await press(...layoutKeys);
    assert.equal(await preset.inputValue(), "작업 배치");
    assert.equal(await width(0), original);
    assert.equal(await panes(), 2);
    await page.keyboard.press("Escape");
    await composer(0).fill("그대로 두기");
    await composer(0).evaluate((input) => input.setSelectionRange(1, 4));
    await press("Digit0");
    assert.ok(Math.abs((await width(0)) - (await width(1))) <= 1);
    await focused(composer(0));
    assert.deepEqual(
      await composer(0).evaluate((input) => [input.selectionStart, input.selectionEnd]),
      [1, 4],
    );
    await press("Shift+KeyS");
    await focused(search);
    assert.equal(await pickerTitle.textContent(), "아래 칸에 세션 선택⌘⌥⇧S");
    await page.keyboard.press("Escape");
    await press("Digit1", "KeyO");
    await focused(search);
    assert.equal(await pickerTitle.textContent(), "새 칸에 세션 선택⌘⌥O");
    await page.keyboard.press("Escape");
    await focused(pane(3).locator(".choose"));
    assert.equal(await panes(), 4);
    assert.deepEqual(await tabs(2), ["*Third"]);
    const [upper, lower, right, added] = await Promise.all([0, 1, 2, 3].map((i) => pane(i).boundingBox()));
    assert.ok(upper.y < lower.y && right.x < added.x && right.height === added.height);
    await press("Digit1", "KeyL");
    for (const [name, keys, attr] of [
      ["오른쪽 끝에 칸 추가", "⌘⌥O", "Meta+Alt+O"],
      ["칸 전체 빼기", "⌘⌥J", "Meta+Alt+J"],
      ["균등하게 나누기", "⌘⌥U", "Meta+Alt+U"],
      ["한 줄로 펼치기", "⌘⌥Y", "Meta+Alt+Y"],
    ]) {
      const command = page.locator(".layout-menu").getByRole("button", { name, exact: true });
      assert.equal(await command.locator(".keys").textContent(), keys);
      assert.equal(await command.getAttribute("aria-keyshortcuts"), attr);
    }
    await page.keyboard.press("Escape");
    const horizontal = page.locator('[data-grid-divider][aria-orientation="horizontal"]');
    await horizontal.press("Shift+ArrowDown");
    const height = async (index) => (await pane(index).boundingBox()).height;
    assert.ok((await height(0)) > (await height(1)) + 1);
    await press("Digit1", "KeyU");
    assert.equal(await horizontal.count(), 1);
    assert.ok(Math.abs((await height(0)) - (await height(1))) <= 1);
    await page.setViewportSize({ width: 320, height: 480 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await hold();
    await hints.waitFor();
    assert.ok((await hints.locator("kbd").allTextContents()).includes("Y"));
    const numberBottom = await pane(1).evaluate((el) => {
      const badge = getComputedStyle(el, "::after");
      return el.getBoundingClientRect().top + parseFloat(badge.top) + parseFloat(badge.height);
    });
    assert.ok(numberBottom < (await hints.boundingBox()).y, "layout keys cover the bottom pane number");
    await release();
    await page.setViewportSize({ width: 1280, height: 720 });
    await press("KeyL", "KeyY");
    await horizontal.waitFor({ state: "detached" });
    await focused(composer(0));
    assert.equal(await panes(), 4);
    assert.deepEqual(await tabs(0), ["*First", "Second"]);
    assert.equal(await composer(0).inputValue(), "그대로 두기");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    await press("Shift+KeyS");
    await focused(search);
    await page.keyboard.press("Escape");
    await horizontal.waitFor();
    await press("Shift+Digit0");
    await horizontal.waitFor({ state: "detached" });
    assert.equal(await panes(), 5);
    console.log("PASS add at the far right, balance nested panes and unfold without losing drafts");

    await mount([first]);
    await composer(0).focus();
    // Meta, Alt and Shift while the committed syllable is still on its way.
    await composing("KeyN", true, 78, 13);
    await focused(search);
    assert.equal(await panes(), 2);
    assert.equal(await composer(0).inputValue(), "글");
    assert.equal(await search.inputValue(), "");
    await page.keyboard.press("Escape");
    await press("Digit1", "KeyL");
    await page.locator(".layout-menu").getByRole("button", { name: "오른쪽 끝에 칸 추가" }).click();
    await focused(search);
    assert.equal(await panes(), 3);
    assert.equal(await pickerTitle.textContent(), "새 칸에 세션 선택⌘⌥O");
    await page.keyboard.press("Escape");
    await press("Digit1", "KeyL", "KeyO");
    await focused(search);
    assert.equal(await panes(), 4);
    assert.equal(await pickerTitle.textContent(), "새 칸에 세션 선택⌘⌥O");
    await page.keyboard.press("Escape");
    await press("Digit1");
    await divider.press("Home");
    await press("KeyL", "KeyU");
    assert.equal(await page.locator(".layout-menu").count(), 0);
    assert.ok(Math.abs((await width(0)) - (await width(1))) <= 1);
    console.log("PASS adding a pane commits Korean in the original draft, and the menu opens the same picker");

    await mount([first, third], { groups: [[first, second]] });
    const paneClose = pane(1).locator(".pane-head > .close");
    assert.equal(await paneClose.getAttribute("aria-keyshortcuts"), "Meta+Alt+J");
    assert.match(await paneClose.getAttribute("title"), /⌘⌥J/);
    const tabClose = pane(0).locator(".tab.on > .tab-close");
    assert.equal(await tabClose.getAttribute("aria-keyshortcuts"), "Meta+Alt+-");
    await composer(0).fill("첫 탭의 초안");
    await press("Period");
    await focused(composer(0));
    await composer(0).fill("두 번째 탭의 초안");
    await press("KeyJ");
    await focused(composer(0));
    assert.equal(await panes(), 1);
    assert.deepEqual(await tabs(0), ["*Third"]);
    assert.deepEqual(await page.evaluate(() => [testGrid.sends, testGrid.stops]), [[], []]);
    await press("KeyZ");
    await focused(composer(0));
    assert.deepEqual(await tabs(0), ["First", "*Second"]);
    assert.equal(await composer(0).inputValue(), "두 번째 탭의 초안");
    await press("Comma");
    await focused(composer(0));
    assert.equal(await composer(0).inputValue(), "첫 탭의 초안");
    await press("Digit2", "KeyL", "KeyJ");
    assert.equal(await panes(), 1);
    assert.deepEqual(await tabs(0), ["*First", "Second"]);
    console.log("PASS close only the selected pane, then restore its tabs and drafts");

    await mount([null]);
    await hold();
    await hints.waitFor();
    const emptyKeys = await hints.locator("kbd").allTextContents();
    assert.ok(!emptyKeys.includes("J") && !emptyKeys.includes("-"));
    await release();
    await press("KeyJ", "Shift+Minus");
    assert.equal(await panes(), 1);
    assert.ok(await pane(0).locator(".pane-head > .close").isHidden());

    await mount([first, ...Array(7).fill(null)]);
    await press("KeyO");
    assert.equal(await panes(), 8);
    assert.equal(await page.locator(".picker").count(), 0);
    assert.ok(await addPane.isDisabled());
    assert.equal(await addPane.getAttribute("aria-keyshortcuts"), null);
    assert.match(await note.textContent(), /8개/);
    await hold();
    await hints.waitFor();
    const atCapacity = await hints.locator("kbd").allTextContents();
    assert.ok(!atCapacity.includes("O") && !atCapacity.includes("S"));
    await release();
    await page.setViewportSize({ width: 320, height: 630 });
    await press("Digit8", "Enter");
    assert.equal(await panes(), 1);
    await press("Digit0");
    await focused(pane(7).locator(".choose"));
    const lastPane = await pane(7).boundingBox();
    assert.ok(lastPane.x >= 0 && lastPane.x + lastPane.width <= 320);
    assert.deepEqual(errors, []);
    console.log("PASS a full, narrow Grid keeps the last pane visible when balanced from zoom");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
