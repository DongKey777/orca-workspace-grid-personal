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
        import { appendTranscript, renderTranscript, transcriptCss } from "./transcript";
        import { createFind } from "./find";
        window.testApi = { appendTranscript, renderTranscript, createFind, transcriptCss };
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
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(`
      <style>.tool-detail{max-height:30px;overflow:auto}</style>
      <main><div class="transcript"></div></main><textarea>아나</textarea>
    `);
    await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => window.testApi);
    await page.evaluate(async () => {
      const { appendTranscript, renderTranscript, createFind } = window.testApi;
      const stream = document.querySelector(".transcript");
      const options = {
        state: "working",
        activeTurn: "turn",
        context: { id: "chat", scope: "scope" },
        ownerToken: "owner",
        truncated: false,
      };
      const check = (condition, reason) => {
        if (!condition) throw Error(reason);
      };
      const frame = () => new Promise(requestAnimationFrame);
      const line = (n) => stream.querySelector('[data-tool-id="c' + n + '"]');
      const group = () => stream.querySelector(".tool-group.live");
      const draw = (entries, changes) =>
        renderTranscript(stream, entries, { ...options, ...changes });
      const rows = (first, last) =>
        Array.from({ length: last - first + 1 }, (_, i) => {
          const n = first + i;
          return {
            itemId: "c" + n,
            sequence: n,
            turn: "turn",
            kind: "tool",
            name: "shell",
            detail: "echo " + n,
            output: "output-" + n + "\n" + "line\n".repeat(12),
            revision: n === last ? 1 : 2,
            state: n === last ? "running" : "completed",
          };
        });
      const intro = {
        itemId: "intro",
        kind: "message",
        role: "assistant",
        turn: "earlier",
        text: "참고 [파일](docs/readme.md)",
      };
      const before = rows(1, 3);
      draw([intro, ...before]);
      const head = line(1);
      const anchor = stream.querySelector("button[data-file-href]");
      getSelection().selectAllChildren(anchor);
      const next = rows(1, 5);
      draw([intro, ...next]);
      check(line(1) === head, "growing run replaced an unchanged command");
      check(anchor.isConnected && getSelection().toString() === "파일", "lost selected link text");
      check(group().querySelector(".tool-latest").textContent === "echo 5", "stale summary");
      check(!line(3).querySelector(".tool-state"), "previous command still running");
      check(!group().querySelector("pre"), "closed output rendered eagerly");
      const summary = group().firstElementChild;
      summary.focus();
      draw(rows(1, 100));
      check(document.activeElement === summary, "lost keyboard focus on the closed summary");
      const input = document.querySelector("textarea");
      input.focus();
      input.setSelectionRange(1, 2);
      const retained = Array.from({ length: 98 }, (_, i) => line(i + 2));
      const current = rows(2, 101);
      draw(current, { truncated: true });
      check(!line(1) && !head.isConnected, "expired command still present");
      check(
        retained.every((el, i) => el && line(i + 2) === el),
        "lost rows at the 100-entry boundary",
      );
      const visibleRows = Array.from(group().querySelectorAll(".tool-entry"));
      check(
        visibleRows.length === current.length &&
          visibleRows.every(
            (el, i) =>
              el.dataset.toolId === current[i].itemId &&
              el.querySelector(".tool-target").textContent === current[i].detail,
          ),
        "misordered commands at the 100-entry boundary",
      );
      check(
        document.activeElement === input &&
          input.value === "아나" &&
          input.selectionStart === 1 &&
          input.selectionEnd === 2,
        "changed the active draft",
      );
      const old = current.at(-1);
      const growing = { ...old, revision: 2, output: old.output + "미리보기" };
      check(appendTranscript(stream, old, growing), "closed append was rejected");
      current[current.length - 1] = growing;
      check(!line(101).querySelector("pre"), "closed append expanded output");
      const finder = createFind(
        stream,
        () => ({ ...options.context, entries: current, active: true, older: false }),
        () => {},
        () => {},
      );
      stream.parentElement.prepend(finder.bar);
      finder.open();
      const query = finder.bar.querySelector("input");
      query.value = "output-28";
      query.dispatchEvent(new Event("input"));
      check(group().open && line(28).open, "search did not expose retained output");
      finder.dispose();
      line(101).open = true;
      await frame();
      await frame();
      const output = (n) => line(n).querySelector("pre:last-of-type");
      check(output(28)?.textContent === current[26].output, "retained detail lost its source");
      check(output(101)?.textContent === growing.output, "closed append lost its new text");
      const visible = { ...growing, revision: 3, output: growing.output + " 갱신" };
      check(appendTranscript(stream, growing, visible), "open append was rejected");
      check(output(101).textContent === visible.output, "open output did not update");
      output(28).scrollTop = 32;
      draw(rows(3, 102));
      await frame();
      check(
        group().open && line(28).open && output(28).scrollTop === 32,
        "lost open detail scroll",
      );
      const retired = line(28);
      const newOwner = rows(3, 102);
      newOwner[25].output = "new owner";
      draw(newOwner, { ownerToken: "another" });
      await frame();
      check(
        !retired.isConnected && group().open && line(28).open,
        "lost disclosure on agent change",
      );
      check(output(28)?.textContent === "new owner", "did not show the revalidated output");
      draw(newOwner, { context: { id: "chat", scope: "replacement" }, ownerToken: "another" });
      check(!group().open && !line(28).open, "opened a different conversation");

      for (const changed of [
        { context: { id: "other", scope: "scope" } },
        { context: { id: "chat", scope: "other" } },
        { ownerToken: "another" },
        { ownerToken: undefined },
      ]) {
        draw(rows(201, 204));
        const prior = line(201);
        draw(rows(201, 204), changed);
        check(!prior.isConnected, "reused rows across a change of owner");
      }
      draw(rows(201, 204), { ownerToken: undefined });
      const unowned = line(201);
      draw(rows(201, 205), { ownerToken: undefined });
      check(!unowned.isConnected, "extended a run without an owner");
      const results = rows(301, 305);
      results[1].state = "failed";
      results[2].state = "interrupted";
      draw(results);
      const failed = line(302);
      draw([...results.slice(1, 4), ...rows(305, 306)]);
      check(line(302) === failed, "replaced retained failed command");
      check(group().querySelector(".tool-title").textContent === "명령 5개 실행 중", "wrong count");
      check(group().querySelector(".tool-count").textContent === "· 1 실패, 1 중단됨", "lost status");
      check(group().querySelector(".tool-latest").textContent === "echo 306", "stale preview");
      draw(rows(1, 4));
      const revised = rows(1, 5);
      revised[0].file = "docs/new.md";
      draw(revised);
      group().open = line(1).open = true;
      await frame();
      await frame();
      const link = line(1).querySelector("[data-file-href]");
      check(link?.dataset.fileHref === "docs/new.md", "file link lost on fallback");
      check(link.closest("[data-tool-id]").dataset.toolId === "c1", "wrong file source");
    });
    assert.deepEqual(errors, []);
    console.log("PASS shell row reuse, rolling history, search, appends, selection and ownership");
    await page.addStyleTag({ content: await page.evaluate(() => testApi.transcriptCss) });
    await page.evaluate(async () => {
      const { appendTranscript, renderTranscript, createFind } = window.testApi;
      const frame = () => new Promise(requestAnimationFrame);
      const check = (ok, reason) => { if (!ok) throw Error(reason); };
      const stream = document.createElement("div");
      stream.className = "transcript";
      stream.style.cssText = "width:283.125px; height:420px; overflow:auto";
      document.body.replaceChildren(stream);
      const context = { id: "chat", scope: "scope" };
      const options = { state: "working", truncated: false, context };
      let current = {
        kind: "message", role: "assistant", itemId: "tail",
        text: Array.from({ length: 1300 }, (_, i) => "한글 " + i + " document ").join(""),
      };
      renderTranscript(stream, [current], options);
      const append = (suffix = " 마지막 글자 💬") => {
        const next = { ...current, text: current.text + suffix };
        check(appendTranscript(stream, current, next), "rejected a long reply");
        current = next;
      };
      append();
      await frame();
      await frame();
      const body = stream.querySelector(".plain-block");
      const prefix = body.firstElementChild;
      check(prefix && prefix.clientWidth > 0, "no stable lines");
      const at = prefix.textContent.length;
      const query = current.text.slice(at - 16, at + 16);
      const finder = createFind(
        stream, () => ({ ...context, entries: [current], active: true, older: false }),
        () => {}, () => {},
      );
      stream.before(finder.bar);
      finder.open();
      const field = finder.bar.querySelector("input");
      field.value = query;
      field.dispatchEvent(new Event("input"));
      await frame();
      check(finder.bar.querySelector('[role="status"]').textContent === "1 / 1", "split search");
      check([...CSS.highlights.get("grid-find-active")][0].toString() === query, "split range");
      finder.dispose();
      const selection = getSelection();
      selection.setBaseAndExtent(prefix.firstChild, at - 16, body.lastChild, 16);
      check(selection.toString() === query, "split copy");
      stream.style.width = "283.375px";
      for (let i = 0; i < 4; i++) await frame();
      check(getComputedStyle(prefix).display === "inline", "stale wrap after fractional resize");
      append();
      check(selection.toString() === query, "lost selection after resizing and appending");
      selection.removeAllRanges();
      append();
      append();
      await frame();
      await frame();
      stream.style.setProperty("--chat-size", "17px");
      for (let i = 0; i < 4; i++) await frame();
      append();
      const visible = stream.querySelector(".plain-block");
      check(visible.innerText === current.text && visible.textContent === current.text, "reply changed");
      const reference = visible.cloneNode(false);
      reference.textContent = current.text;
      visible.after(reference);
      check(reference.clientHeight === visible.clientHeight, "wrong wrapping after font change");
      reference.remove();
      append();
      append(" עברית العربية");
      check(!visible.hasAttribute("data-wrapped"), "kept separate bidi contexts");
      check(visible.innerText === current.text, "mixed-direction reply changed");
    });
    assert.deepEqual(errors, []);
    console.log("PASS search, copy and selection across long reply lines and a width change");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
