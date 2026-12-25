"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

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
    const key = "grid.layout.v2.default";
    const splits = { 2: [57], 3: [26, 62] };
    const mount = async (slots, readOnly = false) => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      const saved = { seen: true, [key]: JSON.stringify({ version: 2, slots, splits }) };
      await page.evaluate(mockOrca, { saved, backups: {} });
      if (readOnly)
        await page.evaluate(async () => {
          (await orca.document.session()).readOnly = true;
        });
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await page.locator(".grid .pane").first().waitFor();
    };
    const pane = (i) => page.locator(`.grid .pane[data-slot="${i}"]`);
    const split = page.getByRole("button", { name: "오른쪽으로 나누기", exact: true });
    const last = split.last();
    const checkHeader = async () => {
      const controls = await last.evaluate((button) =>
        Array.from(button.closest(".pane-head").querySelectorAll(":scope>button"))
          .slice(-3)
          .map((el) => ({
            label: el.getAttribute("aria-label"),
            rect: el.getBoundingClientRect().toJSON(),
          })),
      );
      assert.deepEqual(
        controls.map((item) => item.label),
        ["오른쪽으로 나누기", "분할 및 배치", "분할에서 빼기"],
      );
      const [add, layout, close] = controls.map((item) => item.rect);
      assert.ok(add.right <= layout.left && (!close.width || layout.right <= close.left));
      const end = close.width ? close : layout;
      const grid = await page.locator(".grid").boundingBox();
      const right = grid.x + grid.width - end.right;
      const top = add.top - grid.y;
      assert.ok(right >= 0 && right < end.width && top >= 0 && top < add.height);
    };
    const add = async () => {
      await checkHeader();
      await last.click();
      await page.locator(".picker input:focus").waitFor();
    };
    const readLayout = () => page.evaluate((key) => JSON.parse(testGrid.storage[key]), key);
    const chats = ["example-chat-0", "example-chat-1"];
    await mount(chats);
    const draft = pane(0).locator(".compose textarea");
    await draft.fill("작성 중인 초안");
    await add();
    assert.deepEqual(await readLayout(), { version: 2, slots: [...chats, null], splits });
    await page.locator(".picker .result").filter({ hasText: "Third" }).click();
    await pane(2).locator(".compose textarea:focus").waitFor();
    assert.deepEqual((await readLayout()).slots, [...chats, "example-chat-2"]);

    await page.setViewportSize({ width: 2200, height: 650 });
    // Panes get their new boxes a frame after the window does.
    await page.waitForFunction(
      () => document.querySelector('.pane[data-slot="2"]').getBoundingClientRect().right === 2200,
    );
    await checkHeader();
    await pane(0).locator(".maximize").click();
    assert.equal(await split.count(), 1);
    await page.keyboard.press("Escape");
    for (let count = 3; count < 8; ++count) {
      assert.equal(await split.count(), count, "every pane splits at " + count + " panes");
      await add();
      assert.equal(await page.locator(".grid .pane:visible").count(), count + 1);
      await page.keyboard.press("Escape");
      assert.equal(await pane(count).locator(".choose:focus").count(), 1);
    }
    assert.equal(await split.count(), 0);
    const full = [...chats, "example-chat-2", ...Array(5).fill(null)];
    assert.deepEqual((await readLayout()).slots, full);
    await pane(7).locator(".close").click();
    assert.deepEqual((await readLayout()).slots, full.slice(0, 7));
    assert.equal(await split.count(), 7);
    await checkHeader();
    assert.equal(await draft.inputValue(), "작성 중인 초안");

    await page.setViewportSize({ width: 320, height: 650 });
    await pane(6).locator(".layout-trigger").click();
    const choices = page.locator(".layout-list [data-count]");
    const positions = await choices.evaluateAll((buttons) =>
      buttons.map((button) => {
        const { left, top, right } = button.getBoundingClientRect();
        return { left, top, right };
      }),
    );
    assert.equal(positions.length, 8);
    assert.equal(new Set(positions.map((p) => p.top)).size, 2);
    for (let i = 0; i < 4; i++) {
      assert.equal(positions[i].left, positions[i + 4].left);
      assert.ok(positions[i].top < positions[i + 4].top);
    }
    assert.ok(positions.every((p) => p.left >= 0 && p.right <= 320));
    await page.keyboard.press("9");
    assert.deepEqual((await readLayout()).slots, full.slice(0, 7));
    assert.equal(await choices.count(), 8);
    await page.keyboard.press("8");
    assert.deepEqual((await readLayout()).slots, full);
    // The header has no room for the button at this width, but the board still decides.
    const room = page.locator(".split:not([hidden])");
    assert.equal(await room.count(), 0);
    await pane(7).locator(".layout-trigger").click();
    await page.keyboard.press("7");
    assert.deepEqual((await readLayout()).slots, full.slice(0, 7));
    assert.equal(await room.count(), 7);
    await pane(6).locator(".layout-trigger").click();
    await choices.last().click();
    assert.deepEqual((await readLayout()).slots, full);
    assert.equal(await draft.inputValue(), "작성 중인 초안");

    await mount([null]);
    await add();
    assert.deepEqual((await readLayout()).slots, [null, null]);
    await page.setViewportSize({ width: 900, height: 650 });
    await mount(chats);
    await pane(0).locator(".maximize").click();
    await split.click({ modifiers: ["Shift"] });
    await page.keyboard.press("Escape");
    assert.deepEqual((await readLayout()).slots, [chats[0], null, chats[1]]);
    const [above, below, right] = await Promise.all([0, 1, 2].map((i) => pane(i).boundingBox()));
    assert.ok(below.x === above.x && below.y > above.y && right.height > above.height);
    await mount([null], true);
    assert.equal(await split.count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS add a pane, keep existing chats and drafts, pick or cancel, respect limits");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
