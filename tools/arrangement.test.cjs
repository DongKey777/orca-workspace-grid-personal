"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

async function run() {
  const bundle = await build({
    entryPoints: [join(__dirname, "../editor", process.env.GRID_SOURCE ? "main.ts" : "entry.ts")],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
  });
  const executablePath = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((file) => file && existsSync(file));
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
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
      viewport: { width: 1440, height: 900 },
    });
    const errors = [];
    await context.route("**/*", (r) => {
      errors.push(r.request().url().slice(0, 45));
      r.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e.message));
    const layoutKey = "grid.layout.v2.default";
    const titles = [
      "API review",
      "TypeScript",
      "Design",
      "Tests",
      "Docs",
      "Build",
      "Lint",
      "Deploy",
      "Spare A",
      "Spare B",
    ];
    const ids = titles.map((_, i) => "example-chat-" + i);
    const mount = async (count, saved = {}, readOnly = false) => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      await page.evaluate(mockOrca, {
        saved: {
          seen: true,
          [layoutKey]: JSON.stringify({ version: 2, slots: ids.slice(0, count), splits: {} }),
          ...saved,
        },
        backups: {},
      });
      await page.evaluate(
        async ({ titles, ids, readOnly }) => {
          const request = orca.plugin.request;
          const sessions = titles.map((title, i) => ({
            id: ids[i],
            title,
            agent: "codex",
            project: "Example",
            workspace: "work-" + i,
            state: "done",
            updatedAt: 1,
          }));
          orca.plugin.request = (m, a) =>
            m === "grid.list" ? Promise.resolve({ sessions }) : request(m, a);
          if (readOnly) (await orca.document.session()).readOnly = true;
        },
        { titles, ids, readOnly },
      );
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await page.waitForFunction(
        ({ n, readOnly }) =>
          document.querySelectorAll(".grid .pane").length === n &&
          (readOnly || document.querySelectorAll(".compose textarea:enabled").length === n),
        { n: count, readOnly },
      );
    };
    const pane = (i) =>
      page
        .locator(".grid .pane")
        .filter({ has: page.locator(".choose").filter({ hasText: titles[i] }) });
    const area = (i) => pane(i).boundingBox();
    const gridArea = () => page.locator(".grid").boundingBox();
    const midline = async () => {
      const { y, height } = await gridArea();
      return y + height / 2;
    };
    const layoutButton = page.locator(".grid-toolbar .layout-trigger");
    const near = (left, right) =>
      assert.ok(Math.abs(left - right) <= 1.1, JSON.stringify({ left, right }));
    const snap = async (name) => {
      if (process.env.GRID_LAYOUT_CAPTURE)
        await page.screenshot({ path: join(process.env.GRID_LAYOUT_CAPTURE, name + ".png") });
    };
    const line = async (n) => {
      const grid = await gridArea();
      const boxes = await Promise.all(titles.slice(0, n).map((_, i) => area(i)));
      for (const [i, b] of boxes.entries()) {
        near(b.y, grid.y);
        near(b.height, grid.height);
        near(b.x, grid.x + (i * grid.width) / n);
        near(b.width, grid.width / n);
      }
      assert.equal(await page.locator('[role="separator"][data-grid-divider]').count(), n - 1);
    };
    const input = (i) => pane(i).locator(".compose textarea");
    const saved = () => page.evaluate((key) => testGrid.storage[key], layoutKey);
    const mountStrip = async (axis, sizes) => {
      const tree = { axis, parts: sizes.map((size, i) => [size, i]) };
      const slots = ids.slice(0, sizes.length);
      await mount(slots.length, {
        [layoutKey]: JSON.stringify({ version: 2, slots, splits: {}, tree }),
      });
    };
    const sizesAre = async (side, expected) => {
      for (const [i, size] of expected.entries()) near((await area(i))[side], size);
    };
    const grip = (n) => page.locator('[data-grid-divider="' + n + '"]');
    const pullDivider = async (n, pixels) => {
      const handle = grip(n);
      const vertical = (await handle.getAttribute("aria-orientation")) === "vertical";
      const r = await handle.boundingBox();
      const x = r.x + r.width / 2,
        y = r.y + r.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      const moveBy = async (delta) => {
        await page.mouse.move(x + (vertical ? delta : 0), y + (vertical ? 0 : delta), { steps: 5 });
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
      };
      await moveBy(pixels);
      return moveBy;
    };
    await page.setViewportSize({ width: 1456, height: 900 });
    const minimumRow = [190, 190, 190, 190, 696];
    await mountStrip("x", minimumRow);
    await sizesAre("width", minimumRow);
    await input(2).fill("가운데 칸의 초안");
    const beforeDrag = await saved();
    await snap("resize-initial");
    assert.equal(await grip(1).evaluate((el) => getComputedStyle(el).cursor), "col-resize");
    const slide = await pullDivider(1, 120);
    await sizesAre("width", [310, 190, 190, 190, 576]);
    await snap("resize-preview");
    await slide(0);
    await sizesAre("width", minimumRow);
    await slide(230);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await sizesAre("width", minimumRow);
    assert.equal(await saved(), beforeDrag);
    await pullDivider(1, 120);
    assert.equal(await saved(), beforeDrag);
    await page.mouse.up();
    await sizesAre("width", [310, 190, 190, 190, 576]);
    assert.equal(await input(2).inputValue(), "가운데 칸의 초안");
    await page.waitForFunction(([key, prior]) => testGrid.storage[key] !== prior, [
      layoutKey,
      beforeDrag,
    ]);
    await snap("resize-committed");
    const storedAfterDrag = await saved();
    assert.deepEqual(JSON.parse(storedAfterDrag).slots, ids.slice(0, 5));
    await mount(5, { [layoutKey]: storedAfterDrag });
    await sizesAre("width", [310, 190, 190, 190, 576]);
    await grip(1).dblclick();
    await sizesAre("width", [250, 250, 190, 190, 576]);
    console.log(
      "PASS drag through three minimum panes, reverse, cancel, save, reopen and equalize just two",
    );

    const chooseCount = async (count) => {
      await layoutButton.click();
      await page.locator('.layout-list [data-count="' + count + '"]').click();
      await page.waitForFunction(
        ([key, n]) => JSON.parse(testGrid.storage[key]).slots.length === n,
        [layoutKey, count],
      );
    };
    const cuts = () =>
      page.locator("[data-grid-divider]").evaluateAll((bars) =>
        bars.map((bar) => Number(bar.getAttribute("aria-valuenow"))),
      );
    await mountStrip("x", [17, 16, 18, 24, 25]);
    await chooseCount(6);
    await chooseCount(5);
    assert.deepEqual(await cuts(), [17, 33, 51, 75]);
    assert.deepEqual(JSON.parse(await saved()).slots, ids.slice(0, 5));
    await chooseCount(1);
    await mount(1, await page.evaluate(() => testGrid.storage));
    await chooseCount(5);
    assert.deepEqual(await cuts(), [17, 33, 51, 75]);
    assert.deepEqual(JSON.parse(await saved()).slots, [ids[0], null, null, null, null]);
    console.log("PASS changing the pane count and reopening restores widths without reopening chats");

    await mount(4);
    await chooseCount(3);
    await chooseCount(4);
    await layoutButton.click();
    await page.locator(".layout-menu [data-recent]").click();
    for (const divider of [1, 3]) {
      await pullDivider(divider, -150);
      await page.mouse.up();
    }
    const kept = [(await area(0)).width, (await area(1)).width];
    await pane(3).hover();
    await pane(3).locator(".pane-head button.close:visible").click();
    await page.waitForFunction(() => document.querySelectorAll(".grid .pane").length === 3);
    await sizesAre("width", kept);
    console.log("PASS closing a pane keeps the widths on screen after an earlier choice of three");

    await mount(4);
    await page.evaluate(() => {
      const { get } = orca.storage;
      orca.storage.get = (key) =>
        key.includes(".widths.")
          ? Promise.reject({ code: "rate_limited", retryAfterMs: 6000 })
          : get(key);
    });
    await layoutButton.click();
    await page.locator('.layout-list [data-count="6"]').click();
    await input(2).click();
    await page.waitForFunction(() => document.querySelectorAll(".grid .pane").length === 6);
    assert.equal(
      await input(2).evaluate((field) => field === document.activeElement),
      true,
    );
    console.log("PASS a refused width read delays neither the pane count nor the person");

    await mountStrip("x", [190, 230, 190, 250, 596]);
    const borrow = await pullDivider(1, 30);
    await sizesAre("width", [220, 200, 190, 250, 596]);
    await borrow(85);
    await sizesAre("width", [275, 190, 190, 205, 596]);
    await borrow(120);
    await sizesAre("width", [310, 190, 190, 190, 576]);
    await borrow(20);
    await sizesAre("width", [210, 210, 190, 250, 596]);
    await borrow(120);
    await page.mouse.up();
    await sizesAre("width", [310, 190, 190, 190, 576]);
    await mountStrip("x", minimumRow.slice().reverse());
    await pullDivider(4, -120);
    await page.mouse.up();
    await sizesAre("width", [576, 190, 190, 190, 310]);
    await grip(4).press("Home");
    await sizesAre("width", [190, 190, 190, 190, 696]);
    await grip(1).press("Shift+ArrowRight");
    await sizesAre("width", [228, 190, 190, 190, 658]);
    await grip(1).press("End");
    await sizesAre("width", [696, 190, 190, 190, 190]);
    assert.equal(await grip(1).getAttribute("aria-valuenow"), "48");
    assert.equal(await grip(1).getAttribute("aria-valuemax"), "48");
    assert.equal(await grip(1).getAttribute("aria-valuemin"), "13");
    await mountStrip("y", [185, 185, 185, 345]);
    const lastHeight = (await gridArea()).height - 285 - 185 - 185;
    await pullDivider(1, 100);
    await page.mouse.up();
    await sizesAre("height", [285, 185, 185, lastHeight]);
    await grip(3).press("ArrowUp");
    const step = (185 + lastHeight) * 0.02;
    await sizesAre("height", [285 - step, 185, 185, lastHeight + step]);
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    console.log("PASS nearest first, reverse drag, vertical transfer and keyboard limits");
    await page.setViewportSize({ width: 1440, height: 900 });

    await mount(6);
    await snap("six-columns");
    await line(6);
    console.log("PASS six tall chats in one row");

    const hover = async (from, to, x, y) => {
      const handle = await pane(from).locator(".choose").boundingBox();
      const box = await area(to);
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 6 });
    };
    const removeGhost = async () => {
      assert.equal(
        await page
          .locator(".grid-drag-tab,.grid.dragging,[data-grid-drop],[data-drop-target]")
          .count(),
        0,
      );
      assert.equal(await page.locator(".picker").count(), 0);
    };
    const move = async (from, to, x, y, zone, shot) => {
      const original = await saved();
      await hover(from, to, x, y);
      const hint = page.locator('[data-grid-drop="' + zone + '"]');
      await hint.waitFor();
      if (from !== to) {
        assert.equal(await pane(to).locator(".choose[data-drop-target]").count(), 1);
        assert.ok((await hint.textContent()).includes(titles[to]));
      }
      const preview = await hint.boundingBox();
      assert.equal(await saved(), original);
      if (shot) await snap(shot);
      await page.mouse.up();
      await removeGhost();
      const final = await area(from);
      for (const key of ["x", "y", "height", "width"]) near(preview[key], final[key]);
      assert.equal(await pane(from).locator("textarea:focus").count(), 1);
    };
    const layout = async (i) => {
      await input(i).focus();
      await layoutButton.click();
      await page.locator(".layout-menu").waitFor();
    };
    const row = async (i) => {
      await layout(i);
      await page.locator(".row-layout").click();
    };
    const draft = await input(5).elementHandle();
    await input(5).fill("Keep this draft");
    await move(5, 1, 0.5, 0.92, "down", "local-preview");
    near((await area(1)).height, (await gridArea()).height / 2);
    near((await area(5)).x, (await area(1)).x);
    near((await area(5)).y, await midline());
    for (const i of [0, 2, 3, 4]) near((await area(i)).height, (await gridArea()).height);
    await snap("stacked");
    const horizontal = page.locator('[data-grid-divider][aria-orientation="horizontal"]');
    const oldHeight = (await area(1)).height;
    const fixed = await area(0);
    await horizontal.press("Shift+ArrowDown");
    near((await area(1)).height, oldHeight + (await gridArea()).height * 0.1);
    assert.deepEqual(await area(0), fixed);
    await horizontal.dblclick();
    near((await area(1)).height, oldHeight);
    await input(1).focus();
    await page.keyboard.press("Control+Alt+ArrowDown");
    assert.equal(await input(5).evaluate((el) => el === document.activeElement), true);
    await move(2, 5, 0.97, 0.5, "right");
    const stacked = await area(1),
      bottomRight = await area(2),
      bottomLeft = await area(5);
    near(bottomRight.y, bottomLeft.y);
    near(bottomRight.x, bottomLeft.x + bottomLeft.width);
    near(stacked.width, bottomLeft.width + bottomRight.width);
    assert.ok(await draft.evaluate((el) => el.isConnected && el.value === "Keep this draft"));
    await snap("nested");
    const nested = await saved();
    await hover(3, 1, 0.5, 0.25);
    await page.locator(".grid.dragging").waitFor();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await removeGhost();
    assert.equal(await saved(), nested);
    await layout(1);
    await snap("layout-menu");
    await page.locator(".preset-input").fill("Design review");
    await page.locator(".save-preset").click();
    await page.locator(".apply-preset").waitFor();
    await page.locator(".row-layout").click();
    near((await area(5)).height, (await gridArea()).height);
    await layout(0);
    await page.locator(".apply-preset").click();
    assert.equal(await saved(), nested);
    near((await area(2)).x, bottomRight.x);
    await mount(6, { [layoutKey]: nested });
    near((await area(2)).y, bottomRight.y);
    near((await area(1)).width, stacked.width);
    await pane(2).locator(".close").click();
    const joined = await area(5);
    near(joined.width, (await area(1)).width);
    near(joined.x, (await area(1)).x);
    near(joined.width, 1440 / 4);
    assert.ok(joined.width > bottomLeft.width);
    await pane(5).locator(".close").click();
    near((await area(1)).height, (await gridArea()).height);
    console.log(
      "PASS nested splits, adjacent resize, navigation, cancel, preset, reload and close",
    );
    await mount(4);
    await move(3, 3, 0.5, 0.94, "down", "whole-preview");
    near((await area(3)).width, 1440);
    near((await area(3)).y, await midline());
    await snap("whole-row");
    await move(0, 3, 0.45, 0.54, "center");
    near((await area(0)).width, 1440);
    near((await area(3)).x, 0);
    await layout(2);
    await page.locator(".layout-menu").getByRole("button", { name: /오른쪽으로 나누기/ }).click();
    await page.locator(".picker input:focus").waitFor();
    await page.keyboard.press("Escape");
    // The new pane joins the row of the one it was split from, and that row stays even.
    const added = await page.locator(".grid .pane:has(.choose:focus)").boundingBox();
    near(added.height, (await gridArea()).height / 2);
    near(added.x, (await area(2)).x + (await area(2)).width);
    near(added.width, 1440 / 4);
    near((await area(2)).width, 1440 / 4);
    near((await area(0)).height, (await gridArea()).height / 2);
    await row(0);
    near((await area(0)).height, (await gridArea()).height);
    await mount(3);
    await move(0, 2, 0.5, 0.12, "up");
    near((await area(2)).y, await midline());
    near((await area(0)).x, (await area(2)).x);
    await move(0, 2, 0.05, 0.5, "left");
    near((await area(0)).height, (await gridArea()).height);
    near((await area(0)).x + (await area(0)).width, (await area(2)).x);
    await mount(2);
    await pane(0).locator(".maximize").click();
    assert.equal(await page.locator(".grid .pane:visible").count(), 1);
    await page.keyboard.press("Control+Alt+ArrowRight");
    assert.equal(await page.locator(".grid .pane:visible").count(), 2);
    assert.equal(await input(1).evaluate((el) => document.activeElement === el), true);
    const start = await pane(0).locator(".choose").boundingBox();
    const startX = start.x + start.width / 2;
    await page.mouse.move(startX, start.y + start.height / 2);
    await page.mouse.down();
    const two = await gridArea();
    await page.mouse.move(startX, two.y + two.height - 40, { steps: 5 });
    await page.locator('[data-grid-drop="down"][data-outer]').waitFor();
    await page.mouse.up();
    near((await area(0)).y, await midline());
    near((await area(0)).width, 1440);
    await removeGhost();
    await mount(4);
    await hover(2, 0, 0.5, 0.89);
    await page.locator('[data-grid-drop="down"]:not([data-outer])').waitFor();
    await page.keyboard.down("Alt");
    await page.locator('[data-grid-drop="down"][data-outer]').waitFor();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    near((await area(2)).width, 1440);
    near((await area(2)).y, await midline());
    await removeGhost();
    await page.setViewportSize({ width: 740, height: 680 });
    await mount(6);
    await line(6);
    const first = await pane(0).locator(".choose").boundingBox();
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.down();
    const viewport = await page.locator(".stage").boundingBox();
    await page.mouse.move(viewport.x + viewport.width - 3, await midline(), { steps: 6 });
    await page.waitForFunction(() => document.querySelector(".stage").scrollLeft > 375);
    const last = await area(5);
    await page.mouse.move(last.x + last.width / 2, last.y + last.height * 0.9, { steps: 4 });
    await page.locator('[data-grid-drop="down"]').waitFor();
    await page.mouse.up();
    await removeGhost();
    near((await area(0)).x, (await area(5)).x);
    near((await area(0)).y, await midline());
    await snap("narrow");

    await mount(8);
    await line(8);
    near((await area(7)).width, 190);
    const firstDivider = page.locator('[data-grid-divider="1"]');
    assert.equal(
      await firstDivider.evaluate((node) => getComputedStyle(node).cursor),
      "not-allowed",
    );
    assert.match(await firstDivider.getAttribute("aria-valuetext"), /최소 너비/);
    await page.mouse.move(190, 405);
    await page.mouse.down();
    assert.equal(await page.locator(".grid.resizing").count(), 0);
    await page.mouse.up();
    await line(8);
    await input(0).focus();
    await page.keyboard.press("Control+Alt+ArrowLeft");
    assert.equal(await input(7).evaluate((el) => el === document.activeElement), true);
    const stage = page.locator(".stage");
    assert.ok(await stage.evaluate((el) => el.scrollLeft > 0));
    const end = await area(7);
    near(end.x + end.width, 740);
    await layout(7);
    await snap("eight-narrow-menu");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.waitForFunction(() => document.querySelector(".pane").offsetWidth === 240);
    await line(8);
    await snap("eight-columns");
    assert.equal(
      await firstDivider.evaluate((node) => getComputedStyle(node).cursor),
      "col-resize",
    );
    assert.equal(await firstDivider.getAttribute("aria-valuetext"), null);
    const divider = page.locator('[data-grid-divider="4"]');
    const initial = await saved();
    for (const reason of ["escape", "blur"]) {
      await page.mouse.move(960, 400);
      await page.mouse.down();
      await page.mouse.move(1100, 400);
      await page.waitForFunction(
        () => document.querySelector('.pane[data-slot="4"]').offsetWidth === 190,
      );
      if (reason === "escape") await page.keyboard.press("Escape");
      else await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await page.mouse.up();
      await line(8);
      assert.equal(await saved(), initial);
      assert.equal(await divider.getAttribute("aria-valuenow"), "50");
    }
    const pointer = await context.newCDPSession(page);
    const point = (type, x) =>
      pointer.send("Input.dispatchMouseEvent", {
        type,
        x,
        y: 400,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
      });
    await point("mousePressed", 962);
    await point("mouseMoved", 986);
    await page.waitForFunction(
      () => document.querySelector('.pane[data-slot="3"]').offsetWidth === 264,
    );
    await point("mouseReleased", 997);
    await pointer.detach();
    near((await area(3)).width, 275);
    near((await area(4)).width, 205);
    assert.equal(await divider.getAttribute("aria-valuenow"), "52");
    await divider.dblclick();
    await line(8);
    console.log("PASS divider clamping, cancellation, pointer offset and final release position");
    await move(7, 1, 0.5, 0.92, "down");
    await move(6, 7, 0.97, 0.5, "right");
    const eight = await saved();
    near((await area(7)).y, await midline());
    near((await area(6)).y, await midline());
    near((await area(1)).width, (await area(7)).width + (await area(6)).width);
    await snap("eight-nested");
    await mount(8, { [layoutKey]: eight });
    near((await area(6)).y, await midline());
    near((await area(7)).x, (await area(1)).x);
    await row(1);
    assert.deepEqual(JSON.parse(await saved()).slots, [
      ids[0], ids[1], ids[7], ids[6], ids[2], ids[3], ids[4], ids[5],
    ]);
    near((await area(7)).height, (await gridArea()).height);
    console.log("PASS eight columns, horizontal scroll, keyboard wrap, nested splits and reload");

    await page.setViewportSize({ width: 1440, height: 900 });
    await mount(2);
    await page.waitForFunction(() => document.querySelector(".pane").offsetWidth === 720);
    const measure = () =>
      pane(0).evaluate((node) => {
        const text = node.querySelector(".transcript");
        const style = getComputedStyle(text);
        return [
          node.offsetWidth,
          text.clientWidth -
            parseFloat(style.paddingInlineStart) -
            parseFloat(style.paddingInlineEnd),
          node.querySelector(".compose textarea").clientWidth,
        ];
      });
    await page.mouse.move(720, 420);
    await page.mouse.down();
    let before;
    for (const x of [275, 299, 300, 301, 319, 425, 510, 511, 512, 513, 596]) {
      await page.mouse.move(x, 420);
      await page.waitForFunction(
        (value) => document.querySelector(".pane").offsetWidth === value,
        x,
      );
      const next = await measure();
      if (before) {
        assert(next[1] >= before[1], "An expanding pane shrank its text column at " + x);
        assert(next[2] >= before[2], "An expanding pane shrank its composer at " + x);
      }
      before = next;
    }
    await page.mouse.up();
    console.log(
      "PASS chat text and composer widths stay monotonic across compact and wide layouts",
    );

    // Each pane is a list of its tabs, the shown one first.
    const mountTabs = (...groups) =>
      mount(groups.length, {
        [layoutKey]: JSON.stringify({
          version: 2,
          slots: groups.map(([shown]) => ids[shown]),
          splits: {},
        }),
        [layoutKey + ".tabs"]: JSON.stringify({
          version: 1,
          groups: groups.filter((tabs) => tabs.length > 1).map((tabs) => tabs.map((i) => ids[i])),
        }),
      });
    const shown = page.locator(".grid .pane[data-slot]");
    // Every pane from left to right, with a star on its shown tab.
    const strips = () =>
      shown.evaluateAll((nodes) =>
        nodes
          .sort((a, b) => a.dataset.slot - b.dataset.slot)
          .map((node) =>
            Array.from(node.querySelectorAll(".tab"), (tab) => {
              const name = tab.querySelector(".clip").textContent;
              return tab.matches(".on") ? name + "*" : name;
            }).join(", "),
          ),
      );
    const tab = (i) =>
      shown.locator(".tab").filter({ hasText: titles[i] }).locator(".choose,.tab-go");
    const hint = page.locator("[data-grid-drop]");
    const pull = async (from, x, y) => {
      const { x: left, y: top, height } = await tab(from).boundingBox();
      await page.mouse.move(left + 12, top + height / 2);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 6 });
    };
    // `side` is the side of the tab `to` where the mark has to appear.
    const toStrip = async (from, to, side, label) => {
      const box = await tab(to).boundingBox();
      await pull(from, side === "left" ? box.x + 4 : box.x + box.width - 4, box.y + 9);
      await page.locator('[data-grid-drop="strip"]').waitFor();
      assert.equal(await hint.textContent(), label);
      const mark = await hint.locator("i").boundingBox();
      const own = await shown.locator(".tab").filter({ hasText: titles[to] }).boundingBox();
      const edge = side === "left" ? own.x - 1 : own.x + own.width + 1;
      assert.ok(Math.abs(mark.x + mark.width / 2 - edge) <= 1.6, JSON.stringify([mark, own]));
    };
    const focused = (i) =>
      page.waitForFunction(
        (name) => document.activeElement.getAttribute("aria-label") === name + " 메시지 입력",
        titles[i],
      );
    const drop = async (i) => {
      await page.mouse.up();
      await removeGhost();
      await focused(i);
    };
    await mountTabs([0, 1, 2], [3], [4]);
    await toStrip(0, 2, "right", "탭 순서 바꾸기");
    await drop(0);
    assert.deepEqual(await strips(), ["TypeScript, Design, API review*", "Tests*", "Docs*"]);
    const beside = await tab(1).boundingBox();
    await pull(2, beside.x + beside.width - 4, beside.y + 9);
    await page.locator(".grid-drag-tab").waitFor();
    await page.waitForTimeout(40);
    assert.equal(await hint.count(), 0);
    await page.mouse.up();
    assert.deepEqual(await strips(), ["TypeScript, Design, API review*", "Tests*", "Docs*"]);
    await focused(0);
    await toStrip(2, 3, "left", "탭으로 추가");
    await drop(2);
    assert.deepEqual(await strips(), ["TypeScript, API review*", "Design*, Tests", "Docs*"]);
    await toStrip(4, 3, "right", "탭으로 추가");
    await drop(4);
    assert.deepEqual(await strips(), ["TypeScript, API review*", "Design, Tests, Docs*"]);
    const target = await area(4);
    await pull(1, target.x + target.width / 2, target.y + target.height / 2);
    await page.locator('[data-grid-drop="center"]').waitFor();
    await drop(1);
    assert.deepEqual(await strips(), ["Docs, API review*", "Design, Tests, TypeScript*"]);
    const home = await area(0);
    await pull(0, home.x + home.width * 0.95, home.y + home.height / 2);
    await page.locator('[data-grid-drop="right"]:not([data-outer])').waitFor();
    const promised = await hint.boundingBox();
    await drop(0);
    const landed = await area(0);
    for (const key of ["x", "y", "height", "width"]) near(promised[key], landed[key]);
    assert.deepEqual(await strips(), ["Docs*", "API review*", "Design, Tests, TypeScript*"]);
    const head = await pane(1).locator(".pane-head").boundingBox();
    const plus = await pane(1).locator(".new-tab").boundingBox();
    await page.mouse.move(plus.x + plus.width + 6, head.y + 18);
    await page.mouse.down();
    const docs = await tab(4).boundingBox();
    await page.mouse.move(docs.x + 4, docs.y + 9, { steps: 6 });
    await page.locator('[data-grid-drop="strip"]').waitFor();
    await drop(1);
    assert.deepEqual(await strips(), ["Design, Tests, TypeScript*, Docs", "API review*"]);
    assert.equal(await page.locator(".rail-reopen:not([hidden])").count(), 0);
    await page.setViewportSize({ width: 1920, height: 900 });
    await mountTabs([0, 8], [1], [2], [3], [4], [5], [6], [7]);
    const full = await area(3);
    for (const [x, y] of [[0.05, 0.5], [0.95, 0.5], [0.5, 0.1], [0.5, 0.95]]) {
      await pull(0, full.x + full.width * x, full.y + full.height * y);
      await page.locator(".grid-drag-tab").waitFor();
      await page.waitForTimeout(40);
      assert.equal(await hint.count(), 0);
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await removeGhost();
    }
    console.log("PASS tabs move within a header, to another one, to a new pane and by swapping");
    await page.setViewportSize({ width: 1440, height: 900 });

    await mount(2, {}, true);
    await hover(1, 0, 0.5, 0.9);
    await page.mouse.up();
    await removeGhost();
    await line(2);
    console.log(
      "PASS full-width row, center swap, add beside a stack, return to columns, up/left and read-only",
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
