"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");

async function run() {
  const bundle = await build({
    stdin: {
      contents: `
        import { renderTranscript } from "./transcript";
        import { createFind } from "./find";
        window.testApi = { renderTranscript, createFind };
      `,
      resolveDir: join(__dirname, "../editor"),
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath: [
      process.env.CHROME_PATH,
      chromium.executablePath(),
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find((path) => path && existsSync(path)),
    args: ["--use-mock-keychain", "--password-store=basic", "--disable-background-networking"],
  });
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
    const errors = [];
    await context.route("**/*", (route) => {
      errors.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent('<main><div class="transcript"></div></main>');
    await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => window.testApi);
    await page.evaluate(() => {
      const { renderTranscript, createFind } = window.testApi;
      const stream = document.querySelector(".transcript");
      const context = { id: "chat", scope: "scope" };
      const child = {
        kind: "subagent",
        itemId: "row",
        sequence: 8,
        agentGroupKey: "group",
        agentKey: "alpha",
        agentLabel: "Alpha",
      };
      const entries = [
        { ...child, agentFeed: "a".repeat(64) },
        { ...child, itemId: "other", agentKey: "beta", agentLabel: "Beta", text: "별도 내용" },
        { kind: "message", itemId: "parent", sequence: 2, role: "assistant", text: "부모 본문" },
      ];
      const state = { ...context, entries, active: true, older: true };
      const finder = createFind(stream, () => state, () => {}, () => {});
      const render = () => {
        renderTranscript(stream, state.entries, {
          context: { id: state.id, scope: state.scope },
          ownerToken: "owner",
          state: "working",
          truncated: false,
        });
        finder.update();
      };
      window.calls = [];
      window.feeds = [];
      window.orca = {
        plugin: {
          async request(method, input, { signal } = {}) {
            calls.push(method);
            if (method === "grid.find") {
              window.archiveBefore = input.before;
              if (input.index === undefined) return { count: 1 };
              const message = { itemId: "early", role: "assistant", text: "기록 속 검색어" };
              return { count: 1, window: { itemId: "early", occurrence: 0, entries: [message] } };
            }
            if (method !== "grid.agentRows") throw Error(method);
            return new Promise((resolve, reject) => feeds.push({ input, signal, resolve, reject }));
          },
        },
      };
      window.app = { finder, state, render, child };
      stream.before(finder.bar);
      render();
      finder.open();
    });
    const query = page.locator(".find-bar input");
    const count = page.locator(".find-count");
    const archive = page.locator(".find-archive");
    const alpha = page.locator('[data-agent="alpha"]');
    await query.fill("   ");
    assert.deepEqual(await page.evaluate(() => calls), []);
    await query.fill("검색어");
    await page.waitForFunction(
      () => !document.querySelector(".find-archive").hidden ||
        (feeds.length && calls.includes("grid.find")),
    );
    assert.equal(await archive.isVisible(), false, "opened the archive before checking agents");
    assert.equal(await page.evaluate(() => archiveBefore), 2, "searched past a loaded parent");
    await page.evaluate(() => {
      for (let i = 0; i < 12; i++) app.render();
      feeds[0].resolve({ entries: [{ ...app.child, role: "assistant", text: "숨은 **검색어**" }] });
    });
    await count.filter({ hasText: "2 / 2" }).waitFor();
    assert.equal(await alpha.evaluate((el) => el.open && el.closest(".agent-cluster").open), true);
    assert.equal(await page.locator('[data-agent="beta"]').evaluate((el) => el.open), false);
    assert.deepEqual(await page.evaluate(() => calls.slice().sort()), ["grid.agentRows", "grid.find"]);
    await query.press("Shift+Enter");
    await archive.waitFor();
    await page.evaluate(() => app.render());
    assert.equal(await count.textContent(), "1 / 2");
    await query.press("Enter");
    await archive.waitFor({ state: "hidden" });
    assert.equal(await count.textContent(), "2 / 2");
    await alpha.evaluate((el) => { el.open = false; });
    await page.evaluate(() => {
      app.state.older = false;
      app.render();
    });
    await query.fill("");
    assert.equal(await page.locator('[data-agent="beta"] .agent-step').count(), 0, "kept unvisited rows");
    assert.equal(await alpha.locator(".agent-step").count(), 1, "lost the previously opened panel");
    await query.fill("별도");
    await count.filter({ hasText: /^1 \/ 1$/ }).waitFor();
    await query.fill("검색어");
    assert.equal(await alpha.evaluate((el) => el.open), true);
    assert.equal(await page.evaluate(() => feeds.length), 1, "re-read a loaded panel");

    await query.fill("");
    await page.evaluate(() => {
      app.state.entries = [{ ...app.child, agentKey: "retry", agentFeed: "b".repeat(64) }];
      app.render();
    });
    await query.fill("없음");
    await page.waitForFunction(() => feeds.length === 2);
    await page.evaluate(() => feeds[1].reject(Error("offline")));
    await count.filter({ hasText: "0 / 0*" }).waitFor();
    await page.evaluate(() => app.render());
    assert.equal(await count.textContent(), "0 / 0*", "retried a failed read on a live update");
    await query.fill("성공");
    await page.waitForFunction(() => feeds.length === 3);
    await query.fill("최종");
    await page.evaluate(() => {
      const row = { ...app.child, agentKey: "retry", name: "shell", output: "최종 출력" };
      feeds[2].resolve({ entries: [row] });
    });
    await count.filter({ hasText: /^1 \/ 1$/ }).waitFor();
    await page.waitForFunction(
      () => [...CSS.highlights.get("grid-find-active")][0]?.toString() === "최종",
    );
    assert.equal(await page.evaluate(() => feeds.length), 3, "typing restarted the same read");

    await query.fill("");
    await page.evaluate(() => {
      app.state.entries = [
        { ...app.child, agentKey: "later", agentFeed: "7".repeat(64) },
        { kind: "message", itemId: "tail", role: "assistant", text: "보존 아침\n\n보존 저녁" },
      ];
      app.render();
    });
    await query.fill("보존");
    await page.waitForFunction(() => feeds.length === 4);
    assert.match(await count.textContent(), /^2 \/ 2/);
    await page.evaluate(() => {
      feeds[3].resolve({ entries: [{ ...app.child, agentKey: "later", text: "보존 기록" }] });
    });
    await count.filter({ hasText: /\/ 3$/ }).waitFor();
    assert.equal(await count.textContent(), "3 / 3", "changed the selected paragraph");
    await page.locator('[data-agent="later"]').evaluate((el) => { el.open = true; });
    await page.evaluate(() => {
      app.state.entries[0] = { ...app.state.entries[0], agentFeed: "8".repeat(64) };
      app.render();
    });
    await page.waitForFunction(() => feeds.length === 5);
    assert.match(await count.textContent(), /^2 \/ 2/, "included superseded child output");
    await page.evaluate(() => {
      feeds[4].resolve({ entries: [{ ...app.child, agentKey: "later", text: "갱신" }] });
    });
    await count.filter({ hasText: /^2 \/ 2$/ }).waitFor();
    assert.equal(await page.evaluate(() => feeds.length), 5, "re-read the already opening feed");

    await query.fill("");
    await page.evaluate(() => {
      app.state.entries = [{ ...app.state.entries[0], agentFeed: "9".repeat(64) }];
      app.render();
    });
    await page.waitForFunction(() => feeds.length === 6);
    await page.evaluate(() => {
      const row = { ...app.child, agentKey: "later", name: "shell", output: "확인된 결과" };
      feeds[5].resolve({ entries: [row], next: 1 });
    });
    await page.waitForFunction(() => feeds.length === 7);
    await page.evaluate(() => feeds[6].reject(Error("offline")));
    const retry = page.getByRole("button", { name: "다시 불러오기" });
    await retry.waitFor();
    await query.fill("확인된");
    await page.waitForFunction(() => feeds.length === 8);
    await page.evaluate(() => feeds[7].reject(Error("offline")));
    await retry.waitFor();
    assert.equal(await count.textContent(), "1 / 1*", "lost a validated page after a later failure");
    await retry.click();
    await page.waitForFunction(() => feeds.length === 9);
    assert.equal(await page.evaluate(() => feeds[8].input.offset), 1);
    await page.evaluate(() => {
      const row = { ...app.child, agentKey: "later", itemId: "last", text: "확인된 추가 내용" };
      feeds[8].resolve({ entries: [row] });
    });
    await count.filter({ hasText: /^1 \/ 2$/ }).waitFor();

    await query.fill("");
    await page.evaluate(() => {
      feeds.length = 0;
      app.state.older = true;
      let revision = 0;
      const change = () => {
        const agentFeed = (++revision).toString(16).padStart(64, "0");
        app.state.entries = [{ ...app.child, agentFeed }];
        app.render();
      };
      change();
      app.churn = setInterval(change, 40);
    });
    await query.fill("검색어");
    await page.waitForFunction(() => feeds.length || !document.querySelector(".find-archive").hidden);
    const sent = await page.evaluate(() => {
      clearInterval(app.churn);
      return feeds.length;
    });
    assert.equal(sent, 0, "read a continuously changing feed");
    await archive.waitFor();
    await page.waitForFunction(() => feeds.length === 1);
    await page.evaluate(() => feeds[0].resolve({ entries: [{ ...app.child, text: "검색어" }] }));
    await count.filter({ hasText: /^1 \/ 2$/ }).waitFor();
    await page.evaluate(() => { app.state.older = false; });

    for (const action of ["clear", "close", "scope"]) {
      await query.fill("");
      await page.evaluate((action) => {
        feeds.length = 0;
        app.state.entries = Array.from("cdef", (token) => ({
          ...app.child,
          agentKey: action + token,
          itemId: action + token,
          agentFeed: token.repeat(64),
        }));
        app.render();
      }, action);
      await query.fill("취소");
      await page.waitForFunction(() => feeds.length > 0);
      const sent = await page.evaluate(() => feeds.length);
      assert.ok(sent < 4, "started every child read at once");
      if (action === "clear") await query.fill("");
      if (action === "close") await query.press("Escape");
      if (action === "scope") await page.evaluate(() => {
        app.state.scope = "other";
        app.state.entries = [];
        app.render();
      });
      assert.ok(await page.evaluate(() => feeds.every((request) => request.signal.aborted)));
      await page.evaluate(async (action) => {
        for (const { input, resolve } of feeds) {
          const key = action + input.token[0];
          resolve({ entries: [{ ...app.child, itemId: key, agentKey: key, text: "취소" }], next: 1 });
        }
        await new Promise(requestAnimationFrame);
      }, action);
      assert.equal(await page.evaluate(() => feeds.length), sent, "read after " + action);
      assert.equal(await page.locator(".agent-step").count(), 0, "stale rows after " + action);
      if (action !== "clear") await query.waitFor({ state: "hidden" });
      if (action === "close") await page.evaluate(() => app.finder.open());
    }

    await page.evaluate(() => {
      const entries = Array.from("0123456789abc", (token) => ({
        ...app.child,
        agentKey: token,
        itemId: token,
        agentFeed: token.repeat(64),
      }));
      Object.assign(app.state, { entries, older: true });
      window.paused = [];
      orca.plugin.request = async (method, input, { signal } = {}) => {
        const key = input.token?.[0];
        const result = method === "grid.find"
          ? { count: 0 }
          : { entries: [{ ...app.child, itemId: key, agentKey: key, text: "복귀" }] };
        if (window.resumed) {
          resumed.push(method);
          return result;
        }
        return new Promise((resolve) => paused.push({ signal, respond: () => resolve(result) }));
      };
      app.render();
      app.finder.open();
    });
    await query.fill("복귀");
    await page.waitForFunction(() => paused.length === 3);
    const hidden = await page.evaluate(async () => {
      app.finder.rest();
      app.render();
      for (const job of paused.slice()) job.respond();
      await new Promise(requestAnimationFrame);
      return { sent: paused.length, aborted: paused.every((job) => job.signal?.aborted) };
    });
    assert.equal(hidden.sent, 3, "kept reading agents behind another tab");
    assert.ok(hidden.aborted, "did not cancel every hidden request");
    assert.equal(await page.locator(".agent-step").count(), 0);
    await page.evaluate(() => {
      window.resumed = [];
      app.finder.wake();
      app.finder.wake();
    });
    await count.filter({ hasText: /^13 \/ 13$/ }).waitFor();
    assert.equal(await query.inputValue(), "복귀");
    assert.equal(await page.evaluate(() => resumed.length), 14, "duplicated reads on wake");
    await page.evaluate(() => app.finder.rest());
    assert.equal(await page.locator(".agent-step").count(), 1, "kept search-only rows while hidden");
    await page.evaluate(() => app.finder.wake());
    await count.filter({ hasText: /^13 \/ 13$/ }).waitFor();
    await query.press("Escape");
    assert.equal(await page.locator(".agent-step").count(), 1, "kept search-only rows on dismissal");
    await page.evaluate(() => app.finder.dispose());
    assert.deepEqual(errors, []);
    console.log("PASS collapsed agent search, archive navigation, retry and cancellation");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
