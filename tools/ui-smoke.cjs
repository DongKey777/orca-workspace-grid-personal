"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");
const { build } = require("esbuild");

function mockOrca({ saved, remembered, backups }) {
  const batches = new Map();
  const sessions = ["First", "Second", "Third"].map((title, i) => ({
    id: "example-chat-" + i,
    title,
    agent: "codex",
    workspace: "main",
    project: i < 2 ? "Demo" : "Library",
    state: "done",
    updatedAt: Date.now() - i * 1000,
  }));
  const storage = { ...saved };
  const test = (window.testGrid = {
    storage,
    reads: [],
    actions: [],
    sends: [],
    files: [],
    previews: [],
    backups,
    stops: [],
  });
  const disposable = () => ({ dispose() {} });
  const doc = {
    value: "",
    readOnly: false,
    onReplace(handler) {
      test.replaceDocument = handler;
      return disposable();
    },
    dispose() {},
  };
  window.orca = {
    document: { session: async () => doc },
    host: { has: () => false },
    storage: {
      get: async (key) => storage[key] ?? null,
      set: async (key, value) => {
        storage[key] = value;
      },
      onDidChange: disposable,
    },
    plugin: {
      on(event, handler) {
        if (event === "grid.changed") test.changed = handler;
        if (event === "grid.updateChanged") test.updateChanged = handler;
        return disposable();
      },
      async request(method, a) {
        switch (method) {
          case "grid.backup": {
            // In-memory host facade only. Never persist draft text to layout storage.
            if (a.action === "list")
              return {
                identities: Object.values(test.backups)
                  .filter((v) => v.kind === a.kind && v.content !== undefined)
                  .map((v) => v.identity),
              };
            const key = JSON.stringify([a.kind, a.identity]);
            const prev = test.backups[key] ?? { revision: "initial" };
            if (a.action === "read") return { ...prev, persistent: true };
            if (a.revision !== prev.revision)
              throw Object.assign(Error("conflict"), { code: "conflict" });
            const revision = prev.revision + "1";
            if (a.action === "clear") {
              test.backups[key] = { revision };
              return { revision, persistent: true };
            }
            if (a.action !== "write") throw Error("Unexpected backup operation");
            const batch = batches.get(a.nonce) ?? "";
            if (a.offset !== batch.length) throw Error("Out of sequence");
            const bytes = batch + atob(a.content);
            if (bytes.length < a.size) {
              batches.set(a.nonce, bytes);
              return { received: bytes.length };
            }
            batches.delete(a.nonce);
            test.backups[key] = {
              revision,
              content: btoa(bytes),
              metadata: a.metadata,
              kind: a.kind,
              identity: a.identity,
            };
            return { revision, persistent: true, received: bytes.length };
          }
          case "grid.stop":
            test.stops.push(a);
            return { stopped: true };
          case "grid.visible":
            return {};
          case "grid.update": {
            if (a.action === "status") return { updated: !storage.release };
            if (a.action === "realtime") {
              test.actions.push(a);
              storage.realtime = a.enabled ? "connecting" : "off";
            }
            if (a.action === "check" || a.action === "realtime") {
              const offer = storage.release
                ? { current: "0.18.29", latest: storage.release, until: Date.now() + 86400000 }
                : {};
              if (storage.realtime) offer.realtime = storage.realtime;
              return offer;
            }
            test.actions.push(a);
            delete storage.release;
            throw Error("worker replaced");
          }
          case "grid.list":
            return { sessions };
          case "grid.welcome":
            if (a.action === "shown") storage.seen = true;
            return { show: a.action === "claim" && !storage.seen && !remembered };
          case "grid.stream":
            test.actions.push(a.action);
            if (a.action === "disconnect") remembered = false;
            return {
              connected: false,
              configured: remembered,
              saved: remembered,
              issue: remembered ? "restore_failed" : undefined,
              canSave: true,
              auto: !remembered,
            };
          case "grid.read":
            test.reads.push(a.id);
            if (test.readFailure === a.id) throw { code: "conflict" };
            if (test.liveId === a.id)
              return {
                id: a.id,
                live: true,
                scope: a.id,
                version: "snapshot",
                liveRevision: "base",
                state: "working",
                entries: [
                  { kind: "message", role: "assistant", itemId: "reply", text: test.liveText },
                ],
                truncated: false,
                ...test.timeline,
              };
            return {
              id: a.id,
              version: test.update ?? "1",
              state: test.working ? "working" : "done",
              turnKey: test.working ? "mock-turn" : undefined,
              scope: a.id,
              draftKey: a.id + "-draft",
              queue: { key: "a".repeat(64), cards: [] },
              entries: [
                {
                  kind: "message",
                  role: "user",
                  text: "문서 확인",
                  files: [{ name: "sample.txt", key: "fixture" }],
                },
                {
                  kind: "tool",
                  name: "Diff",
                  state: "completed",
                  changed: [
                    { path: "docs/new.md", deleted: false },
                    { path: "old.ts", deleted: true },
                  ],
                  turn: "change",
                  settled: { seconds: 2, outcome: "done" },
                },
                {
                  kind: "message",
                  role: "assistant",
                  turn: "change",
                  text:
                    (test.update ?? "") +
                    "**[README 초안](file:///project/README.md)** · [한글 경로](./문서%20(예시).md#L3C2)\n\n\x60src/index.ts:5\x60, docs/guide.md. [제외](javascript:bad)\n\n\x60\x60\x60txt\nexample.md\n\x60\x60\x60",
                },
              ],
              truncated: false,
            };
          case "grid.openFile":
          case "grid.attachmentAction":
            if (a.destination === "info" && test.holdInfo) {
              test.holdInfo = false;
              await new Promise((resolve) => {
                test.resumeInfo = resolve;
              });
              throw { code: "rate_limited" };
            }
            if (a.destination === "info")
              return {
                path: "/project/" + (a.key ? "sample.txt" : "README.md"),
                system: true,
                html: false,
              };
            test.files.push(a);
            if (a.destination === "side") {
              if (test.slow === a.href)
                await new Promise((resolve) => {
                  test.resumeFile = resolve;
                });
              const relative = a.href.split("#")[0].replace(/^file:\/\/\/project\//, "");
              return {
                path: "/project/" + relative,
                relative,
                kind: "text",
                text: "# Demo\n\nGrid preview\n\n[코드](src/example.ts:3)",
                ...(a.href.includes("#L3C2") ? { line: 3, column: 2 } : {}),
              };
            }
            return { opened: true };
          case "grid.preview":
            test.previews.push(a.key);
            return { text: "<img src=x onerror=alert(1)>" };
          case "grid.options":
            return undefined;
          case "grid.sendFiles":
          case "grid.send":
            test.sends.push({
              method,
              id: a.id,
              text: a.text,
              ...(a.steer ? { steer: true } : {}),
            });
            await new Promise((resolve) => {
              test.finish = resolve;
            });
            return { id: a.id, accepted: true, delivery: "admitted_submitted" };
          default:
            throw Error("Unexpected mock call " + method);
        }
      },
    },
  };
}

async function commandMenu(page, mount) {
  const slots = ["example-chat-0", "example-chat-1"];
  await mount({
    seen: true,
    "grid.layout.v2.default": JSON.stringify({ version: 2, slots, splits: {} }),
  });
  await page.evaluate(() => {
    const request = orca.plugin.request;
    testGrid.catalogReads = [];
    orca.plugin.request = async (method, input, options) => {
      if (method === "grid.catalog") {
        testGrid.catalogReads.push(input);
        if (input.part === "scan") return { part: "scan", skills: [] };
        return {
          part: "session",
          commands: [{ name: "model" }, { name: "provider-demo" }],
          sessionSkills: [
            {
              name: input.id === "example-chat-0" ? "check-docs" : "verify-build",
              path: "a".repeat(64),
            },
          ],
          goals: false,
          modes: false,
          mcpPanel: false,
        };
      }
      if (method === "grid.sendFiles") testGrid.delivery = input;
      return request(method, input, options);
    };
  });
  const first = page.locator('[data-slot="0"] .compose textarea:enabled');
  const second = page.locator('[data-slot="1"] .compose textarea:enabled');
  const option = (name) => page.getByRole("option").filter({ hasText: name });
  await first.fill("/");
  await option("check-docs").waitFor();
  assert.equal(await option("provider-demo").count(), 1);
  assert.equal(await option("verify-build").count(), 0);
  await first.pressSequentially("check-do");
  await first.press("Tab");
  assert.equal(await first.inputValue(), "$check-docs ");
  assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
  await second.fill("다음 작업 /verify-");
  await option("verify-build").click();
  assert.equal(await second.inputValue(), "다음 작업 $verify-build ");
  await first.press("Enter");
  await page.waitForFunction(() => !!testGrid.finish);
  const delivery = await page.evaluate(() => testGrid.delivery);
  assert.equal(delivery.id, slots[0]);
  assert.deepEqual(delivery.skillRefs, [{ name: "check-docs", file: "a".repeat(64) }]);
  await page.evaluate(() => testGrid.finish());
  console.log("PASS slash commands and selected skill references follow the chat");
}

async function editQueue(page, mount) {
  await mount({ seen: true });
  await page.evaluate(() => {
    const request = orca.plugin.request;
    testGrid.edits = [];
    const cards = Array.from({ length: 6 }, (_, i) => ({
      id: "q" + i,
      fingerprint: "fp" + i,
      text: "Task " + i,
      editable: true,
      removable: true,
      sendable: true,
    }));
    orca.plugin.request = async (method, input, options) => {
      if (method === "grid.queue") {
        testGrid.edits.push([input.action, input.messageId, input.text ?? ""]);
        return { leaseMs: 120000 };
      }
      const result = await request(method, input, options);
      if (method === "grid.read" && input.id === "example-chat-0") result.queue.cards = cards;
      if (method === "grid.read" && input.id === "example-chat-1") {
        result.live = true;
        result.promptSuggestion = { id: "next", text: "추가로 확인해 줘" };
      }
      return result;
    };
  });
  await page.locator(".recent:visible").first().click();
  const pane = page.locator('[data-slot="0"].pane');
  const row = pane.locator(".queue-row").first();
  const compose = pane.locator(".compose textarea");
  await compose.fill("입력 중인 초안");
  const sibling = page
    .locator(".pane")
    .filter({ has: page.locator(".choose", { hasText: "Second" }) });
  const suggestion = sibling.locator(".compose textarea");
  await sibling.getByPlaceholder("추가로 확인해 줘").waitFor();
  await suggestion.focus();
  await suggestion.dispatchEvent("compositionstart");
  await suggestion.press("ArrowRight");
  assert.equal(await suggestion.inputValue(), "");
  await suggestion.dispatchEvent("compositionend");
  await suggestion.press("Tab");
  assert.equal(await suggestion.inputValue(), "추가로 확인해 줘");
  await row.hover();
  await row.locator(".queue-edit").click();
  const editor = pane.locator(".queue-editor");
  const field = editor.locator("textarea:not([readonly])");
  await field.waitFor();
  const save = editor.locator(".queue-save");
  await field.fill("문단 정리 ".repeat(12));
  const wide = await field.evaluate((n) => n.clientHeight);
  const original = page.viewportSize();
  await page.setViewportSize({ width: 720, height: original.height });
  await page.waitForFunction((wide) => {
    const input = document.querySelector(".queue-editor textarea");
    return input.clientHeight > wide && input.scrollHeight <= input.clientHeight + 1;
  }, wide);
  await page.setViewportSize(original);
  await field.fill("가".repeat(10240));
  await page.keyboard.insertText("가".repeat(10239));
  assert.ok(await save.isEnabled());
  await page.keyboard.insertText("가");
  assert.equal((await field.inputValue()).length, 20480);
  assert.ok(await save.isDisabled());
  await editor.getByText("너무 길어서", { exact: false }).waitFor();
  await field.fill("");
  assert.ok(await save.isDisabled());
  await field.dispatchEvent("compositionstart");
  await field.press("Enter");
  assert.deepEqual(await page.evaluate(() => testGrid.edits), [["acquire", "q0", ""]]);
  await field.dispatchEvent("compositionend");
  await field.fill("한글 수정");
  assert.ok(await save.isEnabled());
  await field.press("Enter");
  await page.waitForFunction(() => testGrid.edits.at(-1)?.[0] === "release");
  assert.deepEqual(await page.evaluate(() => testGrid.edits), [
    ["acquire", "q0", ""],
    ["update", "q0", "한글 수정"],
    ["release", "q0", ""],
  ]);
  assert.equal(await compose.inputValue(), "입력 중인 초안");
  assert.equal(await suggestion.inputValue(), "추가로 확인해 줘");
  assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
  console.log("PASS queue editor reflow, byte limit, IME, save and independent draft");
}

async function modelPicker(page) {
  await page.evaluate(() => {
    const request = orca.plugin.request;
    const models = [
      { id: "alpha", label: "Alpha", efforts: [] },
      { id: "beta", label: "Beta", efforts: [] },
    ];
    const picks = (testGrid.picks = []);
    const current = new Map();
    let attempts = 0;
    orca.plugin.request = async (method, input, options) => {
      if (method === "grid.picker") {
        if (input.action === "agents")
          return {
            activeAgent: "codex",
            canSwitch: true,
            agents: [{ agent: "codex", label: "Codex" }],
          };
        return {
          activeAgent: "codex",
          agent: "codex",
          catalog: { origin: "unknown" },
          structured: {},
        };
      }
      if (method !== "grid.options") return request(method, input, options);
      const { id, action, key, value, version } = input;
      const model = current.get(id) ?? "alpha";
      const view = { agent: "codex", version: id + model, model };
      if (action === "get") return { ...view, version: view.version + "-pending", models: [] };
      if (action === "catalog") {
        attempts++;
        if (attempts === 1) throw Error("offline");
        if (attempts === 2) return { ...view, models: [], listingInProgress: true };
        await new Promise((resolve) => {
          testGrid.showModels = resolve;
        });
        return { ...view, models };
      }
      if (action !== "set" || version !== view.version) throw Error("conflict");
      picks.push({ id, key, value });
      await new Promise((resolve) => {
        testGrid.applyModel = resolve;
      });
      current.set(id, value);
      return { ...view, version: id + value, model: value, models };
    };
  });
  await page.locator(".recent:visible").first().click();
  const first = page.locator('[data-slot="0"]');
  const second = page.locator('[data-slot="1"]');
  const compose = first.locator(".compose textarea");
  await second.locator(".compose textarea").fill("Another draft");
  await compose.fill("My draft");
  const siblingModel = await second.locator(".model-trigger button").textContent();
  await first.locator(".model-trigger button").click();
  const menu = page.locator("[data-grid-picker=portal] [role=dialog]");
  await menu.getByRole("button", { name: "다시 시도" }).click();
  const search = menu.getByRole("combobox");
  await search.fill("bet");
  await page.waitForFunction(() => !!testGrid.showModels);
  await page.evaluate(() => testGrid.showModels());
  await menu.getByRole("option", { name: "Beta" }).waitFor();
  assert.equal(await search.inputValue(), "bet");
  assert.ok(await search.evaluate((el) => el === document.activeElement));
  assert.equal(await menu.getByRole("option").count(), 1);
  await search.press("Enter");
  await page.waitForFunction(() => !!testGrid.applyModel);
  assert.ok(await first.locator(".send").isDisabled());
  await page.evaluate(() => testGrid.applyModel());
  await menu.waitFor({ state: "hidden" });
  assert.match(await first.locator(".model-trigger button").textContent(), /Beta/);
  assert.equal(await second.locator(".model-trigger button").textContent(), siblingModel);
  assert.equal(await second.locator(".compose textarea").inputValue(), "Another draft");
  assert.equal(await compose.inputValue(), "My draft");
  assert.deepEqual(await page.evaluate(() => testGrid.picks), [
    { id: "example-chat-0", key: "model", value: "beta" },
  ]);
  assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
  await compose.press("Enter");
  await page.waitForFunction(() => !!testGrid.finish);
  assert.deepEqual(
    await page.evaluate(() => testGrid.sends.map(({ id, text }) => ({ id, text }))),
    [{ id: "example-chat-0", text: "My draft" }],
  );
  await page.evaluate(() => testGrid.finish());
  await page.waitForFunction(() => !document.querySelector('[data-slot="0"] textarea').value);
  console.log("PASS model list retry, search focus, per-chat selection and draft preservation");
}

async function agentPicker(page, mount) {
  async function load(backups = {}) {
    await mount({ seen: true }, false, backups);
    await page.evaluate(() => {
      const request = orca.plugin.request;
      const agents = [
        { agent: "codex", label: "Codex" },
        { agent: "claude", label: "Claude" },
        { agent: "opencode", label: "OpenCode" },
      ];
      const model = (id, label, isDefault = false) => ({
        id,
        label,
        isDefault,
        efforts: ["low", "medium", "high"].map((value) => ({ value, label: value })),
        defaultEffort: "medium",
      });
      const lists = {
        codex: [
          model("gpt-6.2-sol", "GPT-6.2-Sol", true),
          model("gpt-6.1-sol", "GPT-6.1-Sol"),
          model("gpt-6.1-terra", "GPT-6.1-Terra"),
        ],
        claude: [model("sonnet", "Sonnet", true), model("opus", "Opus")],
        opencode: [{ ...model("local/example", "Local", true), effortsKnown: false, efforts: [] }],
      };
      testGrid.switchRequests = [];
      testGrid.optionsSaved = [];
      testGrid.effortReads = [];
      orca.plugin.request = async (method, input, options) => {
        if (method === "grid.list" && testGrid.switched) {
          const view = structuredClone(await request(method, input, options));
          view.sessions[0].agent = "claude";
          return view;
        }
        if (method === "grid.picker") {
          if (input.action === "agents") return { activeAgent: "codex", canSwitch: true, agents };
          if (input.selectedModel) testGrid.effortReads.push(input.selectedModel);
          const models = lists[input.agent];
          return {
            activeAgent: "codex",
            agent: input.agent,
            catalog: { origin: "probe", fetchedAt: 1, models },
            structured: { model: models[0].id },
          };
        }
        if (method === "grid.options") {
          if (input.action === "set") testGrid.optionsSaved.push(input);
          const switched = testGrid.switched && input.id === "example-chat-0";
          const agent = switched ? "claude" : "codex";
          return {
            version: input.id + agent,
            agent,
            model: switched ? "opus" : lists[agent][0].id,
            models: lists[agent],
            effort: "medium",
          };
        }
        if (method === "grid.sendFiles") testGrid.switchRequests.push(input);
        return request(method, input, options);
      };
    });
    await page.locator(".recent:visible").first().click();
    await page.locator('[data-slot="0"] .model-trigger button').waitFor();
  }
  await load();
  const first = page.locator('[data-slot="0"]');
  const input = first.locator(".compose textarea");
  const sibling = page.locator('[data-slot="1"] .compose textarea');
  const trigger = first.locator(".model-trigger button");
  const menu = page.locator("[data-grid-picker=portal] [role=dialog]");
  const search = menu.getByRole("combobox");
  await sibling.fill("Another project");
  await input.fill("Review the migration");
  await trigger.press("ArrowDown");
  await menu.getByRole("tab", { name: "Claude" }).waitFor();
  assert.equal(await menu.evaluate((node) => node.offsetWidth), 416);
  await menu.getByText(/모델 더 보기/).click();
  await menu.getByRole("option", { name: "GPT-6.1-Sol" }).waitFor();
  await menu.getByRole("tab", { name: "OpenCode" }).click();
  await menu.getByRole("option", { name: "Local" }).waitFor();
  await page.waitForFunction(() => !!testGrid.effortReads.length);
  await menu.getByRole("tab", { name: "Claude" }).click();
  assert.match(await trigger.textContent(), /GPT-6.2-Sol/);
  await menu.getByRole("option", { name: "Opus" }).click();
  await menu.getByText(/다음 메시지부터 Claude/).waitFor();
  await menu.getByRole("button", { name: "취소" }).click();
  await menu.getByText(/다음 메시지부터/).waitFor({ state: "hidden" });
  await menu.getByRole("tab", { name: "Codex" }).click();
  await search.fill("opus");
  await menu.getByRole("option", { name: "Opus" }).waitFor();
  await search.press("Enter");
  await menu.waitFor({ state: "hidden" });
  assert.match(await trigger.textContent(), /Opus/);
  assert.deepEqual(await page.evaluate(() => testGrid.optionsSaved), []);
  assert.deepEqual(await page.evaluate(() => testGrid.effortReads), ["local/example"]);
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  await page.waitForFunction(() =>
    Object.values(testGrid.backups).some((row) => {
      if (!row.content) return false;
      const data = JSON.parse(
        new TextDecoder().decode(Uint8Array.from(atob(row.content), (c) => c.charCodeAt(0))),
      );
      return data.pick?.agent === "claude" && data.pick.options.model === "opus";
    }),
  );
  await load(await page.evaluate(() => testGrid.backups));
  await page.waitForFunction(() =>
    document.querySelector('[data-slot="0"] .model-trigger')?.textContent.includes("Opus"),
  );
  assert.equal(await sibling.inputValue(), "Another project");
  assert.equal(await input.inputValue(), "Review the migration");
  await input.press("Enter");
  await page.waitForFunction(() => !!testGrid.finish);
  const requests = await page.evaluate(() => testGrid.switchRequests);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].id, "example-chat-0");
  assert.equal(requests[0].fromAgent, "codex");
  assert.equal(requests[0].targetSelection.agent, "claude");
  assert.equal(requests[0].targetSelection.options.model, "opus");
  assert.equal(requests[0].text, "Review the migration");
  assert.deepEqual(requests[0].attachments, []);
  assert.equal(await sibling.inputValue(), "Another project");
  await page.evaluate(() => {
    testGrid.reads.length = 0;
    testGrid.switched = true;
    testGrid.finish();
  });
  await page.waitForFunction(() =>
    document.querySelector('[data-slot="0"] .choose')?.title.includes("claude"),
  );
  assert.equal(await input.inputValue(), "");
  assert.match(await trigger.textContent(), /Opus/);
  assert.deepEqual(await page.evaluate(() => testGrid.reads), ["example-chat-0"]);
  console.log(
    "PASS native agent tabs, legacy rows, global search, cancellation and draft-bound delivery",
  );
}

async function olderHistory(page) {
  await page.evaluate(() => {
    const grid = window.testGrid;
    const request = orca.plugin.request;
    const message = (text) => ({ itemId: text, kind: "message", role: "assistant", text });
    grid.liveId = "example-chat-0";
    grid.timeline = {
      state: "done",
      entries: [message("Newest message")],
      older: "empty",
    };
    grid.pages = [];
    let failOnce = true;
    orca.plugin.request = async (method, input) => {
      if (method !== "grid.older") return request(method, input);
      const { id, token } = input;
      grid.pages.push(token);
      const page = { id, scope: id, entries: [] };
      if (token === "empty") {
        await new Promise((resolve) => (grid.releaseOlder = resolve));
        return { ...page, older: "middle" };
      }
      if (token === "middle") {
        page.entries = Array.from({ length: 50 }, (_, i) => message("Middle " + i));
        return { ...page, older: "oldest" };
      }
      if (token !== "oldest") throw Error("unexpected page token");
      if (failOnce) {
        failOnce = false;
        throw { code: "invalid_params" };
      }
      return { ...page, entries: [message("Oldest message")] };
    };
  });
  const pane = page.locator('[data-slot="0"]');
  const stream = pane.locator(".transcript");
  const calls = () => page.evaluate(() => testGrid.pages);
  const frames = () =>
    page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
  await pane.locator(".pick").click();
  await page.locator(".picker .result").filter({ hasText: "First" }).click();
  await stream.getByText("Newest message", { exact: true }).waitFor();
  assert.equal(await stream.evaluate((s) => s.scrollHeight === s.clientHeight), true);
  assert.equal(await pane.getByRole("button", { name: /이전 대화/ }).count(), 0);
  await stream.hover();
  await page.mouse.wheel(0, 120);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await frames();
  assert.deepEqual(await calls(), []);

  await page.mouse.wheel(0, -120);
  await page.waitForFunction(() => !!testGrid.releaseOlder);
  await page.mouse.wheel(0, -120);
  await page.mouse.wheel(0, -120);
  await frames();
  assert.deepEqual(await calls(), ["empty"]);
  await page.evaluate(() => testGrid.releaseOlder());
  const anchor = stream.getByText("Middle 0", { exact: true });
  await anchor.waitFor();
  await frames();
  assert.deepEqual(await calls(), ["empty", "middle"]);
  assert.equal(await stream.evaluate((s) => s.scrollTop > 0), true);

  await page.mouse.wheel(0, -10000);
  const status = pane.locator(".history-status");
  await status.filter({ hasText: "다시 시도" }).waitFor();
  await page.waitForFunction(
    () => document.querySelector('[data-slot="0"] .transcript').scrollTop === 0,
  );
  assert.deepEqual(await calls(), ["empty", "middle", "oldest"]);
  const before = await anchor.boundingBox();
  await page.mouse.wheel(0, -1);
  await stream.getByText("Oldest message", { exact: true }).waitFor();
  await status.waitFor({ state: "hidden" });
  await frames();
  assert.ok(Math.abs((await anchor.boundingBox()).y - before.y) < 2);
  assert.equal(await anchor.count(), 1);
  await page.mouse.wheel(0, -10000);
  await frames();
  assert.deepEqual(await calls(), ["empty", "middle", "oldest", "oldest"]);
  await pane.locator(".latest").click();
  await page.waitForFunction(() => {
    const s = document.querySelector('[data-slot="0"] .transcript');
    return s.scrollHeight - s.clientHeight - s.scrollTop < 2;
  });
  console.log("PASS upward wheel on short history, empty page, retry at top, anchor and latest");
}

async function imageRecovery(page) {
  await page.evaluate(() => {
    const original = orca.plugin.request;
    const bytes = document.createElement("canvas").toDataURL("image/png").split(",")[1];
    const names = ["c11", "c12", "c13", "c21", "c22", "c23", "c24"];
    testGrid.imageRequests = Object.fromEntries(names.map((key) => [key, []]));
    orca.plugin.request = async (method, input, options) => {
      if (method !== "grid.image") return original(method, input, options);
      const { key, offset } = input;
      const requests = testGrid.imageRequests[key];
      requests.push(offset);
      if (key === "c11" && !testGrid.restored)
        throw { code: "action_failed", message: "image_unavailable" };
      if (key === "c12" && requests.length <= 2) {
        if (offset) throw { code: "conflict" };
        return {
          key,
          offset,
          total: 8,
          content: "AAAA",
          digest: "a".repeat(64),
          type: "image/png",
        };
      }
      if (key === "c13") throw { code: "too_large" };
      if (key === "c21") throw { code: "not_permitted" };
      return {
        key,
        offset,
        total: bytes.length,
        content: bytes,
        digest: "b".repeat(64),
        type: "image/png",
      };
    };
    testGrid.timeline = {
      version: "images",
      entries: [
        {
          kind: "message",
          role: "assistant",
          text: "Viewed image",
          images: names.map((key) => ({ key, alt: key + ".png" })),
        },
      ],
    };
    testGrid.changed({ ids: [testGrid.liveId] });
  });
  const tiles = page.locator('[data-slot="0"] .image-tile');
  await tiles.nth(0).getByText("원본 읽기 실패").waitFor();
  await tiles.nth(1).locator("img").waitFor();
  await tiles.nth(2).getByText("크기 초과").waitFor();
  await tiles.nth(3).getByText("접근 제한").waitFor();
  await tiles.nth(6).locator("img").waitFor();
  assert.deepEqual(await page.evaluate(() => testGrid.imageRequests.c12), [0, 4, 0]);
  assert.deepEqual(await page.evaluate(() => testGrid.imageRequests.c11), [0]);
  await page.evaluate(() => {
    testGrid.restored = true;
  });
  await tiles.nth(0).click();
  await tiles.nth(0).locator("img").waitFor();
  assert.deepEqual(await page.evaluate(() => testGrid.imageRequests.c11), [0, 0]);
  await tiles.nth(0).click();
  await page.locator(".image-viewer[open]").waitFor();
  await page.keyboard.press("Escape");
  console.log(
    "PASS seven image tiles, one clean transfer restart, specific failure labels and manual retry",
  );
}

async function changedFileOrigins(page) {
  const path = "/other/면접 자료/설계 사례.md";
  const demo = "/other/면접 자료/데모.html";
  await page.evaluate(
    ({ path, demo }) => {
      const request = orca.plugin.request;
      testGrid.calls = [];
      orca.plugin.request = async (method, a) => {
        if (method === "grid.openFile") testGrid.calls.push(a);
        return request(method, a);
      };
      testGrid.timeline = {
        version: "changed-files",
        state: "done",
        entries: [
          {
            kind: "tool",
            name: "Diff",
            state: "completed",
            changed: [path, demo].map((file) => ({ path: file, deleted: false })),
          },
          { kind: "message", role: "assistant", text: "[일반 링크](/other/demo.html)" },
        ],
      };
      testGrid.changed({ ids: [testGrid.liveId] });
    },
    { path, demo },
  );
  const pane = page.locator('[data-slot="0"]');
  const markdown = pane
    .locator(".changed-files button.file-row")
    .filter({ hasText: "설계 사례.md" });
  await markdown.waitFor();
  await markdown.evaluate((node) => node.click());
  assert.deepEqual(await page.evaluate(() => testGrid.calls), []);
  await markdown.click();
  await page.locator(".file-pane .side-markdown h1").waitFor();
  await pane.locator(".changed-files button.file-row").filter({ hasText: "데모.html" }).click();
  await markdown.click({ modifiers: ["Meta", "Shift"] });
  await markdown.click({ button: "right" });
  await page.locator('[data-link-action-popover] [data-destination="finder"]').click();
  await pane.getByText("일반 링크", { exact: true }).click({ modifiers: ["Meta"] });
  const calls = await page.evaluate(() => testGrid.calls);
  assert.deepEqual(
    calls.map((a) => [a.destination, a.href, a.fromChange]),
    [
      ["side", path, true],
      ["browser", demo, true],
      ["system", path, true],
      ["info", path, true],
      ["finder", path, true],
      ["browser", "/other/demo.html", undefined],
    ],
  );
  console.log("PASS changed-file clicks and menu actions stay distinct from plain links");
}

async function workerCounts(page) {
  const pane = page.locator('[data-slot="0"]');
  const group = pane.locator(".agent-cluster");
  const header = group.locator(":scope > summary");
  const pill = pane.locator("[data-worker-dock-pill]");
  async function update(states) {
    await page.evaluate((states) => {
      const roster = states.map((state, index) => ({
        key: "review-" + index,
        label: "검토 " + (index + 1),
        state,
        groupKey: "team",
        startedAt: Date.now() - 3000,
      }));
      testGrid.timeline = {
        version: states.join("/"),
        state: "working",
        entries: roster.map((agent, i) => ({
          itemId: "launch-" + i,
          kind: "subagent",
          roster: [agent],
        })),
        workers: roster
          .filter((agent) => agent.state === "working")
          .map((agent) => ({ ...agent, kind: "agent" })),
      };
      testGrid.changed({ ids: [testGrid.liveId] });
    }, states);
  }
  const states = Array.from({ length: 10 }, (_, i) => (i < 3 ? "working" : "completed"));
  await update(states);
  await header.filter({ hasText: "3개 작업 중" }).waitFor();
  assert.match(await header.innerText(), /하위 에이전트 10개 시작\s*· 3개 작업 중/);
  assert.equal(await pill.innerText(), "3개 실행 중");
  await pill.click();
  const rows = pane.locator("[data-worker-dock-row]");
  assert.equal(await rows.count(), 3);
  await rows.first().click();
  assert.equal(await group.locator(".agent-log").count(), 10);
  assert.equal(await group.locator(".agent-log[open]").count(), 1);
  const tally = group.locator(".agent-totals");
  assert.equal(await tally.innerText(), "전체 10개 · 3개 작업 중 · 7개 완료");
  states[0] = "failed";
  states[1] = "stopped";
  await update(states);
  await tally.filter({ hasText: "1개 실패" }).waitFor();
  assert.equal(
    await tally.innerText(),
    "전체 10개 · 1개 작업 중 · 7개 완료 · 1개 실패 · 1개 중지됨",
  );
  assert.equal(await group.locator(".agent-log[open]").count(), 1);
  assert.equal(await pill.innerText(), "1개 실행 중");
  assert.match(await header.innerText(), /1개 작업 중 \+1개 실패/);
  states[2] = "completed";
  await update(states);
  await pill.waitFor({ state: "hidden" });
  assert.match(await header.innerText(), /하위 에이전트 10개 실행\s*· 1개 실패/);
  assert.equal(await tally.innerText(), "전체 10개 · 8개 완료 · 1개 실패 · 1개 중지됨");
  await pill.evaluate((button) => {
    testGrid.dockChanges = 0;
    testGrid.dockObserver = new MutationObserver((changes) => {
      testGrid.dockChanges += changes.length;
    });
    testGrid.dockObserver.observe(button.parentElement, {
      subtree: true,
      childList: true,
      attributes: true,
    });
  });
  await update(Array(10).fill("completed"));
  await header.filter({ hasText: "완료됨" }).waitFor();
  assert.equal(await tally.innerText(), "전체 10개 · 10개 완료");
  assert.equal(await page.evaluate(() => {
    testGrid.dockObserver.disconnect();
    return testGrid.dockChanges;
  }), 0);
  console.log("PASS ten agents, live dock subset, mixed outcomes and final totals");
}

async function mixedTimeline(page) {
  await page.evaluate(() => {
    const turn = "a".repeat(64);
    const key = "b".repeat(64);
    const label = "native_count_check";
    const agent = { key, label, state: "working", groupKey: "c".repeat(64) };
    const commands = Array.from({ length: 6 }, (_, index) => ({
      kind: "tool",
      itemId: "command-" + index,
      turn,
      name: "shell",
      state: index === 5 ? "running" : "completed",
      detail: "/bin/zsh -lc 'echo step-" + index + "'",
    }));
    const child = { kind: "subagent", turn, agentKey: key, role: "assistant" };
    testGrid.timeline = {
      version: "mixed",
      activeTurn: turn,
      entries: [
        { kind: "message", turn, role: "assistant", text: "명령과 에이전트 상태를 확인할게." },
        commands[0],
        { kind: "subagent", turn, itemId: "launch", roster: [agent] },
        commands[1],
        { ...child, itemId: "child-1", text: "하위 작업 시작" },
        ...commands.slice(2),
        { ...child, itemId: "child-2", text: "하위 작업 진행" },
      ],
      workers: [{ key, label, kind: "agent", state: "working" }],
    };
    testGrid.changed({ ids: [testGrid.liveId] });
  });
  const pane = page.locator('[data-slot="0"]');
  const pill = pane.locator("[data-worker-dock-pill]");
  await pill.waitFor();
  assert.equal(await pill.innerText(), "1개 실행 중");
  assert.equal(await pane.locator(".tool-group").count(), 1);
  assert.equal(await pane.locator(".tool-title").innerText(), "명령 6개 실행 중");
  assert.equal(await pane.locator(".tool-latest").innerText(), "echo step-5");
  assert.doesNotMatch(await pane.innerText(), /\/bin\/zsh|Ran subagent/);
  const agent = pane.locator("details.agent-log");
  assert.equal(await agent.count(), 1);
  assert.equal(await agent.locator("summary .agent-name").innerText(), "native_count_check");
  await pill.click();
  const row = pane.locator("[data-worker-dock-row]");
  assert.equal(await row.count(), 1);
  await row.click();
  await agent.getByText("하위 작업 진행", { exact: true }).waitFor();
  assert.equal(await agent.locator(".agent-step").count(), 2);
  assert.equal(await pill.getAttribute("aria-expanded"), "false");
  await page.evaluate(() => {
    const timeline = testGrid.timeline;
    timeline.version = "done";
    timeline.state = "done";
    timeline.workers = [];
    delete timeline.activeTurn;
    for (const entry of timeline.entries) {
      if (entry.kind === "tool") entry.state = "completed";
      if (entry.roster) entry.roster[0].state = "completed";
    }
    testGrid.changed({ ids: [testGrid.liveId] });
  });
  await pill.waitFor({ state: "hidden" });
  assert.equal(await pane.locator(".tool-title").innerText(), "명령 6개 실행함");
  console.log("PASS six interleaved commands, one agent disclosure and live worker count");
}

async function interactiveQuestions(page) {
  const id = "example-chat-2";
  await page.evaluate((id) => {
    const state = window.testGrid;
    state.answers = [];
    const request = orca.plugin.request;
    orca.plugin.request = async (method, a) => {
      if (method === "grid.answer") {
        state.answers.push(a);
        if (state.holdAnswer) {
          state.holdAnswer = false;
          await new Promise((resolve) => {
            state.releaseAnswer = resolve;
          });
        }
        if (a.key === state.prompt?.key) state.prompt = undefined;
        return { accepted: true };
      }
      const result = await request(method, a);
      if (method === "grid.read" && a.id === id) {
        const version = state.prompt?.key ?? "empty";
        if (state.prompt?.draftKey)
          result.entries = [{ kind: "message", role: "assistant", text: version }];
        return { ...result, question: state.prompt, version };
      }
      return result;
    };
  }, id);
  const panel = page.locator('[data-slot="1"]');
  const card = panel.locator("[data-native-chat-question-card]");
  const compose = panel.locator(".compose textarea");
  const field = card.locator("[data-native-chat-answer-field]");
  const choices = card.locator(".ask-choice");
  const option = (label) => ({ label });
  const share = {
    title: "공유 범위",
    options: ["전체", "팀만", "보류"].map(option),
    multi: false,
    allowText: true,
  };
  const show = async (key, questions, kind = "async", draftKey) => {
    await page.evaluate(
      ({ id, prompt }) => {
        testGrid.prompt = prompt;
        testGrid.changed({ ids: [id] });
      },
      { id, prompt: { key, kind, questions, draftKey } },
    );
    if (draftKey) await panel.locator(".transcript").getByText(key, { exact: true }).waitFor();
    await card.filter({ hasText: questions[0].title }).waitFor();
    assert.equal(await page.locator(".ask-card:visible").count(), 1);
  };
  const answers = () =>
    page.evaluate(() =>
      testGrid.answers.map(({ id, key, action, answers }) => ({
        id,
        key,
        action,
        ...(answers ? { answers } : {}),
      })),
    );
  const answered = async (key, values) => {
    await card.waitFor({ state: "hidden" });
    assert.deepEqual((await answers()).at(-1), { id, key, action: "answer", answers: values });
    assert.equal(await compose.inputValue(), "초안 유지");
  };

  await compose.fill("초안 유지");
  await show("one", [share]);
  await choices.first().evaluate((n) => n.click());
  assert.equal(await choices.first().getAttribute("aria-pressed"), "false");
  await page.evaluate(() => {
    testGrid.holdAnswer = true;
  });
  await choices.nth(1).click();
  await page.waitForFunction(() => !!testGrid.releaseAnswer);
  assert.ok(await choices.nth(1).isDisabled());
  await page.keyboard.press("Enter");
  await page.evaluate(() => testGrid.releaseAnswer());
  await answered("one", [{ selected: [1] }]);
  assert.equal((await answers()).length, 1);
  console.log(
    "PASS interactive choices, synthetic click refusal, pending submit lock and scoped chat draft",
  );

  await show("group", [
    share,
    { ...share, title: "문서 형식", options: ["Markdown (Recommended)", "PDF"].map(option) },
  ]);
  await choices.nth(2).click();
  await card.getByText("문서 형식").waitFor();
  await card.getByText("추천", { exact: true }).waitFor();
  await card.getByRole("button", { name: "이전 질문" }).click();
  assert.equal(await choices.nth(2).getAttribute("aria-pressed"), "true");
  await card.press("ArrowRight");
  await card.press("1");
  await answered("group", [{ selected: [2] }, { selected: [0] }]);

  await show("text", [{ ...share, title: "문서 제목", options: [] }]);
  await field.fill("한글 답변");
  await field.dispatchEvent("compositionstart");
  await field.press("Enter");
  assert.equal((await answers()).length, 2);
  await field.dispatchEvent("compositionend");
  await field.fill("한글 답변");
  await field.press("Enter");
  await answered("text", [{ selected: [], other: "한글 답변" }]);
  console.log(
    "PASS multi-step answer, keyboard choice, recommendation label and IME-safe free text",
  );

  await show(
    "blocking",
    [{ ...share, title: "여러 항목 선택", multi: true, allowText: false }],
    "blocking",
  );
  assert.ok(await compose.isHidden());
  assert.ok(await field.isHidden());
  await choices.first().click();
  await choices.nth(2).click();
  await card.getByRole("button", { name: "제출" }).click();
  await answered("blocking", [{ selected: [0, 2] }]);
  await compose.waitFor();
  await show("old", [share]);
  await page.evaluate(() => {
    testGrid.holdAnswer = true;
    testGrid.releaseAnswer = null;
  });
  await choices.first().click();
  await page.waitForFunction(() => !!testGrid.releaseAnswer);
  await show("replacement", [{ ...share, title: "다음 질문" }]);
  await page.evaluate(() => testGrid.releaseAnswer());
  await card.getByRole("button", { name: "건너뛰기" }).click();
  await card.waitFor({ state: "hidden" });
  const sent = await answers();
  assert.equal(sent.length, 6);
  assert.deepEqual(sent.slice(-2), [
    { id, key: "old", action: "answer", answers: [{ selected: [0] }] },
    { id, key: "replacement", action: "skip" },
  ]);
  assert.equal(await compose.inputValue(), "초안 유지");
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  console.log("PASS blocking multi-select, late reply isolation and skip without chat sends");
  await show("typed", [share]);
  const buttonRect = await choices.first().boundingBox(),
    fieldRect = await field.boundingBox();
  await page.mouse.click(buttonRect.x + 10, buttonRect.y + 10);
  await page.mouse.click(fieldRect.x + 10, fieldRect.y + 10);
  await page.waitForTimeout(280);
  assert.equal((await answers()).length, sent.length);
  await field.fill("직접 답변");
  await field.press("Enter");
  await answered("typed", [{ selected: [], other: "직접 답변" }]);
  console.log("PASS choosing the text field cancels a single-choice pending submit");

  const request = [{ ...share, title: "설명", options: [], allowFiles: true }];
  await show("first grant", request, "blocking", "same question");
  await field.fill("이전 답변");
  const picker = page.waitForEvent("filechooser");
  await card.locator(".attachment-trigger").click();
  await (await picker).setFiles({ name: "test.txt", mimeType: "text/plain", buffer: Buffer.from("sample") });
  await card.locator(".attachment-item").waitFor();
  await field.focus();
  await field.evaluate((input) => input.setSelectionRange(1, 2));
  await show("new grant", request, "blocking", "same question");
  assert.equal(await field.inputValue(), "이전 답변");
  assert.deepEqual(
    await field.evaluate((input) => [input === document.activeElement, input.selectionStart, input.selectionEnd]),
    [true, 1, 2],
  );
  assert.equal(await card.locator(".attachment-item").count(), 1);
  await show("different grant", request, "blocking", "different question");
  assert.equal(await field.inputValue(), "");
  assert.equal(await card.locator(".attachment-item").count(), 0);
  await show("latest grant", request, "blocking", "same question");
  await card.locator(".attachment-remove").click();
  await field.press("Enter");
  await answered("latest grant", [{ selected: [], other: "이전 답변" }]);
  console.log("PASS a new question grant preserves the exact draft and files without authorizing another question");
}

async function editableFiles(page) {
  // Use the actual Monaco and Tiptap bundles. Only the file bridge is simulated.
  await page.evaluate(() => {
    const state = window.testGrid;
    state.disk = {
      "file:///project/README.md": {
        relative: "README.md",
        text: "# Demo\n\nOriginal\n",
        revision: "a",
      },
      "src/index.ts:5": { relative: "src/index.ts", text: "const n = 1;\n", revision: "b" },
    };
    state.savedFiles = [];
    const request = orca.plugin.request;
    orca.plugin.request = async (method, a) => {
      const file = state.disk[a.href];
      if (method === "grid.openFile" && a.destination === "head" && file) {
        state.headReads = (state.headReads ?? 0) + 1;
        await new Promise((resolve) => { state.finishHead = resolve; });
        return { head: "ok", text: "const n = 0;\n" };
      }
      if (method === "grid.openFile" && a.destination === "side" && file)
        return { kind: "text", path: "/project/" + file.relative, ...file };
      if (method !== "grid.saveFile") return request(method, a);
      if (!file || a.id !== "example-chat-2" || a.scope !== a.id || a.offset !== 0)
        throw Error("Wrong save target");
      const bytes = Uint8Array.from(atob(a.content), (c) => c.charCodeAt(0));
      if (a.size !== bytes.length) throw Error("Partial fixture save");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (state.holdSave) {
        state.holdSave = false;
        await new Promise((resolve) => {
          state.resumeSave = resolve;
        });
      }
      if (file.revision !== a.revision)
        throw Object.assign(Error("conflict"), { code: "conflict" });
      file.text = text;
      file.revision += "1";
      state.savedFiles.push({ href: a.href, text });
      return { received: bytes.length, revision: file.revision };
    };
  });
  const pane = page.locator(".file-pane");
  const readme = "file:///project/README.md",
    code = "src/index.ts:5";
  const open = (href) =>
    page.locator('[data-slot="1"] [data-file-href="' + href + '"]').click({ modifiers: ["Meta"] });
  const disk = (href) => page.evaluate((key) => testGrid.disk[key].text, href);
  const dirty = pane.locator(".file-tab.active.dirty");
  const saved = pane.locator(".file-tab.active:not(.dirty):not(.saving)");
  const rich = pane.locator(".ProseMirror[contenteditable=true]");
  const source = pane.locator(".file-code-editor .monaco-editor");
  const undo = process.platform === "darwin" ? "Meta+z" : "Control+z";
  const original = await disk(readme);
  await open(readme);
  await rich.waitFor();
  await page.keyboard.insertText("검토 ");
  await dirty.waitFor();
  await page
    .locator('[data-slot="1"] [data-file-href="file:///project/README.md"]')
    .click({ modifiers: ["Alt", "Meta"] });
  await pane.locator('[data-mode="preview"][aria-pressed="true"]').waitFor();
  assert.equal(await pane.locator(".file-content > .side-markdown h1").textContent(), "검토 Demo");
  assert.equal(await disk(readme), original);
  assert.equal(await pane.locator(".file-tab").count(), 1);
  await pane.locator('[data-mode="rich"]').click();
  await rich.waitFor();
  await page.keyboard.press(undo);
  await saved.waitFor();
  assert.equal(await rich.locator("h1").textContent(), "Demo");
  await page.keyboard.insertText("검토 ");
  await dirty.waitFor();
  await open(code);
  await source.waitFor();
  await open(readme);
  await rich.waitFor();
  assert.equal(await rich.locator("h1").textContent(), "검토 Demo");
  assert.equal(await disk(readme), original);
  assert.equal(await pane.locator(".file-tab").count(), 2);
  const anotherChat = page.locator('[data-slot="0"] [data-file-href="file:///project/README.md"]');
  await anotherChat.click({ modifiers: ["Meta"] });
  await rich.waitFor();
  assert.equal(await pane.locator(".file-tab").count(), 2);
  assert.equal(await rich.locator("h1").textContent(), "검토 Demo");
  await open(readme);
  await rich.waitFor();
  await page.keyboard.press("Meta+s");
  await saved.waitFor();
  assert.equal(await disk(readme), original.replace("Demo", "검토 Demo"));
  console.log("PASS editable Markdown, undo, draft recovery across tabs and Cmd+S");

  await open(code);
  await source.waitFor();
  await pane.locator('[data-mode="git"]').click();
  await page.waitForFunction(() => !!testGrid.finishHead);
  await pane.locator(".file-tab:not(.active) button.icon").click();
  await pane.locator(".file-tab:not(.active)").waitFor({ state: "detached" });
  await page.evaluate(() => testGrid.finishHead());
  await pane.locator(".monaco-diff-editor").waitFor();
  await pane.locator(".file-tab.active .file-select").click();
  assert.equal(await page.evaluate(() => testGrid.headReads), 1);
  await pane.locator('[data-mode="source"]').click();
  await source.waitFor();
  console.log("PASS closing a sibling tab during a Git read keeps the selected editor alive");
  await page.keyboard.insertText("/*하나*/");
  await dirty.waitFor();
  await page.keyboard.press(undo);
  await saved.waitFor();
  await page.keyboard.insertText("/*하나*/");
  await dirty.waitFor();
  await page.evaluate(() => {
    testGrid.holdSave = true;
  });
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => !!testGrid.resumeSave);
  await page.keyboard.insertText("/*둘*/");
  await page.evaluate(() => testGrid.resumeSave());
  await pane.locator(".file-save:enabled").waitFor();
  assert.equal(await disk(code), "/*하나*/const n = 1;\n");
  await pane.locator(".file-save").click();
  await saved.waitFor();
  assert.equal(await disk(code), "/*하나*//*둘*/const n = 1;\n");
  console.log("PASS Monaco undo, Ctrl+S and edits made during a pending save");

  await open(code);
  await page.evaluate(() => {
    testGrid.resumeSave = null;
    testGrid.holdSave = true;
  });
  await page.keyboard.insertText("/*첫*/");
  await page.keyboard.press("Meta+s");
  await page.waitForFunction(() => !!testGrid.resumeSave);
  await page.keyboard.insertText("/*다음*/");
  await page.keyboard.press("Meta+s");
  await page.evaluate(() => testGrid.resumeSave());
  await saved.waitFor();
  const writes = await page.evaluate(() => testGrid.savedFiles.slice(-2));
  assert.equal(writes[0].text.includes("/*첫*/"), true);
  assert.equal(writes[0].text.includes("/*다음*/"), false);
  assert.equal(writes[1].text.includes("/*첫*//*다음*/"), true);
  assert.equal(await disk(code), writes[1].text);
  console.log("PASS repeated Cmd+S serializes a second snapshot after the active save");

  await open(code);
  await page.keyboard.insertText("/*셋*/");
  await dirty.waitFor();
  await page.evaluate((key) => {
    testGrid.disk[key].text = "const external = 2;\n";
    testGrid.disk[key].revision += "external";
  }, code);
  await pane.locator(".file-save").click();
  await pane.getByRole("button", { name: "비교", exact: true }).click();
  await pane.locator(".monaco-diff-editor").waitFor();
  assert.equal(await disk(code), "const external = 2;\n");
  const close = pane.getByRole("button", { name: "파일 창 닫기" });
  await close.click();
  await page.locator('.file-confirm [data-action="cancel"]').click();
  await dirty.waitFor();
  await close.click();
  await page.locator('.file-confirm [data-action="discard"]').click();
  await pane.waitFor({ state: "hidden" });
  assert.equal(await disk(code), "const external = 2;\n");
  assert.equal(await page.evaluate(() => testGrid.savedFiles.length), 5);
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  console.log("PASS conflict comparison and cancel/discard preserve the external version");
}

async function composerFocus(page, mount) {
  const id = "example-chat-1";
  const key = "grid.layout.v2.default";
  const saved = {
    seen: true,
    [key]: JSON.stringify({ version: 2, slots: ["example-chat-0", id], splits: {} }),
    [key + ".focus"]: 1,
  };
  const right = page.locator('.grid .pane[data-slot="1"]');
  const box = right.locator(".compose textarea");
  const search = right.locator(".find-dock input");
  const focused = (el) => el.and(page.locator(":focus")).waitFor();
  const cdp = await page.context().newCDPSession(page);
  const preedit = (text) =>
    cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  const commit = (text) => cdp.send("Input.insertText", { text });

  // A final insertText can refocus a recently clicked field. Check the first key independently.
  await mount(saved);
  await focused(box);
  await page.keyboard.press("x");
  assert.equal(await box.inputValue(), "x");

  const setup = () => {
    const base = orca.plugin.request;
    const id = "example-chat-1";
    testGrid.scope = "a";
    testGrid.delay = true;
    testGrid.next = (scope) => {
      testGrid.scope = scope;
      testGrid.changed({ ids: [id] });
    };
    orca.plugin.request = async (method, input, options) => {
      if (testGrid.delay && method === "grid.backup" && input.action === "read" && input.identity.includes(id)) {
        testGrid.delay = false;
        await new Promise((resolve) => (testGrid.resume = resolve));
        delete testGrid.resume;
      }
      const data = await base(method, input, options);
      if (method !== "grid.read" || input.id !== id) return data;
      const scope = testGrid.scope;
      return {
        ...data,
        scope,
        draftKey: "draft-" + scope,
        version: scope,
        entries: [{ kind: "message", itemId: "m", role: "assistant", text: "Conversation " + scope }],
      };
    };
  };
  await mount(saved, true, {}, setup);
  await page.waitForFunction(() => !!testGrid.resume);
  assert.ok(await box.isDisabled());
  const bounds = await box.boundingBox();
  await page.mouse.click(bounds.x + 12, bounds.y + 6);
  await page.keyboard.press("b");
  await page.evaluate(() => testGrid.resume());
  await focused(box);
  assert.equal(await box.inputValue(), "");
  console.log("PASS opening a saved pane and clicking it before restore keep the first ready key");

  await page.evaluate(() => {
    testGrid.delay = true;
    testGrid.next("b");
  });
  await page.waitForFunction(() => !!testGrid.resume);
  await preedit("ㅇ");
  assert.equal(await box.inputValue(), "ㅇ");
  await page.evaluate(() => testGrid.resume());
  await right.locator(".note").filter({ hasText: "입력 조합" }).waitFor();
  await preedit("아");
  assert.equal(await box.inputValue(), "아");
  await commit("아");
  const transcript = right.locator(".transcript");
  await transcript.filter({ hasText: "Conversation b" }).waitFor();
  assert.equal(await box.inputValue(), "");
  await page.evaluate(() => testGrid.next("a"));
  await transcript.filter({ hasText: "Conversation a" }).waitFor();
  assert.equal(await box.inputValue(), "아");
  assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
  console.log("PASS a restore already in flight cannot move an unfinished syllable to the next chat");

  await box.press("Enter");
  await page.waitForFunction(() => !!testGrid.finish);
  await right.locator(".find-trigger").click();
  await focused(search);
  await preedit("ㅇ");
  await page.evaluate(() => testGrid.finish());
  await right.locator(".compose textarea:enabled").waitFor();
  assert.ok(await search.evaluate((field) => document.activeElement === field));
  await preedit("아");
  assert.equal(await search.inputValue(), "아");
  await commit("아");
  assert.equal(await box.inputValue(), "");
  assert.deepEqual(await page.evaluate(() => testGrid.sends.map((s) => s.text)), ["아"]);
  await cdp.detach();
  console.log("PASS a send receipt does not take a composing search field's focus");
}

async function switchPane(page, mount) {
  const slots = ["example-chat-0", "example-chat-1"];
  await mount({
    seen: true,
    "grid.rail.open.v1": true,
    "grid.layout.v2.default": JSON.stringify({ version: 2, slots, splits: {} }),
  });
  const first = page.locator('[data-slot="0"]');
  const next = page.locator('[data-slot="1"] .compose textarea');
  await next.fill("두 번째 채팅");
  await first.locator(".compose textarea").fill("첫 번째 채팅");
  const divider = page.locator('[data-grid-divider="1"]');
  const handle = await divider.elementHandle();
  const width = async () => (await first.boundingBox()).width;
  const start = await width();
  await divider.press("ArrowRight");
  const wider = await width();
  assert.ok(wider > start);
  await page.locator(".rail-session").filter({ hasText: "Third" }).click();
  await first.locator(".compose textarea:enabled").waitFor();
  assert.ok(await handle.evaluate((e) => e.isConnected));
  assert.equal(await width(), wider);
  assert.equal(await next.inputValue(), "두 번째 채팅");
  assert.equal(await first.locator(".compose textarea").inputValue(), "");
  await divider.press("ArrowLeft");
  assert.equal(await width(), start);
  await first.locator(".maximize").click();
  assert.equal(await page.locator(".pane:visible").count(), 1);
  await first.locator(".maximize").click();
  assert.equal(await width(), start);
  await page.locator(".rail-session").filter({ hasText: "First" }).click();
  await first.locator(".compose textarea:enabled").waitFor();
  assert.equal(await first.locator(".compose textarea").inputValue(), "첫 번째 채팅");
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  console.log("PASS session switch retains the divider, neighbor draft, zoom and original draft");
}

async function quietPanes(page, mount) {
  const now = new Date("2026-01-05T12:00:00Z");
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 5000));
  const slots = ["example-chat-0", "example-chat-1"];
  await mount({
    seen: true,
    "grid.layout.v2.default": JSON.stringify({ version: 2, slots, splits: {} }),
  });
  await page.clock.runFor(500);
  const first = page.locator('[data-slot="0"]');
  const second = page.locator('[data-slot="1"]');
  assert.equal(await first.locator(".compose textarea").isEnabled(), true);
  await page.evaluate(() => {
    const request = orca.plugin.request;
    const state = (window.refreshProbe = { attrs: [0, 0], lists: 0, options: 0, checks: 0 });
    orca.plugin.request = async (method, args) => {
      if (method === "grid.list") {
        state.lists++;
        if (state.offline) throw { code: "not_permitted" };
        const view = structuredClone(await request(method, args));
        if (state.title) view.sessions[0].title = state.title;
        return view;
      }
      if (method === "grid.options") {
        state.options++;
        if (state.model && args.id.endsWith("-1"))
          return {
            agent: "codex",
            version: state.model,
            model: state.model,
            effort: "high",
            models: [{ id: state.model, label: state.model, efforts: [] }],
          };
      }
      if (
        method === "grid.read" &&
        args.ifVersion === "1" &&
        !(state.update && args.id.endsWith("-1"))
      ) {
        state.checks++;
        return { id: args.id, version: "1", unchanged: true };
      }
      return request(method, args);
    };
    document.querySelectorAll(".pane .compose").forEach((target, i) => {
      new MutationObserver((events) => (state.attrs[i] += events.length)).observe(target, {
        attributes: true,
        childList: true,
        subtree: true,
      });
    });
  });
  await page.clock.runFor(15000);
  const counts = await page.evaluate(() => window.refreshProbe);
  assert.ok(counts.lists >= 3 && counts.options >= 2 && counts.checks >= 2, JSON.stringify(counts));
  assert.deepEqual(counts.attrs, [0, 0]);
  await page.evaluate(() => (window.refreshProbe.title = "Renamed"));
  await page.clock.runFor(4000);
  assert.match(await first.locator(".choose").textContent(), /Renamed/);
  assert.equal(await page.evaluate(() => window.refreshProbe.attrs[1]), 0);
  await page.evaluate(() => {
    window.refreshProbe.model = "Delta";
    window.refreshProbe.update = true;
    testGrid.update = "New content ";
    testGrid.changed({ ids: ["example-chat-1"] });
  });
  await page.clock.runFor(10000);
  assert.match(await second.locator(".transcript").textContent(), /New content/);
  assert.doesNotMatch(await first.locator(".transcript").textContent(), /New content/);
  assert.match(await second.locator(".model-trigger").textContent(), /Delta/);
  const field = first.locator(".compose textarea");
  await field.evaluate((input) => {
    input.value = "저장할 초안";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    window.refreshProbe.offline = true;
  });
  await page.clock.runFor(4400);
  assert.ok(await first.locator(".send").isDisabled());
  await page.evaluate(() => (window.refreshProbe.offline = false));
  await page.clock.runFor(15000);
  assert.ok(await first.locator(".send").isEnabled());
  assert.equal(await field.inputValue(), "저장할 초안");
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  console.log(
    "PASS quiet polls, isolated session and model refresh, offline lock and draft recovery",
  );
}

async function sendRecovery(page, mount) {
  const id = "example-chat-0";
  const saved = {
    seen: true,
    "grid.layout.v2.default": JSON.stringify({ version: 2, slots: [id], splits: {} }),
  };
  const pane = page.locator('[data-slot="0"]');
  const input = pane.locator(".compose textarea");
  const ack = pane.locator(".note .ack");
  const reload = async (backups = {}) => {
    await mount(saved, true, backups);
    await pane.locator(".compose textarea:enabled").waitFor();
  };
  const text = "접수된 초안";
  await reload();
  await input.fill(text);
  await input.press("Enter");
  await page.waitForFunction(() => !!testGrid.finish);
  const duringSend = await page.evaluate(() => testGrid.backups);
  // Closing the frame here loses the reply even though the receiver already saw the send.
  await reload(duringSend);
  assert.equal(await input.inputValue(), text);
  assert.equal(await ack.isVisible(), true);
  await input.press("Enter");
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  await ack.click();
  await input.press("Meta+Enter");
  await page.waitForFunction(() => !!testGrid.finish);
  assert.deepEqual(await page.evaluate(() => testGrid.sends), [
    { method: "grid.sendFiles", id, text, steer: true },
  ]);
  // A replacement editor may bind the same draft before the original send finishes.
  const prior = await input.elementHandle();
  await page.evaluate(() => testGrid.replaceDocument(""));
  await prior.waitForElementState("hidden");
  await page.waitForFunction(
    (text) => document.querySelector('[data-slot="0"] .compose textarea:disabled')?.value === text,
    text,
  );
  await page.evaluate(() => testGrid.finish());
  await pane.locator(".compose textarea:enabled").waitFor();
  assert.equal(await input.inputValue(), "");
  await page.waitForFunction(() =>
    Object.values(testGrid.backups).every((entry) => !entry.content),
  );
  await reload(await page.evaluate(() => testGrid.backups));
  assert.equal(await input.inputValue(), "");
  assert.equal(await ack.isVisible(), false);

  // Hold the last save, then change the chat's writable generation before it completes.
  await input.fill(text);
  await page.waitForFunction(() => Object.values(testGrid.backups).some((entry) => entry.content));
  await page.evaluate(() => {
    const request = orca.plugin.request;
    testGrid.hold = true;
    orca.plugin.request = async (method, args, options) => {
      if (method === "grid.backup" && args.action === "write") {
        if (testGrid.fail) throw { code: "unavailable" };
        if (testGrid.hold) {
          testGrid.hold = false;
          await new Promise((resolve) => (testGrid.resume = resolve));
        }
      }
      const data = await request(method, args, options);
      if (method === "grid.read" && testGrid.fence) {
        data.version = "new";
        data.queue.key = "b".repeat(64);
        data.entries = [{ kind: "message", role: "assistant", text: "대화 변경 확인" }];
      }
      return data;
    };
  });
  await input.press("Enter");
  await page.waitForFunction(() => !!testGrid.resume);
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  await page.evaluate((id) => {
    testGrid.fence = true;
    testGrid.changed({ ids: [id] });
  }, id);
  await pane.locator(".transcript").getByText("대화 변경 확인").waitFor();
  await page.evaluate(() => testGrid.resume());
  await pane.locator(".compose textarea:enabled").waitFor();
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  assert.equal(await input.inputValue(), text);
  await page.evaluate(() => (testGrid.fail = true));
  await input.press("Enter");
  await pane.locator(".compose textarea:enabled").waitFor();
  assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
  assert.equal(await input.inputValue(), text);
  assert.equal(await ack.isVisible(), false);
  assert.match(await page.locator("body>.status").textContent(), /전송하지 않았어요/);
  await page.evaluate(() => (testGrid.fail = false));
  await input.press("Enter");
  await page.waitForFunction(() => !!testGrid.finish);
  await page.evaluate(() => testGrid.finish());
  await pane.locator(".compose textarea:enabled").waitFor();

  await page.evaluate(() => {
    const request = orca.plugin.request;
    orca.plugin.request = async (method, args, options) => {
      if (method === "grid.slash") throw { code: "timeout" };
      return request(method, args, options);
    };
  });
  await input.fill("/compact summary");
  await input.press("Enter");
  await ack.waitFor();
  await reload(await page.evaluate(() => testGrid.backups));
  assert.equal(await ack.isVisible(), true);
  assert.equal(await input.inputValue(), "/compact summary");
  console.log("PASS send and command recovery across a lost reply, stale queue and failed backup");
}

async function deliveryRefresh(page, mount) {
  const slots = ["example-chat-0", "example-chat-1"];
  await mount({
    seen: true,
    "grid.layout.v2.default": JSON.stringify({ version: 2, slots, splits: {} }),
  });
  await page.clock.runFor(500);
  const first = page.locator('[data-slot="0"]');
  const input = first.locator(".compose textarea");
  const neighbor = page.locator('[data-slot="1"]');
  await page.evaluate(() => {
    testGrid.liveId = "example-chat-1";
    testGrid.liveText = "첫 문장";
    testGrid.changed({ ids: [testGrid.liveId] });
  });
  await page.clock.runFor(50);
  await page.evaluate(() => {
    const request = orca.plugin.request;
    testGrid.reads.length = 0;
    testGrid.lists = [];
    orca.plugin.request = async (method, args) => {
      if (method === "grid.list") {
        testGrid.lists.push(args);
        if (testGrid.lists.length === 1) await new Promise((done) => (testGrid.resumeList = done));
        const data = structuredClone(await request(method, args));
        data.sessions[0].title = "Updated title";
        return data;
      }
      if (method === "grid.sendFiles") {
        if (testGrid.failSend) throw { code: "timeout" };
        const receipt = await request(method, args);
        testGrid.update = "전송 확인 ";
        return { ...receipt, requestId: "turn" };
      }
      if (method === "grid.wait") {
        await new Promise((done) => (testGrid.complete = done));
        testGrid.update = "작업 완료 ";
        return { id: args.id, done: true, outcome: "success" };
      }
      return request(method, args);
    };
  });
  await page.clock.runFor(3600);
  assert.ok(await page.evaluate(() => !!testGrid.resumeList));
  await input.fill("목록 대기 중 전송");
  await input.press("Enter");
  await page.evaluate(() => testGrid.finish());
  await page.clock.runFor(50);
  const received = await first.locator(".transcript").textContent();
  const readsBeforeList = await page.evaluate(() => testGrid.reads.slice());
  await page.evaluate(() => testGrid.resumeList());
  await page.clock.runFor(50);
  assert.match(await first.locator(".choose").textContent(), /Updated title/);
  await page.evaluate(() => testGrid.complete());
  await page.clock.runFor(50);
  await page.evaluate(() =>
    testGrid.changed({
      ids: [testGrid.liveId],
      appends: [
        {
          id: testGrid.liveId,
          itemId: "reply",
          from: "base",
          to: "next",
          offset: 4,
          role: "assistant",
          text: " 추가",
        },
      ],
    }),
  );
  const calls = await page.evaluate(() => ({
    reads: testGrid.reads.slice(),
    lists: testGrid.lists,
  }));
  assert.deepEqual(
    { readsBeforeList, ...calls },
    {
      readsBeforeList: [slots[0]],
      reads: [slots[0], slots[0]],
      lists: [{}],
    },
  );
  assert.match(received, /전송 확인/);
  assert.match(await first.locator(".transcript").textContent(), /작업 완료/);
  assert.match(await neighbor.locator(".transcript").textContent(), /첫 문장 추가/);
  await page.evaluate(() => (testGrid.failSend = true));
  await input.fill("불확실한 전송 초안");
  await input.press("Enter");
  await page.clock.runFor(50);
  assert.equal(await input.inputValue(), "불확실한 전송 초안");
  assert.ok(await first.locator(".send").isDisabled());
  assert.match(await first.locator(".note").textContent(), /전송 여부가 불확실/);
  assert.deepEqual(await page.evaluate(() => testGrid.reads), [slots[0], slots[0], slots[0]]);
  console.log(
    "PASS send and receipt refresh only their pane during a slow inventory, uncertain drafts stay locked",
  );
}

async function inFlightAppends(page, mount) {
  const slots = ["example-chat-0", "example-chat-1"];
  await mount({
    seen: true,
    "grid.rail.open.v1": true,
    "grid.layout.v2.default": JSON.stringify({ version: 2, slots, splits: {} }),
  });
  await page.clock.runFor(500);
  await page.evaluate(() => {
    const request = orca.plugin.request;
    const id = "example-chat-0";
    const parts = ["첫", "가".repeat(160), "나".repeat(180)];
    const text = (n) => parts.slice(0, n + 1).join("");
    const snapshot = (n, scope = id) => ({
      id,
      scope,
      live: true,
      liveRevision: "r" + n,
      version: "page" + n,
      state: "working",
      entries: [
        { itemId: "prev", kind: "message", role: "assistant", text: "이전 내용\n\n".repeat(45) },
        { itemId: "question", kind: "message", role: "user", text: "질문" },
        { itemId: "reply", kind: "message", role: "assistant", text: text(n) },
      ],
      truncated: false,
    });
    let next = snapshot(0);
    const changed = (patch) =>
      testGrid.changed({
        ids: [id],
        appends: patch ? [{ id, itemId: "reply", role: "assistant", ...patch }] : [],
      });
    orca.plugin.request = async (method, args) => {
      if (method !== "grid.read" || args.id !== id) return request(method, args);
      const reply = next;
      if (++probe.reads === 1) {
        probe.pending = true;
        await new Promise((done) => setTimeout(done, 86));
        probe.pending = false;
        if (probe.cancel) throw { code: "cancelled" };
      }
      return reply;
    };
    const probe = (window.inFlight = {
      reads: 1,
      start(scene) {
        this.reads = 0;
        this.cancel = scene === "cancelled";
        const scope = scene === "new scope" ? "other" : id;
        next =
          scene === "unchanged"
            ? { id, version: "page0", unchanged: true, liveRevision: "r0" }
            : snapshot(scene === "partial" ? 1 : scene === "covered" ? 2 : 0, scope);
        if (scene === "unknown") delete next.liveRevision;
        changed();
        changed({ from: "before", to: "r0", text: "첫", offset: 0 });
      },
      push(scene) {
        if (!this.pending) throw Error("missing outstanding read");
        const scope = scene === "new scope" ? "other" : id;
        next = snapshot(2, scope);
        this.expected = scene === "new scope" ? "새 대화" : text(2);
        next.entries.at(-1).text = this.expected;
        if (scene === "role") {
          changed({
            itemId: "question",
            role: "user",
            from: "r0",
            to: "r1",
            text: "오염",
            offset: 2,
          });
          return;
        }
        if (scene === "size") {
          changed({ from: "r0", to: "r1", text: "x".repeat(100001), offset: 1 });
          return;
        }
        if (scene === "overflow") {
          for (let i = 0; i < 9; i++)
            changed({ from: "r" + i, to: "r" + (i + 1), text: "", offset: 1 });
          return;
        }
        changed({ from: "r0", to: "r1", text: parts[1], offset: 1 });
        if (scene === "structure") changed();
        changed({
          from: scene === "gap" ? "skipped" : "r1",
          to: "r2",
          text: parts[2],
          offset: scene === "offset" ? 2 : text(1).length,
        });
      },
      expected: text(2),
    });
    changed();
  });
  await page.clock.runFor(50);
  const panel = page.locator('[data-slot="0"] .transcript');
  const input = page.locator('[data-slot="0"] .compose textarea');
  const expectedReads = {
    unchanged: 1,
    tail: 1,
    partial: 1,
    covered: 1,
    gap: 2,
    structure: 2,
    unknown: 2,
    overflow: 2,
    offset: 2,
    size: 2,
    cancelled: 2,
    role: 2,
    ime: 2,
    hidden: 2,
    "new scope": 2,
  };
  for (const [scene, expectedCount] of Object.entries(expectedReads)) {
    if (scene === "ime") {
      await input.fill("한글 조합");
      await input.dispatchEvent("compositionstart");
    }
    if (scene === "partial")
      await panel.evaluate((view) => {
        view.scrollTop = 140;
        view.dispatchEvent(new Event("scroll"));
      });
    await page.evaluate((scene) => window.inFlight.start(scene), scene);
    await page.clock.runFor(5);
    await page.evaluate((scene) => {
      window.inFlight.push(scene);
      if (scene === "hidden") {
        Object.defineProperty(document, "hidden", { value: true, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }
    }, scene);
    await page.clock.runFor(95);
    if (scene === "hidden") {
      assert.equal(await page.evaluate(() => window.inFlight.reads), 1);
      await page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.clock.runFor(450);
    }
    if (scene === "ime") {
      assert.equal(await input.inputValue(), "한글 조합");
      await input.dispatchEvent("compositionend");
    }
    const count = await panel.evaluate((view, scene) => {
      const { expected, reads } = window.inFlight;
      const reply = view.querySelector('[data-message-id="reply"] .prose');
      if (reply?.textContent !== expected) throw Error("wrong reply in " + scene);
      const gap = view.scrollHeight - view.scrollTop - view.clientHeight;
      if (["unchanged", "tail"].includes(scene) && Math.abs(gap) > 4)
        throw Error("lost bottom in " + scene);
      if (scene === "partial" && Math.abs(view.scrollTop - 140) > 1)
        throw Error("lost reading position");
      return reads;
    }, scene);
    assert.equal(count, expectedCount, scene);
  }
  await page.evaluate(() => window.inFlight.start("new scope"));
  await page.clock.runFor(5);
  await page.evaluate(() => window.inFlight.push("tail"));
  await page.locator(".rail-session").filter({ hasText: "Third" }).focus();
  await page.keyboard.press("Enter");
  await page.clock.runFor(100);
  assert.match(await page.locator('[data-slot="0"] .choose').textContent(), /Third/);
  assert.match(await panel.textContent(), /README/);
  assert.doesNotMatch(await panel.textContent(), /가{40}|새 대화/);
  assert.equal(await page.evaluate(() => window.inFlight.reads), 1);
  console.log(
    "PASS delayed reads keep contiguous appends, covered text, scroll and session boundaries",
  );
}

async function run() {
  const bundle = await build({
    entryPoints: [
      join(__dirname, process.env.GRID_SOURCE ? "../editor/main.ts" : "../editor/entry.ts"),
    ],
    platform: "browser",
    format: "esm",
    bundle: true,
    write: false,
  });
  const executablePath = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((f) => f && existsSync(f));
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
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const at = (selector) => page.locator(selector);
    const start = at(".stream-welcome[open]");
    const input = at('[data-slot="0"] .compose textarea');
    const mount = async (saved = {}, remembered = false, backups = {}, setup) => {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      await page.evaluate(mockOrca, { saved, remembered, backups });
      if (setup) await page.evaluate(setup);
      await page.evaluate(async (source) => {
        const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        try {
          await import(url);
        } finally {
          URL.revokeObjectURL(url);
        }
      }, bundle.outputFiles[0].text);
    };
    const opened = () => page.evaluate(() => [...new Set(testGrid.reads)]);
    const actions = () => page.evaluate(() => testGrid.actions);

    const update = at(".grid-update");
    const trigger = at(".grid-toolbar .release-trigger");
    const layout = at(".grid-toolbar .layout-trigger");
    const apply = update.getByRole("button", { name: "업데이트", exact: true });
    const dismiss = update.getByRole("button", { name: "이 버전 알림 닫기" });
    const announce = (version) => page.evaluate((version) => {
      testGrid.storage.release = version;
      testGrid.updateChanged({});
    }, version);
    const tryUpdate = async () => {
      await trigger.click();
      await apply.click();
    };
    await mount({ seen: true, release: "0.18.30" });
    await trigger.waitFor();
    assert.equal(await update.isVisible(), false);
    await trigger.click();
    await update.getByText(/0\.18\.30/).waitFor();
    await page.keyboard.press("Escape");
    await update.waitFor({ state: "hidden" });
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    await trigger.click();
    await dismiss.click();
    await trigger.waitFor({ state: "hidden" });
    await mount(await page.evaluate(() => testGrid.storage));
    assert.equal(await trigger.isVisible(), false);
    assert.equal(await update.isVisible(), false);
    await at('[data-slot="0"] .pick').click();
    await at(".picker .result").filter({ hasText: "Second" }).click();
    await input.focus();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "작", selectionStart: 1, selectionEnd: 1 });
    assert.equal(await input.inputValue(), "작");
    const composer = await input.boundingBox();
    const anchor = await layout.boundingBox();
    await announce("0.18.31");
    await trigger.waitFor();
    assert.equal(await update.isVisible(), false);
    assert.deepEqual(await input.boundingBox(), composer);
    assert.deepEqual(await layout.boundingBox(), anchor);
    const icon = await trigger.boundingBox();
    const gap = anchor.x - icon.x - icon.width;
    assert.ok(icon.y === anchor.y && gap >= 0 && gap <= 10);
    assert.ok(await input.evaluate((n) => document.activeElement === n && n.selectionStart === 1));
    await cdp.send("Input.insertText", { text: "작성 중" });
    await cdp.detach();
    assert.equal(await input.inputValue(), "작성 중");
    assert.deepEqual(await page.evaluate(() => [testGrid.sends, testGrid.stops]), [[], []]);
    await trigger.click();
    await update.waitFor();
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    assert.match(await update.textContent(), /0\.18\.29.*0\.18\.31/);
    assert.equal(await apply.innerText(), "업데이트");
    assert.equal(await apply.getAttribute("title"), "설치할 때 최신 정식 버전을 다시 확인합니다.");
    assert.equal(await apply.getAttribute("aria-describedby"), "grid-update-details");
    assert.match(await at("#grid-update-details").textContent(), /0\.18\.31/);
    const bar = await update.boundingBox();
    assert.ok(bar.y >= icon.y + icon.height && bar.y + bar.height <= composer.y);
    assert.equal(bar.x + bar.width, icon.x + icon.width);
    assert.deepEqual(await input.boundingBox(), composer);
    await apply.click();
    assert.deepEqual(await actions(), []);
    assert.equal(await input.inputValue(), "작성 중");
    assert.match(await update.textContent(), /Second/);
    await input.fill("");
    await update.waitFor({ state: "hidden" });
    const updatePane = at('[data-slot="0"]');
    const switchTo = async (name) => {
      await updatePane.locator(".choose").click();
      await at(".picker .result").filter({ hasText: name }).click();
      await input.waitFor();
    };
    const chooser = page.waitForEvent("filechooser");
    await updatePane.locator(".compose .attachment-trigger").click();
    await (await chooser).setFiles({ name: "보낼 파일.txt", mimeType: "text/plain", buffer: Buffer.from("첨부") });
    await updatePane.locator(".attachment-remove").waitFor();
    await switchTo("First");
    await tryUpdate();
    assert.match(await update.textContent(), /Second 채팅에 보내지 않은 내용/);
    assert.deepEqual(await actions(), []);
    await switchTo("Second");
    await updatePane.locator(".attachment-remove").click();

    await page.evaluate(() => {
      const original = orca.plugin.request;
      orca.plugin.request = async (method, args) => {
        const result = await original(method, args);
        if (method !== "grid.read" || args.id !== "example-chat-1" || testGrid.questionClosed) return result;
        return { ...result, version: "question", question: {
          key: "update-question", kind: "async",
          questions: [{ title: "파일 설명", options: [], multi: false, allowText: true }],
        } };
      };
      testGrid.changed({ ids: ["example-chat-1"] });
    });
    const answer = updatePane.locator("[data-native-chat-answer-field]");
    await answer.fill("작성 중인 답변");
    await switchTo("First");
    await tryUpdate();
    assert.match(await update.textContent(), /Second 채팅에 보내지 않은 내용/);
    assert.deepEqual(await actions(), []);
    await switchTo("Second");
    assert.equal(await answer.inputValue(), "작성 중인 답변");
    const setQuestion = (open) => page.evaluate((open) => {
      testGrid.questionClosed = !open;
      testGrid.changed({ ids: ["example-chat-1"] });
    }, open);
    await setQuestion(false);
    await answer.waitFor({ state: "hidden" });
    await setQuestion(true);
    await answer.waitFor();
    assert.equal(await answer.inputValue(), "작성 중인 답변");
    // A closed question keeps its answer in case Orca returns it, but does not hold back the update.
    await setQuestion(false);
    await answer.waitFor({ state: "hidden" });
    await page.evaluate(() => {
      const original = orca.plugin.request;
      orca.plugin.request = async (method, args) => {
        if (method === "grid.update" && args.action === "install")
          await new Promise((resolve) => { testGrid.finishInstall = resolve; });
        if (method === "grid.update" && args.action === "status" && !testGrid.checkedOnce) {
          testGrid.checkedOnce = true;
          return { pendingUntil: Date.now() + 30000 };
        }
        return original(method, args);
      };
    });
    await tryUpdate();
    await page.waitForFunction(() => !!testGrid.finishInstall);
    assert.ok(await input.evaluate(n => !!n.closest("[inert]")));
    await page.evaluate(() => testGrid.updateChanged({}));
    assert.ok(await apply.isDisabled());
    await page.evaluate(() => testGrid.finishInstall());
    await update.getByText("설치 상태 확인 중…").waitFor();
    assert.ok(await input.evaluate(n => !!n.closest("[inert]")));
    await update.waitFor({ state: "hidden" });
    assert.equal(await trigger.isVisible(), false);
    assert.deepEqual(await actions(), [{ action: "install", version: "0.18.31" }]);
    console.log("PASS release alert preserves Korean input, hidden attachment and answer, lock and lost worker reply");

    const tabs = ["example-chat-0", "example-chat-1"];
    await mount({
      seen: true,
      "grid.layout.v2.default": JSON.stringify({ version: 2, slots: [tabs[0]], splits: {} }),
      "grid.layout.v2.default.tabs": JSON.stringify({ version: 1, groups: [tabs] }),
    }, false, {}, () => {
      const request = orca.plugin.request;
      orca.plugin.request = async (method, args) => {
        if (method === "grid.queue") return { leaseMs: 120000 };
        const result = await request(method, args);
        if (method === "grid.read" && args.id === "example-chat-0")
          result.queue.cards = [{ id: "q1", fingerprint: "fp1", text: "예약", editable: true }];
        if (method === "grid.openFile" && args.destination === "side") result.revision = "a";
        return result;
      };
    });
    const tab = (name) => updatePane.locator(".tab").filter({ hasText: name }).locator(".tab-go");
    await input.fill("이전 탭의 초안");
    await tab("Second").click();
    await announce("0.18.31");
    await tryUpdate();
    await update.getByText(/First 채팅에 보내지 않은 내용/).waitFor();
    await tab("First").click();
    assert.equal(await input.inputValue(), "이전 탭의 초안");
    await input.fill("");
    await updatePane.locator(".queue-row").hover();
    await updatePane.locator(".queue-edit").click();
    const queued = updatePane.locator(".queue-editor textarea:not([readonly])");
    await queued.fill("수정 중");
    await tryUpdate();
    await update.getByText(/편집 중인 대기 메시지/).waitFor();
    assert.equal(await queued.inputValue(), "수정 중");
    await updatePane.locator(".queue-cancel").click();
    await announce(null);
    await trigger.waitFor({ state: "hidden" });
    await updatePane.locator('[data-file-href="file:///project/README.md"]').click({ modifiers: ["Meta"] });
    const rich = at(".file-pane .ProseMirror[contenteditable=true]");
    await rich.waitFor();
    await page.keyboard.insertText("검토 ");
    await at(".file-tab.active.dirty").waitFor();
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: viewport.height });
    await page.waitForFunction(() => document.querySelector(".grid-workspace").clientWidth <= 172);
    const narrow = await layout.boundingBox();
    await announce("0.18.32");
    await trigger.waitFor();
    assert.deepEqual(await layout.boundingBox(), narrow);
    await tryUpdate();
    await update.getByText(/편집 중인 파일/).waitFor();
    const popover = await update.boundingBox();
    assert.ok(popover.x >= 0 && popover.x + popover.width <= page.viewportSize().width);
    assert.match(await rich.textContent(), /검토/);
    assert.deepEqual(await actions(), []);
    await page.setViewportSize(viewport);
    console.log("PASS update protects other tabs, queued edits and unsaved files in a narrow split");

    // A paired server keeps Orca's list partial for good, so a partial list must not hold the update either.
    for (const left of ["draft", "work"]) {
      await mount({ seen: true, release: "0.18.31" });
      await trigger.waitFor();
      await page.evaluate((working) => {
        testGrid.working = working;
        const original = orca.plugin.request;
        orca.plugin.request = async (method, args) => {
          const result = await original(method, args);
          if (method !== "grid.list") return result;
          if (testGrid.offline) throw Error("offline");
          const sessions = result.sessions.filter((s) => !testGrid.closed || s.title !== "Second");
          return { sessions, partial: true };
        };
      }, left === "work");
      await at('[data-slot="0"] .pick').click();
      await at(".picker .result").filter({ hasText: "Second" }).click();
      if (left === "draft") await input.fill("닫힌 채팅의 초안");
      else await updatePane.getByText("README 초안").waitFor();
      const blocked = left === "draft" ? /Second 채팅에 보내지 않은 내용/ : /진행 중인 작업/;
      await page.evaluate(() => { testGrid.offline = true; });
      await at(".status .icon").waitFor({ timeout: 10000 });
      await tryUpdate();
      assert.match(await update.textContent(), blocked);
      assert.deepEqual(await actions(), []);
      await page.evaluate(() => { testGrid.offline = false; testGrid.closed = true; });
      await at(".status .icon").click();
      await input.waitFor({ state: "hidden" });
      await tryUpdate();
      await update.waitFor({ state: "hidden" });
      assert.deepEqual(await actions(), [{ action: "install", version: "0.18.31" }]);
      if (left === "draft")
        assert.ok(await page.evaluate(() => Object.values(testGrid.backups).some((b) =>
          b.content && new TextDecoder().decode(Uint8Array.from(atob(b.content), (c) => c.charCodeAt(0))).includes("닫힌 채팅의 초안"))));
    }
    console.log("PASS a closed chat's draft or unfinished turn does not hold the update");

    await mount({ seen: true, release: "0.18.31" });
    await trigger.waitFor();
    await at('[data-slot="0"] .pick').click();
    await at(".picker .result").filter({ hasText: "Second" }).click();
    await input.fill("저장 확인");
    await page.waitForFunction(() => Object.values(testGrid.backups).some(b => b.content));
    await page.evaluate(() => {
      const original = orca.plugin.request;
      orca.plugin.request = async (method, args) => {
        if (method === "grid.backup" && args.action === "clear" && !testGrid.retrySave)
          throw Error("write failed");
        if (method === "grid.update" && args.action === "install") {
          testGrid.actions.push(args);
          return testGrid.actions.length === 1 ? { failed: true } : { approval: true };
        }
        return original(method, args);
      };
    });
    await input.fill("");
    await tryUpdate();
    await update.getByText(/저장하지 못해/).waitFor();
    assert.deepEqual(await actions(), []);
    assert.equal(await input.evaluate(n => !!n.closest("[inert]")), false);
    await page.evaluate(() => { testGrid.retrySave = true; });
    await input.fill("다시 저장");
    await input.fill("");
    await tryUpdate();
    await update.getByText(/업데이트하지 못했어요/).waitFor();
    assert.equal(await input.evaluate(n => !!n.closest("[inert]")), false);
    assert.ok(await update.getByText("명령 복사").isVisible());
    await apply.click();
    await update.getByText(/추가 권한이 필요해요/).waitFor();
    assert.equal(await update.locator(".apply").isVisible(), false);
    await page.evaluate(() => {
      document.execCommand = (name) => {
        if (name !== "copy") return false;
        const clipboardData = new DataTransfer();
        document.dispatchEvent(new ClipboardEvent("copy", { clipboardData, cancelable: true }));
        testGrid.copied = clipboardData.getData("text/plain");
        return true;
      };
    });
    await update.getByText("명령 복사").click();
    assert.equal(await page.evaluate(() => testGrid.copied), "orca plugin update dongkey777.workspace-grid");
    assert.equal((await actions()).length, 2);
    console.log("PASS failed backup or update restores editing and permission approval copies the CLI command");

    await mount({ seen: true, release: "0.18.34" }, false, {}, () => {
      const request = orca.plugin.request;
      orca.plugin.request = async (method, args) => {
        if (method === "grid.update" && args.action === "install") {
          testGrid.actions.push(args);
          testGrid.storage.release = "0.18.35";
          return { failed: true, refresh: true };
        }
        return request(method, args);
      };
    });
    await tryUpdate();
    await update.getByText(/0\.18\.35/).waitFor();
    assert.deepEqual(await actions(), [{ action: "install", version: "0.18.34" }]);
    assert.equal(await update.locator(".apply").isEnabled(), true);
    assert.equal(await at(".grid-frame[inert]").count(), 0);
    console.log("PASS an expired offer refreshes without installing a different version");

    await mount({ seen: true, release: "0.18.34" }, false, {}, () => {
      const request = orca.plugin.request;
      orca.plugin.request = async (method, args) => {
        if (method !== "grid.update") return request(method, args);
        if (args.action === "install") {
          testGrid.actions.push(args);
          return { refresh: true, waiting: true };
        }
        const result = await request(method, args);
        if (testGrid.holdCheck) {
          testGrid.holdCheck = false;
          await new Promise((resolve) => { testGrid.finishCheck = resolve; });
        }
        return testGrid.lookupFailed ? { ...result, failed: true } : result;
      };
    });
    await trigger.click();
    await update.getByText(/0\.18\.34/).waitFor();
    await page.evaluate(() => { testGrid.holdCheck = true; });
    await announce("0.18.35");
    await page.waitForFunction(() => !!testGrid.finishCheck);
    await apply.click();
    await announce("0.18.36");
    await page.evaluate(() => testGrid.finishCheck());
    await update.getByText(/0\.18\.36/).waitFor();
    await page.evaluate(() => {
      testGrid.lookupFailed = true;
      testGrid.updateChanged({});
    });
    await update.getByText(/최신 버전을 확인하지 못했어요/).waitFor();
    assert.match(await update.textContent(), /0\.18\.36/);
    assert.equal(await update.locator(".copy-command").isVisible(), false);
    assert.deepEqual(await actions(), []);
    await page.evaluate(() => { testGrid.lookupFailed = false; });
    await apply.click();
    await update.getByText(/태그/).waitFor();
    assert.equal(await update.locator(".copy-command").isVisible(), false);
    assert.equal(await at(".grid-frame[inert]").count(), 0);
    await announce(null);
    await trigger.waitFor({ state: "hidden" });
    assert.equal(await update.isVisible(), false);
    assert.deepEqual(await actions(), [{ action: "install", version: "0.18.36" }]);
    console.log("PASS a delayed check cannot redirect an install, and a withdrawn release disappears");

    await mount({ seen: true }, false, {}, () => {
      const request = orca.plugin.request;
      orca.plugin.request = async (method, args) => {
        if (method !== "grid.update") return request(method, args);
        if (args.action === "check") return { pendingUntil: Date.now() + 60000 };
        if (args.action === "status") return { approval: true, latest: "0.18.34" };
        throw Error("unexpected install");
      };
    });
    await update.getByText(/추가 권한이 필요해요/).waitFor();
    await dismiss.click();
    const dismissed = await page.evaluate(() => testGrid.storage);
    assert.equal(dismissed["grid.update.dismissed.v1"], "0.18.34");
    await mount({ ...dismissed, release: "0.18.34" });
    assert.equal(await trigger.isVisible(), false);
    assert.equal(await update.isVisible(), false);
    console.log("PASS approval discovered while reopening can be dismissed for that version");

    const toggle = page.getByRole("switch", { name: "실시간 업데이트 알림" });
    const connection = at(".layout-menu .release-status");
    await layout.click();
    assert.equal(await toggle.isVisible(), false);
    await mount({ seen: true, realtime: "off" });
    await layout.click();
    await connection.filter({ hasText: "정기 확인" }).waitFor();
    assert.equal(await toggle.isChecked(), false);
    const disclosure = await at(".layout-menu .release-disclosure").innerText();
    for (const text of ["Pusher", "IP", "채팅", "Grid를 닫아도"]) assert.ok(disclosure.includes(text));
    assert.deepEqual(await actions(), []);
    await toggle.click();
    await connection.filter({ hasText: "연결 중" }).waitFor();
    assert.equal(await toggle.isChecked(), true);
    for (const [state, label] of [["connected", "연결됨"], ["fallback", "정기 확인"]]) {
      await page.evaluate((state) => {
        testGrid.storage.realtime = state;
        testGrid.updateChanged({});
      }, state);
      await connection.filter({ hasText: label }).waitFor();
      assert.equal(await toggle.isChecked(), true);
    }
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await announce("0.18.37");
    assert.equal(await trigger.isVisible(), false);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await trigger.waitFor();
    assert.equal(await update.isVisible(), false);
    await trigger.click();
    await update.getByText(/0\.18\.37/).waitFor();
    await layout.click();
    await update.waitFor({ state: "hidden" });
    await toggle.click();
    assert.equal(await toggle.isChecked(), false);
    assert.deepEqual(await actions(), [
      { action: "realtime", enabled: true },
      { action: "realtime", enabled: false },
    ]);
    await mount(await page.evaluate(() => testGrid.storage));
    await trigger.click();
    await update.getByText(/0\.18\.37/).waitFor();
    await layout.click();
    assert.equal(await toggle.isChecked(), false);
    console.log("PASS opt-in, connection loss, hidden editor refresh and opt-out across reopen");

    await mount();
    await start.waitFor();
    assert.deepEqual(await opened(), []);
    assert.deepEqual(await actions(), []);
    assert.equal(await at(".stream-remember input").isChecked(), false);
    await at(".stream-later").click();
    await start.waitFor({ state: "hidden" });
    assert.deepEqual(await actions(), []);
    await mount(await page.evaluate(() => testGrid.storage));
    assert.equal(await start.isVisible(), false);
    assert.deepEqual(await opened(), []);
    console.log("PASS optional live setup, no automatic pairing or chat reads, skip remembered");

    await commandMenu(page, mount);
    await editQueue(page, mount);
    await mount({ seen: true });
    await modelPicker(page);
    await agentPicker(page, mount);
    await mount({ seen: true });
    await olderHistory(page);
    await mount();
    await page.keyboard.press("Escape");
    await at('[data-slot="0"] .pick').click();
    await at(".picker .result").filter({ hasText: "Second" }).click();
    await input.waitFor();
    assert.deepEqual(await opened(), ["example-chat-1"]);
    await page.evaluate(() => {
      testGrid.liveId = "example-chat-1";
      testGrid.liveText = "첫 문장";
      testGrid.changed({ ids: [testGrid.liveId] });
    });
    await page.getByText("첫 문장", { exact: true }).first().waitFor();
    await page.evaluate(() => {
      const id = testGrid.liveId;
      testGrid.before = testGrid.reads.length;
      testGrid.delta = {
        id,
        itemId: "reply",
        from: "base",
        to: "next",
        offset: 4,
        role: "assistant",
        text: " 추가",
      };
      testGrid.changed({ ids: [id], appends: [testGrid.delta] });
    });
    await page.getByText("첫 문장 추가", { exact: true }).first().waitFor();
    assert.equal(await page.evaluate(() => testGrid.before === testGrid.reads.length), true);
    await page.evaluate(() => {
      testGrid.liveText = "누락 복구";
      testGrid.changed({
        ids: [testGrid.liveId],
        appends: [{ ...testGrid.delta, from: "missing", offset: 7 }],
      });
    });
    await page.getByText("누락 복구", { exact: true }).first().waitFor();
    console.log("PASS direct reply append without reread and recovery on a skipped revision");
    await mixedTimeline(page);
    await workerCounts(page);
    await imageRecovery(page);
    await changedFileOrigins(page);
    await mount();
    await at(".stream-later").click();
    await at(".recent:visible").first().click();
    await at(".compose textarea:visible:enabled").nth(2).waitFor();
    assert.deepEqual((await opened()).sort(), [
      "example-chat-0",
      "example-chat-1",
      "example-chat-2",
    ]);
    const saved = await page.evaluate(() => testGrid.storage["grid.layout.v2.default"]);
    assert.deepEqual(JSON.parse(saved).slots, [
      "example-chat-0",
      "example-chat-2",
      "example-chat-1",
    ]);
    console.log("PASS manual selection and recent chats across projects");

    const second = at('[data-slot="1"]');
    const refs = second.locator(".md-file");
    assert.equal(await refs.count(), 4);
    assert.equal(await second.locator("button.file-row").count(), 1);
    assert.equal(await second.locator(".md-block .md-file").count(), 0);
    await refs.first().evaluate((button) => button.click());
    assert.deepEqual(await page.evaluate(() => [testGrid.files, testGrid.previews]), [[], []]);
    await page.evaluate(() => {
      testGrid.holdInfo = true;
    });
    await refs.first().click();
    await page.waitForFunction(() => !!testGrid.resumeInfo);
    await refs
      .first()
      .evaluate((link) => link.closest(".transcript").dispatchEvent(new Event("scroll")));
    await page.evaluate(() => {
      testGrid.update = "업데이트됨 ";
      testGrid.changed({ ids: ["example-chat-2"] });
    });
    await second.getByText("업데이트됨", { exact: false }).first().waitFor();
    await page.evaluate(() => testGrid.resumeInfo());
    const pop = at("[data-link-action-popover]");
    await pop.waitFor();
    assert.equal(
      await pop.locator("[data-terminal-link-destination]").textContent(),
      "/project/README.md",
    );
    assert.deepEqual(await page.evaluate(() => testGrid.files), []);
    assert.deepEqual(
      await pop.locator(".file-action").evaluateAll((nodes) => nodes.map((n) => n.ariaLabel)),
      ["파일 열기", "기본 앱으로 열기", "Finder에서 보기"],
    );
    await page.keyboard.press("Escape");
    await pop.waitFor({ state: "hidden" });
    await input.fill("보관할 초안");
    const stage = at(".stage");
    const originalWidth = (await stage.boundingBox()).width;
    const pane = at(".file-pane");
    await page.evaluate(() => {
      testGrid.readFailure = "example-chat-2";
      testGrid.changed({ ids: ["example-chat-2"] });
    });
    const stale = second.locator(".note.error");
    await stale.waitFor();
    const holdReveal = await page.addStyleTag({
      content: ".file-pane { animation-play-state: paused !important }",
    });
    await refs.first().click({ modifiers: ["Meta"] });
    await pane.locator(".side-markdown h1").waitFor();
    await page.evaluate(() => {
      testGrid.readFailure = undefined;
      testGrid.update = undefined;
      testGrid.changed({ ids: ["example-chat-2"] });
    });
    await stale.waitFor({ state: "hidden" });
    console.log(
      "PASS file menu after streaming redraw and throttling, open during failed history refresh",
    );
    assert.equal(await pane.locator("h1").textContent(), "Demo");
    const left = await stage.boundingBox(),
      right = await pane.boundingBox();
    assert.ok(left.width > 0 && left.width < originalWidth && left.x + left.width <= right.x + 1);
    assert.equal(await at(".grid .pane:visible").count(), 3);
    assert.equal(await input.inputValue(), "보관할 초안");
    const grip = pane.locator(".file-divider");
    const resize = async (cancel) => {
      const rect = await grip.boundingBox();
      const x = Math.round(rect.x + rect.width / 2);
      const y = Math.round(rect.y + rect.height / 2);
      if (!cancel) {
        await pane.evaluate((node) => node.getAnimations().forEach((a) => a.finish()));
        await holdReveal.evaluate((style) => style.remove());
        assert.equal((await grip.boundingBox()).x, rect.x, "The file divider moved during reveal");
        assert(
          await grip.evaluate(
            (node, point) => document.elementFromPoint(point.x, point.y) === node,
            { x, y },
          ),
        );
      }
      await grip.evaluate((node) =>
        node.addEventListener(
          "pointerdown",
          (event) => {
            testGrid.dragPointer = event.pointerId;
          },
          { once: true },
        ),
      );
      await page.mouse.move(x, y);
      await page.mouse.down();
      assert(await grip.evaluate((node) => node.classList.contains("drag")));
      await grip.evaluate(
        async (node, { x, cancel }) => {
          const dispatch = (type, clientX) =>
            node.dispatchEvent(
              new PointerEvent(type, { pointerId: testGrid.dragPointer, clientX }),
            );
          for (let i = 1; i <= 15; i++) dispatch("pointermove", x - i);
          dispatch(cancel ? "pointercancel" : "pointerup", x - 30);
          await new Promise((resolve) => requestAnimationFrame(resolve));
        },
        { x, cancel },
      );
      await page.mouse.up();
    };
    await resize(false);
    assert.ok(Math.abs((await pane.boundingBox()).width - right.width - 30) < 2);
    const chosenWidth = await page.evaluate(() => testGrid.storage["grid.side.width.v1"]);
    await resize(true);
    assert.ok(Math.abs((await pane.boundingBox()).width - right.width - 30) < 2);
    assert.equal(await page.evaluate(() => testGrid.storage["grid.side.width.v1"]), chosenWidth);
    await grip.dblclick();
    await grip.press("ArrowLeft");
    assert.ok((await pane.boundingBox()).width > right.width);
    await grip.dblclick();
    await pane.getByRole("button", { name: "소스 보기" }).click();
    assert.ok((await pane.locator(".side-source code").textContent()).startsWith("# Demo"));
    await pane.getByRole("button", { name: "미리보기" }).click();
    await refs.nth(1).press("Enter");
    await pop.waitFor();
    await page.keyboard.press("Enter");
    await pane.locator('.side-selected[data-line="3"][data-column="2"]').waitFor();
    await second.locator("button.file-row").click();
    await pane.locator(".file-tab.active").filter({ hasText: "new.md" }).waitFor();
    assert.deepEqual(
      await page.evaluate(() => testGrid.files),
      ["file:///project/README.md", "./문서%20(예시).md#L3C2", "docs/new.md"].map((href) => ({
        id: "example-chat-2",
        scope: "example-chat-2",
        destination: "side",
        href,
      })),
    );
    await refs.first().click({ modifiers: ["Shift", "Meta"] });
    await refs.first().click();
    await pop.locator('[data-destination="finder"]').click();
    assert.deepEqual(
      await page.evaluate(() => testGrid.files.slice(-2).map((x) => x.destination)),
      ["system", "finder"],
    );
    await second.locator("button.attachment-card").click();
    await pop.locator('[data-destination="editor"]').click();
    assert.equal(
      await pane.locator(".side-source code").textContent(),
      "<img src=x onerror=alert(1)>",
    );
    assert.equal(await pane.locator("img").count(), 0);
    await page.keyboard.press("Escape");
    await pane.locator(".file-tab.active").filter({ hasText: "new.md" }).waitFor();
    await pane.locator(".file-select").first().click();
    await pane.locator(".side-markdown .md-file").click();
    assert.equal((await page.evaluate(() => testGrid.files.at(-1))).href, "src/example.ts:3");
    await page.evaluate(() => {
      testGrid.slow = "file:///project/README.md";
    });
    await refs.first().click({ modifiers: ["Meta"] });
    await page.waitForFunction(() => !!testGrid.resumeFile);
    await input.focus();
    await page.evaluate(() => {
      testGrid.resumeFile();
      testGrid.resumeFile = undefined;
    });
    await pane.locator(".file-tab.active").filter({ hasText: "README.md" }).waitFor();
    assert.ok(await input.evaluate((node) => node === document.activeElement));
    await refs.first().click({ modifiers: ["Meta"] });
    await page.waitForFunction(() => !!testGrid.resumeFile);
    await pane.getByRole("button", { name: "파일 창 닫기" }).click();
    await page.evaluate(() => testGrid.resumeFile());
    await pane.waitFor({ state: "hidden" });
    assert.equal((await stage.boundingBox()).width, originalWidth);
    assert.equal(await input.inputValue(), "보관할 초안");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    assert.equal(
      await page.evaluate(() => testGrid.files.some((x) => x.destination === "editor")),
      false,
    );
    assert.equal(await page.evaluate(() => testGrid.storage["grid.layout.v2.default"]), saved);
    console.log(
      "PASS docked file tabs, line jump, splitter resize, source toggle, close during load, chat drafts and layout",
    );
    assert.deepEqual(await page.evaluate(() => testGrid.previews), ["fixture"]);
    console.log(
      "PASS trusted file activation, keyboard, scoped pane, folded changes and inert text preview",
    );

    await input.fill("한글 초안");
    await input.dispatchEvent("compositionstart");
    await input.press("Enter");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    await input.dispatchEvent("compositionend");
    await input.fill("한글 초안");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => testGrid.finish !== undefined);
    await page.keyboard.press("Enter");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), [
      { method: "grid.sendFiles", id: "example-chat-0", text: "한글 초안" },
    ]);
    await page.evaluate(() => testGrid.finish());
    await page.waitForFunction(
      () => !document.querySelector('[data-slot="0"] .compose textarea').value,
    );
    console.log("PASS composition and single scoped send");

    await mount({ "grid.layout.v2.default": saved });
    assert.equal(await start.isVisible(), false);
    await input.waitFor();
    await interactiveQuestions(page);
    await editableFiles(page);
    await page.evaluate(() => {
      testGrid.working = true;
      testGrid.changed({ ids: ["example-chat-0"] });
    });
    await at('[data-slot="0"] .stop').waitFor();
    await input.fill("작업 중 초안");
    await input.press("Escape");
    await page.waitForFunction(() => testGrid.stops.length === 1);
    assert.equal(await input.inputValue(), "작업 중 초안");
    await input.press("Meta+Enter");
    await page.waitForFunction(() => !!testGrid.finish);
    assert.deepEqual(await page.evaluate(() => testGrid.sends), [
      { id: "example-chat-0", text: "작업 중 초안", method: "grid.sendFiles", steer: true },
    ]);
    assert.ok(await at('[data-slot="0"] .close').isDisabled());
    assert.ok(await at('[data-slot="1"] .choose').isEnabled());
    assert.ok(await at('[data-slot="1"] .close').isEnabled());
    await page.evaluate(() => testGrid.finish());
    await page.waitForFunction(
      () => !document.querySelector('[data-slot="0"] .compose textarea').value,
    );
    await input.fill("보존할 본문");
    await page.keyboard.insertText("가".repeat(39999) + "끝");
    await at('[data-slot="0"] .attachment-item').waitFor();
    assert.equal(await input.inputValue(), "보존할 본문");
    assert.equal(await page.evaluate(() => testGrid.sends.length), 1);
    console.log(
      "PASS Escape preserves draft, Cmd+Enter steers, other panes free, long text staged",
    );
    await page.waitForFunction(() =>
      Object.values(testGrid.backups).some((v) => v.kind === "chat" && v.content?.length > 120000),
    );
    const backups = await page.evaluate(() => testGrid.backups);
    const large = Object.values(backups).find(
      (v) => v.kind === "chat" && v.content.length > 120000,
    );
    assert.deepEqual(JSON.parse(Buffer.from(large.content, "base64").toString("utf8")).pasted, [
      "가".repeat(39999) + "끝",
    ]);
    await mount({ "grid.layout.v2.default": saved }, false, backups);
    await at('[data-slot="0"] .attachment-item').waitFor();
    assert.equal(await input.inputValue(), "보존할 본문");
    assert.equal(await at('[data-slot="1"] .compose textarea').inputValue(), "초안 유지");
    assert.equal(await at('[data-slot="2"] .compose textarea').inputValue(), "");
    assert.deepEqual(await page.evaluate(() => testGrid.sends), []);
    console.log("PASS chat drafts and 40,000 Korean characters restored to the correct panes");
    await mount({}, true);
    assert.equal(await start.isVisible(), false);
    await at(".layout-trigger").first().click();
    await at(".stream-connection").click();
    await at(".stream-remove").waitFor();
    assert.equal(await at(".stream-auto").isVisible(), false);
    await at(".stream-remove").click();
    await at(".stream-auto").waitFor();
    assert.deepEqual(await actions(), ["status", "disconnect"]);
    await composerFocus(page, mount);
    await switchPane(page, mount);
    await sendRecovery(page, mount);
    await quietPanes(page, mount);
    await deliveryRefresh(page, mount);
    await inFlightAppends(page, mount);
    assert.deepEqual(errors, []);
    console.log("PASS saved layout, remembered connection and recovery without re-pairing");
  } finally {
    await browser.close();
  }
}

module.exports = { mockOrca };
if (require.main === module)
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
