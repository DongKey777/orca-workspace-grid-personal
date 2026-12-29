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
    ignoreDefaultArgs: ["--hide-scrollbars"],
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
    const mount = async (slots, { readOnly = false, focus } = {}) => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      const saved = { seen: true, [key]: JSON.stringify({ version: 2, slots, splits }) };
      await page.evaluate(mockOrca, { saved, backups: {} });
      if (focus !== undefined)
        await page.evaluate(({ key, focus }) => {
          const get = orca.storage.get;
          orca.storage.get = async (name) => {
            if (name !== key + ".focus") return get(name);
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
            return focus;
          };
        }, { key, focus });
      if (readOnly)
        await page.evaluate(async () => {
          (await orca.document.session()).readOnly = true;
        });
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await page.locator(".grid .pane").first().waitFor();
    };
    const pane = (i) => page.locator(`.grid .pane[data-slot="${i}"]`);
    const toolbar = page.locator(".grid-toolbar");
    const addColumn = toolbar.locator(".add-column");
    const layout = toolbar.locator(".layout-trigger");
    const stage = page.locator(".stage");
    const checkHeader = async () => {
      assert.equal(await toolbar.count(), 1);
      assert.equal(await toolbar.getByRole("slider").count(), 0);
      assert.equal((await toolbar.innerText()).trim(), "");
      assert.equal(await page.locator(".pane-head :is(.split,.layout-trigger,.add-column)").count(), 0);
      assert.equal(await addColumn.locator("svg").count(), 1);
      assert.match(await addColumn.getAttribute("aria-label"), /칸 추가/);
      const [add, menu, bar, view] = await Promise.all(
        [addColumn, layout, toolbar, stage].map((element) => element.boundingBox()),
      );
      assert.ok(menu.x + menu.width <= add.x && add.width >= 24);
      assert.ok(bar.x + bar.width - add.x - add.width < 16);
      assert.ok(bar.y + bar.height <= view.y && add.x + add.width <= page.viewportSize().width);
    };
    const add = async () => {
      await checkHeader();
      await addColumn.click();
      await page.locator(".picker input:focus").waitFor();
    };
    const readLayout = () => page.evaluate((key) => JSON.parse(testGrid.storage[key]), key);
    const preview = page.locator(".column-preview:visible");
    const pullEdge = async (distance) => {
      const { x, y, width, height } = await stage.boundingBox();
      const move = (dx) => page.mouse.move(x + width - 3 - dx, y + height / 2);
      await move(0);
      await page.mouse.down();
      await move(distance);
      return move;
    };
    const cannotPull = async (distance = 240) => {
      const before = await readLayout();
      await pullEdge(distance);
      await page.mouse.up();
      assert.deepEqual(await readLayout(), before);
      assert.equal(await page.locator(".picker:visible,.column-preview:visible").count(), 0);
    };
    const chats = ["example-chat-0", "example-chat-1"];
    const draft = pane(0).locator(".compose textarea");
    await page.setViewportSize({ width: 900, height: 650 });
    await mount(chats);
    await draft.fill("유지할 초안");
    const initial = await readLayout();
    await cannotPull(0);
    await cannotPull(55);
    for (const reason of ["reverse", "Escape", "blur", "resize"]) {
      const move = await pullEdge(250);
      await preview.waitFor();
      assert.deepEqual(await readLayout(), initial);
      assert.equal(await page.locator(".grid .pane:visible").count(), 2);
      if (reason === "reverse") await move(0);
      if (reason === "Escape") await page.keyboard.press("Escape");
      if (reason === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      if (reason === "resize") {
        await page.setViewportSize({ width: 820, height: 650 });
        await preview.waitFor({ state: "hidden" });
        await page.setViewportSize({ width: 900, height: 650 });
      }
      await page.mouse.up();
      await preview.waitFor({ state: "hidden" });
      assert.deepEqual(await readLayout(), initial, reason);
      assert.equal(await page.locator(".picker:visible").count(), 0);
    }
    const commitPull = async (distance, expected) => {
      const count = (await readLayout()).slots.length;
      await pullEdge(distance);
      await preview.waitFor();
      assert.equal((await preview.innerText()).trim(), "");
      const box = await preview.boundingBox();
      assert.ok(Math.abs(box.width - expected) <= 1, `preview ${box.width}, expected ${expected}`);
      await page.mouse.up();
      await page.locator(".picker input:focus").waitFor();
      assert.equal(await preview.count(), 0);
      assert.equal(await page.locator(".grid .pane:visible").count(), count + 1);
      await page.keyboard.press("Escape");
      const added = await pane(count).boundingBox();
      for (const k of ["x", "width"]) assert.ok(Math.abs(added[k] - box[k]) <= 1, k);
      assert.equal(await pane(count).locator(".choose:focus").count(), 1);
    };
    await commitPull(260, 260);
    assert.deepEqual((await readLayout()).slots, [...chats, null]);
    assert.equal((await pane(1).boundingBox()).width, 190);
    assert.equal(await draft.inputValue(), "유지할 초안");
    await mount([chats[0]]);
    await commitPull(56, 190);
    console.log("PASS preview and cancel edge drags, add one column on release and preserve drafts");
    await page.setViewportSize({ width: 1280, height: 720 });
    await mount(chats);
    await pane(1).locator('[data-file-href="file:///project/README.md"]').click({ modifiers: ["Meta"] });
    const file = page.locator(".file-pane:visible");
    await file.waitFor();
    const widthBefore = (await file.boundingBox()).width;
    await cannotPull(100);
    assert.ok((await file.boundingBox()).width > widthBefore + 70);
    assert.ok(await addColumn.isEnabled());
    console.log("PASS the file divider keeps its full drag area");
    await mount(chats);
    await draft.fill("작성 중인 초안");
    await pane(0).locator(".new-tab").click();
    await page.locator(".picker input:focus").waitFor();
    assert.equal(await page.locator(".grid .pane").count(), 2);
    await page.keyboard.press("Escape");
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
    assert.ok(await addColumn.isEnabled());
    await cannotPull();
    await page.keyboard.press("Escape");
    for (let count = 3; count < 8; ++count) {
      assert.equal(await addColumn.count(), 1);
      await add();
      assert.equal(await page.locator(".grid .pane:visible").count(), count + 1);
      await page.keyboard.press("Escape");
      assert.equal(await pane(count).locator(".choose:focus").count(), 1);
    }
    assert.ok(await addColumn.isDisabled());
    const full = [...chats, "example-chat-2", ...Array(5).fill(null)];
    assert.deepEqual((await readLayout()).slots, full);
    await cannotPull();
    const last = pane(7);
    const divider = page.locator('[data-grid-divider="7"]');
    await divider.press("Home");
    await page.waitForFunction(() => document.querySelector('[data-slot="7"]').clientWidth === 870);
    await divider.press("End");
    assert.equal((await last.boundingBox()).width, 190);
    await draft.focus();
    const { x, y, height } = await last.boundingBox();
    const cursorAt = (x, y) =>
      page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, [x, y]);
    assert.equal(await cursorAt(x + 9, y + height / 2), "col-resize");
    assert.equal(await cursorAt(x - 9, y + height / 2), "col-resize");
    assert.notEqual(await cursorAt(x + 20, y + height / 2), "col-resize");
    const dragInsideLast = async (distance) => {
      await page.mouse.move(x + 9, y + height / 2);
      await page.mouse.down();
      await page.mouse.move(x + 9 - distance, y + height / 2 + 70, { steps: 6 });
    };
    const beforeDrag = await readLayout();
    await dragInsideLast(680);
    await page.waitForFunction(() => document.querySelector('[data-slot="7"]').clientWidth === 870);
    assert.deepEqual(await readLayout(), beforeDrag);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal((await last.boundingBox()).width, 190);
    assert.deepEqual(await readLayout(), beforeDrag);
    await dragInsideLast(320);
    await page.mouse.up();
    assert.equal(await draft.evaluate((node) => document.activeElement === node), true);
    const wider = (await last.boundingBox()).width;
    assert.equal(wider, 510);
    await page.waitForFunction(
      ([key, width]) => {
        const parts = JSON.parse(testGrid.storage[key]).tree?.parts;
        if (!parts) return false;
        const sum = parts.reduce((total, [w]) => total + w, 0);
        return Math.abs((parts.at(-1)[0] * 2200) / sum - width) < 1;
      },
      [key, wider],
    );
    const beforeShrink = await readLayout();
    await last.locator(".choose").focus();
    await page.setViewportSize({ width: 640, height: 650 });
    await page.waitForFunction(() => {
      const area = document.querySelector(".stage");
      const end = document.querySelector('[data-slot="7"]').getBoundingClientRect();
      return area.clientHeight < area.offsetHeight && end.right === 640 && end.width === 190;
    });
    await checkHeader();
    assert.equal(await divider.evaluate((el) => getComputedStyle(el).cursor), "not-allowed");
    const bounds = await stage.boundingBox();
    const bottom = bounds.y + bounds.height - 7;
    await page.mouse.move(570, bottom);
    await page.mouse.down();
    await page.mouse.move(10, bottom, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector(".stage").scrollLeft === 0);
    const transcript = pane(0).locator(".body > .transcript");
    const box = await transcript.boundingBox();
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await page.mouse.wheel(155, 0);
    await page.waitForFunction(() => document.querySelector(".stage").scrollLeft > 100);
    await checkHeader();
    await page.mouse.wheel(-250, 0);
    await page.waitForFunction(() => document.querySelector(".stage").scrollLeft === 0);
    const code = transcript.locator("pre");
    await code.evaluate((node) => (node.textContent = "a".repeat(200)));
    await code.hover();
    await page.mouse.wheel(120, 0);
    await page.waitForFunction(() => document.querySelector(".transcript pre").scrollLeft > 0);
    assert.equal(await stage.evaluate((element) => element.scrollLeft), 0);
    await page.setViewportSize({ width: 2200, height: 650 });
    await page.waitForFunction(
      (w) => Math.abs(document.querySelector('[data-slot="7"]').clientWidth - w) < 1,
      wider,
    );
    assert.deepEqual(await readLayout(), beforeShrink);
    assert.ok(
      await stage.evaluate((el) => el.clientWidth === el.scrollWidth && el.offsetHeight === el.clientHeight),
    );
    console.log("PASS resize last pane, pan via scrollbar and trackpad, restore widths");
    await pane(7).locator(".close").click();
    assert.deepEqual((await readLayout()).slots, full.slice(0, 7));
    assert.ok(await addColumn.isEnabled());
    await checkHeader();
    assert.equal(await draft.inputValue(), "작성 중인 초안");

    await page.setViewportSize({ width: 320, height: 650 });
    await checkHeader();
    await layout.click();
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
    assert.ok(await addColumn.isDisabled());
    await layout.click();
    await page.keyboard.press("7");
    assert.deepEqual((await readLayout()).slots, full.slice(0, 7));
    assert.ok(await addColumn.isEnabled());
    await layout.click();
    await choices.last().click();
    assert.deepEqual((await readLayout()).slots, full);
    assert.equal(await draft.inputValue(), "작성 중인 초안");

    await mount(full, { focus: 7 });
    assert.ok(await last.evaluate((node) => node.classList.contains("selected")));
    const restored = await last.boundingBox();
    assert.equal(restored.x + restored.width, 320);
    await page.setViewportSize({ width: 3400, height: 650 });
    await page.waitForFunction(() => document.querySelector('[data-slot="3"]').clientWidth === 425);
    await pane(3).locator(".choose").focus();
    await page.setViewportSize({ width: 600, height: 650 });
    await page.waitForFunction(() => {
      const pane = document.querySelector('.pane.selected[data-slot="3"]');
      const box = pane?.getBoundingClientRect();
      return box?.width === 190 && box.left >= 0 && box.right <= 600;
    });
    await page.setViewportSize({ width: 320, height: 650 });
    await mount([null]);
    await commitPull(210, 190);
    assert.ok(await stage.evaluate((node) => node.scrollLeft > 0));
    await mount([null]);
    await add();
    assert.deepEqual((await readLayout()).slots, [null, null]);
    await page.setViewportSize({ width: 900, height: 650 });
    await mount(chats);
    await pane(0).locator(".maximize").click();
    await layout.click();
    await page.getByRole("button", { name: "아래로 나누기", exact: true }).click();
    await page.keyboard.press("Escape");
    assert.deepEqual((await readLayout()).slots, [chats[0], null, chats[1]]);
    const [above, below, right] = await Promise.all([0, 1, 2].map((i) => pane(i).boundingBox()));
    assert.ok(below.x === above.x && below.y > above.y && right.height > above.height);
    await pane(0).locator(".compose textarea").focus();
    await add();
    await page.keyboard.press("Escape");
    const outer = await pane(3).boundingBox();
    assert.ok(outer.x > right.x && outer.height === right.height);
    assert.equal((await pane(1).boundingBox()).y, below.y);
    assert.deepEqual((await readLayout()).slots, [chats[0], null, chats[1], null]);
    await commitPull(210, 210);
    assert.equal((await pane(4).boundingBox()).height, right.height);
    assert.equal((await pane(1).boundingBox()).y, below.y);
    await mount([null], { readOnly: true });
    assert.ok(await addColumn.isDisabled());
    await cannotPull();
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
