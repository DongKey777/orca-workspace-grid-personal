"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");

async function run() {
  const bundle = await build({
    stdin: {
      contents:
        'import {createRail, railCss} from "./rail"; window.createRail = createRail; document.querySelector("style").append(railCss);',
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
    await page.setContent("<style>body{height:230px} [hidden]{display:none!important}</style>");
    await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => window.createRail);
    await page.evaluate(async () => {
      const picks = [],
        actions = [],
        sending = new Set();
      let pins = "",
        closed = 0;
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
        (s) => picks.push(s),
        () => closed++,
        async () => {},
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
        rail.update(sessions.slice(), slots, active, enabled, partial, sending);
      update();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const rows = () => Array.from(document.querySelectorAll(".rail-session"));
      const initial = rows();
      const list = document.querySelector(".rail-list");
      const more = (i) => initial[i].nextElementSibling;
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
        sending,
        actions,
        initial,
        rows,
        list,
        more,
        changes,
        closed: () => closed,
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
        !initial[0].disabled && initial[2].disabled && more(1).disabled && !more(2).disabled,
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
      rail.remember(slots.pop());
      update();
      check(initial[1].querySelector(".rail-mark").hidden, "removed slot mark");
      check(
        rail.reopen() &&
          picks.at(-1).id === "session-1" &&
          document.querySelector(".rail-notice").hidden,
        "reopen and partial reset",
      );
    });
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
    await page.getByRole("button", { name: "Revised 세션 메뉴" }).click();
    await dialog.getByText("Grid에 고정").click();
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
    assert.deepEqual(errors, []);
    console.log(
      "PASS rail updates, row reuse, navigation, disabled controls, pinning and stale menu actions",
    );
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
