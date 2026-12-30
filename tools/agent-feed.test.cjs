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
        import { renderTranscript, transcriptCss } from "./transcript";
        import * as agentDetails from "./transcript-details";
        import { createWorkerDock } from "./worker-dock";
        const style = document.createElement("style");
        style.textContent = transcriptCss + ".agent-feed {max-height: 100px !important}";
        document.head.append(style);
        const stream = document.querySelector(".transcript");
        const dock = createWorkerDock(stream);
        document.body.append(dock.node);
        const member = key => ({ key, label: key, groupKey: "team", state: "working" });
        dock.update([{ ...member("a"), kind: "agent" }], "scope");
        const notice = { kind: "subagent", roster: [member("a"), member("b")] };
        const marker = token => ({kind:"subagent", agentKey:"a", agentFeed:token.repeat(64)});
        const child = (itemId, text, sequence) => ({
          kind:"subagent", role:"assistant", agentKey:"a", itemId, text, sequence
        });
        const inline = { ...child("inline", "inline activity"), agentKey: "b" };
        const requests = [];
        window.orca = {plugin: {request: (name,input,{signal}={}) =>
          new Promise((resolve,reject) => requests.push({name,input,signal,resolve,reject}))
        }};
        function render(tokens, scope = "scope", ownerToken = "owner") {
          renderTranscript(stream, [notice, ...tokens.map(marker), inline], {
            state: "working", truncated: false, context: { id: "chat", scope }, ownerToken
          });
        }
        Object.assign(window, { render, requests, child, stream, renderTranscript, agentDetails });
        render(["a"]);
      `,
      resolveDir: join(__dirname, "../editor"),
    },
    bundle: true,
    write: false,
    platform: "browser",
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
    page.setDefaultTimeout(3000);
    await page.setContent('<main class="pane"><div class="transcript"></div></main>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const panel = page.locator('[data-agent="a"]');
    const steps = panel.locator(".agent-step");
    const calls = () => page.evaluate(() => requests.map(({ name, input }) => [name, input]));
    assert.deepEqual(await calls(), []);
    assert.equal(await page.locator(".agent-step").count(), 0, "closed panels rendered child rows");
    await page.locator("[data-worker-dock-pill]").click();
    await page.locator('[data-worker-dock-row="a"]').click();
    await page.waitForFunction(() => requests.length);
    assert.deepEqual(await calls(), [
      ["grid.agentRows", { id: "chat", scope: "scope", token: "a".repeat(64), offset: 0 }],
    ]);
    assert.equal(await panel.locator("summary:focus").count(), 1);
    await page.evaluate(() => requests[0].resolve({ entries: [child("a1", "first step", 2)], next: 1 }));
    await page.waitForFunction(() => requests.length === 2);
    assert.equal((await calls())[1][1].offset, 1);
    assert.equal(await steps.count(), 1, "first page remained blank while waiting for the next");
    assert.equal(await panel.locator(".agent-feed").getAttribute("aria-busy"), "true");
    await page.evaluate(() => requests[1].resolve({ entries: [child("a2", "second step", 4)] }));
    await steps.filter({ hasText: "second step" }).waitFor();
    assert.deepEqual(await steps.evaluateAll((rows) => rows.map((x) => x.dataset.itemId)), ["a1", "a2"]);
    const inline = page.locator('[data-agent="b"]');
    await inline.locator("summary").press("Enter");
    await inline.getByText("inline activity", { exact: true }).waitFor();
    await inline.locator("summary .agent-name").evaluate((name) =>
      getSelection().selectAllChildren(name)
    );
    await page.evaluate(() => {
      render(["b", "a"]);
      render(["b", "a"]);
    });
    await page.waitForFunction(() => requests.length === 3);
    assert.equal((await calls())[2][1].token, "b".repeat(64));
    await page.evaluate(() => requests[2].resolve({
      entries: [
        child("b", "first older", 1), child("a1", "obsolete overlap", 2),
        child("c", "third activity", 3),
      ],
    }));
    await steps.filter({ hasText: "third activity" }).waitFor();
    assert.deepEqual(await steps.evaluateAll((rows) => rows.map((x) => x.dataset.itemId)), ["b", "a1", "c", "a2"]);
    assert.doesNotMatch(await panel.textContent(), /obsolete/);
    assert.equal(await inline.locator("summary:focus").count(), 1, "lost keyboard focus on sibling update");
    assert.equal(await page.evaluate(() => getSelection().toString()), "b", "lost selected sibling name");
    const selected = await panel.evaluate((box) => {
      const text = box.querySelector('[data-item-id="a1"] p').firstChild;
      const body = box.querySelector(".agent-feed");
      getSelection().setBaseAndExtent(text, 0, text, 5);
      body.scrollTop = 24;
      window.panel = box;
      render(["b", "c"]);
      return [body.scrollTop, getSelection().toString()];
    });
    assert.deepEqual(selected, [24, "first"]);
    await page.waitForFunction(() => requests.length === 4);
    await page.evaluate(() => requests[3].resolve({
      entries: [
        child("a1", "first step", 2), child("a2", "second step", 4),
        { ...child("a3", "short message", 5), revision: 2, shortened: true },
      ],
    }));
    const reveal = panel.getByRole("button", { name: "전체 메시지 표시" });
    await reveal.waitFor();
    assert.deepEqual(await panel.evaluate((box) => [
      box === window.panel && box.open, box.querySelector(".agent-feed").scrollTop, getSelection().toString()
    ]), [true, 24, "first"], "live update lost disclosure, scroll or selection");
    await reveal.click();
    assert.deepEqual((await calls())[4], [
      "grid.historyDetail", { id: "chat", scope: "scope", itemId: "a3", revision: 2, offset: 0 },
    ]);
    await page.evaluate(() => {
      const content = JSON.stringify({ text: "unabridged message", partial: false });
      requests[4].resolve({ content, offset: 0, total: content.length, digest: "hash" });
    });
    await panel.getByText("unabridged message").waitFor();

    await page.evaluate(() => render(["d"]));
    await page.waitForFunction(() => requests.length === 6);
    await page.evaluate(() => requests[5].resolve({ entries: [] }));
    const retry = panel.getByRole("button", { name: "다시 불러오기" });
    await retry.waitFor();
    assert.equal(await steps.count(), 0, "showed stale activities after failure");
    await retry.press("Enter");
    await page.waitForFunction(() => requests.length === 7);
    await page.evaluate(() => requests[6].resolve({ entries: [child("d", "recovered")] }));
    await panel.getByText("recovered").waitFor();
    assert.equal(await panel.locator("summary:focus").count(), 1, "retry dropped keyboard focus");

    await page.evaluate(() => render(["e"]));
    await page.waitForFunction(() => requests.length === 8);
    await panel.locator("summary").press("Space");
    await page.waitForFunction(() => requests[7].signal.aborted);
    await page.evaluate(() => {
      requests[7].resolve({ entries: [child("e", "late")], next: 1 });
      render(["f"]);
    });
    await panel.locator("summary").press("Space");
    await page.waitForFunction(() => requests.length === 9);
    assert.equal((await calls())[8][1].token, "f".repeat(64));
    await page.evaluate(() => {
      render(["f"], "scope", "new owner");
      requests[8].resolve({ entries: [child("e", "old owner")], next: 1 });
    });
    assert.equal(await page.evaluate(() => requests[8].signal.aborted), true);
    assert.equal(await panel.evaluate((box) => box.open), false);
    assert.equal(await steps.count(), 0);

    await page.locator(".agent-cluster > summary").press("Enter");
    await panel.locator("summary").press("Enter");
    await page.waitForFunction(() => requests.length === 10);
    await page.evaluate(() => {
      render(["c"], "scope", "new owner");
      requests[9].resolve({ entries: [child("old", "superseded token")], next: 1 });
    });
    await page.waitForFunction(() => requests.length === 11);
    assert.equal((await calls())[10][1].token, "c".repeat(64));
    assert.equal(await page.evaluate(() => requests[9].signal.aborted), true);
    assert.equal(await steps.count(), 0);
    await page.evaluate(() => {
      renderTranscript(stream, [], {
        context: { id: "chat", scope: "scope" }, ownerToken: "new owner", state: "done", truncated: false
      });
    });
    assert.equal(await page.evaluate(() => requests[10].signal.aborted), true, "removed agent read is still running");
    await page.evaluate(() => render(["a"], ""));
    await page.locator(".agent-cluster > summary").press("Enter");
    await panel.locator("summary").press("Enter");
    await page.waitForFunction(() => requests.length > 11 || document.querySelector(".agent-feed button"));
    assert.equal((await calls()).length, 11, "read without a current scope");
    await retry.waitFor();
    await page.evaluate(() => {
      requests.length = 0;
      render(["b", "c"]);
    });
    await page.locator(".agent-cluster > summary").press("Enter");
    await panel.locator("summary").press("Enter");
    await page.waitForFunction(() => requests.length === 1);
    await page.evaluate(() => requests[0].reject(Error("older feed offline")));
    await page.waitForFunction(() => requests.length === 2);
    await page.evaluate(() => requests[1].resolve({ entries: [child("current", "current activity", 9)] }));
    await retry.waitFor();
    await panel.getByText("current activity").waitFor();
    await retry.click();
    await page.waitForFunction(() => requests.length === 3);
    assert.equal((await calls())[2][1].token, "b".repeat(64));
    await page.evaluate(() => requests[2].resolve({ entries: [child("earlier", "older activity", 3)] }));
    await panel.getByText("older activity").waitFor();
    assert.equal((await calls()).length, 3, "retried the successful current token");
    assert.equal(await steps.count(), 2);
    // A new owner starts with fresh disclosures. Search may materialize the
    // closed inline feed, but dismissing search must return its memory.
    await page.evaluate(async () => {
      requests.length = 0;
      render(["b"], "scope", "other");
      await agentDetails.loadAgentSearch(stream.querySelector('[data-agent="b"]'), new AbortController().signal);
    });
    assert.equal(await inline.locator(".agent-step").count(), 1);
    await page.evaluate(() => agentDetails.releaseAgentSearch(stream));
    assert.equal(await inline.locator(".agent-step").count(), 0, "closed search content survived dismissal");
    await page.locator(".agent-cluster > summary").press("Enter");
    await panel.locator("summary").press("Enter");
    await page.waitForFunction(() => requests.length === 1);
    await page.evaluate(() => requests[0].resolve({ entries: [child("a", "page one")], next: 1 }));
    await page.waitForFunction(() => requests.length === 2);
    await page.evaluate(() => {
      render(["d"], "scope", "other");
      requests[1].resolve({ entries: [child("b", "superseded page two")] });
    });
    await page.waitForFunction(() => requests.length === 3);
    await panel.getByText("page one", { exact: true }).waitFor();
    await page.evaluate(() => requests[2].resolve({ entries: [child("a", "new page one")], next: 1 }));
    await page.waitForFunction(() => requests.length === 4);
    await panel.getByText("new page one", { exact: true }).waitFor();
    await page.evaluate(() => {
      stream.parentElement.hidden = true;
      agentDetails.clearAgentLoads(stream);
      requests[3].resolve({ entries: [child("b", "hidden page two")], next: 2 });
    });
    assert.equal(await page.evaluate(() => requests[3].signal.aborted), true);
    assert.equal((await calls()).length, 4, "hidden pane kept reading");
    await page.evaluate(() => {
      stream.parentElement.hidden = false;
      agentDetails.resumeAgentLoads(stream);
    });
    await page.waitForFunction(() => requests.length === 5);
    assert.equal((await calls())[4][1].offset, 1, "repeated the validated first page");
    await page.evaluate(() => requests[4].resolve({ entries: [child("b", "visible page two")] }));
    await panel.getByText("visible page two").waitFor();
    await panel.locator("summary").press("Space");
    await page.evaluate(() => agentDetails.releaseAgentSearch(stream));
    assert.equal(await steps.count(), 2, "discarded an explicitly opened panel");
    assert.deepEqual(errors, []);
    console.log("PASS lazy agent activity, worker dock, overlap, selection, retry and cancellation");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
