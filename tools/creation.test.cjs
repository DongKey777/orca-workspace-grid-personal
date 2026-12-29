"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

function emptyHost(worktrees) {
  const sessions = [];
  const mutations = (testGrid.mutations = []);
  const handoffs = (testGrid.handoffs = []);
  const request = orca.plugin.request;
  const grants = new Map();
  let next = 0;
  function grant(action, workspaceId) {
    const token = "grant-" + next++;
    grants.set(token, { action, workspaceId, owner: testGrid.parentOwner });
    return token;
  }
  orca.plugin.request = async (method, input, options) => {
    if (method === "grid.list") {
      if (testGrid.holdCreatedList && sessions.length === 2)
        await new Promise((resolve) => (testGrid.releaseCreatedList = resolve));
      return { sessions: structuredClone(sessions) };
    }
    if (method === "grid.worktrees") {
      if (testGrid.holdWorktrees)
        await new Promise((resolve) => (testGrid.releaseWorktrees = resolve));
      return { worktrees: structuredClone(worktrees) };
    }
    if (method !== "grid.creation") return request(method, input, options);
    const { action, workspaceId, token, agent } = input;
    const target = worktrees.find((w) => w.workspaceId === workspaceId);
    if (action === "projectInfo")
      return { token: grant("project"), parentPath: "/projects", git: true };
    if (action === "chooseFolder") return { path: "/projects/Notes" };
    if (action === "worktreeInfo" && target) {
      if (token) {
        const origin = grants.get(token);
        if (origin?.action !== action || origin.workspaceId !== workspaceId ||
            origin.owner !== testGrid.parentOwner) throw { code: "conflict" };
        grants.delete(token);
      }
      return {
        token: grant("worktree", workspaceId), retry: grant("worktreeInfo", workspaceId), branch: "main",
      };
    }
    if (action === "agents" && target) {
      if (testGrid.holdAgents) await new Promise((resolve) => (testGrid.release = resolve));
      if (token) {
        const selected = grants.get(token);
        if (selected?.action !== "agents" || selected.workspaceId !== workspaceId)
          throw { code: "conflict" };
        grants.delete(token);
        handoffs.push(workspaceId);
      }
      return {
        token: grant("chat", workspaceId),
        agents: ["Claude", "Codex", "Opencode", "Pi", "Grok", "Gemini"].map((name) => ({
          id: name.toLowerCase(),
          name,
          default: name === "Claude",
        })),
      };
    }
    mutations.push(input);
    const permit = grants.get(token);
    if (!permit || permit.action !== action || permit.workspaceId !== workspaceId)
      throw { code: "conflict" };
    grants.delete(token);
    if (testGrid.fail) {
      const code = testGrid.fail;
      delete testGrid.fail;
      throw { code };
    }
    if (action === "project") {
      const { name, kind } = input.project;
      const projectId = "d".repeat(24);
      const id = "e".repeat(24);
      worktrees.push({
        projectId,
        project: name,
        workspaceId: id,
        workspace: "main",
        main: true,
        creation: kind,
      });
      return { projectId, workspaceId: id, name, selection: grant("agents", id) };
    }
    if (action === "worktree") {
      const id = (input.child ? "b" : "f").repeat(24);
      worktrees.push({
        ...target,
        workspaceId: id,
        workspace: input.name,
        main: false,
        parentWorkspaceId: input.child ? workspaceId : undefined,
      });
      return { workspaceId: id, name: input.name, selection: grant("agents", id) };
    }
    if (action === "chat") {
      if (testGrid.holdChat) await new Promise((resolve) => (testGrid.release = resolve));
      const id = "created-chat-" + sessions.length;
      sessions.push({
        ...target,
        id,
        title: target.workspace + " · " + agent,
        agent,
        state: "idle",
        updatedAt: Date.now(),
      });
      return { created: id };
    }
    throw Error("Unexpected creation operation");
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
    const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const picker = page.locator(".picker");
    const rail = page.locator(".session-rail");
    const dialog = page.locator("dialog.creation-dialog");
    const submit = dialog.locator(".creation-submit");
    const agent = (id) => dialog.locator('[data-agent="' + id + '"]');
    const pane = page.locator('.grid .pane[data-slot="0"]');
    const composer = pane.locator(".compose textarea:enabled");
    const mutations = () => page.evaluate(() => testGrid.mutations);
    const mount = async (worktrees, readOnly = false) => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      await page.evaluate(mockOrca, {
        saved: {
          seen: true,
          "grid.layout.v2.default": JSON.stringify({ version: 2, slots: [null], splits: {} }),
        },
        backups: {},
      });
      await page.evaluate(emptyHost, worktrees);
      if (readOnly)
        await page.evaluate(async () => {
          (await orca.document.session()).readOnly = true;
        });
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
      await pane.locator(readOnly ? ".pick:disabled" : ".pick:enabled").waitFor();
    };
    const selected = async (title) => {
      await dialog.waitFor({ state: "hidden" });
      await pane.locator(".choose").filter({ hasText: title }).waitFor();
      await composer.waitFor();
    };
    const project = (surface, name) =>
      surface.locator(".rail-project,.picker-project").filter({ hasText: name });
    const startChat = async (surface, name) => {
      const card = project(surface, name).locator(".lineage-card").first();
      await card.locator(".lineage-title").hover();
      await card.locator(".create-chat").click();
    };

    await mount([]);
    await pane.locator(".pick").click();
    await picker.locator(".create-project").click();
    await dialog.getByRole("button", { name: /새 프로젝트 만들기/ }).click();
    const name = dialog.locator('[name="name"]');
    await name.fill("First Project");
    await page.evaluate(() => (testGrid.fail = "already_exists"));
    await submit.click();
    await dialog.locator(".creation-error").filter({ hasText: /이미|존재/ }).waitFor();
    assert.equal(await name.inputValue(), "First Project");
    assert.equal((await mutations()).length, 1);
    await name.fill("새 프로젝트");
    await page.evaluate(() => (testGrid.holdWorktrees = true));
    await submit.click();
    const search = dialog.getByRole("textbox", { name: "에이전트 검색" });
    await page.waitForFunction(() => !!testGrid.releaseWorktrees);
    await search.waitFor();
    await page.evaluate(() => {
      testGrid.holdWorktrees = false;
      testGrid.releaseWorktrees();
    });
    await search.fill("code");
    await search.press("Enter");
    assert.equal(await agent("claude").isVisible(), false);
    assert.equal((await mutations()).length, 2);
    await agent("codex").click();
    await selected("main · codex");
    const first = await mutations();
    assert.deepEqual(first.map((m) => m.action), ["project", "project", "chat"]);
    assert.notEqual(first[0].token, first[1].token);
    assert.deepEqual(first[1].project, {
      mode: "new",
      parentPath: "/projects",
      name: "새 프로젝트",
      kind: "git",
    });
    assert.equal(first[2].workspaceId, "e".repeat(24));
    assert.equal(first[2].agent, "codex");
    assert.deepEqual(await page.evaluate(() => testGrid.handoffs), [first[2].workspaceId]);
    console.log("PASS empty picker creates a project, recovers from a name conflict and opens its first chat");

    const git = {
      projectId: "1".repeat(24),
      project: "Store",
      workspaceId: "2".repeat(24),
      workspace: "main",
      main: true,
      creation: "git",
    };
    const folder = {
      projectId: "3".repeat(24),
      project: "Notes",
      workspaceId: "4".repeat(24),
      workspace: "Notes",
      main: true,
      creation: "folder",
    };
    await mount([git, folder]);
    await page.locator(".grid-toggle").click();
    await rail.locator(".create-project").click();
    await dialog.getByRole("button", { name: /폴더 찾아보기/ }).click();
    await submit.waitFor();
    assert.equal(await dialog.locator('[name="path"]').inputValue(), "/projects/Notes");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await startChat(rail, "Store");
    await agent("codex").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await mutations(), []);
    await startChat(rail, "Store");
    await page.evaluate(() => (testGrid.holdChat = true));
    await agent("codex").dblclick();
    await page.waitForFunction(() => !!testGrid.release);
    await page.evaluate(() => {
      testGrid.holdChat = false;
      testGrid.release();
    });
    await selected("main · codex");
    const created = await mutations();
    assert.equal(created.length, 1);
    assert.equal(created[0].workspaceId, git.workspaceId);
    assert.equal(created[0].agent, "codex");
    console.log("PASS empty projects appear before the first chat, Escape cancels, double-click launches once");

    await composer.fill("보관할 초안");
    await pane.locator(".new-tab").click();
    await startChat(picker, "Notes");
    await agent("claude").click();
    await selected("Notes · claude");
    assert.equal((await mutations())[1].workspaceId, folder.workspaceId);
    assert.equal(await composer.inputValue(), "");
    await pane.locator(".tab-go").filter({ hasText: "main · codex" }).click();
    assert.equal(await composer.inputValue(), "보관할 초안");
    console.log("PASS new-tab picker targets the empty folder and preserves the previous draft");

    if (!(await rail.isVisible())) await page.locator(".grid-toggle").click();
    const store = project(rail, "Store");
    await store.locator(".rail-project-heading").hover();
    await store.locator(".create-worktree").click();
    await name.fill("feature-search");
    await submit.click();
    await agent("codex").click();
    await selected("feature-search · codex");
    const actions = await mutations();
    assert.deepEqual(actions.map((m) => m.action), ["chat", "chat", "worktree", "chat"]);
    assert.equal(actions[2].workspaceId, git.workspaceId);
    assert.equal(actions[2].name, "feature-search");
    assert.equal(actions[2].child, false);
    assert.equal(actions[3].workspaceId, "f".repeat(24));
    await pane.locator(".tab-go").filter({ hasText: "main · codex" }).click();
    assert.equal(await composer.inputValue(), "보관할 초안");
    console.log("PASS worktree creation opens a new chat in that worktree and keeps the source tab");

    await pane.locator(".new-tab").click();
    const storePicker = project(picker, "Store");
    await storePicker.locator(".picker-heading").hover();
    await storePicker.locator(".project-actions").click();
    await page.locator(".creation-menu .create-chat").click();
    await agent("claude").click();
    await selected("main · claude");
    assert.equal((await mutations()).at(-1).workspaceId, git.workspaceId);

    const feature = store.locator(".lineage-card").filter({ hasText: "feature-search" });
    await feature.locator(".lineage-title").hover();
    await feature.locator(".workspace-actions").click();
    await page.locator(".creation-menu .create-child").click();
    await name.fill("search-docs");
    await dialog.locator('[name="baseBranch"]').fill("feature-search");
    await submit.click();
    await agent("codex").click();
    await selected("search-docs · codex");
    const [child, chat] = (await mutations()).slice(-2);
    assert.equal(child.workspaceId, "f".repeat(24));
    assert.equal(child.child, true);
    assert.equal(child.baseBranch, "feature-search");
    assert.equal(chat.workspaceId, "b".repeat(24));
    assert.deepEqual(await page.evaluate(() => testGrid.handoffs), ["f".repeat(24), "b".repeat(24)]);
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    console.log("PASS project menu targets main and child workspace targets the chosen parent");

    await rail.locator(".create-project").click();
    await dialog.getByRole("button", { name: /URL에서 복제/ }).click();
    await dialog.locator('[name="url"]').fill("https://example.org/team/sample.git");
    assert.equal(await name.inputValue(), "sample");
    const before = (await mutations()).length;
    await page.evaluate(() => (testGrid.fail = "timeout"));
    await submit.click();
    await dialog.getByRole("alert").filter({ hasText: /확인/ }).waitFor();
    assert.equal(await submit.isVisible(), false);
    await dialog.locator(".creation-done").click();
    assert.equal((await mutations()).length, before + 1);
    assert.deepEqual((await mutations()).at(-1).project, {
      mode: "clone",
      url: "https://example.org/team/sample.git",
      parentPath: "/projects",
      name: "sample",
    });
    for (const code of ["conflict", "cancelled"]) {
      await mount([git]);
      await page.locator(".grid-toggle").click();
      const repo = project(rail, "Store");
      await repo.locator(".rail-project-heading").hover();
      await repo.locator(".create-worktree").click();
      await name.fill("feature");
      await page.evaluate((error) => (testGrid.fail = error), code);
      await submit.click();
      await dialog.getByRole("alert").filter({ hasText: /목록/ }).waitFor();
      assert.equal(await submit.count(), 0);
      await dialog.locator(".creation-done").click();
      assert.equal((await mutations()).length, 1);
    }
    console.log("PASS a conflict or lost cancellation ends the worktree action without granting it again");

    for (const replaced of [false, true]) {
      await mount([git, { ...git, workspace: "feature-retry", workspaceId: "6".repeat(24), main: false }]);
      await page.evaluate(() => (testGrid.parentOwner = "A"));
      await page.locator(".grid-toggle").click();
      const parent = project(rail, "Store").locator(".lineage-card").filter({ hasText: "feature-retry" });
      await parent.locator(".lineage-title").hover();
      await parent.locator(".workspace-actions").click();
      await page.locator(".creation-menu .create-child").click();
      await name.fill(".git");
      await page.evaluate(() => (testGrid.fail = "invalid_params"));
      await submit.click();
      await dialog.getByRole("alert").filter({ hasText: /이름/ }).waitFor();
      if (replaced) await page.evaluate(() => (testGrid.parentOwner = "B"));
      await name.fill("corrected-child");
      await submit.click();
      if (replaced) {
        await dialog.getByRole("alert").filter({ hasText: /목록/ }).waitFor();
        assert.equal(await submit.count(), 0);
        assert.equal((await mutations()).length, 1);
      } else {
        await agent("codex").waitFor();
        const attempts = await mutations();
        assert.equal(attempts.length, 2);
        assert.equal(attempts[1].name, "corrected-child");
        assert.notEqual(attempts[0].token, attempts[1].token);
      }
      await dialog.locator(".creation-done").click();
    }
    console.log("PASS editing an invalid child worktree name cannot redirect the action to a replacement parent");

    await mount([git, folder]);
    await page.locator(".grid-toggle").click();
    await startChat(rail, "Store");
    await agent("codex").click();
    await selected("main · codex");
    if (!(await rail.isVisible())) await page.locator(".grid-toggle").click();
    await page.evaluate(() => (testGrid.holdCreatedList = true));
    await startChat(rail, "Notes");
    await agent("claude").click();
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !!testGrid.releaseCreatedList);
    await composer.click();
    await page.keyboard.insertText("기존 초안 ");
    const cdp = await context.newCDPSession(page);
    const composing = (text) => cdp.send("Input.imeSetComposition", {
      text, selectionStart: text.length, selectionEnd: text.length,
    });
    await composing("ㅎ");
    await page.evaluate(() => {
      testGrid.holdCreatedList = false;
      testGrid.releaseCreatedList();
    });
    await rail.locator(".rail-session").filter({ hasText: "Notes · claude" }).waitFor();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await composer.evaluate((field) => document.activeElement === field), true);
    assert.equal(await composer.inputValue(), "기존 초안 ㅎ");
    await composing("한");
    await cdp.send("Input.insertText", { text: "한" });
    assert.equal(await composer.inputValue(), "기존 초안 한");
    await pane.locator(".choose").filter({ hasText: "main · codex" }).waitFor();
    assert.equal((await mutations()).length, 2);
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    await cdp.detach();
    console.log("PASS a late session list cannot steal focus or a composing draft from the original chat");

    for (const hold of ["holdAgents", "holdChat"]) {
      await mount([git]);
      await page.locator(".grid-toggle").click();
      await page.evaluate((key) => (testGrid[key] = true), hold);
      await startChat(rail, "Store");
      if (hold === "holdChat") await agent("codex").click();
      await page.waitForFunction(() => !!testGrid.release);
      await page.evaluate(() => {
        testGrid.replaceDocument("");
        testGrid.release();
      });
      await dialog.waitFor({ state: "hidden" });
      await pane.locator(".pick:enabled").waitFor();
      assert.equal(await pane.locator(".compose textarea:enabled").count(), 0);
      assert.equal((await mutations()).length, hold === "holdChat" ? 1 : 0);
    }
    console.log("PASS a replaced board cannot activate a late agent list or created tab");

    await mount([git], true);
    await page.locator(".grid-toggle").click();
    await project(rail, "Store").waitFor();
    const actionsAvailable = rail.locator(":is(.create-project,.create-chat,.create-worktree):visible:enabled");
    assert.equal(await actionsAvailable.count(), 0);
    assert.deepEqual(await mutations(), []);
    assert.deepEqual(errors, []);
    console.log("PASS an uncertain clone cannot be replayed and a read-only grid offers no create actions");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
