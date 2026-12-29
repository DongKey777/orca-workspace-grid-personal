"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");

async function liveTitles(page) {
  const updated = await page.evaluate(() => {
    const { sessions, rail, render } = testRail;
    const spaces = Array.from({ length: 24 }, (_, i) => ({
      workspace: "Space " + i,
      workspaceId: "space-" + i,
      project: "App " + (i % 8),
      projectId: "repo-" + (i % 8),
      sidebarRank: i,
    }));
    testRail.worktrees = spaces;
    sessions.splice(0, sessions.length);
    for (let i = 0; i < 192; i++)
      sessions.push({
        ...spaces[Math.floor(i / 8)],
        agent: "codex",
        title: "Draft " + i,
        id: "session-bulk-" + i,
        state: "idle",
        sidebarOrder: i % 8,
        updatedAt: 4,
      });
    render();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    const target = { mode: "change", current: sessions[0].id, places: new Map() };
    const picker = openPicker(
      sessions.slice(), target, () => {}, anchor, false, () => {}, spaces, initialSettings, () => {},
    );
    const list = document.querySelector(".picker-list");
    const input = document.querySelector(".picker-search input");
    const selected = () => document.getElementById(input.getAttribute("aria-activedescendant"));
    const first = selected();
    const headings = [...document.querySelectorAll(".lineage-title")];
    const railRow = document.querySelector(".rail-session");
    const rename = (title, state) => {
      sessions[0] = { ...sessions[0], title, state };
      render();
      picker.update(sessions.slice(), false, spaces, initialSettings);
    };
    list.scrollTop = 200;
    const top = list.scrollTop;
    for (let i = 0; i < 8; i++) rename("Renamed " + i, i % 2 ? "working" : "idle");
    const result = {
      headings: headings.filter((n) => n.isConnected).length,
      focused: document.activeElement === input && selected() === first,
      scrolled: top > 0 && list.scrollTop === top,
      current: selected().querySelector(".picker-name").textContent,
      updated: railRow.title.includes("Renamed 7") && railRow.title.endsWith("작업 중"),
    };
    for (const field of [rail.search, input]) {
      field.value = "Renamed";
      field.dispatchEvent(new Event("input"));
    }
    const counts = () => document.querySelectorAll(".rail-session,.picker .result").length;
    result.inFilter = counts();
    rename("Other", "done");
    result.outOfFilter = counts();
    picker.dismiss();
    return result;
  });
  assert.deepEqual(updated, {
    headings: 48, focused: true, scrolled: true, current: "Renamed 7", updated: true,
    inFilter: 2, outOfFilter: 0,
  });
}

async function run() {
  const bundle = await build({
    stdin: {
      contents:
        'import {createRail, railCss} from "./rail"; import {style} from "./view";' +
        'import {picker, pickerCss} from "./picker"; import {initialSettings} from "./session-preference";' +
        'Object.assign(window, {createRail, openPicker: picker, initialSettings}); style(railCss + pickerCss);',
      resolveDir: join(__dirname, "../editor"),
    },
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
    const errors = [];
    await context.route("**/*", (route) => {
      errors.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(3500);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent('<body style="height:230px"></body>');
    await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => window.createRail);
    await page.evaluate(async () => {
      const picks = [],
        newTabs = [],
        actions = [],
        sending = new Set();
      let pins = "",
        closed = 0,
        taken = false;
      window.orca = {
        storage: {
          get: async () => pins,
          set: async (_, value) => {
            pins = value;
          },
        },
        plugin: {
          request: async (_, request) => {
            actions.push(request);
            return {};
          },
        },
      };
      const rail = createRail(
        (s, newTab) => {
          picks.push(s);
          newTabs.push(newTab);
        },
        () => closed++,
        async () => {},
        (id) => sessions.find((s) => s.id === id),
        { available: () => taken, restore: () => actions.push("restore") },
      );
      document.body.append(rail.node);
      const sessions = Array.from({ length: 12 }, (_, i) => ({
        id: "session-" + i,
        title: "Chat " + i,
        state: "idle",
        agent: "codex",
        project: "Grid",
        workspace: i < 6 ? "Alpha" : "Beta",
        projectId: "grid",
        workspaceId: i < 6 ? "a" : "b",
        updatedAt: 1,
      }));
      const slots = [sessions[0].id, sessions[1].id];
      const update = (active = 0, enabled = true, partial = false) =>
        rail.update(
          sessions.slice(),
          { version: 1, slots, splits: {}, groups: testRail?.groups },
          active,
          enabled,
          partial,
          sending,
        );
      window.testRail = undefined;
      update();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const rows = () => Array.from(document.querySelectorAll(".rail-session"));
      const initial = rows();
      const list = document.querySelector(".rail-list");
      const more = (i) => initial[i].parentElement.querySelector(".rail-more");
      const observer = new MutationObserver(() => {});
      const changes = (fn) => {
        observer.observe(rail.node, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: true,
        });
        fn();
        const records = observer.takeRecords();
        observer.disconnect();
        return records;
      };
      window.testRail = {
        rail,
        sessions,
        slots,
        update,
        picks,
        newTabs,
        sending,
        actions,
        initial,
        rows,
        list,
        more,
        changes,
        closed: () => closed,
        take: () => (taken = true),
      };
    });
    const unchanged = await page.evaluate(() => {
      const { sessions, update, changes } = testRail;
      return changes(() => {
        sessions[0] = { ...sessions[0], updatedAt: 2 };
        update();
      }).map((change) => change.attributeName ?? change.type);
    });
    assert.deepEqual(
      unchanged,
      [],
      "A new inventory with identical presentation must leave the DOM untouched",
    );
    await page.evaluate(() => {
      const { rail, update, picks, sending, slots, initial, more, changes } = testRail;
      function check(ok, reason) {
        if (!ok) throw Error(reason);
      }
      initial[0].click();
      check(picks[0].updatedAt === 2, "click used a stale session");
      const mutations = changes(() => update(1));
      check(
        mutations.every(
          (m) => !initial.slice(2).some((row) => row.parentElement.contains(m.target)),
        ),
        "unrelated row mutated on focus",
      );
      check(
        initial[1].ariaCurrent === "true" &&
          initial[1].querySelector(".rail-mark").textContent === "현재",
        "current marker",
      );
      check(
        initial[0].ariaCurrent === "false" &&
          initial[0].querySelector(".rail-mark").textContent === "1번 칸",
        "previous marker",
      );
      sending.add(slots[1]);
      update(1);
      check(
        !initial[0].disabled && !initial[2].disabled && more(1).disabled && !more(2).disabled,
        "sending restrictions",
      );
      sending.clear();
      update(1);
      sending.add("session-8");
      update(1);
      check(more(8).disabled && !initial[8].disabled, "background sending menu");
      sending.clear();
      update(1);
      check(!more(8).disabled, "finished send with reused set");
      update(1, false);
      check(
        initial.every((row, i) => row.disabled && more(i).disabled),
        "read-only controls",
      );
      update(0, true, true);
      check(
        !initial[2].disabled && !more(1).disabled && !document.querySelector(".rail-notice").hidden,
        "writable and partial",
      );
      const reopen = document.querySelector(".rail-reopen");
      check(reopen.hidden, "nothing to bring back yet");
      testRail.groups = [["session-3", slots[1], "session-4"]];
      update();
      check(
        initial[3].querySelector(".rail-mark").textContent === "2번 칸 탭" &&
          initial[1].querySelector(".rail-mark").textContent === "2번 칸" &&
          initial[3].ariaCurrent === "false",
        "tabs behind the shown one",
      );
      sending.add(slots[0]);
      update();
      check(!initial[3].disabled && !initial[5].disabled, "a tab opens while another chat sends");
      initial[5].dispatchEvent(new MouseEvent("click", { metaKey: true }));
      check(testRail.newTabs.at(-1) && picks.at(-1).id === "session-5", "new tab during send");
      sending.clear();
      slots.pop();
      testRail.take();
      update();
      check(
        [1, 3, 4].every((i) => initial[i].querySelector(".rail-mark").hidden),
        "removed slot marks",
      );
      check(!reopen.hidden && document.querySelector(".rail-notice").hidden, "partial reset");
    });
    await page.getByRole("button", { name: "방금 뺀 것 되돌리기" }).click();
    assert.deepEqual(await page.evaluate(() => testRail.actions.splice(0)), ["restore"]);
    await page.evaluate(() => testRail.newTabs.splice(0));
    const row = (i) => page.locator(".rail-row").nth(i);
    assert.ok(await row(0).locator(".rail-add").isHidden(), "an open chat needs no new tab");
    await row(2).locator(".rail-session").click();
    await row(2)
      .locator(".rail-session")
      .click({ modifiers: ["Meta"] });
    await row(2).hover();
    await page.getByRole("button", { name: "Chat 2 새 탭으로 열기" }).click();
    assert.deepEqual(
      await page.evaluate(() => [testRail.picks.slice(-3).map((s) => s.id), testRail.newTabs]),
      [Array(3).fill("session-2"), [false, true, true]],
    );
    const search = page.getByRole("textbox");
    await search.fill("beta 8");
    assert.equal(await page.locator(".rail-session").count(), 1);
    await search.press("Enter");
    assert.equal(await page.evaluate(() => testRail.picks.at(-1).id), "session-8");
    await search.fill("no-match");
    assert.equal(await page.locator(".picker-empty").innerText(), "검색 결과가 없습니다.");
    await search.press("Escape");
    assert.ok(
      await page.evaluate(
        () =>
          testRail.rows().every((el, i) => el === testRail.initial[i]) &&
          testRail.rows().length === 12,
      ),
    );
    await search.press("ArrowDown");
    assert.ok(await page.evaluate(() => document.activeElement === testRail.initial[0]));
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => testRail.closed()), 1);
    await page.evaluate(() => {
      const { sessions, rows, update, initial, list, more, changes } = testRail;
      const events = changes(() => {
        sessions[3] = { ...sessions[3], state: "failed" };
        update();
      });
      if (
        !events.every((m) => initial[3].contains(m.target)) ||
        !initial[3].title.endsWith("실패") ||
        initial[3].querySelector(".dot").dataset.state !== "failed"
      )
        throw Error("state-only refresh left a stale indicator or changed a different row");
      list.scrollTop = 46;
      const top = list.scrollTop;
      initial[3].focus({ preventScroll: true });
      sessions[3] = {
        ...sessions[3],
        title: "New title",
        agent: "claude",
        state: "working",
        disambiguator: "local",
      };
      update();
      if (
        !top ||
        list.scrollTop !== top ||
        rows()[3] !== initial[3] ||
        document.activeElement !== initial[3]
      )
        throw Error("lost row, focus or scroll");
      if (
        initial[3].title !== "New title · Grid · Alpha · local · claude · 작업 중" ||
        initial[3].querySelector(".dot").ariaLabel !== "작업 중" ||
        more(3).ariaLabel !== "New title 세션 메뉴"
      )
        throw Error("stale title, state or menu");
    });
    const changed = page.getByRole("button", { name: "New title 세션 메뉴" });
    await page.locator(".rail-session").nth(3).click({ button: "right" });
    const dialog = page.getByRole("dialog");
    await dialog.getByText("새 채팅 · claude").waitFor();
    await page.evaluate(() => {
      const { sessions, update } = testRail;
      sessions[3] = { ...sessions[3], title: "Revised" };
      update();
    });
    await dialog.getByText("원본 채팅 열기").click();
    assert.deepEqual(
      await page.evaluate(() => testRail.actions),
      [],
      "old dialog accepted a stale action",
    );
    assert.equal(await changed.count(), 0);
    // The host can reuse the same visible id, workspace and title for another chat.
    await page.evaluate(() => {
      const { sessions, update } = testRail;
      sessions[3] = { ...sessions[3], ownerToken: "former" };
      update();
    });
    const menuButton = page.getByRole("button", { name: "Revised 세션 메뉴" });
    await menuButton.click();
    await page.evaluate(() => {
      const { sessions, update } = testRail;
      sessions[3] = { ...sessions[3], ownerToken: "replacement" };
      update();
    });
    await dialog.getByText("새 채팅 · claude").click();
    assert.deepEqual(await page.evaluate(() => testRail.actions), [], "stale owner");
    await menuButton.click();
    await dialog.getByText("원본 채팅 열기").click();
    assert.deepEqual(
      await page.evaluate(() => testRail.actions.splice(0)),
      [{ action: "info", id: "session-3", ownerToken: "replacement" }],
    );
    await menuButton.click();
    await page.evaluate(() => {
      const store = orca.storage;
      const get = store.get;
      store.get = (key) => new Promise((resolve) => {
        testRail.releasePins = () => {
          store.get = get;
          resolve(get(key));
        };
      });
    });
    await dialog.getByText("Grid에 고정").click();
    await page.waitForFunction(() => !!testRail.releasePins);
    await page.evaluate(() => {
      const { sessions, update, releasePins } = testRail;
      sessions[3] = { ...sessions[3], ownerToken: "later" };
      update();
      releasePins();
    });
    assert.equal(
      await page.evaluate(() => orca.storage.get("grid.sessions.pinned.v1")),
      "",
      "a pin outlived its owner",
    );
    await menuButton.click();
    const external = JSON.stringify(["session-3", "elsewhere"]);
    await page.evaluate((value) => orca.storage.set("grid.sessions.pinned.v1", value), external);
    await dialog.getByText("Grid에 고정").click();
    assert.equal(
      await page.evaluate(() => orca.storage.get("grid.sessions.pinned.v1")),
      external,
      "a concurrent pin reversed the requested action",
    );
    await page.locator(".rail-pin").waitFor();
    assert.ok(
      await page.evaluate(
        () =>
          testRail.rows()[0] === testRail.initial[3] && document.activeElement === testRail.more(3),
      ),
    );
    await page.evaluate(() => {
      const { rail, sessions, update, rows, initial } = testRail;
      const item = sessions[3];
      sessions[3] = { ...item, workspace: "Gamma", workspaceId: "g" };
      update();
      if (rows()[0] !== initial[3] || !rows()[0].closest(".rail-group").ariaLabel.includes("Gamma"))
        throw Error("workspace move");
      initial[3].focus();
      sessions.splice(3, 1);
      update();
      if (initial[3].isConnected || document.activeElement !== rail.search)
        throw Error("removed focus");
      sessions.push(item);
      update();
      if (rows().includes(initial[3])) throw Error("removed row retained");
      rail.node.hidden = true;
      sessions.splice(0);
      update();
      rail.node.hidden = false;
      update();
      if (rows().length || !rail.node.textContent.includes("열린 채팅이 없습니다."))
        throw Error("stale hidden inventory");
    });
    await page.setViewportSize({ width: 660, height: 720 });
    await page.evaluate(() => {
      document.body.style.height = "100vh";
      const { rail, sessions, slots, sending } = testRail;
      const branch = (workspace, parentWorkspaceId, sortOrder) => ({
        workspace,
        workspaceId: workspace,
        projectId: "grid",
        project: "Grid",
        parentWorkspaceId,
        sortOrder,
        lastActivityAt: Date.now(),
      });
      testRail.worktrees = [
        { ...branch("main", undefined, 0), main: true },
        branch("empty", "main", 1),
        { ...branch("tools", "main", 2), projectId: "library", project: "Library" },
        branch("build", "tools", 3),
      ];
      for (const workspace of ["main", "build"])
        sessions.push({
          ...branch(workspace),
          id: "session-" + workspace,
          agent: "claude",
          state: "done",
          updatedAt: 4,
          title: workspace === "main" ? "부모 세션" : "하위 채팅",
        });
      slots[0] = "session-build";
      testRail.render = () =>
        rail.update(
          sessions.slice(),
          { version: 1, slots, splits: {} },
          0,
          true,
          false,
          sending,
          testRail.worktrees,
        );
      testRail.render();
    });
    const childToggle = page.getByRole("button", { name: /^하위 워크스페이스 1개/ });
    const rootToggle = page.getByRole("button", { name: /^하위 워크스페이스 2개/ });
    const nested = page.locator(".rail-session").filter({ hasText: "하위 채팅" });
    const railRows = page.locator(".rail-session");
    assert.equal(await rootToggle.count(), 1);
    assert.equal(await childToggle.count(), 1);
    assert.equal(
      await page.getByRole("button", { name: "tools · Library", exact: true }).count(),
      1,
    );
    assert.equal(await page.getByRole("button", { name: "build · Grid", exact: true }).count(), 1);
    assert.equal(await railRows.count(), 2);
    assert.equal(await nested.getAttribute("aria-current"), "true");
    await page.evaluate(() => {
      const { sessions, render } = testRail;
      const old = document.querySelector(".lineage-title");
      old.focus();
      sessions[1] = { ...sessions[1], state: "working", updatedAt: Date.now() };
      sessions.reverse();
      testRail.worktrees = testRail.worktrees.map((w) =>
        w.workspace === "main" ? { ...w, lastActivityAt: Date.now() - 420000 } : w,
      );
      render();
      if (document.activeElement !== old || old.querySelector(".lineage-age").textContent !== "7분")
        throw Error("an activity update displaced the focused worktree or left its age stale");
      if (!document.querySelector('.rail-session[aria-current=true] [data-state="working"]'))
        throw Error("resorted activity left a stale nested chat state");
    });
    const guides = await page.locator("[data-worktree-lineage-guide]").evaluateAll((guides) =>
      guides.map((el) => {
        const { width, height } = el.getBoundingClientRect();
        return [width, height, getComputedStyle(el).borderBottomLeftRadius];
      }),
    );
    assert.ok(
      guides.some(([w, h]) => w === 12 && h === 1),
      "missing T junction",
    );
    assert.ok(
      guides.some(([w, h, r]) => w === 13 && h === 21 && r === "6px"),
      "missing last-child elbow",
    );
    assert.ok(await page.locator(".rail-list").evaluate((n) => n.scrollWidth <= n.clientWidth));
    await childToggle.focus();
    await childToggle.press("Space");
    assert.ok(await childToggle.evaluate((n) => n === document.activeElement));
    assert.equal(await childToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await nested.count(), 0);
    await rootToggle.click();
    assert.equal(await railRows.count(), 1);
    assert.match(await railRows.innerText(), /부모 세션/);
    await search.fill("main tools LIBRARY CLAUDE 하위");
    assert.equal(await nested.count(), 1);
    assert.equal(await railRows.count(), 1);
    await search.press("Enter");
    assert.equal(await page.evaluate(() => testRail.picks.at(-1).id), "session-build");
    await search.press("Escape");
    assert.equal(await rootToggle.getAttribute("aria-expanded"), "false");
    await rootToggle.press("Enter");
    assert.equal(await childToggle.getAttribute("aria-expanded"), "false");
    await childToggle.click();
    await nested.focus();
    await page.evaluate(() => {
      testRail.worktrees = testRail.worktrees.map((w) =>
        w.workspace === "build" ? { ...w, parentWorkspaceId: "main" } : w,
      );
      testRail.render();
    });
    assert.equal(await childToggle.count(), 0);
    assert.equal(await page.getByRole("button", { name: "build", exact: true }).count(), 1);
    assert.equal(await page.getByRole("button", { name: /^하위 워크스페이스 3개/ }).count(), 1);
    assert.ok(await nested.evaluate((n) => n === document.activeElement));
    await page.getByRole("button", { name: "하위 채팅 세션 메뉴" }).click();
    await dialog.getByText("Grid에 고정").click();
    await nested.locator(".rail-pin").waitFor();
    await nested.click();
    assert.equal(await page.evaluate(() => testRail.picks.at(-1).id), "session-build");
    await page.evaluate(() => {
      const { worktrees, render } = testRail;
      const root = worktrees[0];
      let parent = root.workspaceId;
      for (let i = 0; i < 48; i++) {
        const name = "level-" + i;
        worktrees.push({
          ...root,
          workspace: name,
          workspaceId: name,
          main: false,
          parentWorkspaceId: parent,
        });
        worktrees.push({
          ...root,
          workspace: "side",
          workspaceId: "side-" + i,
          main: false,
          parentWorkspaceId: parent,
        });
        parent = name;
      }
      testRail.worktrees = worktrees.map((w) =>
        w.workspace === "build" ? { ...w, parentWorkspaceId: parent } : w,
      );
      render();
    });
    assert.ok(await page.locator(".rail-list").evaluate((n) => n.scrollWidth <= n.clientWidth));
    await search.fill("level-47 하위");
    assert.equal(await railRows.count(), 1);
    await search.press("ArrowDown");
    assert.ok(
      await nested.evaluate(
        (n) => n === document.activeElement && n.querySelector(".clip").clientWidth > 20,
      ),
    );
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      testRail.worktrees = [];
      testRail.render();
    });
    assert.equal(await page.getByRole("button", { name: /^하위 워크스페이스/ }).count(), 0);
    assert.equal(await railRows.count(), 2);
    assert.equal(await nested.getAttribute("aria-current"), "true");
    await liveTitles(page);
    assert.deepEqual(errors, []);
    console.log(
      "PASS rail updates, row reuse, navigation, pinning, menus, cross-project search, deep lineage and fallback",
    );
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
