"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

const orderKey = "grid.sessions.order.v1";
const layoutKey = "grid.layout.v2.default";
const follow = { sortBy: "orca", groupBy: "orca", projectOrderBy: "orca", workingFirst: false };

function inventory() {
  const now = Date.now();
  const worktrees = [
    [10, "Zeta", 40, 60, "in-progress"],
    [1, "Zeta", 20, 40, "done"],
    [2, "Alpha", 50, 20, "in-review"],
    [7, "Alpha", 10, 5, "closed"],
  ].map(([n, project, manualOrder, age, prGroup]) => ({
    workspace: "Branch " + n,
    workspaceId: String(n).padStart(24, "0"),
    project,
    projectId: (project === "Zeta" ? "f" : "a").repeat(24),
    projectRank: project === "Zeta" ? 0 : 1,
    main: n === 1,
    lastActivityAt: now - age * 1000,
    manualOrder,
    prGroup,
    statusGroup: n === 2 ? { id: "review", label: "검증 대기", rank: 0 } : undefined,
  }));
  const sessions = [
    ["정리 10", "working", 0, 80],
    ["정리 2", "idle", 0, 1],
    ["문서", "done", 1, 40],
    ["검색", "waiting", 2, 20],
    ["빌드", "idle", 3, 5],
  ].map(([title, state, index, age], i) => {
    const { workspace, workspaceId, project, projectId } = worktrees[index];
    return {
      workspace,
      workspaceId,
      project,
      projectId,
      title,
      state,
      id: "choice-chat-" + i,
      agent: "codex",
      sidebarOrder: i,
      updatedAt: now - age * 1000,
    };
  });
  const state = (window.inventory = {
    sessions,
    worktrees,
    view: { sortBy: "recent", groupBy: "repo", projectOrderBy: "manual" },
    methods: [],
    writes: [],
  });
  const watchers = new Set();
  orca.storage.onDidChange = (f) => {
    watchers.add(f);
    return { dispose: () => watchers.delete(f) };
  };
  state.peer = (key, value) => {
    testGrid.storage[key] = value;
    for (const handler of watchers) handler({ key });
  };
  orca.storage.set = async (key, value) => {
    state.writes.push(key);
    if (state.refuse === key) {
      state.refuse = undefined;
      throw { code: "rate_limited", retryAfterMs: 90 };
    }
    state.peer(key, value);
  };
  const request = orca.plugin.request;
  orca.plugin.request = async (method, input, options) => {
    state.methods.push(method);
    if (method === "grid.list") return { sessions: structuredClone(sessions) };
    if (method === "grid.worktrees") {
      if (state.missing) throw { code: "unavailable" };
      return structuredClone({ worktrees, view: state.view });
    }
    return request(method, input, options);
  };
}

async function run() {
  const bundle = await build({
    entryPoints: [join(__dirname, "../editor", process.env.GRID_SOURCE ? "main.ts" : "entry.ts")],
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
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
    const errors = [];
    const page = await browser.newPage({
      offline: true,
      viewport: { width: 1160, height: 740 },
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(4500);
    page.on("pageerror", (error) => errors.push(error.message));
    const now = Date.now();
    await page.clock.install({ time: new Date(now) });
    await page.clock.pauseAt(new Date(now + 1000));
    const load = async (
      order,
      { missing = false, expires = false, filtered = false, holdOrder = false } = {},
    ) => {
      await page.goto("data:text/html,<!doctype html><body></body>");
      await page.evaluate(mockOrca, {
        saved: {
          seen: true,
          "grid.rail.open.v1": true,
          [layoutKey]: JSON.stringify({ version: 2, slots: ["choice-chat-1", null], splits: {} }),
          [orderKey]: order,
        },
        backups: {},
      });
      await page.evaluate(inventory);
      await page.evaluate(
        ({ missing, expires, filtered, holdOrder, orderKey }) => {
          inventory.missing = missing;
          if (holdOrder) {
            const get = orca.storage.get;
            orca.storage.get = async (key) => {
              if (key !== orderKey) return get(key);
              orca.storage.get = get;
              const saved = await get(key);
              await new Promise((resolve) => {
                inventory.releaseOrder = resolve;
              });
              return saved;
            };
          }
          if (filtered) {
            const chats = inventory.sessions;
            chats[0].title = "빨강";
            chats[1].title = "파랑";
            chats.push({
              ...chats[1],
              id: "choice-chat-5",
              title: "빨강 파랑",
              sidebarOrder: 2,
            });
          }
          if (expires) {
            inventory.worktrees[0].createdAt = Date.now() - 300_000 + 9000;
            inventory.sessions[2].updatedAt = Date.now() - 1_800_000 + 24000;
          }
        },
        { missing, expires, filtered, holdOrder, orderKey },
      );
      await page.evaluate(async (source) => {
        const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        try {
          await import(url);
        } finally {
          URL.revokeObjectURL(url);
        }
      }, bundle.outputFiles[0].text);
      await page.clock.runFor(1200);
    };
    const stored = (key) => page.evaluate((key) => testGrid.storage[key], key);
    const pane = page.locator('[data-slot="0"]');
    const draft = pane.locator(".compose textarea").first();
    const box = page.locator(".picker");
    const rail = page.locator(".session-rail");
    const input = box.getByRole("combobox");
    const trigger = (list) => list.getByRole("button", { name: /^정렬 기준/ });
    const menu = page.getByRole("menu", { name: "세션 정렬" });
    const item = (group, name) =>
      menu
        .getByRole("group", { name: group, exact: true })
        .getByRole("menuitemradio", { name, exact: true });
    const sort = (name) => item("정렬 기준", name);
    const group = (name) => item("그룹화 기준", name);
    const projects = (name) => item("프로젝트 순서", name);
    const working = menu.getByRole("menuitemcheckbox", { name: "작업 중 먼저" });
    const reset = menu.getByRole("menuitem", { name: "Orca 설정 따르기" });
    const focused = (loc) => loc.evaluate((el) => el === document.activeElement);
    const results = box.locator(".picker-name");
    const railRows = rail.locator(".rail-session .clip");
    async function expectBoth(names) {
      assert.deepEqual(await results.allTextContents(), names);
      assert.deepEqual(await railRows.allTextContents(), names);
    }
    const press = (key) => page.keyboard.press(key);
    const close = () => press("Escape");
    const screen = async (name) => {
      if (process.env.GRID_SORT_SCREENS)
        await page.screenshot({ path: join(process.env.GRID_SORT_SCREENS, name + ".png") });
    };
    await load();
    const normal = ["문서", "정리 10", "정리 2", "빌드", "검색"];
    const manual = ["검색", "정리 10", "정리 2", "문서", "빌드"];
    await draft.fill("보내지 않을 초안");
    await pane.locator(".choose").click();
    await expectBoth(normal);
    await trigger(box).click();
    assert.ok(await focused(working));
    assert.equal(await sort("최근").getAttribute("aria-checked"), "true");
    assert.equal(await reset.getAttribute("aria-current"), "true");
    const layout = await stored(layoutKey);
    await screen("order-picker");
    await group("없음").click();
    assert.equal(await box.locator(".picker-heading").count(), 0);
    assert.equal(await box.locator(".lineage-title").first().getAttribute("aria-level"), "1");
    assert.equal(await projects("수동").count(), 0);
    await expectBoth(["빌드", "검색", "문서", "정리 10", "정리 2"]);
    for (const [name, expected] of [
      ["이름", ["문서", "검색", "빌드", "정리 2", "정리 10"]],
      ["프로젝트", ["검색", "빌드", "문서", "정리 2", "정리 10"]],
      ["최근", ["빌드", "검색", "문서", "정리 2", "정리 10"]],
      ["수동", manual],
      ["에이전트 활동", ["검색", "문서", "정리 10", "정리 2", "빌드"]],
    ]) {
      await sort(name).click();
      assert.equal(await sort(name).getAttribute("aria-checked"), "true");
      await expectBoth(expected);
    }
    await working.click();
    assert.ok(await rail.locator(".lineage-working").isVisible());
    assert.equal(await working.getAttribute("aria-checked"), "true");
    assert.equal(
      await box.locator(".picker-heading").first().getAttribute("aria-label"),
      "작업 중",
    );
    assert.deepEqual((await results.allTextContents()).slice(0, 3), ["정리 10", "검색", "문서"]);
    assert.equal(await results.count(), 5);
    assert.equal(await rail.locator(".rail-row").count(), 5);
    assert.equal(await stored(layoutKey), layout);
    assert.equal(await draft.inputValue(), "보내지 않을 초안");
    await close();
    assert.ok(await focused(trigger(box)));
    assert.ok(await input.isVisible());
    await screen("order-working");
    assert.equal(await box.locator(".lineage-other").innerText(), "다른 세션");
    assert.equal(await rail.locator(".lineage-other").innerText(), "다른 세션");
    console.log(
      "PASS five sort modes, workspace and chat order, independent working priority and drafts",
    );

    await input.fill("정리");
    await press("ArrowDown");
    await press("ArrowDown");
    const selection = () =>
      input.evaluate(
        (field) => document.getElementById(field.getAttribute("aria-activedescendant"))?.ariaLabel,
      );
    const selected = await selection();
    assert.match(selected, /^정리 2/);
    await trigger(box).click();
    await sort("이름").click();
    assert.equal(await selection(), selected);
    await sort("에이전트 활동").click();
    await close();
    await input.focus();
    await input.evaluate((field) => field.setSelectionRange(0, 1));
    await trigger(box).click();
    await page.evaluate(() => {
      inventory.sessions[0].state = "idle";
      inventory.sessions[4].state = "working";
    });
    await page.clock.runFor(8300);
    assert.ok(await focused(working));
    assert.equal(await input.inputValue(), "정리");
    assert.deepEqual(await input.evaluate((el) => [el.selectionStart, el.selectionEnd]), [0, 1]);
    assert.deepEqual(await results.allTextContents(), ["정리 2", "정리 10"]);
    assert.equal(await railRows.first().textContent(), "빌드");
    assert.equal(await railRows.count(), 5);
    await close();
    await input.fill("");
    await trigger(box).click();
    await reset.click();
    await group("상태").click();
    const titles = () => box.locator(".picker-heading .clip").allTextContents();
    assert.deepEqual(await titles(), ["검증 대기", "진행 중"]);
    await group("PR").click();
    assert.deepEqual(await titles(), ["완료", "리뷰 중", "진행 중", "닫힘"]);
    await group("프로젝트").click();
    await projects("최근").click();
    assert.deepEqual(await titles(), ["Alpha", "Zeta"]);
    await projects("수동").click();
    assert.deepEqual(await titles(), ["Zeta", "Alpha"]);
    await expectBoth(normal);
    await page.evaluate(
      (key) =>
        inventory.peer(
          key,
          JSON.stringify({
            sortBy: "manual",
            groupBy: "none",
            projectOrderBy: "orca",
            workingFirst: false,
          }),
        ),
      orderKey,
    );
    assert.ok(await focused(group("없음")));
    await expectBoth(manual);
    await close();
    await close();
    assert.equal(await box.count(), 0);
    assert.equal(await draft.inputValue(), "보내지 않을 초안");
    console.log(
      "PASS live state, search and focus, status and PR lanes, project order and peer updates",
    );

    await pane.locator(".new-tab").click();
    assert.match(await box.locator(".picker-title").innerText(), /새 탭으로 세션 추가/);
    await expectBoth(manual);
    await press("Tab");
    assert.ok(await focused(trigger(box)));
    await press("ArrowDown");
    assert.ok(await focused(working));
    await press("Space");
    assert.equal(await working.getAttribute("aria-checked"), "true");
    await press("ArrowDown");
    assert.ok(await focused(sort("이름")));
    await press("Enter");
    assert.equal(await sort("이름").getAttribute("aria-checked"), "true");
    await press("End");
    assert.ok(await focused(reset));
    await press("Enter");
    assert.deepEqual(JSON.parse(await stored(orderKey)), follow);
    await expectBoth(normal);
    await press("Shift+Tab");
    assert.ok(await focused(input));
    assert.equal(await menu.count(), 0);
    await trigger(box).click();
    await press("Tab");
    assert.ok(await focused(box.locator(".picker-close")));
    await close();
    const empty = page.locator('[data-slot="1"] .pick');
    await empty.click();
    assert.match(await box.locator(".picker-title").innerText(), /세션 선택/);
    await trigger(box).click();
    await working.click();
    await group("없음").click();
    await sort("에이전트 활동").click();
    assert.equal(await results.first().textContent(), "빌드");
    const saved = await stored(orderKey);
    await close();
    await close();
    await trigger(rail).click();
    assert.equal(await sort("에이전트 활동").getAttribute("aria-checked"), "true");
    assert.equal(await working.getAttribute("aria-checked"), "true");
    await press("Meta+Alt+G");
    await press("Meta+Alt+S");
    await press("Meta+Alt+K");
    assert.equal(await menu.count(), 1);
    assert.equal(await box.count(), 0);
    assert.equal(await page.locator(".pane:visible").count(), 2);
    assert.equal(await page.evaluate(() => inventory.methods.includes("grid.toggle")), false);
    await screen("order-rail");
    await close();
    assert.ok(await focused(trigger(rail)));
    assert.ok(await rail.isVisible());
    assert.equal(await stored(layoutKey), layout);
    assert.equal(await draft.inputValue(), "보내지 않을 초안");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    console.log(
      "PASS add, change, fill and rail, keyboard navigation, reset, no unintended shortcuts or sends",
    );

    await load(saved);
    await pane.locator(".new-tab").click();
    assert.equal(await results.first().textContent(), "정리 10");
    assert.equal(await railRows.first().textContent(), "정리 10");
    await trigger(box).click();
    assert.equal(await working.getAttribute("aria-checked"), "true");
    await reset.click();
    await expectBoth(normal);
    await page.evaluate(() => {
      inventory.view = { sortBy: "manual", groupBy: "none", projectOrderBy: "recent" };
    });
    await page.clock.runFor(16000);
    assert.equal(await sort("수동").getAttribute("aria-checked"), "true");
    assert.equal(await group("없음").getAttribute("aria-checked"), "true");
    await expectBoth(manual);
    await input.click();
    assert.equal(await menu.count(), 0);
    assert.ok(await focused(input));
    await input.fill("검색");
    await press("Enter");
    await page.clock.runFor(450);
    assert.equal(await box.count(), 0);
    assert.match(await pane.locator(".choose").textContent(), /검색/);
    assert.equal(await pane.locator(".tab-go").count(), 1);
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    console.log(
      "PASS reopen, host-only settings refresh, outside click and picking the intended new tab",
    );

    const custom = {
      ...follow,
      sortBy: "manual",
      groupBy: "none",
      projectOrderBy: "recent",
      manual: { chats: ["choice-chat-1", "choice-chat-0"] },
    };
    await load(JSON.stringify(custom), { holdOrder: true });
    await pane.locator(".choose").click();
    await trigger(box).click();
    await working.click();
    assert.equal(await working.getAttribute("aria-checked"), "true");
    await page.evaluate(() => inventory.releaseOrder());
    await page.clock.runFor(20);
    assert.deepEqual(JSON.parse(await stored(orderKey)), { ...custom, workingFirst: true });
    assert.equal(await sort("수동").getAttribute("aria-checked"), "true");
    assert.equal(await group("없음").getAttribute("aria-checked"), "true");
    await working.click();
    await expectBoth(["검색", "정리 2", "정리 10", "문서", "빌드"]);
    console.log("PASS a toggle during startup preserves saved manual positions and grouping");

    await reset.click();
    await page.evaluate((key) => {
      inventory.refuse = key;
    }, orderKey);
    await sort("이름").click();
    assert.equal(await sort("이름").getAttribute("aria-checked"), "true");
    await page.evaluate(
      ([key, order]) => inventory.peer(key, JSON.stringify(order)),
      [orderKey, custom],
    );
    await page.clock.runFor(850);
    assert.deepEqual(JSON.parse(await stored(orderKey)), custom);
    assert.equal(await sort("수동").getAttribute("aria-checked"), "true");
    await expectBoth(["검색", "정리 2", "정리 10", "문서", "빌드"]);
    console.log("PASS a refused write does not undo a newer manual order from a peer");

    await load(JSON.stringify({ ...follow, groupBy: "none", sortBy: "recent" }), { expires: true });
    await pane.locator(".choose").click();
    await expectBoth(["정리 2", "정리 10", "빌드", "검색", "문서"]);
    await page.clock.runFor(14000);
    await expectBoth(["빌드", "검색", "문서", "정리 2", "정리 10"]);
    await trigger(box).click();
    await sort("에이전트 활동").click();
    await expectBoth(["검색", "문서", "정리 10", "정리 2", "빌드"]);
    await page.clock.runFor(14500);
    await expectBoth(["검색", "정리 10", "정리 2", "빌드", "문서"]);
    console.log("PASS grace and completion priority expire while the same menu stays open");

    await load(JSON.stringify({ ...follow, sortBy: "manual", projectOrderBy: "manual" }));
    const chat = (name) => box.getByText(name, { exact: true }).first();
    const heading = (name) => box.getByRole("treeitem", { name, exact: true });
    const project = (name) => rail.getByRole("button", { name, exact: true });
    async function drag(from, to, cancel = false) {
      await from.scrollIntoViewIfNeeded();
      const a = await from.boundingBox();
      const b = await to.boundingBox();
      assert.ok(a && b);
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
      if (cancel) await close();
      assert.equal(await page.locator("[data-moving]").count(), cancel ? 0 : 1);
      await page.mouse.up();
      assert.equal(await page.locator("[data-moving],[data-insert]").count(), 0);
    }
    await pane.locator(".choose").click();
    const beforeMoves = await stored(layoutKey);
    const hostOrder = ["정리 10", "정리 2", "문서", "검색", "빌드"];
    await expectBoth(hostOrder);
    await drag(chat("정리 10"), chat("정리 2"), true);
    await expectBoth(hostOrder);
    await drag(chat("정리 10"), chat("문서"));
    await expectBoth(hostOrder);
    await drag(chat("정리 10"), chat("정리 2"));
    await expectBoth(["정리 2", "정리 10", "문서", "검색", "빌드"]);
    await drag(heading("Branch 10"), heading("Branch 1"));
    await expectBoth(["문서", "정리 2", "정리 10", "검색", "빌드"]);
    await screen("order-manual");
    await close();
    await drag(project("Zeta"), project("Alpha"));
    const reordered = ["검색", "빌드", "문서", "정리 2", "정리 10"];
    assert.deepEqual(await railRows.allTextContents(), reordered);
    const firstRow = rail.getByRole("button", { name: "Branch 2", exact: true });
    await firstRow.focus();
    await press("Alt+Shift+ArrowDown");
    assert.ok(await focused(firstRow));
    await pane.locator(".choose").click();
    await expectBoth(["빌드", "검색", "문서", "정리 2", "정리 10"]);
    await input.fill("정리");
    await press("Alt+Shift+ArrowDown");
    assert.deepEqual(await results.allTextContents(), ["정리 10", "정리 2"]);
    assert.match(await selection(), /^정리 2/);
    await input.fill("");
    const afterMoves = ["빌드", "검색", "문서", "정리 10", "정리 2"];
    await expectBoth(afterMoves);
    const arranged = await stored(orderKey);
    assert.doesNotMatch(arranged, /Zeta|Alpha|정리|Branch|검색|문서|빌드/);
    assert.equal(await stored(layoutKey), beforeMoves);
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    await load(arranged);
    await pane.locator(".new-tab").click();
    await expectBoth(afterMoves);
    await trigger(box).click();
    await sort("이름").click();
    assert.equal(await box.locator("[data-reorder=chats]").count(), 0);
    await sort("수동").click();
    await expectBoth(afterMoves);
    await reset.click();
    assert.deepEqual(JSON.parse(await stored(orderKey)), follow);
    await expectBoth(normal);
    console.log(
      "PASS manual drag and keys for projects, branches and chats, cancellation, persistence and reset",
    );

    await load(JSON.stringify({ ...follow, sortBy: "manual" }), { filtered: true });
    await pane.locator(".choose").click();
    await input.fill("빨강");
    await drag(chat("빨강"), chat("빨강 파랑"));
    await input.fill("");
    await expectBoth(["빨강 파랑", "파랑", "빨강", "문서", "검색", "빌드"]);
    await input.fill("파랑");
    await drag(chat("빨강 파랑"), chat("파랑"));
    await input.fill("");
    await expectBoth(["파랑", "빨강 파랑", "빨강", "문서", "검색", "빌드"]);
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    console.log(
      "PASS sequential drags across overlapping search results leave hidden chats in place",
    );

    await load(saved, { missing: true });
    await pane.locator(".choose").click();
    assert.equal(await results.first().textContent(), "정리 10");
    assert.equal(await railRows.first().textContent(), "정리 10");
    await trigger(box).click();
    await press("End");
    assert.ok(await focused(reset));
    await page.setViewportSize({ width: 620, height: 278 });
    await page.clock.runFor(200);
    const resetVisible = () => page.waitForFunction(() => {
      const reset = document.activeElement;
      const menu = reset.closest('[role="menu"]');
      if (!menu) return false;
      const item = reset.getBoundingClientRect();
      const bounds = menu.getBoundingClientRect();
      return item.top >= bounds.top && item.bottom <= bounds.bottom;
    });
    await resetVisible();
    assert.ok(await focused(reset));
    await menu.evaluate((node) => { node.scrollTop = 0; });
    await press("End");
    await resetVisible();
    await press("Home");
    for (const [width, height] of [
      [325, 364],
      [190, 168],
      [620, 278],
      [890, 650],
    ]) {
      await page.setViewportSize({ width, height });
      await page.clock.runFor(200);
      await press("End");
      assert.ok(await focused(reset));
      assert.ok(
        await menu.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const current = document.activeElement.getBoundingClientRect();
          return (
            rect.left >= 0 &&
            rect.right <= innerWidth &&
            rect.top >= 0 &&
            rect.bottom <= innerHeight &&
            node.scrollWidth <= node.clientWidth + 1 &&
            current.top >= rect.top &&
            current.bottom <= rect.bottom
          );
        }),
        "menu or focused reset clipped at " + width + "×" + height,
      );
      await press("Home");
      assert.ok(await focused(working));
      if (width === 190) await screen("order-narrow");
    }
    await page.keyboard.down("Escape");
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
    assert.ok(await focused(trigger(box)));
    assert.equal(await menu.count(), 0);
    await close();
    assert.equal(await box.count(), 0);
    console.log("PASS older host fallback, compact and resized menus, focus and held Escape");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
