"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

async function openInventory(page, source) {
  const now = Date.now();
  await page.clock.install({ time: new Date(now) });
  await page.clock.pauseAt(new Date(now + 5000));
  const slots = Array.from({ length: 8 }, (_, i) => "choice-chat-" + i);
  await page.goto("data:text/html,<!doctype html><body></body>");
  await page.evaluate(mockOrca, {
    saved: {
      seen: true,
      "grid.layout.v2.default": JSON.stringify({ version: 2, slots, splits: {} }),
    },
    backups: {},
  });
  await page.evaluate(() => {
    const sessions = Array.from({ length: 40 }, (_, i) => ({
      id: "choice-chat-" + i,
      title: "Chat " + i,
      agent: "codex",
      project: "Example",
      projectId: "demo",
      workspaceId: "w" + (i >> 1),
      workspace: "Branch " + (i >> 1),
      state: "done",
      updatedAt: i + 1,
      sidebarOrder: i % 2,
    }));
    const worktrees = sessions
      .filter((_, i) => !(i % 2))
      .map(({ project, projectId, workspace, workspaceId }, sidebarRank) => ({
        project,
        projectId,
        workspace,
        workspaceId,
        sidebarRank,
      }));
    const state = (window.choices = { sessions, lists: 0, trees: 0, hold: false });
    const request = orca.plugin.request;
    orca.plugin.request = async (method, input, options) => {
      if (method === "grid.list") {
        state.lists++;
        if (state.reject) throw { code: "not_permitted" };
        if (state.hold) await new Promise((resolve) => (state.release = resolve));
        return { sessions: structuredClone(sessions) };
      }
      if (method === "grid.worktrees") {
        state.trees++;
        return { worktrees };
      }
      return request(method, input, options);
    };
  });
  await page.evaluate(async (source) => {
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    try {
      await import(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }, source);
  await page.clock.runFor(1350);
  const counts = () => page.evaluate(() => [choices.lists, choices.trees, testGrid.reads.length]);
  const order = () =>
    page
      .locator(".picker-name")
      .allTextContents()
      .then((labels) => labels.slice(0, 4));
  assert.deepEqual(await counts(), [1, 1, 8]);
  await page.evaluate(() => {
    choices.sessions.slice(0, 4).forEach((s) => {
      s.sidebarOrder = 1 - s.sidebarOrder;
    });
    choices.hold = true;
    document.querySelector(".pane .choose").click();
  });
  await page.clock.runFor(10);
  assert.deepEqual(await counts(), [2, 1, 8]);
  assert.deepEqual(await order(), ["Chat 0", "Chat 1", "Chat 2", "Chat 3"]);
  const before = await page.evaluate(() => {
    const input = document.querySelector(".picker input");
    input.value = "chat";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    [...document.querySelectorAll(".picker .lineage-title")]
      .find((el) => el.title === "Branch 4")
      .click();
    input.setSelectionRange(1, 3);
    const list = document.querySelector(".picker-list");
    list.scrollTop = list.scrollHeight;
    return list.scrollTop;
  });
  assert(before > 0);
  await page.evaluate(() => {
    choices.hold = false;
    choices.release();
  });
  await page.clock.runFor(10);
  assert.deepEqual(await order(), ["Chat 1", "Chat 0", "Chat 3", "Chat 2"]);
  assert.deepEqual(await counts(), [2, 1, 8]);
  assert.deepEqual(
    await page.evaluate(() => {
      const input = document.querySelector(".picker input");
      const branch = [...document.querySelectorAll(".picker .lineage-title")].find(
        (el) => el.title === "Branch 4",
      );
      return [
        document.activeElement === input,
        input.value,
        input.selectionStart,
        input.selectionEnd,
        branch.ariaExpanded,
        document.querySelector(".picker-list").scrollTop,
      ];
    }),
    [true, "chat", 1, 3, "false", before],
  );
  await page.evaluate(() => {
    for (let i = 0; i < 10; i++) {
      document.querySelector(".picker-search .picker-close").click();
      document.querySelector(".pane .choose").click();
    }
    document.querySelector(".picker-search .picker-close").click();
    document.querySelector(".grid-toggle").click();
  });
  await page.clock.runFor(10);
  assert.deepEqual(await counts(), [2, 1, 8]);
  await page.clock.runFor(1100);
  await page.evaluate(() => {
    document.querySelector('.rail-head button[aria-label="세션 목록 접기"]').click();
    choices.hold = true;
    choices.sessions[0].title = "Renamed";
    document.querySelector(".grid-toggle").click();
    document.querySelector(".pane .choose").click();
    [...document.querySelectorAll(".picker .result")]
      .find((el) => el.querySelector(".picker-name").textContent === "Chat 17")
      .click();
  });
  await page.clock.runFor(50);
  assert.deepEqual(await counts(), [3, 1, 9]);
  await page.evaluate(() => {
    choices.hold = false;
    choices.release();
  });
  await page.clock.runFor(20);
  assert.equal(await page.locator(".picker").count(), 0);
  assert.match(await page.locator('[data-slot="0"] .choose').textContent(), /Chat 17/);
  assert.equal(await page.locator(".rail-session .clip").filter({ hasText: "Renamed" }).count(), 1);
  await page.clock.runFor(1100);
  const draft = page.locator('[data-slot="0"] .compose textarea').first();
  const send = page.locator('[data-slot="0"] .compose .send');
  await draft.fill("Keep my draft");
  assert.equal(await send.isEnabled(), true);
  await page.evaluate(() => {
    choices.reject = true;
    document.querySelector(".pane .choose").click();
  });
  await page.clock.runFor(10);
  assert.equal(await send.isEnabled(), false);
  assert.equal(await draft.inputValue(), "Keep my draft");
  await page.evaluate(() => {
    choices.reject = false;
    document.querySelector(".picker-search .picker-close").click();
    document.querySelector("body > .status button").click();
  });
  await page.clock.runFor(1700);
  assert.equal(await send.isEnabled(), true);
  assert.equal(await draft.inputValue(), "Keep my draft");
  assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
  console.log(
    "PASS fresh sessions on open, bounded requests, current selection, search, folds and scroll",
  );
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
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
      viewport: { width: 1060, height: 720 },
    });
    const errors = [];
    await context.route("**/*", (route) => {
      errors.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
    await page.evaluate(mockOrca, {
      saved: { seen: true, "grid.sessions.pinned.v1": JSON.stringify(["chat-pinned"]) },
      backups: {},
    });
    await page.evaluate(() => {
      const request = orca.plugin.request;
      const base = {
        project: "Orca",
        projectId: "projectA",
        workspace: "main",
        workspaceId: "worktreeA",
        state: "done",
        agent: "codex",
        updatedAt: 5000,
      };
      const sessions = [
        { ...base, id: "chat-recent", title: "최신 채팅" },
        { ...base, id: "chat-pinned", title: "고정한 문서", updatedAt: 1000 },
        {
          ...base,
          id: "chat-review",
          title: "코드 리뷰",
          agent: "claude",
          state: "waiting",
          workspace: "review",
          workspaceId: "worktreeB",
        },
        {
          ...base,
          id: "chat-other",
          title: "다른 작업",
          project: "Notes",
          projectId: "projectB",
          workspaceId: "worktreeC",
        },
      ];
      testGrid.inventory = { sessions, partial: true };
      testGrid.worktrees = [];
      orca.plugin.request = async (method, args) => {
        if (method === "grid.list") return structuredClone(testGrid.inventory);
        if (method === "grid.worktrees") return { worktrees: structuredClone(testGrid.worktrees) };
        return request(method, args);
      };
    });
    await page.evaluate(async (source) => {
      const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      try {
        await import(url);
      } finally {
        URL.revokeObjectURL(url);
      }
    }, bundle.outputFiles[0].text);

    const empty = page.locator('[data-slot="0"] .pick');
    const change = page.locator('[data-slot="0"] .choose');
    const box = page.locator(".picker");
    const input = box.getByRole("combobox");
    const item = (name) => box.getByRole("treeitem", { name });
    const project = item(/^Orca$/);
    const main = item(/^main$/).first();
    const review = item(/^review$/);
    const results = box.locator(".result");
    const expanded = (row) => row.getAttribute("aria-expanded");
    const active = () =>
      input.evaluate((el) =>
        document
          .getElementById(el.getAttribute("aria-activedescendant"))
          ?.getAttribute("aria-label"),
      );
    const focused = (target) => target.evaluate((el) => el === document.activeElement);

    await empty.click();
    assert.ok(await focused(input));
    assert.equal(await expanded(project), "true");
    assert.equal(await results.count(), 4);
    assert.match(await active(), /^고정한 문서.*고정/);
    assert.match(await box.textContent(), /일부 작업 공간/);
    await main.click();
    assert.equal(await expanded(main), "false");
    assert.equal(await results.count(), 2);
    await project.click();
    assert.equal(await expanded(project), "false");
    assert.equal(await results.count(), 1);

    await input.fill("ORCA main 문서 codex");
    assert.equal(await expanded(project), "true");
    assert.equal(await expanded(main), "true");
    assert.equal(await results.count(), 1);
    assert.match(await active(), /^고정한 문서/);
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await input.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
    assert.ok(await focused(input));
    await main.click();
    assert.equal(await expanded(main), "false");
    await input.fill("문서");
    assert.equal(await expanded(main), "true");
    await input.fill("검색 결과 없음");
    assert.equal(await results.count(), 0);
    assert.equal(await input.getAttribute("aria-activedescendant"), null);
    await input.press("Enter");
    assert.match(await box.textContent(), /검색 결과가 없습니다/);
    await input.fill("");
    assert.equal(await expanded(project), "false");
    await input.press("Escape");
    assert.ok(await focused(empty));
    assert.equal(await expanded(empty), "false");

    await empty.click();
    assert.equal(await expanded(project), "false");
    await project.click();
    assert.equal(await expanded(main), "false");
    await input.press("ArrowRight");
    assert.equal(await active(), "main");
    await input.press("ArrowRight");
    assert.equal(await expanded(main), "true");
    await input.press("ArrowRight");
    assert.match(await active(), /^고정한 문서/);
    await input.press("ArrowDown");
    assert.match(await active(), /^최신 채팅/);
    await input.press("ArrowLeft");
    assert.equal(await active(), "main");
    await input.press("ArrowLeft");
    assert.equal(await expanded(main), "false");
    await input.press("ArrowDown");
    assert.equal(await active(), "review");
    await input.press("Enter");
    assert.equal(await expanded(review), "false");
    await input.fill("리뷰 CLAUDE");
    assert.match(await active(), /^코드 리뷰.*입력 대기 중/);
    await input.press("Enter");
    await box.waitFor({ state: "detached" });
    assert.match(await change.innerText(), /코드 리뷰/);

    await change.click();
    assert.equal(await expanded(review), "false");
    assert.match(await review.innerText(), /현재/);
    await review.click();
    assert.match(await item(/^코드 리뷰/).innerText(), /현재/);
    await item(/^다른 작업/).click();
    assert.match(await change.innerText(), /다른 작업/);
    await change.click();
    assert.equal(await box.locator('[aria-level="1"]').first().innerText(), "Notes");
    await input.press("Escape");
    assert.ok(await focused(change));
    await page.locator('[data-slot="1"] .pick').click();
    assert.match(await item(/^다른 작업/).innerText(), /1번 칸/);
    await input.fill("Notes");
    await page.evaluate(() => {
      const snapshot = testGrid.inventory;
      const notes = snapshot.sessions.find((s) => s.id === "chat-other");
      snapshot.sessions.unshift({ ...notes, id: "chat-latest", title: "새 대화", updatedAt: 8000 });
      notes.state = "working";
      snapshot.partial = false;
      document.querySelector("body>.status button").click();
    });
    await item(/^새 대화/).waitFor();
    assert.equal(await input.inputValue(), "Notes");
    assert.ok(await focused(input));
    assert.match(await active(), /^다른 작업.*작업 중/);
    assert.equal(await box.locator(".picker-partial:visible").count(), 0);
    await input.fill("");
    assert.equal(await expanded(main), "false");
    await page.setViewportSize({ width: 228, height: 172 });
    await input.fill("main 채팅");
    await page.waitForFunction(() => {
      const node = document.querySelector(".picker");
      const r = node.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    });
    assert.ok(await box.getByRole("tree").evaluate((node) => node.scrollWidth <= node.clientWidth));
    await input.fill("");
    for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"]) {
      await input.press(key);
      const onscreen = await input.evaluate((field) => {
        const row = document.getElementById(field.getAttribute("aria-activedescendant"));
        const { x, y, width, height } = row.getBoundingClientRect();
        return row.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      assert.ok(onscreen, "the active row must stay visible in a short picker");
    }
    await input.press("Escape");

    await page.setViewportSize({ width: 1060, height: 720 });
    await page.evaluate(() => {
      const project = { project: "Example", projectId: "example" };
      const branch = (workspace, parentWorkspaceId, sortOrder) => ({
        ...project,
        workspace,
        workspaceId: workspace,
        parentWorkspaceId,
        sortOrder,
        sleeping: true,
        lastActivityAt: Date.now(),
      });
      testGrid.worktrees = [
        { ...branch("trunk", undefined, 0), main: true },
        branch("docs", "trunk", 1),
        { ...branch("mobile", "trunk", 2), collapsed: true },
        branch("ios", "mobile", 3),
        branch("<android>", "mobile", 4),
      ];
      for (const [workspace, title, id] of [
        ["trunk", "부모 채팅", "chat-parent"],
        ["ios", "검토할 대화", "chat-ios"],
        ["<android>", "두 번째 대화", "chat-android"],
      ])
        testGrid.inventory.sessions.push({
          ...project,
          workspace,
          workspaceId: workspace,
          id,
          agent: "codex",
          state: "done",
          title,
          updatedAt: Date.now(),
        });
      document.querySelector("body>.status button").click();
    });
    const second = page.locator('[data-slot="1"]');
    await second.locator(".pick").click();
    const trunk = item(/^trunk$/);
    const mobile = item(/^mobile$/);
    const ios = item(/^ios$/);
    const deepChat = item(/^검토할 대화/);
    await trunk.waitFor();
    const toggle = (heading) =>
      heading.locator("..").getByRole("button", { name: /^하위 워크스페이스/ });
    const rootToggle = toggle(trunk);
    const childToggle = toggle(mobile);
    assert.equal(await rootToggle.getAttribute("aria-label"), "하위 워크스페이스 2개 숨기기");
    assert.equal(await expanded(childToggle), "false");
    assert.equal(await deepChat.count(), 0);
    await input.fill("검토할 대화");
    assert.equal(await deepChat.count(), 1);
    await input.fill("");
    assert.equal(await expanded(childToggle), "false");
    await childToggle.click();
    assert.equal(await expanded(childToggle), "true");
    assert.equal(await item(/^<android>$/).count(), 1);
    assert.equal(await box.locator("android").count(), 0);
    assert.equal(await deepChat.getAttribute("aria-level"), "5");
    const offset = async (heading) =>
      heading
        .locator(".clip")
        .first()
        .evaluate((n) => n.getBoundingClientRect().left);
    assert.equal((await offset(ios)) - (await offset(mobile)), 25);
    assert.equal((await offset(mobile)) - (await offset(trunk)), 25);
    assert.equal((await rootToggle.boundingBox()).height, 16);
    assert.equal(await rootToggle.locator("svg").count(), 2);
    assert.equal(await item(/^docs$/).getAttribute("aria-disabled"), "true");
    await trunk.click();
    assert.equal(await item(/^부모 채팅/).count(), 0);
    assert.equal(await ios.count(), 1);
    await input.press("ArrowRight");
    await input.press("ArrowDown");
    assert.equal(await active(), "하위 워크스페이스 2개 숨기기");
    await input.press("ArrowRight");
    assert.equal(await active(), "mobile");
    await childToggle.click();
    assert.ok(await focused(input));
    assert.equal(await ios.count(), 0);
    await rootToggle.click();
    assert.equal(await rootToggle.getAttribute("aria-label"), "하위 워크스페이스 2개 표시");
    assert.equal(await item(/^부모 채팅/).count(), 1);
    assert.equal(await mobile.count(), 0);
    await input.fill("Example trunk mobile 검토");
    assert.equal(await expanded(childToggle), "true");
    assert.equal(await results.count(), 1);
    assert.match(await active(), /^검토할 대화/);
    await input.fill("");
    assert.equal(await expanded(rootToggle), "false");
    await rootToggle.click();
    assert.equal(await expanded(childToggle), "false");
    await childToggle.click();
    await input.fill("검토할");
    await page.evaluate(() => {
      testGrid.worktrees.find((w) => w.workspace === "ios").parentWorkspaceId = "trunk";
      document.querySelector("body>.status button").click();
    });
    await box.locator('.result[aria-level="4"]').waitFor();
    assert.equal(await mobile.count(), 0);
    assert.ok(await focused(input));
    assert.equal(await input.inputValue(), "검토할");
    assert.match(await active(), /^검토할 대화/);
    await input.press("Enter");
    assert.match(await second.locator(".choose").innerText(), /검토할 대화/);
    await second.locator(".choose").click();
    assert.match(await active(), /^검토할 대화/);
    await input.press("ArrowLeft");
    assert.equal(await active(), "ios");
    await input.press("ArrowLeft");
    await input.press("ArrowLeft");
    assert.equal(await active(), "trunk");
    await page.setViewportSize({ width: 210, height: 183 });
    await input.fill("두 번째");
    assert.equal(await results.count(), 1);
    assert.ok(await box.getByRole("tree").evaluate((n) => n.scrollWidth <= n.clientWidth));
    await input.press("Enter");
    assert.match(await second.locator(".choose").innerText(), /두 번째 대화/);
    await page.waitForFunction(() => testGrid.reads.includes("chat-android"));
    await page.setViewportSize({ width: 1300, height: 800 });
    const { createGrid } = await import("../worker/grid.mjs");
    const suite = ["Build plan", "Read logs", "Test failure"].map((title, i) => ({
      kind: "chat",
      agent: "codex",
      title,
      orcaSessionId: "example-order-" + i,
      hostId: "local",
      worktreeId: "p::/example",
      paneKey: "test-order-" + i,
      repo: "프로젝트 정렬",
      workspace: "Order cases",
      updatedAt: Date.now() - 600000 + i,
      state: "done",
    }));
    const stored = new Map();
    const storage = {
      get: async (key) => stored.get(key) ?? null,
      set: async (key, value) => stored.set(key, value),
    };
    const restartWorker = () =>
      createGrid(
        () => ({ runtimeId: "example", agents: suite }),
        undefined,
        undefined,
        undefined,
        undefined,
        storage,
      );
    let grid = restartWorker();
    async function refreshOrder() {
      const { sessions } = await grid.list({ fresh: true });
      await page.evaluate((sessions) => {
        const { workspaceId, projectId, workspace, project } = sessions[0];
        testGrid.worktrees = [{ workspaceId, projectId, workspace, project }];
        testGrid.inventory = { sessions };
        document.querySelector("body>.status button").click();
      }, sessions);
    }
    await refreshOrder();
    await page.locator(".grid-toggle").click();
    const sidebarRows = page.locator(".rail-session");
    await sidebarRows.filter({ hasText: "Build plan" }).waitFor();
    await change.click();
    await results.filter({ hasText: "Read logs" }).waitFor();
    assert.equal(await box.locator(".lineage-mark").first().getAttribute("data-mark"), "프");
    const order = ["Build plan", "Read logs", "Test failure"];
    async function assertVisibleOrder() {
      for (const rows of [sidebarRows, results])
        assert.deepEqual(
          (await rows.allTextContents()).map((text) => order.find((name) => text.includes(name))),
          order,
        );
    }
    await assertVisibleOrder();
    const retained = await page.evaluateHandle(() => ({
      selected: document.querySelector(".picker .result[aria-selected=true]"),
      another: document.querySelectorAll(".picker .result")[1],
      card: document.querySelector(".rail-list .lineage-card"),
    }));
    const touched = suite.shift();
    suite.push({ ...touched, updatedAt: Date.now(), state: "working" });
    await refreshOrder();
    await page.waitForFunction(
      () => document.querySelector(".rail-session [data-state=working]") !== null,
    );
    await assertVisibleOrder();
    assert.match(await active(), /^Build plan.*작업 중.*지금/);
    assert.ok(await focused(input));
    assert.ok(
      await retained.evaluate(
        ({ selected, another, card }) =>
          selected.isConnected &&
          another.isConnected &&
          card.isConnected &&
          selected.querySelector(".picker-age").textContent === "지금" &&
          selected.querySelector("[data-grid-picker]").title === "작업 중",
      ),
      "a reply must update the status and age without detaching the selected chat or its neighbors",
    );
    await retained.dispose();
    await input.fill("작업 중");
    assert.equal(await results.count(), 1);
    grid = restartWorker();
    suite.at(-1).state = "waiting";
    await refreshOrder();
    await page.waitForFunction(
      () => document.querySelector(".rail-session [data-state=waiting]") !== null,
    );
    assert.equal(await results.count(), 0);
    await input.fill("입력 대기");
    assert.equal(await results.count(), 1);
    assert.match(await active(), /^Build plan.*입력 대기 중/);
    await input.fill("");
    await assertVisibleOrder();
    assert.match(await active(), /^Build plan/);
    await input.press("ArrowDown");
    assert.match(await active(), /^Read logs/);
    await input.press("ArrowDown");
    assert.match(await active(), /^Test failure/);
    await input.press("Enter");
    await page.waitForFunction(() => testGrid.reads.includes("example-order-2"));
    console.log("PASS native picker, rail and keyboard order after a reply and worker replacement");
    await openInventory(page, bundle.outputFiles[0].text);
    assert.deepEqual(errors, []);
    console.log(
      "PASS empty and populated panes, nested workspaces, live reparenting, search, IME, keyboard, focus and narrow layout",
    );
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
