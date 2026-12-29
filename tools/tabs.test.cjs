"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

const key = "grid.layout.v2.default";
const tabsKey = key + ".tabs";
const names = "One Two Three Four Five Six Seven Eight Nine 10 11 12 13 14".split(" ");
const id = (name) => "example-chat-" + names.indexOf(name);

function manyChats({ names, states, titles }) {
  const request = orca.plugin.request;
  const listeners = new Set();
  Object.assign(testGrid, {
    sessions: names.map((name, i) => ({
      id: "example-chat-" + i,
      title: titles[name] ?? name,
      agent: "codex",
      workspace: "main",
      // Three lives in the same worktree as Four.
      workspaceId: "worktree-" + (name === "Three" ? 3 : i),
      project: "Demo",
      state: states[name] ?? "done",
      updatedAt: 100 - i,
    })),
    cards: {},
    queue: [],
    follow: (key) => listeners.forEach((listener) => listener({ key })),
  });
  // Every window works on the same store, which the test holds.
  orca.storage = {
    get: (key) => gridStore(key),
    set: (key, value) => gridStore(key, value),
    onDidChange(listener) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
  };
  orca.plugin.request = async (method, input, options) => {
    if (method === "grid.list")
      return { sessions: testGrid.sessions.map((session) => ({ ...session })) };
    if (method === "grid.visible") testGrid.visible = input.ids;
    if (method === "grid.quiet") {
      if (input.action === "report") testGrid.quiet = input.chats.map((chat) => chat.id);
      return { enabled: true };
    }
    if (method === "grid.queue") {
      testGrid.queue.push(input.action + " " + (input.text ?? ""));
      return { leaseMs: 120000 };
    }
    if (method !== "grid.read") return request(method, input, options);
    testGrid.reads.push(input.id);
    const { state, title } = testGrid.sessions.find((session) => session.id === input.id);
    const cards = testGrid.cards[input.id] ?? [];
    return {
      id: input.id,
      version: state + cards.length,
      state,
      turnKey: state === "working" ? "turn" : undefined,
      scope: input.id,
      draftKey: input.id + "-draft",
      queue: { key: "a".repeat(64), cards },
      entries: [{ kind: "message", role: "assistant", text: (title + "\n\n").repeat(60) }],
      truncated: false,
    };
  };
}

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
    // The slowest thing to wait for is the next look at the session list, up to 5.5 s.
    const limit = 10000;
    const wide = { width: 1600, height: 700 };
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
      viewport: wide,
    });
    await context.route("**/*", (route) => route.abort());
    let store = {};
    const save = (changes) => {
      Object.assign(store, changes);
      for (const window of context.pages())
        for (const name of Object.keys(changes))
          window.evaluate((name) => window.testGrid?.follow?.(name), name).catch(() => {});
    };
    await context.exposeBinding("gridStore", (_, name, value) => {
      if (value === undefined) return store[name] ?? null;
      save({ [name]: value });
    });
    const errors = [];
    const newWindow = async () => {
      const window = await context.newPage();
      window.setDefaultTimeout(limit);
      window.on("pageerror", (error) => errors.push(error.message));
      return window;
    };
    const page = await newWindow();

    // A pane is written as "One* Two": its tabs in order, with a star on the shown one.
    const parse = (panes) => {
      const lists = panes.map((pane) => pane.split(" "));
      const plain = (name) => id(name.replace("*", ""));
      return {
        slots: lists.map((tabs) => plain(tabs.find((name) => name.endsWith("*")))),
        groups: lists.filter((tabs) => tabs.length > 1).map((tabs) => tabs.map(plain)),
      };
    };
    const open = async (window, states = {}, titles = {}) => {
      await window.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      await window.evaluate(mockOrca, { saved: {}, backups: {} });
      await window.evaluate(manyChats, { names, states, titles });
      await window.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await window.locator('.pane[data-slot="0"] .compose textarea:enabled').waitFor();
    };
    const mount = async (panes, states, titles) => {
      const { slots, groups } = parse(panes);
      // The Grid that leaves can still write.
      await page.goto("about:blank");
      store = { seen: true, [key]: JSON.stringify({ version: 2, slots, splits: {} }) };
      if (groups.length) store[tabsKey] = JSON.stringify({ version: 1, groups });
      await page.setViewportSize(wide);
      await open(page, states, titles);
    };
    // Waits until the check holds, and reports how it fails when it never does.
    const settles = async (check) => {
      const end = Date.now() + limit;
      for (;;)
        try {
          return await check();
        } catch (error) {
          if (Date.now() > end) throw error;
          await new Promise((resolve) => setTimeout(resolve, 15));
        }
    };
    const strips = (window) =>
      window.locator(".grid .pane[data-slot]").evaluateAll((panes) =>
        panes
          .sort((a, b) => a.dataset.slot - b.dataset.slot)
          .map((pane) =>
            Array.from(pane.querySelectorAll(".tab"), (tab) => {
              const name = tab.querySelector(".clip").textContent;
              return tab.matches(".on") ? name + "*" : name;
            }).join(" "),
          ),
      );
    const shows = (...panes) => settles(async () => assert.deepEqual(await strips(page), panes));
    // The layout has to stay in the format that versions without tabs read.
    const saved = (...panes) =>
      settles(() => {
        const { slots, groups } = parse(panes);
        const layout = JSON.parse(store[key]);
        assert.deepEqual([layout.version, layout.slots], [2, slots]);
        assert.ok(Object.keys(layout).every((k) => /^(version|slots|splits|tree)$/.test(k)));
        assert.deepEqual(JSON.parse(store[tabsKey]), { version: 1, groups });
      });
    const pane = (i) => page.locator(`.grid .pane[data-slot="${i}"]`);
    const composer = (i) => pane(i).locator(".compose textarea");
    const tab = (name) => page.locator(".pane[data-slot] .tab").filter({ hasText: name });
    const more = pane(0).locator(".tab-more");
    const go = (name) => tab(name).locator(".choose,.tab-go").click();
    const typing = (name) =>
      page.waitForFunction(
        (label) => document.activeElement.getAttribute("aria-label") === label,
        name + " 메시지 입력",
      );
    const press = async (...codes) => {
      for (const code of codes) await page.keyboard.press("Meta+Alt+" + code);
    };
    const nextTabs = async (names) => {
      await page.keyboard.down("Meta");
      await page.keyboard.down("Alt");
      for (const name of names) {
        await page.keyboard.press("Period");
        await typing(name);
      }
      await page.keyboard.up("Alt");
      await page.keyboard.up("Meta");
    };
    const pick = (name) => page.locator(".picker .result").filter({ hasText: name }).click();
    const note = page.locator("body>.status");
    const noted = (text) => settles(async () => assert.equal(await note.textContent(), text));

    await mount(["One* Two", "Three Four*"]);
    await composer(0).fill("전송 중인 채팅");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => testGrid.finish);
    const peer = parse(["One* Two", "Three Five*"]);
    save({
      [key]: JSON.stringify({ version: 2, slots: peer.slots, splits: {} }),
      [tabsKey]: JSON.stringify({ version: 1, groups: peer.groups }),
    });
    await shows("One* Two", "Three Five*");
    await press("KeyE");
    const six = page.locator(".rail-session").filter({ hasText: "Six" });
    await six.click();
    await noted("전송 중인 채팅은 전송이 끝나면 뺄 수 있어요.");
    await shows("One* Two", "Three Five*");
    await six.click({ modifiers: ["Meta"] });
    await typing("Six");
    await saved("One Six* Two", "Three Five*");
    await page.evaluate(() => testGrid.finish());
    await tab("One").locator(".tab-close:enabled").waitFor({ state: "attached" });
    console.log("PASS a send blocks replacement but allows new tabs and another pane's updates");

    await mount(["One*", "Four*"]);
    await composer(0).fill("첫 초안");
    await pane(0).locator(".new-tab").click();
    await pick("Two");
    await typing("Two");
    await page.keyboard.type("둘째 초안");
    await press("KeyN");
    await pick("Three");
    await typing("Three");
    await shows("One Two Three*", "Four*");
    await saved("One Two Three*", "Four*");
    const place = () =>
      pane(0)
        .locator(".transcript")
        .evaluate((n) => [n.scrollTop, n.scrollHeight - n.clientHeight - n.scrollTop]);
    const atEnd = () => settles(async () => assert.ok((await place())[1] < 2, "not at the end"));
    await atEnd();
    await pane(0)
      .locator(".transcript")
      .evaluate(async (n) => {
        const scrolled = new Promise((resolve) =>
          n.addEventListener("scroll", resolve, { once: true }),
        );
        n.scrollTop = 200;
        await scrolled;
      });
    await go("One");
    await typing("One");
    assert.equal(await composer(0).inputValue(), "첫 초안");
    await atEnd();
    await press("Comma");
    await typing("Three");
    await settles(async () =>
      assert.ok(Math.abs((await place())[0] - 200) < 2, "not where it was"),
    );
    await press("Comma");
    await typing("Two");
    assert.equal(await composer(0).inputValue(), "둘째 초안");
    await press("Period", "Period");
    await typing("One");
    await shows("One* Two Three", "Four*");
    // An open chat is not opened twice.
    await press("KeyN");
    await pick("Four");
    await typing("Four");
    await shows("One* Two Three", "Four*");
    console.log("PASS tabs open and switch by click and key, with drafts and reading place");

    await go("Three");
    await go("Two");
    await press("Minus");
    // Three was on screen last. One is the neighbour.
    await typing("Three");
    await shows("One Three*", "Four*");
    await press("KeyZ");
    await typing("Two");
    await shows("One Two* Three", "Four*");
    assert.equal(await composer(0).inputValue(), "둘째 초안");
    await tab("One").click({ button: "middle" });
    await shows("Two* Three", "Four*");
    await tab("Two").locator(".tab-close").click();
    await shows("Three*", "Four*");
    await press("Minus");
    await typing("Four");
    await shows("Four*");
    await saved("Four*");
    await press("KeyZ", "KeyZ", "KeyZ");
    await typing("Two");
    await shows("One Two* Three", "Four*");
    const removed = "채팅 3개를 Grid에서 뺐어요. ⌘⌥Z로 되돌릴 수 있어요.";
    await press("Shift+Minus");
    await noted(removed);
    await shows("Four*");
    await press("KeyZ", "Digit2", "KeyL");
    await page.keyboard.press("1");
    await noted(removed);
    await shows("Four*");
    await press("KeyZ");
    await shows("One Two* Three", "Four*");
    console.log("PASS a tab, its pane and a smaller layout come off the Grid and back");

    await press("Digit1", "KeyS");
    await pick("Five");
    await typing("Five");
    await press("Shift+KeyS");
    await pick("Six");
    await typing("Six");
    await shows("One Two* Three", "Five*", "Six*", "Four*");
    await saved("One Two* Three", "Five*", "Six*", "Four*");
    const [source, right, below] = await Promise.all([0, 1, 2].map((i) => pane(i).boundingBox()));
    assert.ok(right.x > source.x && below.x === right.x && below.y > right.y);
    console.log("PASS panes split to the right and down");

    await mount(["One* " + names.slice(1).join(" ")]);
    await composer(0).focus();
    await typing("One");
    await page.evaluate(() => {
      testGrid.firstInput = new WeakRef(document.activeElement);
    });
    await nextTabs(names.slice(1));
    await settles(async () => {
      await page.requestGC();
      const gone = await page.evaluate(() => !testGrid.firstInput.deref());
      assert.ok(gone, "the first chat is still held");
    });
    console.log("PASS keyboard tab switches release evicted chats");

    await mount(["One Two* " + names.slice(2).join(" ")]);
    await page.evaluate((first) => {
      const request = orca.plugin.request;
      testGrid.waits = [];
      orca.plugin.request = async (method, input, options) => {
        // The CLI path returns a receipt for each accepted message.
        if (method === "grid.read" && input.id === first)
          return { ...(await request(method, input, options)), scope: undefined, queue: undefined };
        if (method === "grid.send") return { id: input.id, accepted: true, requestId: "turn" };
        if (method !== "grid.wait") return request(method, input, options);
        testGrid.waits.push(input);
        const done = await new Promise((resolve) => (testGrid.complete = resolve));
        return { id: input.id, done, outcome: "failure" };
      };
    }, id("One"));
    await press("Comma");
    await typing("One");
    await composer(0).fill("결과 기다리기");
    await composer(0).press("Enter");
    await page.waitForFunction(() => testGrid.waits.length);
    await press("Period");
    await typing("Two");
    await page.evaluate(() => testGrid.complete(false));
    await nextTabs(names.slice(2));
    assert.equal(await page.getByLabel("One 메시지 입력", { exact: true }).count(), 0);
    await press("Period");
    await typing("One");
    const turn = { id: id("One"), requestId: "turn" };
    const waits = () => page.evaluate(() => testGrid.waits);
    await settles(async () => assert.deepEqual(await waits(), [turn, turn]));
    await press("Period");
    await typing("Two");
    // The worker returns a final result only once, even when the tab is hidden.
    await page.evaluate(() => testGrid.complete(true));
    await press("Comma");
    await typing("One");
    await pane(0).getByText("작업 실패 · 원본 채팅을 확인하세요.").waitFor();
    assert.deepEqual(await waits(), [turn, turn]);
    console.log("PASS an evicted chat resumes its turn and keeps a failure received while hidden");

    await mount(["One* " + names.slice(1).join(" ")]);
    await composer(0).fill("보내는 중");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => testGrid.finish);
    await go("Two");
    await typing("Two");
    await page.keyboard.type("다른 초안");
    assert.ok(await tab("One").locator(".tab-close").isDisabled());
    await press("Shift+Minus");
    await noted("전송 중인 채팅은 전송이 끝나면 뺄 수 있어요.");
    await page.evaluate(() => testGrid.finish());
    await tab("One").locator(".tab-close:enabled").waitFor({ state: "attached" });
    await go("One");
    await typing("One");
    assert.equal(await composer(0).inputValue(), "");
    await page.evaluate((id) => {
      const flags = { editable: true, removable: true, sendable: true };
      testGrid.cards[id] = [{ id: "q", fingerprint: "f", text: "대기 메시지", ...flags }];
      testGrid.changed({ ids: [id] });
    }, id("One"));
    await pane(0).locator(".queue-row").hover();
    await pane(0).locator(".queue-edit").click();
    const edit = pane(0).locator(".queue-editor textarea:not([readonly])");
    await edit.fill("고친 대기 메시지");
    await nextTabs(names.slice(1));
    await press("Shift+Minus");
    await noted("편집 중인 대기 메시지를 저장하거나 취소한 뒤 칸을 바꾸세요.");
    await press("Period");
    assert.equal(await edit.inputValue(), "고친 대기 메시지");
    await edit.press("Enter");
    const calls = ["acquire ", "update 고친 대기 메시지", "release "];
    await settles(async () => assert.deepEqual(await page.evaluate(() => testGrid.queue), calls));
    await go("Two");
    await settles(async () => assert.equal(await composer(0).inputValue(), "다른 초안"));
    const sends = await page.evaluate(() => testGrid.sends.map(({ id, text }) => [id, text]));
    assert.deepEqual(sends, [[id("One"), "보내는 중"]]);
    console.log("PASS a message on its way and an open edit survive switching");

    await mount(["One Two* Three Four Five Six Seven Eight", "Nine*"], {
      Seven: "failed",
      Eight: "waiting",
    });
    const visibleTabs = () => pane(0).locator(".tab:visible").count();
    assert.equal(await visibleTabs(), 8);
    const overlaps = () =>
      page.locator(".pane-head").evaluateAll((heads) =>
        heads.flatMap((head) => {
          const boxes = Array.from(head.querySelectorAll("button"))
            .filter((node) => node.checkVisibility() && getComputedStyle(node).opacity !== "0")
            .map((node) => node.getBoundingClientRect())
            .sort((a, b) => a.left - b.left);
          const end = head.getBoundingClientRect().right;
          return boxes.filter((box, i) => box.right > (boxes[i + 1]?.left ?? end) + 0.5);
        }),
      );
    // A tab under the pointer shows its button on top of itself.
    await page.mouse.move(800, 400);
    for (const width of [900, 640, 480, 380]) {
      await page.setViewportSize({ width, height: 700 });
      await settles(async () => {
        assert.equal((await pane(1).boundingBox()).width, width / 2);
        assert.deepEqual(await overlaps(), []);
      });
      assert.ok(await tab("Two").isVisible());
    }
    assert.equal(await visibleTabs(), 1);
    assert.equal(await more.textContent(), "+7");
    const sign = () => more.locator(".dot").getAttribute("data-state");
    // One of the seven needs an answer, and another one failed.
    assert.equal(await sign(), "waiting");
    await more.click();
    assert.equal(await page.locator(".session-menu button").count(), 7);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await typing("Three");
    assert.ok(await tab("Three").isVisible());
    await more.click();
    await page.locator(".session-menu button").filter({ hasText: "Eight" }).click();
    await typing("Eight");
    assert.equal(await sign(), "failed");
    await page.setViewportSize(wide);
    await settles(async () => assert.equal(await visibleTabs(), 8));
    assert.ok(await more.isHidden());
    console.log("PASS tabs without room fold away and stay within reach");

    // Two clicks on one place, counted as the system does. Returns the tab under the pointer.
    const doubleClick = async (target) => {
      const { x, y, width, height } = await target.boundingBox();
      const point = [x + width / 2, y + height / 2];
      await page.mouse.move(...point);
      for (const clickCount of [1, 2]) {
        await page.mouse.down({ clickCount });
        await page.mouse.up({ clickCount });
        await page.evaluate(
          () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
        );
      }
      return page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y).closest(".tab")?.dataset.tab,
        point,
      );
    };
    const zoomed = () => page.locator(".pane.zoomed").count();
    await mount(["One Two* Three Four Five Six", "Seven*", "Eight*", "Nine*"]);
    assert.equal(await more.textContent(), "+1");
    assert.equal(await doubleClick(tab("Four").locator(".tab-go")), id("Four"));
    await shows("One Two Three Four* Five Six", "Seven*", "Eight*", "Nine*");
    assert.equal(await page.locator(".picker").count(), 0);
    // The next tab moves under the pointer, and its button counts too.
    await doubleClick(tab("Four").locator(".tab-close"));
    await shows("One Two* Three Six", "Seven*", "Eight*", "Nine*");
    // After the last tab the pointer is over the empty part of the header.
    await doubleClick(tab("Six").locator(".tab-close"));
    await shows("One Two* Three", "Seven*", "Eight*", "Nine*");
    assert.equal(await zoomed(), 0);
    await doubleClick(pane(1).locator(".pane-head"));
    assert.equal(await zoomed(), 1);
    await doubleClick(pane(1).locator(".pane-head"));
    assert.equal(await zoomed(), 0);
    await doubleClick(pane(3).locator(".close"));
    await shows("One Two* Three", "Seven*");
    await doubleClick(pane(1).locator(".close"));
    await shows("One Two* Three");
    assert.equal(await page.locator(".layout-menu").count(), 0);
    console.log("PASS a second click counts only on the same kind of button");

    const long = "Investigate the memory growth in the worker and write down every step on the way";
    await mount(["One*", "Two*"], {}, { One: long, Two: long });
    const shownTitle = (i) =>
      pane(i)
        .locator(".choose .clip")
        .evaluate((node) => [node.clientWidth, node.scrollWidth]);
    const visible = (i, button) => pane(i).locator(button).isVisible();
    // The room a long title had in the first and the last pane of 0.18.30.
    for (const [width, ...before] of [
      [190, 7, 48],
      [240, 57, 57],
      [400, 208, 208],
    ]) {
      await page.setViewportSize({ width: width * 2, height: 700 });
      await settles(async () => assert.equal((await pane(1).boundingBox()).width, width));
      assert.deepEqual(await overlaps(), []);
      for (const i of [0, 1]) {
        const [room] = await shownTitle(i);
        assert.ok(room >= before[i], `${room} px for the title of pane ${i} at ${width} px`);
        for (const button of [".new-tab", ".find-trigger"]) assert.ok(await visible(i, button));
        assert.equal(await pane(i).locator(".split,.layout-trigger").count(), 0);
        assert.ok(!(await visible(i, ".maximize")));
      }
    }
    await mount(["One* Two", "Three*"], {}, { One: "API 문서 초안", Two: long });
    await page.setViewportSize({ width: 600, height: 700 });
    await settles(async () => assert.equal((await pane(1).boundingBox()).width, 300));
    const [room, needed] = await shownTitle(0);
    assert.equal(room, needed, "the shown title is cut before the other one");
    assert.ok(await visible(1, ".maximize"));
    assert.ok(await page.locator(".grid-toolbar .add-column").isVisible());
    console.log("PASS the shown title gets its room before other titles and buttons");

    await mount(["One* Two", "Three* Four"]);
    for (const at of [1, 2, 2, 1, 2]) {
      await press("Digit" + at, "Period");
      await pane(0).locator(".compose textarea:enabled").focus();
      let slot = "0";
      while (slot === "0") {
        await page.keyboard.press("Tab");
        slot = await page.evaluate(() => document.activeElement.closest(".pane")?.dataset.slot);
      }
      assert.equal(slot, "1", "Tab goes from the first pane to the second one");
    }
    console.log("PASS the Tab key visits the panes as they are on screen");

    await mount(["One* Two Three", "Four*"], { One: "working" });
    const reported = (visible, quiet) =>
      settles(async () => {
        const seen = await page.evaluate(() => [testGrid.visible, testGrid.quiet]);
        assert.deepEqual(seen, [visible.map(id), quiet.map(id)]);
      });
    // Muting the worktree of Four would also mute Three, which nobody sees.
    await reported(["One", "Four"], ["One"]);
    const state = (name) => tab(name).locator(".dot").getAttribute("data-state");
    await go("Two");
    await typing("Two");
    await page.keyboard.type("다른 창에서도 남는 초안");
    assert.equal(await state("One"), "working");
    await reported(["Two", "Four"], ["Two"]);
    await page.evaluate(() => {
      testGrid.reads.length = 0;
      testGrid.sessions[0].state = "done";
      testGrid.sessions[2].state = "waiting";
      testGrid.changed({ ids: testGrid.sessions.map((session) => session.id) });
    });
    await settles(async () => assert.equal(await state("One"), "finished"));
    assert.equal(await state("Three"), "waiting");
    assert.match(await tab("One").locator(".tab-go").getAttribute("aria-label"), /끝났어요/);
    const read = await page.evaluate(() => [...new Set(testGrid.reads)].sort());
    assert.deepEqual(read, [id("Two"), id("Four")]);
    await typing("Two");
    await go("Three");
    await page.setViewportSize({ width: 440, height: 700 });
    await settles(async () => assert.equal(await more.textContent(), "+1"));
    assert.equal(await sign(), "finished");
    await page.setViewportSize({ width: 380, height: 700 });
    await settles(async () => assert.equal(await more.textContent(), "+2"));
    assert.equal(await sign(), "finished");
    await page.setViewportSize(wide);
    await reported(["Three", "Four"], ["Three", "Four"]);
    await go("One");
    await go("Two");
    assert.equal(await state("One"), "done");
    console.log("PASS hidden tabs are neither read nor reported, and say when they finished");

    await press("Digit2");
    await settles(() => assert.equal(store[key + ".focus"], 1));
    const other = await newWindow();
    await open(other);
    assert.deepEqual(await strips(other), ["One Two* Three", "Four*"]);
    assert.equal(await other.locator(".pane.selected").getAttribute("data-slot"), "1");
    await other.locator(".new-tab").first().click();
    await other.locator(".picker .result").filter({ hasText: "Five" }).click();
    await shows("One Two Five* Three", "Four*");
    await other.keyboard.press("Meta+Alt+Digit2");
    // A version without tabs writes the layout alone.
    const older = [id("Two"), id("Four"), id("Nine")];
    save({ [key]: JSON.stringify({ version: 2, slots: older, splits: {} }) });
    const followed = ["One Two* Five Three", "Four*", "Nine*"];
    await shows(...followed);
    await settles(async () => assert.deepEqual(await strips(other), followed));
    assert.equal(await composer(0).inputValue(), "다른 창에서도 남는 초안");
    await other.close();
    await go("One");
    await saved("One* Two Five Three", "Four*", "Nine*");
    await open(page);
    await shows("One* Two Five Three", "Four*", "Nine*");
    console.log("PASS tabs come back after a reload and follow other windows and older versions");

    const drag = async (name, x, y) => {
      const box = await tab(name).boundingBox();
      await page.mouse.move(box.x + 12, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 6 });
      await page.locator("[data-grid-drop]").waitFor();
    };
    const dragBeside = async (name, target, side) => {
      const box = await tab(target).boundingBox();
      await drag(name, side === "left" ? box.x + 4 : box.x + box.width - 4, box.y + 9);
    };
    const drop = async (name) => {
      await page.mouse.up();
      await typing(name);
    };
    await dragBeside("One", "Three", "right");
    await drop("One");
    await shows("Two Five Three One*", "Four*", "Nine*");
    await dragBeside("Three", "Four", "left");
    await drop("Three");
    await shows("Two Five One*", "Three* Four", "Nine*");
    const area = await pane(1).boundingBox();
    await drag("Two", area.x + area.width - 20, area.y + area.height / 2);
    await drop("Two");
    await shows("Five One*", "Three* Four", "Two*", "Nine*");
    await dragBeside("One", "Four", "right");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await typing("Two");
    assert.equal(await page.locator("[data-grid-drop]").count(), 0);
    await shows("Five One*", "Three* Four", "Two*", "Nine*");
    await dragBeside("Nine", "Four", "right");
    await drop("Nine");
    await shows("Five One*", "Three Four Nine*", "Two*");
    await saved("Five One*", "Three Four Nine*", "Two*");
    await press("KeyZ");
    await noted("되돌릴 채팅이 없어요.");
    console.log("PASS a dragged tab reorders, moves, splits and cancels, and takes nothing away");

    await page.keyboard.type("보내지 않을 초안");
    await page.keyboard.down("Meta");
    await page.keyboard.down("Alt");
    await page.locator(".hold-line").waitFor();
    const hint = (name) => tab(name).locator(".tab-go").getAttribute("data-hint-key");
    assert.deepEqual([await hint("Four"), await hint("Three")], [",", "."]);
    await page.keyboard.up("Alt");
    await page.keyboard.up("Meta");
    await page.locator(".hold-line").waitFor({ state: "detached" });
    await press("Slash");
    const sheet = page.locator(".shortcut-sheet");
    const text = await sheet.innerText();
    for (const label of [
      "새 탭으로 세션 추가",
      "현재 탭 빼기",
      "방금 뺀 것 되돌리기",
      "칸 전체 빼기",
    ])
      assert.ok(text.includes(label), label);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await typing("Nine");
    const codes = "Enter Enter Comma Period KeyN KeyK KeyS Shift+KeyS KeyE KeyE KeyL Digit2";
    for (const code of codes.split(" ")) {
      await press(code);
      if (await page.locator(".picker,.layout-menu").count()) await page.keyboard.press("Escape");
    }
    await typing("Nine");
    assert.equal(await composer(1).inputValue(), "보내지 않을 초안");
    const sent = await page.evaluate(() => [testGrid.sends, testGrid.stops, testGrid.queue]);
    assert.deepEqual(sent, [[], [], []]);
    assert.deepEqual(errors, []);
    console.log("PASS held keys show themselves, the sheet lists them, and none sends a message");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
