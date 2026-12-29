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
        import * as transcript from "./transcript";
        import { createFind } from "./find";
        window.transcript = { ...transcript, createFind };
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
    await page.addStyleTag({ content: ".md-table { width:130px; overflow:auto }" });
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
      const missed = { ...current, text: current.text + "\n\n놓친 **추가 응답**" };
      renderTranscript(stream, [previous, missed], options);
      check(
        !mutations.length &&
          article.isConnected &&
          link.isConnected &&
          getSelection().toString() === "파일",
        "a full refresh lost the selected text in an unchanged paragraph",
      );
      check(
        article.querySelector(".prose > p:last-child > strong")?.textContent === "추가 응답",
        "the recovered response is missing",
      );
      check(!appendTranscript(stream, current, missed), "accepted an outdated source after recovery");
      current = missed;
      for (const markup of ["**강조**", "*강조*", "`강조`"]) {
        append("\n\n지금 " + markup + " 내용");
        const paragraph = article.querySelector(".prose > p:last-child");
        const selection = getSelection();
        selection.setBaseAndExtent(paragraph.firstElementChild.firstChild, 0, paragraph.lastChild, 3);
        append("이");
        append(" 이어집니다. 💬");
        check(selection.toString() === "강조 내용", "lost selection after " + markup);
        const tail = paragraph.lastChild;
        selection.setBaseAndExtent(tail, 3, tail, 1);
        append(" 뒤로 선택");
        check(selection.anchorOffset === 3 && selection.toString() === "내용", "backward range");
        selection.collapse(tail, 2);
        append(" 커서");
        check(selection.anchorNode === tail && selection.anchorOffset === 2, "caret moved");
        selection.removeAllRanges();
        const hit = new Range();
        hit.setStart(tail, 1);
        hit.setEnd(tail, 3);
        CSS.highlights.set("grid-find-active", new Highlight(hit));
        append(" 찾기");
        check(hit.toString() === "내용", "lost highlighted text");
        CSS.highlights.delete("grid-find-active");
        append(" 선택 해제");
        check(tail.isConnected && tail.data.endsWith("선택 해제"), "replaced the literal suffix");
      }
      for (const [initialText, ...deltas] of [
        ["확인 **완료** 안내", " *추가", "*", " [문서](guide.md", ")", " src/a.", "ts:3"],
        ["확인 `완료` 안내", " https://", "example.org", "/path", " **강조**", " | 표", "\n--|--"],
        ["시작\n\n$$\nx", "\n\ny", "\n$$", "\n\n끝"],
        ["시작\n\n\\[\nx", "\n\n끝", "\n\\]"],
        ["처음\n\n~~~js\n", "a\n\n", "b\n~~~", "\n\n끝"],
        ["처음\r\n\r\n다음\r", "\n", "이어서", "\n\n> 인용"],
        ["첫 줄\n\nA | B\n", "-- | --", "\n1 | 2"],
        ["one\ntwo\nthree", " more", "\nfour | header", "\n--", "|--", "\nleft", "|right"],
        ["one\ntwo | header\n-", "- | --", "\n| 내용", " | 값 |", "\n\n끝"],
        ["- first\n- second\n- third", " | header", "\n-- | --", "\n|cell", " | next |"],
        ["1. first\n2. second\n", "3. [ ] Ship", "\n- next", "\n- [x] checked"],
        ["> first\n> second\n> third", "\n", "> Fourth", "\n\n1. A", "\n2. B"],
        ["A | B\n--|--", "bad", "\n끝"],
        ["A | B\r\n--|--\r\n1 | 2\r", "\n", "next", "| row", "\n\npostscript"],
        [
          "A | B\n--|--\n| first | second",
          " |",
          "\n",
          "분리",
          " | 다시",
          "\n~~~ts\n",
          "x | y",
          "\n~~~",
        ],
        ["$$\nfirst\nsecond\nthird", "\nmore", "\n$$", "\n\n끝"],
        ["첫 줄\n\n" + "a".repeat(9999), "a", "a", "\n다음"],
        ["a\n\n" + "b\n".repeat(1596), "c", "\nd", "\ne"],
        ["```", "t", "s", "\nconst fn", "(", ") {", "\nreturn 4", "2;", "\n}\n``", "`"],
        ["````ts\nconst a = 1;", "\n```", "\nconst b = 2;\n````", "\n첫 문단", "\n\n끝"],
        ["```ts\nconst x = 0;", "\n```", "\n다음", " *텍스트*", "\n```py\ndef x", "()", "\n```"],
        ["~~~js\nconst a", " = 12", ".3", "x", " + fn", "(42)", " // hello", "\n~~", "~"],
        [
          "~~~ts\r",
          "\nconst x = 1\r",
          "\n/* open\r",
          "\nend */",
          " return 2;\r\n~~~",
          "\r",
          "\nnext",
        ],
        ["```js\n/* first", "\nstill a", " comment *", "/ const s = '", "text';", "\n```"],
        [
          '```js\nconst s = "a',
          "\\",
          '"b"; const a',
          "bc",
          "(0x",
          "f)",
          "\n  ```",
          "rest",
          "\nmore",
        ],
        ["```custom\na", "bc", "\n\n", "x", "\n``", "`\n- end"],
        ["```math\nx", "+1", "\n```", "\n\n평문", "\n추가"],
        ["$$\nx\n\n```ts\nlet n", " = 1;", "\n$$", "\n\n평문", "\n새 줄"],
        ["\\[\nx\n~~~js\n123", "4", "\n\\]", "\n다음", "\n\n끝"],
        ["```ts\n" + "const a = 1;\n".repeat(599), "true", " 1", " false", "\n```"],
        ["```ts\n" + "const a = 1;\n".repeat(600), "true", " 1", "\n```", "\n이어서"],
        [
          "```ts\n" + "const x = 1;\n".repeat(10) + ("a".repeat(7966) + "\n").repeat(4),
          "ab",
          "c",
          "\n```",
        ],
        ["```ts\nconst " + "x".repeat(9993), "a", "b", "\n```\n일반 텍스트"],
        ["```ts\n" + "x\n".repeat(1598), "a", "\n", "```", "\nend"],
        ["```ts\n" + ("x".repeat(9998) + "\n").repeat(10), "abc", "d", "e", "\n```"],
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
      for (const [text, suffix] of [
        ["- first\n- second\n- [guide](docs/a.md)", "\n- fourth"],
        ["> first\n> second\n> [guide](docs/a.md)", "\n> fourth"],
        ["first\nsecond\n[guide](docs/a.md)", "\nfourth"],
        ["A | B\n--|--\n1 | 2\n[guide](docs/a.md) | " + "long".repeat(40), "\nnext | cell"],
        ["- [guide](docs/a.md)\n- second\n- third", " · [next](docs/b.md)\n- fourth"],
        ["1. [guide](docs/a.md)\n2. second\n3. third", "\n4. fourth"],
        ["> [guide](docs/a.md)\n> second\n> third", "\n> fourth"],
        ["[guide](docs/a.md)\nsecond\nthird", " **more**\nfourth"],
        [
          "A | B\n--|--\n[guide](docs/a.md) | " + "long".repeat(40) + "\n2 | value",
          " more\n3 | another value",
        ],
      ]) {
        const frame = document.createElement("div");
        document.body.append(frame);
        const before = { ...initial, text };
        const after = { ...initial, text: text + suffix };
        const opts = { state: "working", truncated: false };
        renderTranscript(frame, [before], opts);
        const first = frame.querySelector(".md-file");
        const table = frame.querySelector(".md-table");
        if (table) table.scrollLeft = 80;
        const selection = getSelection();
        selection.removeAllRanges();
        selection.selectAllChildren(first);
        check(appendTranscript(frame, before, after), "rejected a growing block");
        check(
          first.isConnected && selection.toString() === "guide",
          "lost an earlier link " + text,
        );
        if (table) check(table.isConnected && table.scrollLeft === 80, "lost horizontal scroll");
        const fresh = document.createElement("div");
        renderTranscript(fresh, [after], opts);
        check(frame.innerHTML === fresh.innerHTML, "retained stale Markdown");
        frame.remove();
      }
      for (const text of ["한글".repeat(5000), "한글".repeat(5001), "한글\n".repeat(1601)]) {
        const frame = document.createElement("div");
        document.body.append(frame);
        const before = { ...initial, text };
        const after = { ...initial, text: text + " 끝 💬 [guide](docs/a.md)" };
        const opts = { state: "working", truncated: false };
        renderTranscript(frame, [before], opts);
        const node = document.createTreeWalker(frame.querySelector(".prose"), NodeFilter.SHOW_TEXT).nextNode();
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, 2);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        check(appendTranscript(frame, before, after), "rejected an oversized append");
        check(selection.toString() === "한글", "lost selection in a large reply");
        check(frame.querySelector(".prose").textContent === after.text, "changed a long reply");
        check(!frame.querySelector(".md-file"), "interpreted plain text as a file link");
        const fresh = document.createElement("div");
        renderTranscript(fresh, [after], opts);
        check(frame.innerHTML === fresh.innerHTML, "oversized Markdown differs after append");
        frame.remove();
      }
      const fallbackRows = document.createElement("div");
      const firstScope = { ...options, context: { id: "tab", scope: "before" }, observer: undefined };
      const atFirst = { ...initial, text: "아직 남은 글" };
      renderTranscript(fallbackRows, [atFirst], firstScope);
      const original = fallbackRows.querySelector(".reply");
      const afterDivider = { ...atFirst, text: atFirst.text + "입니다." };
      renderTranscript(fallbackRows, [afterDivider], { ...firstScope, unreadFrom: 0 });
      check(
        original === fallbackRows.querySelector(".unread + .reply") &&
          original.querySelector(".prose").textContent === afterDivider.text,
        "an unread divider replaced the growing answer",
      );
      const replacement = { ...afterDivider, text: afterDivider.text + " 다른 대화" };
      renderTranscript(fallbackRows, [replacement], {
        ...firstScope,
        context: { id: "tab", scope: "after" },
      });
      check(!fallbackRows.contains(original), "the previous scope kept its message actions");
      renderTranscript(fallbackRows, [{ ...replacement, text: replacement.text + " 진행" }], {
        ...firstScope,
        context: { id: "tab", scope: "after" },
        state: "working",
        activeTurn: "a",
      });
      check(!fallbackRows.querySelector(".message-actions"), "kept stale controls on a live turn");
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
    await page.addStyleTag({ content: "#code-stream pre { width: 180px; overflow: auto }" });
    const codeText = await page.evaluate(() => {
      const { appendTranscript, renderTranscript } = window.transcript;
      const stream = document.createElement("div");
      stream.id = "code-stream";
      document.body.append(stream);
      const initial = 'const name = "' + "value".repeat(80) + '";\n// next';
      let item = { itemId: "code", kind: "message", role: "assistant", text: "```ts\n" + initial };
      renderTranscript(stream, [item], { state: "working", truncated: false });
      const pre = stream.querySelector("pre");
      const first = pre.querySelector(".syntax-key");
      const comment = pre.querySelector(".syntax-comment");
      const range = document.createRange();
      range.selectNodeContents(first);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      pre.scrollLeft = 90;
      window.extendFence = (delta, selection = "const") => {
        const next = { ...item, text: item.text + delta };
        if (!appendTranscript(stream, item, next)) throw Error("code append rejected");
        item = next;
        if (!first.isConnected || getSelection().toString() !== selection || pre.scrollLeft !== 90)
          throw Error("code selection or horizontal scroll lost");
      };
      range.setStart(comment.firstChild, 3);
      range.setEnd(comment.firstChild, 7);
      window.extendFence(" line", "next");
      if (comment.textContent !== "// next line" || !comment.isConnected)
        throw Error("replaced growing comment");
      const recovered = { ...item, text: item.text + " from snapshot" };
      renderTranscript(stream, [recovered], { state: "working", truncated: false });
      if (!comment.isConnected || getSelection().toString() !== "next" || pre.scrollLeft !== 90)
        throw Error("code selection or horizontal scroll lost in a full refresh");
      item = recovered;
      range.selectNodeContents(first);
      const delta = "\nconst answer = 42;";
      window.extendFence(delta);
      return initial + " line from snapshot" + delta;
    });
    await page.locator("#code-stream .md-bar button").click();
    assert.equal(await page.evaluate(() => window.copied), codeText);
    await page.evaluate(() => {
      window.extendFence("\n``");
      window.extendFence("`");
      window.extendFence("\n다음 문단");
      window.extendFence("\n\n~~~js\nlet second");
      window.extendFence(" = 2;\n~~~");
    });
    const copies = page.locator("#code-stream .md-bar button");
    await copies.first().click();
    assert.equal(await page.evaluate(() => window.copied), codeText);
    await copies.last().click();
    assert.equal(await page.evaluate(() => window.copied), "let second = 2;");
    const finished = await page.evaluate(async () => {
      const { appendTranscript, createFind, renderTranscript } = window.transcript;
      const check = (ok, why) => { if (!ok) throw Error(why); };
      const stream = document.querySelector("#code-stream");
      const context = { id: "chat", scope: "scope" };
      const done = {
        state: "done", truncated: false, context, ownerToken: "owner",
        onReply: (author, text, row) => {
          window.reply = { author, text, current: row === stream.querySelector(".reply") };
        },
      };
      const live = {
        ...done, state: "working", activeTurn: "a",
        onReply: () => { throw Error("stale reply"); },
      };
      const code = "const value = " + "1".repeat(150);
      const first = {
        itemId: "answer", kind: "message", role: "assistant", turn: "a",
        sequence: 2, revision: 3, timestamp: 1735704000000,
        text: "[안내](docs/a.md)\n\n```ts\n" + code + "\n```",
      };
      const answer = { ...first, text: first.text + "\n\n마지막 문장" };
      const thought = { ...first, itemId: "thought", sequence: 1, role: "reasoning", text: "생각" };
      const settled = { seconds: 5, outcome: "done" };
      const fallback = (before, after, start = live, end = done, edit) => {
        const frame = document.createElement("div");
        renderTranscript(frame, before, start);
        const old = [...frame.querySelectorAll(".reply")].at(-1);
        edit?.(old);
        renderTranscript(frame, after, end);
        const fresh = document.createElement("div");
        renderTranscript(fresh, after, end);
        check(!frame.contains(old), "unsafe completion " + after.map((row) => row.itemId));
        check(frame.innerHTML === fresh.innerHTML, "stale completion");
      };
      for (const changed of [
        { ownerToken: "other" }, { context: { id: "other", scope: context.scope } },
        { context: { ...context, scope: "other" } },
      ]) fallback([first], [first], live, { ...done, ...changed });
      for (const missing of [{ ownerToken: undefined }, { context: undefined }])
        fallback([first], [first], { ...live, ...missing }, { ...done, ...missing });
      for (const patch of [
        { text: "수정된 답변" }, { turn: "b" }, { itemId: "new" }, { revision: 4 },
        { timestamp: first.timestamp + 1000 }, { sequence: 4 }, { shortened: true },
        { files: [{ name: "a.md", key: "attachment" }] }, { images: [{ key: "one" }] },
        { embeddedCalls: [{ kind: "tool", name: "shell" }] },
        { visuals: [{ line: 0, file: "chart.html", title: "chart" }] },
      ]) fallback([first], [{ ...first, ...patch }]);
      for (const text of [
        "반복된 $x$ 수식",
        "```math\ny = x + 1\n```",
        "~~~mermaid\nflowchart LR\nA-->B\n~~~",
        "그림 ![도면](docs/figure.png)",
        "전체 " + "가".repeat(11000),
      ]) {
        const entry = { ...first, text };
        fallback([entry], [{ ...entry, settled }]);
      }
      const duplicate = { ...thought, itemId: first.itemId };

      const reused = [duplicate, first];
      const reusedFrame = document.createElement("div");
      renderTranscript(reusedFrame, reused, live);
      const original = reusedFrame.querySelector(".reply");
      reused[0] = thought;
      renderTranscript(reusedFrame, reused, done);
      check(!reusedFrame.contains(original), "a reused input array concealed an earlier duplicate ID");
      fallback([duplicate, first], [duplicate, first]);
      fallback([duplicate, first], [thought, first]);
      fallback([thought, first], [duplicate, first]);
      const tool = { kind: "tool", itemId: "tool", name: "shell", turn: first.turn };
      fallback([first, tool, first], [thought, tool, first]);
      fallback([first, tool], [first, tool]);
      const visual = { ...first, visuals: [{ line: 0, file: "chart.html", title: "chart" }] };
      fallback([visual], [visual]);
      fallback([first, thought], [thought, first]);
      for (const change of [
        (row) => { row.hidden = true; },
        (row) => row.querySelector(".md-file").setAttribute("aria-busy", "true"),
        (row) => { row.querySelector(".md-bar button").textContent = "복사됨"; },
      ]) fallback([first], [first], live, done, change);
      const external = { ...first, text: "주소 https://example.org" };
      window.orca = { shell: { openExternal() { throw Error("unexpected action"); } } };
      fallback([external], [external], live, done, (row) => {
        row.querySelector(".md-link").title = "실패";
      });
      delete window.orca;
      for (const outcome of ["failed", "stopped"]) {
        const status = { ...settled, outcome };
        fallback([first], [{ ...first, settled: status }]);
        fallback([thought, first], [{ ...thought, settled: status }, first]);
      }
      for (const stage of ["initial", "appended", "refreshed"]) {
        const item = { ...first };
        const list = [item];
        const target = document.createElement("div");
        renderTranscript(target, list, live);
        if (stage !== "initial") {
          list[0] = { ...answer };
          check(appendTranscript(target, item, list[0]), "snapshot append");
        }
        list[0].text = "최종 교정";
        if (stage === "refreshed") renderTranscript(target, list, live);
        renderTranscript(target, list, done);
        check(target.querySelector(".prose").textContent === "최종 교정", "stale mutable reply");
      }
      const changed = { ...first, text: "원문\n\n마지막" };
      const box = document.createElement("div");
      renderTranscript(box, [changed], live);
      changed.text = "교정\n\n마지막";
      const continued = { ...changed, text: changed.text + " 문장" };
      appendTranscript(box, changed, continued);
      renderTranscript(box, [continued], done);
      check(box.querySelector(".prose").textContent === "교정마지막 문장", "missed edit before append");
      const retitled = { ...first };
      renderTranscript(box, [retitled], live);
      retitled.itemId = "other";
      const other = { ...retitled, text: answer.text };
      renderTranscript(box, [other], live);
      renderTranscript(box, [other], done);
      check(box.querySelector(".reply").dataset.messageId === "other", "inherited a stale identity");
      for (const kind of ["controls", "timed", "folded"]) {
        const before = kind === "folded" ? [thought, first] : [kind === "controls" ? answer : first];
        const end = kind === "timed" ? { ...done, onReply: undefined } : done;
        renderTranscript(stream, before, {
          ...live, startedAt: kind === "controls" ? undefined : Date.now(),
        });
        const row = stream.querySelector(".reply");
        check(!row.querySelector(".message-actions"), "premature actions");
        if (kind !== "controls") check(appendTranscript(stream, first, answer), "last append");
        const link = row.querySelector(".md-file");
        const pre = row.querySelector("pre");
        getSelection().selectAllChildren(link);
        pre.scrollLeft = 90;
        const after = kind === "folded" ? [{ ...thought, settled }, answer]
          : [kind === "timed" ? { ...answer, settled } : answer];
        renderTranscript(stream, structuredClone(after), end);
        renderTranscript(stream, structuredClone(after), end);
        check(link.isConnected && getSelection().toString() === "안내", kind + " lost selection");
        check(pre.isConnected && pre.scrollLeft === 90, kind + " lost code scroll");
        const fresh = document.createElement("div");
        renderTranscript(fresh, after, end);
        check(stream.innerHTML === fresh.innerHTML, kind + " changed the completed message");
      }
      const finder = createFind(
        stream, () => ({ ...context, entries: [thought, answer], active: true, older: false }),
        () => {}, () => {},
      );
      stream.before(finder.bar);
      finder.open();
      finder.update();
      await new Promise(requestAnimationFrame);
      check([...CSS.highlights.get("grid-find-active")][0].toString() === "안내", "lost search hit");
      finder.dispose();
      return { code, text: answer.text };
    });
    await page.locator("#code-stream .md-bar button").click();
    assert.equal(await page.evaluate(() => window.copied), finished.code);
    await page.locator('#code-stream [aria-label="메시지 복사"]').click();
    assert.equal(await page.evaluate(() => window.copied), finished.text);
    await page.locator('#code-stream [aria-label="답장"]').click();
    assert.deepEqual(await page.evaluate(() => window.reply), {
      author: "assistant", text: finished.text, current: true,
    });
    assert.deepEqual(errors, []);
    console.log(
      "PASS transcript appends, completion, Markdown parity, selection, controls and row observation",
    );
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
