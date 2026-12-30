"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

function statusFixture(id) {
  const request = orca.plugin.request;
  const sessions = [
    { id: "example-chat-0", title: "코드 검토", state: "done" },
    { id, title: "세션 컨텍스트와 마지막 질문 확인", state: "working", ownerToken: "owner" },
  ].map((s) => ({ ...s, updatedAt: 1, workspace: "main", project: "Grid", agent: "codex" }));
  const state = (window.feed = {
    sessions,
    version: 1,
    revision: "r1",
    state: "working",
    text: "확인하고 있어요.",
    scope: id,
    reads: 0,
    change(fields) {
      Object.assign(state, fields);
      state.version++;
      testGrid.changed({ ids: [id] });
    },
    progress(text, fields = {}) {
      const from = state.revision;
      const to = (state.revision = "r" + ++state.version);
      state.activity = text;
      const patch = {
        id, role: "activity", from, to, text, scope: state.scope,
        ownerToken: "owner", activeTurn: "turn", ...fields,
      };
      testGrid.changed({ ids: [id], appends: [patch] });
    },
    append(text) {
      const from = state.revision;
      const to = (state.revision = "r" + ++state.version);
      const offset = state.text.length;
      state.text += text;
      testGrid.changed({
        ids: [id],
        appends: [{ id, from, to, offset, itemId: "reply", role: "assistant", text }],
      });
    },
  });
  orca.plugin.request = async (method, input, options) => {
    if (method === "grid.list") return { sessions: structuredClone(sessions) };
    if (method === "grid.visible") state.activities = input.activities;
    if (method !== "grid.read" || input.id !== id) return request(method, input, options);
    state.reads++;
    state.condition = input.ifVersion;
    const result = {
      id,
      state: state.state,
      version: String(state.version),
      scope: state.scope,
      ownerToken: "owner",
      activeTurn: state.state === "working" ? "turn" : undefined,
      activity: state.activity,
      queue: { key: "queue", cards: [] },
      live: true,
      liveRevision: state.revision,
      openingToken: state.openingToken,
      truncated: false,
      entries: state.empty
        ? []
        : [
            {
              kind: "message",
              role: "user",
              itemId: "question",
              text: "마지막 질문을 확인해 주세요.",
            },
            { kind: "message", role: "assistant", itemId: "reply", text: state.text },
          ],
    };
    if (state.hold) {
      state.hold = false;
      await new Promise((resolve) => {
        state.release = resolve;
      });
    }
    return result;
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
    const page = await browser.newPage({
      viewport: { width: 1090, height: 590 },
      offline: true,
      serviceWorkers: "block",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(4500);
    const now = Date.now();
    await page.clock.install({ time: new Date(now) });
    await page.clock.pauseAt(new Date(now + 1000));
    const id = "example-chat-1";
    const slots = ["example-chat-0", id];
    const current = page.locator('[data-slot="1"]');
    const other = page.locator('[data-slot="0"] .compose textarea');
    const input = current.locator(".compose textarea");
    const stream = current.locator(".transcript");
    const header = current.locator(".choose");
    const marker = current.locator(".transcript .unread");
    const latest = current.locator(".latest");
    const update = async (fields) => {
      await page.evaluate((fields) => feed.change(fields), fields);
      await page.clock.runFor(200);
    };
    const show = async (name) => {
      if (process.env.GRID_INDICATOR_SCREENS)
        await current.locator(".pane-head").screenshot({
          path: join(process.env.GRID_INDICATOR_SCREENS, name + ".png"),
          animations: "allow",
        });
    };
    const check = async (state, title) => {
      const result = await header.evaluate((button) => {
        const dot = button.querySelector(".dot");
        const css = getComputedStyle(dot);
        return {
          count: button.querySelectorAll(".dot").length,
          first: button.firstElementChild === dot,
          after: getComputedStyle(button, "::after").content,
          state: dot.dataset.state,
          title: dot.title,
          description: button.ariaDescription,
          animation: css.animationName,
          color: css.backgroundColor,
        };
      });
      assert.equal(result.count, 1);
      assert.equal(result.first, true);
      assert.equal(result.after, "none", "the title must not draw a second dot on its right");
      assert.equal(result.state, state);
      assert.equal(result.title, title);
      assert.equal(result.description, title);
      assert.equal(result.animation, state === "working" ? "pulse" : "none");
      return result.color;
    };
    async function mount() {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      await page.evaluate(mockOrca, {
        saved: {
          seen: true,
          "grid.layout.v2.default": JSON.stringify({ version: 2, slots, splits: {} }),
        },
        backups: {},
      });
      await page.evaluate(statusFixture, id);
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await page.clock.runFor(1100);
      await input.waitFor();
      await other.click();
    }
    await mount();
    await update({ text: "확인하고 있어요. 답변을 쓰고 있어요." });
    assert.equal(await marker.count(), 1);
    const green = await check("working", "작업 중");
    await show("working");
    await stream.evaluate((node) => node.dispatchEvent(new Event("scroll")));
    assert.ok(await latest.isHidden(), "an auto-following pane is already at the latest message");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await header.locator(".dot").evaluate((dot) => getComputedStyle(dot).animationName),
      "none",
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await update({ state: "done" });
    const blue = await check("finished", "미확인 완료");
    assert.equal(blue, "rgb(38, 110, 187)");
    await show("unread");
    await input.click();
    const gray = await check("done", "완료");
    assert.equal(await marker.count(), 0);
    await show("read");
    await update({ state: "working", text: "바로 확인하는 새 답변" });
    await check("working", "작업 중");
    await update({ state: "done", text: "바로 확인하는 새 답변입니다." });
    await check("done", "완료");
    console.log("PASS one left dot, working to unread to read, no blue when following live");

    await other.click();
    await update({
      state: "waiting",
      text: "바로 확인하는 새 답변입니다. 계속하려면 확인해 주세요.",
    });
    assert.equal(await marker.count(), 1);
    const amber = await check("waiting", "응답 대기");
    await show("waiting");
    await update({ state: "blocked" });
    assert.equal(await check("blocked", "확인 필요"), amber);
    await update({ state: "failed" });
    const red = await check("failed", "실패");
    await show("failed");
    assert.equal(new Set([green, blue, gray, amber, red]).size, 5);
    await update({ state: "working" });
    await check("working", "작업 중");
    await update({ state: "idle" });
    await check("finished", "미확인 완료");
    await page.evaluate(() => {
      const root = document.documentElement;
      root.classList.add("dark");
      root.style.setProperty("--orca-background", "#222");
      root.style.setProperty("--orca-foreground", "#eee");
      root.style.setProperty("--orca-muted-foreground", "#bbb");
    });
    assert.equal(await check("finished", "미확인 완료"), "rgb(131, 191, 255)");
    await show("unread-dark");
    await input.click();
    await check("idle", "대기");
    console.log("PASS five distinct colors, attention and failure take precedence over unread");

    await mount();
    await update({ scope: "empty", empty: true });
    await update({ empty: false, state: "done", text: "첫 답변입니다." });
    assert.equal(await marker.count(), 1);
    await check("finished", "미확인 완료");
    for (const [state, label] of [
      ["waiting", "응답 대기"],
      ["blocked", "확인 필요"],
      ["failed", "실패"],
    ]) {
      await page.evaluate((state) => {
        feed.sessions[1].state = state;
        feed.sessions[1].updatedAt++;
      }, state);
      await page.clock.runFor(8200);
      await check(state, label);
    }
    console.log("PASS first reply in an empty chat and list alerts ahead of the history fallback");

    await mount();
    const progress = stream.locator('.working[role="status"] .clip');
    const reads = () => page.evaluate(() => feed.reads);
    for (const mode of ["covered", "changed", "unknown"]) {
      const before = await reads();
      await update({ openingToken: "same", hold: true });
      await page.evaluate(({ id, mode }) => {
        testGrid.changed({ ids: [id], openings: [{ id, token: mode === "unknown" ? "other" : "same" }] });
        if (mode === "changed") feed.change({ text: "보류 중 새 본문" });
        feed.release();
      }, { id, mode });
      await page.clock.runFor(200);
      assert.equal(await reads(), before + (mode === "covered" ? 1 : 2), mode);
      if (mode === "changed") assert.match(await stream.textContent(), /보류 중 새 본문/);
    }
    console.log("PASS late opening notices skip only the read covered by the same response");
    await mount();
    const initial = await reads();
    const label = await progress.elementHandle();
    await input.click();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "한", selectionStart: 1, selectionEnd: 1 });
    await page.evaluate(() => feed.progress("  새 답변을 쓰고 있어요  "));
    await page.clock.runFor(40);
    assert.equal(await reads(), initial, "a verified status should not read the transcript");
    assert.ok(await page.evaluate(() => feed.activities));
    assert.equal(await label.evaluate((node) => node.isConnected), true);
    assert.equal(await progress.textContent(), "새 답변을 쓰고 있어요");
    assert.equal(await input.evaluate((node) => document.activeElement === node), true);
    await cdp.send("Input.insertText", { text: "한" });
    assert.equal(await input.inputValue(), "한");
    await cdp.detach();
    await update({ activity: undefined });
    assert.equal(await progress.textContent(), "작업 중…", "the progress cache must follow its label");
    assert.equal(await page.evaluate(() => feed.condition), undefined);
    await other.click();
    await page.evaluate(() => feed.progress("조사 중"));
    assert.equal(await marker.count(), 0);
    await page.evaluate(() => feed.append(" 이어진 본문"));
    await page.clock.runFor(40);
    assert.match(await stream.textContent(), /이어진 본문/);
    assert.equal(await reads(), initial + 1, "an append can use the new status revision");
    assert.equal(await marker.count(), 1);
    console.log("PASS status updates preserve composition, revision continuity and the progress cache");

    await mount();
    for (const fields of [
      { ownerToken: "another" }, { scope: "another" }, { activeTurn: "another" },
      { from: "missed" }, { to: "" }, { text: "x".repeat(257) }, { text: " " },
    ]) {
      const count = await reads();
      await page.evaluate((fields) => feed.progress("다시 확인한 상태", {
        text: "확인 안 된 문구", ...fields,
      }), fields);
      await page.clock.runFor(40);
      assert.equal(await reads(), count + 1);
      assert.equal(await progress.textContent(), "다시 확인한 상태");
    }
    await update({ activity: "이전 상태", hold: true });
    await page.evaluate(() => {
      feed.progress("읽는 동안 바뀐 상태");
      feed.release();
    });
    await page.clock.runFor(200);
    assert.equal(await progress.textContent(), "읽는 동안 바뀐 상태");
    console.log("PASS stale, malformed and in-flight status changes recover from the current page");

    await mount();
    const before = await page.evaluate(() => feed.reads);
    await page.evaluate(() => {
      feed.append(" 계속");
      feed.append(" 작성");
    });
    assert.equal(await marker.count(), 1);
    assert.equal(await page.evaluate(() => feed.reads), before);
    await check("working", "작업 중");
    await update({ state: "done" });
    await check("finished", "미확인 완료");
    await input.click();
    await check("done", "완료");
    await other.click();
    await update({ state: "working", hold: true });
    await page.evaluate(() => {
      feed.append(" 실시간");
      feed.release();
    });
    await page.clock.runFor(200);
    await check("working", "작업 중");
    assert.equal(await marker.count(), 1);
    assert.match(await stream.textContent(), /실시간/);
    await update({ state: "done" });
    await check("finished", "미확인 완료");
    await update({ scope: "another-chat" });
    assert.equal(await marker.count(), 0);
    await check("done", "완료");
    console.log("PASS streamed and queued appends, no extra reads, no stale blue on scope change");

    await mount();
    await input.click();
    await update({ text: "이전 답변입니다.\n\n".repeat(70) });
    // Scrolling up only counts once the pane has followed the long answer to its end.
    await page.waitForFunction(
      (node) => node.scrollTop > 0 && node.scrollHeight - node.clientHeight - node.scrollTop <= 4,
      await stream.elementHandle(),
    );
    await stream.evaluate((node) => {
      node.scrollTop = Math.round(node.scrollHeight / 3);
      node.dispatchEvent(new Event("scroll"));
    });
    const top = await stream.evaluate((node) => node.scrollTop);
    assert.ok(top > 0);
    const prior = await reads();
    await page.evaluate(() => feed.progress("계속 작성 중"));
    await page.clock.runFor(40);
    assert.equal(await stream.evaluate((node) => node.scrollTop), top);
    assert.equal(await reads(), prior);
    await page.evaluate(() => feed.append("새 내용"));
    assert.equal(await stream.evaluate((node) => node.scrollTop), top);
    await update({ state: "done" });
    await check("finished", "미확인 완료");
    assert.ok(await latest.isVisible());
    assert.equal(await latest.innerText(), "새 메시지");
    await latest.click();
    await check("done", "완료");
    assert.equal(await marker.count(), 0);
    assert.ok(
      await stream.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop <= 4),
    );
    await stream.evaluate((node) => {
      node.scrollTop = 120;
      node.dispatchEvent(new Event("scroll"));
    });
    await update({ text: "이전 답변입니다.\n\n".repeat(70) + "새 내용이 추가됐어요." });
    await check("finished", "미확인 완료");
    await stream.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
      node.dispatchEvent(new Event("scroll"));
    });
    await check("done", "완료");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    assert.deepEqual(errors, []);
    console.log("PASS scrolling up keeps the unread marker until the reader returns to the end");
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
