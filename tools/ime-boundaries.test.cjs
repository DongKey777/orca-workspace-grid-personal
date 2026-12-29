"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

async function controls(cli) {
  const doc = await orca.document.session();
  const host = window.testGrid;
  const call = orca.plugin.request;
  const id = "example-chat-0";
  let listed = true;
  let scope = "first";
  let version = 0;
  host.generation = 1;
  host.answers = [];
  host.reload = (value, readOnly = false) => {
    doc.readOnly = readOnly;
    doc.value = value;
    host.replace(value);
  };
  doc.onReplace = (callback) => {
    host.replace = callback;
    return { dispose() {} };
  };
  host.list = (present, next = scope) => {
    scope = next;
    if (!listed && present) ++host.generation;
    listed = present;
    document.querySelector("body>.status button").click();
  };
  orca.plugin.request = async (method, args, options) => {
    if (method === "grid.answer") {
      host.answers.push(args);
      host.question = undefined;
      return { accepted: true };
    }
    const data = await call(method, args, options);
    if (method === "grid.list") {
      if (!listed) return { sessions: data.sessions.filter((s) => s.id !== id), partial: true };
      return {
        sessions: data.sessions.map((s) =>
          s.id === id
            ? {
                ...s,
                agent: host.agent ?? s.agent,
                ownerToken: String(host.generation),
              }
            : s,
        ),
      };
    }
    if (method !== "grid.read" || args.id !== id) return data;
    const page = {
      ...data,
      question: host.question,
      scope,
      draftKey: "draft-" + scope,
      version: String(++version),
      ownerToken: host.readAs ?? String(host.generation),
      live: true,
      liveRevision: "live-" + version,
      entries: [{ kind: "message", itemId: "text", role: "assistant", text: "chat " + scope }],
    };
    if (host.noScope || cli) {
      delete page.scope;
      delete page.draftKey;
      delete page.queue;
    }
    if (host.hold) {
      host.hold = false;
      await new Promise((resolve) => {
        host.release = () => {
          delete host.release;
          resolve();
        };
      });
    }
    return page;
  };
}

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
  ].find((path) => path && existsSync(path));
  const b = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      "--disable-background-networking",
      "--disable-extensions",
      "--use-mock-keychain",
      "--password-store=basic",
      "--no-first-run",
    ],
  });
  try {
    const context = await b.newContext({ offline: true, serviceWorkers: "block" });
    await context.route("**/*", (r) => r.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(8000);
    const cdp = await context.newCDPSession(page);
    const preedit = (text) =>
      cdp.send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    const commit = (text) => cdp.send("Input.insertText", { text });
    const pane = page.locator('.pane[data-slot="0"]');
    const input = pane.locator(".compose textarea");
    const transcript = pane.locator(".transcript");
    const later = page.locator('.pane[data-slot="1"] .compose textarea');
    const again = () => page.evaluate(() => testGrid.list(true));
    const focused = () => input.evaluate((el) => document.activeElement === el);
    const empty = async () => {
      await page.evaluate(() => testGrid.list(false));
      await transcript.waitFor({ state: "hidden" });
    };
    const start = async (cli = false) => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      const slots = ["example-chat-0", "example-chat-1"];
      await page.evaluate(mockOrca, {
        saved: {
          seen: true,
          "grid.layout.v2.default": JSON.stringify({ version: 2, slots, splits: {} }),
        },
        remembered: true,
        backups: {},
      });
      await page.evaluate(controls, cli);
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await input.and(page.locator(":enabled")).waitFor();
      await later.fill("이웃");
      await input.click();
      await preedit("ㅇ");
      assert.equal(await input.inputValue(), "ㅇ");
    };
    const finish = async () => {
      assert.equal(await focused(), true);
      assert.equal(await input.inputValue(), "ㅇ");
      await preedit("아");
      assert.equal(await input.inputValue(), "아");
      await commit("아");
      assert.equal(await input.inputValue(), "아");
      assert.equal(await later.inputValue(), "이웃");
      assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
    };
    const only = process.env.GRID_IME_CASE;
    const card = pane.locator(".ask-card");
    const answer = card.locator("textarea");
    const answers = () => page.evaluate(() => testGrid.answers.map((item) => item.answers));
    const ask = async (kind, options = [], initialValue = "") => {
      await page.evaluate(
        ({ kind, options, initialValue }) => {
          testGrid.question = {
            key: "question",
            kind,
            questions: [{ title: "질문", options, initialValue, allowText: true, multi: false }],
          };
          testGrid.changed({ ids: ["example-chat-0"] });
        },
        { kind, options, initialValue },
      );
      await card.waitFor();
    };
    if (!only || only === "line-break") {
      await start();
      await page.keyboard.press("Enter");
      await finish();
      await page.keyboard.press("Shift+Enter");
      assert.equal(await input.inputValue(), "아\n");
      console.log("PASS Enter during preedit keeps the syllable intact, Shift+Enter after it works");
    }
    if (!only || only === "blocking") {
      await start();
      await ask("blocking");
      assert.equal(await focused(), true);
      assert.equal(await pane.locator(".compose .send").isDisabled(), true);
      await preedit("아");
      await commit("아");
      await input.waitFor({ state: "hidden" });
      await page.keyboard.press("Enter");
      assert.deepEqual(await answers(), []);
      assert.equal(await answer.inputValue(), "");
      assert.equal(await input.inputValue(), "아");
      await answer.click();
      await preedit("ㄴ");
      await page.keyboard.press("Enter");
      assert.equal(await answer.inputValue(), "ㄴ");
      await preedit("나");
      await commit("나");
      assert.deepEqual(await answers(), []);
      await page.keyboard.press("Enter");
      await input.waitFor();
      assert.deepEqual(await answers(), [[{ selected: [], other: "나" }]]);
      assert.equal(await input.inputValue(), "아");
      assert.equal(await later.inputValue(), "이웃");
      assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
      console.log("PASS a blocking question cannot take a composing syllable or its Enter");
    }
    if (!only || only === "answer-focus") {
      for (const draft of ["아", ""]) {
        await start();
        await commit("아");
        if (!draft) await input.fill("");
        await ask("blocking", [], "기존 답변");
        await page.keyboard.press("Enter");
        assert.deepEqual(await answers(), []);
        assert.equal(await answer.inputValue(), "기존 답변");
        await answer.press("Enter");
        await input.waitFor();
        assert.deepEqual(await answers(), [[{ selected: [], other: "기존 답변" }]]);
        assert.equal(await input.inputValue(), draft);
      }
      console.log("PASS an incoming question cannot submit a preset answer from the chat input");
    }
    if (!only || only === "choice-focus") {
      await start();
      await commit("아");
      await ask("async", [{ label: "선택" }]);
      const choice = card.locator(".ask-choice");
      await choice.click();
      await page.keyboard.press("Tab");
      assert.equal(await answer.evaluate((el) => document.activeElement === el), true);
      await page.waitForTimeout(260);
      assert.deepEqual(await answers(), []);
      await choice.click();
      await choice.click();
      await input.click();
      await page.waitForTimeout(260);
      assert.deepEqual(await answers(), []);
      await choice.click();
      await choice.click();
      await card.waitFor({ state: "hidden" });
      assert.deepEqual(await answers(), [[{ selected: [0] }]]);
      console.log("PASS Tab or leaving the card cancels a delayed choice without disabling selection");
    }
    if (!only || only === "replace") {
      await start();
      await page.evaluate(() => testGrid.reload(""));
      await finish();
      await preedit("ㄴ");
      await page.evaluate(() => testGrid.reload("", true));
      await input.and(page.locator(":disabled")).waitFor();
      assert.equal(await focused(), false);
      await start();
      await page.evaluate(() => testGrid.reload("invalid board"));
      await pane.waitFor({ state: "detached" });
      console.log(
        "PASS same document keeps composition, permission and content changes still replace it",
      );
    }
    if (!only || only === "gap") {
      await start();
      await empty();
      assert.equal(await pane.locator(".meta").isVisible(), false);
      assert.equal(await pane.locator(".attachment-trigger").isDisabled(), true);
      assert.equal(await pane.locator(".send").isDisabled(), true);
      await page.evaluate(() => {
        testGrid.hold = true;
        testGrid.list(true);
      });
      await page.waitForFunction(() => !!testGrid.release);
      assert.equal(await transcript.isVisible(), false);
      assert.equal(await pane.locator(".send").isDisabled(), true);
      await page.evaluate(() => testGrid.release());
      await transcript.waitFor();
      await finish();
      console.log(
        "PASS partial inventory keeps one local composition, no chat actions before fresh read",
      );
    }
    if (!only || only === "commit") {
      await start();
      await empty();
      await preedit("아");
      await commit("아");
      await input.waitFor({ state: "hidden" });
      await page.keyboard.press("Enter");
      await again();
      await transcript.waitFor();
      assert.equal(await input.inputValue(), "아");
      assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
      console.log("PASS committing while absent changes only the original local draft");
    }
    if (!only || only === "redirect") {
      await start();
      await empty();
      await page.evaluate(() => testGrid.list(true, "second"));
      await transcript.getByText("chat second").waitFor();
      assert.equal(await focused(), false);
      assert.equal(await input.inputValue(), "");
      await page.keyboard.press("Enter");
      await page.evaluate(() => testGrid.list(true, "first"));
      await transcript.getByText("chat first").waitFor();
      assert.equal(await input.inputValue(), "ㅇ");
      assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
      console.log("PASS a new conversation in the same tab cannot receive the old composition");
    }
    if (!only || only === "drop") {
      await start();
      await empty();
      await pane.evaluate((el) => {
        const data = new DataTransfer();
        data.setData("text/plain", "forbidden");
        el.dispatchEvent(
          new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
        );
      });
      assert.equal(await input.inputValue(), "ㅇ");
      await later.click();
      await again();
      await transcript.waitFor();
      assert.equal(await later.evaluate((el) => document.activeElement === el), true);
      console.log("PASS no new drop during a partial list and an explicit focus change wins");
    }
    if (!only || only === "timeout") {
      await start();
      await empty();
      await input.waitFor({ state: "hidden" });
      assert.equal(await focused(), false);
      await again();
      await transcript.waitFor();
      assert.equal(await input.inputValue(), "ㅇ");
      assert.equal(await focused(), false);
      console.log(
        "PASS a prolonged omission cancels the local hold without losing the original draft",
      );
    }
    if (!only || only === "stale") {
      await start();
      await page.evaluate(() => {
        testGrid.hold = true;
        testGrid.changed({ ids: ["example-chat-0"] });
      });
      await page.waitForFunction(() => !!testGrid.release);
      await empty();
      await again();
      await page.evaluate(() => {
        testGrid.hold = true;
        testGrid.release();
      });
      await page.waitForFunction(() => !!testGrid.release);
      assert.equal(await transcript.isVisible(), false);
      await empty();
      await again();
      await page.evaluate(() => {
        testGrid.hold = true;
        testGrid.release();
      });
      await page.waitForFunction(() => !!testGrid.release);
      assert.equal(await transcript.isVisible(), false);
      await page.evaluate(() => testGrid.release());
      await transcript.waitFor();
      await finish();
      console.log("PASS stale reads before two gaps cannot expose history or enable the composer");
    }
    if (!only || only === "lost") {
      await start();
      await empty();
      await page.evaluate(() => {
        testGrid.noScope = true;
        testGrid.list(true);
      });
      await input.waitFor({ state: "hidden" });
      assert.equal(await transcript.isVisible(), false);
      assert.equal(await pane.locator(".send").isDisabled(), true);
      await page.evaluate(() => {
        testGrid.noScope = false;
        testGrid.list(true);
      });
      await transcript.waitFor();
      assert.equal(await focused(), false);
      assert.equal(await input.inputValue(), "ㅇ");
      console.log("PASS an unscoped fallback cannot authorize the interrupted draft");
    }
    if (!only || only === "agent") {
      await start();
      await empty();
      await page.evaluate(() => {
        testGrid.agent = "claude";
        testGrid.list(true);
      });
      await transcript.waitFor();
      assert.equal(await focused(), false);
      assert.equal(await input.isEnabled(), true);
      assert.equal(await input.inputValue(), "ㅇ");
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
      console.log(
        "PASS a different agent cannot inherit keyboard focus even in the same conversation",
      );
    }
    if (!only || only === "picker") {
      await start();
      await commit("아");
      await page.evaluate(() => {
        ++testGrid.generation;
        testGrid.hold = true;
      });
      await page.locator(".grid-toggle").click();
      await page.waitForFunction(() => !!testGrid.release);
      assert.equal(await transcript.isVisible(), false);
      assert.equal(await pane.locator(".send").isDisabled(), true);
      await page.evaluate(() => {
        const id = "example-chat-0";
        testGrid.changed({
          ids: [id],
          appends: [
            {
              id,
              itemId: "text",
              role: "assistant",
              offset: "chat first".length,
              text: "old append",
              from: "live-1",
              to: "retired",
            },
          ],
        });
      });
      assert.doesNotMatch(await transcript.textContent(), /old append/);
      await page.evaluate(() => testGrid.release());
      await transcript.waitFor();
      assert.doesNotMatch(await transcript.textContent(), /old append/);
      assert.equal(await input.inputValue(), "아");
      console.log("PASS an inventory-only refresh with a changed owner token revalidates the pane");
    }
    if (!only || only === "cli") {
      await start(true);
      await commit("아");
      await empty();
      await again();
      await transcript.waitFor();
      assert.equal(await focused(), false);
      assert.equal(await input.inputValue(), "아");
      const send = pane.locator(".compose .send");
      assert.equal(await send.isDisabled(), true);
      await input.press("Enter");
      assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
      await pane.locator(".note .ack").click();
      await send.click();
      await page.waitForFunction(() => !!testGrid.finish);
      assert.deepEqual(await page.evaluate(() => testGrid.sends.map((s) => [s.method, s.text])), [
        ["grid.send", "아"],
      ]);
      await page.evaluate(() => testGrid.finish());
      console.log(
        "PASS a CLI-only draft survives a changed owner and needs confirmation before sending",
      );
    }
    if (!only || only === "disagree") {
      await start();
      await commit("아");
      await page.evaluate(() => {
        testGrid.readAs = "new";
        testGrid.changed({ ids: ["example-chat-0"] });
      });
      await input.waitFor({ state: "hidden" });
      assert.equal(await transcript.isVisible(), false);
      assert.equal(await pane.locator(".send").isDisabled(), true);
      await page.waitForFunction(() => !document.querySelector("body>.status button").disabled);
      await page.evaluate(() => {
        delete testGrid.readAs;
        ++testGrid.generation;
        testGrid.list(true);
      });
      await transcript.waitFor();
      assert.equal(await focused(), false);
      assert.equal(await input.inputValue(), "아");
      console.log("PASS a full response cannot override an unrelated inventory token");
    }
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
