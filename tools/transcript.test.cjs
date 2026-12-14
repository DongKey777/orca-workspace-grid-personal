"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");

async function run() {
  const bundle = await build({
    stdin: {
      contents: 'import * as transcript from "./transcript"; window.transcript = transcript;',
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
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent('<div class="transcript"></div>');
    await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => window.transcript);
    const updated = await page.evaluate(() => {
      const { appendTranscript, renderTranscript } = window.transcript;
      const stream = document.querySelector(".transcript");
      const check = (condition, reason) => {
        if (!condition) throw Error(reason);
      };
      const mutations = [];
      const options = {
        state: "done",
        truncated: false,
        observer: {
          observe: (row) => mutations.push("+" + row.dataset.itemId),
          unobserve: (row) => mutations.push("-" + row.dataset.itemId),
        },
        onReply: (author, text) => (window.reply = { author, text }),
      };
      const initial = {
        itemId: "message",
        kind: "message",
        turn: "a",
        role: "assistant",
        text: "첫 [파일](docs/a.md)\n\n마지막 문장",
      };
      const previous = { ...initial, itemId: "thought", role: "reasoning", text: "생각" };
      renderTranscript(stream, [previous, initial], options);
      check(mutations.join() === "+thought,+message", "initial observations");
      mutations.length = 0;
      const article = stream.querySelector(".reply");
      const link = article.querySelector(".md-file");
      const range = document.createRange();
      range.selectNodeContents(link);
      getSelection().addRange(range);
      let current = initial;
      const append = (suffix) => {
        const next = { ...current, text: current.text + suffix };
        check(appendTranscript(stream, current, next), "standalone append " + suffix);
        check(article === stream.querySelector(".reply"), "replaced the active article");
        current = next;
        const fresh = document.createElement("div");
        renderTranscript(fresh, [previous, current], { ...options, observer: undefined });
        check(stream.innerHTML === fresh.innerHTML, "different Markdown after " + suffix);
      };
      append("이 이어집니다.");
      check(getSelection().toString() === "파일" && link.isConnected, "lost earlier selection");
      for (const text of [
        " **진행",
        " 중** ",
        "[문서](src/note",
        ".md) ",
        "src/worker",
        ".ts:12",
        "\n\n새 문단",
        "\n\n```ts\nconst x = ",
        "3;\n```",
        "\n\nA | B\n--",
        " | --\n1 | 2",
        "\n\n끝",
      ])
        append(text);
      check(getSelection().toString() === "파일" && link.isConnected, "replaced a finished block");
      for (const [initialText, ...deltas] of [
        ["시작\n\n$$\nx", "\n\ny", "\n$$", "\n\n끝"],
        ["시작\n\n\\[\nx", "\n\n끝", "\n\\]"],
        ["처음\n\n~~~js\n", "a\n\n", "b\n~~~", "\n\n끝"],
        ["처음\r\n\r\n다음\r", "\n", "이어서", "\n\n> 인용"],
        ["첫 줄\n\nA | B\n", "-- | --", "\n1 | 2"],
        ["첫 줄\n\n" + "a".repeat(9999), "a", "a", "\n다음"],
        ["a\n\n" + "b\n".repeat(1596), "c", "\nd", "\ne"],
      ]) {
        const incremental = document.createElement("div");
        const opts = { state: "working", truncated: false };
        let source = { ...initial, text: initialText };
        renderTranscript(incremental, [source], opts);
        for (const delta of deltas) {
          const next = { ...source, text: source.text + delta };
          check(appendTranscript(incremental, source, next), "failed Markdown append");
          const fresh = document.createElement("div");
          renderTranscript(fresh, [next], opts);
          check(
            incremental.innerHTML === fresh.innerHTML,
            "streamed block changed the final output",
          );
          source = next;
        }
      }
      const cloned = { ...current };
      renderTranscript(stream, [previous, cloned], options);
      check(!mutations.length && article.isConnected, "reconciliation replaced a matching row");
      check(
        !appendTranscript(stream, current, { ...current, text: current.text + "!" }),
        "stale source",
      );
      current = cloned;
      append("입니다.");
      const thought = stream.querySelector(".thought");
      thought.open = true;
      const revised = { ...previous, text: "생각 **추가**" };
      check(appendTranscript(stream, previous, revised), "reasoning append");
      check(
        thought.open && thought.querySelector("strong")?.textContent === "추가",
        "thought lost",
      );
      renderTranscript(stream, [current, revised], options);
      check(!mutations.length && thought.isConnected && thought.open, "re-observed moved rows");
      renderTranscript(stream, [current], options);
      check(mutations.join() === "-thought", "removed observation");
      const fallback = (entry, patch, rest = []) => {
        const frame = document.createElement("div");
        renderTranscript(frame, [entry, ...rest], { state: "done", truncated: false });
        const old = frame.innerHTML;
        check(
          !appendTranscript(frame, entry, { ...entry, text: entry.text + "!", ...patch }),
          "unsafe patch accepted",
        );
        check(frame.innerHTML === old, "fallback mutated the old row");
      };
      const tool = { itemId: "tool", turn: "a", kind: "tool", name: "shell" };
      fallback(initial, {}, [tool]);
      fallback({ ...initial, embeddedCalls: [tool] });
      fallback({ ...initial, changed: [{ path: "src/index.ts", deleted: false }] });
      fallback({ ...initial, agentKey: "child" });
      fallback({ ...previous, settled: { seconds: 1, outcome: "done" } });
      const folded = document.createElement("div");
      renderTranscript(
        folded,
        [{ ...initial, settled: { seconds: 1, outcome: "done" } }, previous],
        { state: "done", truncated: false },
      );
      folded.querySelector("button.turn-status").click();
      check(!appendTranscript(folded, previous, revised), "expanded turn must use full render");
      fallback({ ...initial, shortened: true });
      fallback({ ...initial, role: "user" });
      fallback({ ...initial, text: " " });
      fallback(initial, { itemId: "different" });
      fallback(initial, { revision: 2 });
      fallback(initial, { role: "reasoning" });
      fallback(initial, { text: "rewritten" });
      document.execCommand = () => {
        const clipboardData = new DataTransfer();
        document.dispatchEvent(new ClipboardEvent("copy", { clipboardData, cancelable: true }));
        window.copied = clipboardData.getData("text/plain");
        return true;
      };
      return current.text;
    });
    await page.getByRole("button", { name: "답장", exact: true }).click();
    await page.getByRole("button", { name: "메시지 복사", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.reply), {
      author: "assistant",
      text: updated,
    });
    assert.equal(await page.evaluate(() => window.copied), updated);
    assert.deepEqual(errors, []);
    console.log(
      "PASS transcript appends, Markdown parity, selection, controls and row observation",
    );
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
