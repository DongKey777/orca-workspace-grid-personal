"use strict";
const { chromium } = require("playwright");
const { join, resolve } = require("node:path");
const { existsSync, statSync, mkdirSync, writeFileSync } = require("node:fs");
const { cpus, loadavg } = require("node:os");
const assert = require("node:assert/strict");
const { mockOrca } = require("../ui-smoke.cjs");
const [source, variant, rawN] = process.argv.slice(2);
const rounds = Number(rawN || (variant ? 5 : 1));
const counts = (process.env.GRID_COUNTS || "2,6,8").split(",").map(Number);
const samples = Number(process.env.GRID_SAMPLES || 18);
const mixed = process.env.GRID_MIXED !== "0";
const interactions = process.env.GRID_INTERACTIONS === "1";
const trace = process.env.GRID_TRACE === "1";
const width = 1660,
  height = 998,
  output = process.env.GRID_RESULTS;
const csp =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const origin = "https://grid.invalid";
function median(data) {
  const sorted = [...data].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}
const r2 = (n) => Math.round(n * 100) / 100;
const metricKeys = [
  "LayoutCount",
  "RecalcStyleCount",
  "LayoutDuration",
  "RecalcStyleDuration",
  "TaskDuration",
  "ScriptDuration",
  "Nodes",
  "JSEventListeners",
  "JSHeapUsedSize",
];
async function metrics(session) {
  const { metrics } = await session.send("Performance.getMetrics");
  return Object.fromEntries(
    metrics.filter((row) => metricKeys.includes(row.name)).map((row) => [row.name, row.value]),
  );
}
function span(a, b) {
  return Object.fromEntries(
    Object.keys(a).map((key) => [
      key,
      r2((b[key] - a[key]) * (key.endsWith("Duration") ? 1000 : 1)),
    ]),
  );
}
function seed({ count, turns, tail, trace, mixed }) {
  const sessions = Array.from({ length: 108 }, (_, i) => ({
    id: "perf-chat-" + i,
    title: "Session " + i,
    project: "Project " + Math.floor(i / 18),
    projectId: "p" + Math.floor(i / 18),
    workspace: "Workspace " + Math.floor(i / 6),
    workspaceId: "w" + Math.floor(i / 6),
    agent: "codex",
    state: "working",
    updatedAt: 1000000 - i,
  }));
  const ids = sessions.slice(0, count).map((x) => x.id);
  const worktrees = sessions
    .filter((_, i) => i % 6 === 0)
    .map(({ workspace, workspaceId, project, projectId }, i) => ({
      workspace,
      workspaceId,
      project,
      projectId,
      ...(i % 3 ? { parentWorkspaceId: "w" + (i - 1) } : {}),
    }));
  const now = Date.now();
  const conversation = (id) => {
    const rows = [];
    for (let i = 0; i < turns; i++) {
      const turn = "q" + i;
      const text = [
        "사용 중인 세션과 파일을 확인하고 현재 상황에 맞춰서 변경해 주세요. " + i,
        "이전 결과를 확인하고 있습니다.\n\n코드 위치는 [변경 파일](src/example.ts:17)입니다.",
        "",
        "",
        "### 결과 " +
          i +
          "\n\n실행한 결과를 비교했습니다. 필요한 파일을 로컬에서 확인할 수 있습니다.\n\n- " +
          "선택한 항목 **저장**\n- 변경된 문서 [검토](docs/note-" +
          i +
          ".md)\n\n\x60\x60\x60ts\nexport const example" +
          i +
          " = true;\n\x60\x60\x60",
      ];
      for (let j = 0; j < 5; j++) {
        const itemId = id + "-" + i + "-" + j;
        const common = { itemId, sequence: i * 5 + j + 1, turn, revision: 1 };
        rows.push(
          j === 2 || j === 3
            ? {
                ...common,
                kind: "tool",
                name: "shell",
                state: "completed",
                detail: "git status --short",
                output: "line 1\n".repeat(44),
              }
            : {
                ...common,
                kind: "message",
                role: j ? "assistant" : "user",
                text: text[j],
                timestamp: now - i * 10000,
                ...(j === 1 ? { settled: { seconds: 18, outcome: "done" } } : {}),
              },
        );
      }
    }
    const last = {
      itemId: id + "-last",
      kind: "message",
      role: "assistant",
      turn: "current",
      revision: 3,
      sequence: rows.length + 2,
      text:
        "## Output for " +
        id +
        "\n\n" +
        "Status **ready** · [file](docs/note.md)\n\nAn independent paragraph of text with an inline \x60code\x60 sample.\n\n".repeat(
          tail,
        ) +
        "Live response",
    };
    rows.push(
      {
        kind: "message",
        role: "user",
        text: "현재 요청",
        itemId: id + "-prompt",
        revision: 1,
        turn: "current",
        sequence: rows.length + 1,
      },
      last,
    );
    return {
      id,
      draftKey: "backup-" + id,
      scope: "scope-" + id,
      live: true,
      liveRevision: "r0",
      version: "0",
      state: "working",
      activeTurn: "current",
      startedAt: now - 5600,
      queue: { key: "a".repeat(64), cards: [] },
      entries: rows,
    };
  };
  testGrid.storage["grid.layout.v2.default"] = JSON.stringify({
    version: 2,
    slots: ids,
    splits: {},
  });
  testGrid.storage["grid.rail.open.v1"] = true;
  const pages = new Map(sessions.slice(0, count + 2).map(({ id }) => [id, conversation(id)]));
  const old = orca.plugin.request;
  const records = {};
  const init = { ids, pages, sessions, records, errors: [], eventDurations: [] };
  window.bench = init;
  orca.plugin.request = async (method, args) => {
    records[method] = (records[method] || 0) + 1;
    if (method === "grid.list") return { sessions: structuredClone(sessions) };
    if (method === "grid.worktrees") return { worktrees: structuredClone(worktrees) };
    if (method === "grid.options" && args.action === "get")
      return {
        agent: "codex",
        model: "demo",
        effort: "high",
        permission: "default",
        models: [{ id: "demo", label: "Demo", efforts: [{ value: "high", label: "High" }] }],
        version: "opt-" + args.id,
      };
    if (method === "grid.read") {
      const page = pages.get(args.id);
      if (!page) {
        init.errors.push("unexpected session");
        throw Error("unexpected session");
      }
      return args.ifVersion === page.version
        ? { id: page.id, unchanged: true, version: page.version, liveRevision: page.liveRevision }
        : structuredClone(page);
    }
    if (method === "grid.update" && args.action === "check" && records[method] === 1) return {};
    if (method === "grid.visible") return {};
    if (method === "grid.welcome") return { show: false };
    // On by default, so the visible-pane sampling is part of what this measures.
    if (method === "grid.quiet") return { enabled: true };
    if (method === "grid.backup") return old(method, args);
    if (method === "grid.stream")
      return { connected: true, configured: true, saved: true, canSave: true };
    init.errors.push(method);
    throw Error(method);
  };
  init.step = (batch) => {
    const appends = ids.map((id) => {
      const snap = pages.get(id),
        item = snap.entries.at(-1),
        from = snap.liveRevision;
      const part = mixed
        ? [
            "\n\n새로운 문단을 검사합니다",
            " 결과를 정리합니다",
            " **정확한 상태**",
            "\n\n- 진행 중",
            "\n- [문서](docs/test.md)",
            "\n\n\x60\x60\x60ts\nconst v = 1; //",
            "\nconst w = 2; //",
            "\n\x60\x60\x60\n\n검사 완료",
            "\n\n후속 문구",
          ][(batch - 1) % 9]
        : "";
      const text = part + " · update " + batch;
      const patch = {
        id,
        from,
        to: "r" + batch,
        offset: item.text.length,
        itemId: item.itemId,
        role: item.role,
        text,
      };
      item.text += text;
      snap.liveRevision = patch.to;
      snap.version = String(batch);
      return patch;
    });
    const t = performance.now();
    testGrid.changed({ ids, appends });
    return performance.now() - t;
  };
  if (trace) {
    const counters = {
      observes: 0,
      disconnects: 0,
      stringify: 0,
      bytes: 0,
      created: 0,
      children: 0,
      attrs: 0,
    };
    init.counters = counters;
    for (const [key, method] of [
      ["observes", "observe"],
      ["disconnects", "disconnect"],
    ]) {
      const original = ResizeObserver.prototype[method];
      ResizeObserver.prototype[method] = function (...args) {
        counters[key]++;
        return original.apply(this, args);
      };
    }
    const json = JSON.stringify;
    JSON.stringify = function (...args) {
      const raw = json.apply(this, args);
      if (raw) {
        counters.stringify++;
        counters.bytes += raw.length;
      }
      return raw;
    };
    const create = Document.prototype.createElement;
    Document.prototype.createElement = function (...args) {
      counters.created++;
      return create.apply(this, args);
    };
    new MutationObserver((records) => {
      for (const r of records)
        if (r.type === "childList") counters.children++;
        else counters.attrs++;
    }).observe(document.body, { subtree: true, attributes: true, childList: true });
  }
}
async function run(browser, dir, count, index) {
  const turns = 19,
    tail = 12;
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: "block",
    viewport: { width, height },
    locale: "ko-KR",
  });
  const page = await context.newPage(),
    session = await context.newCDPSession(page);
  await session.send("Performance.enable");
  const errors = [],
    assets = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message.slice(0, 140));
  });
  page.setDefaultTimeout(15000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      errors.push("external");
      return route.abort();
    }
    const headers = { "Content-Security-Policy": csp };
    if (url.pathname === "/editor/index.html")
      return route.fulfill({
        headers,
        body: "<!doctype html><html lang=ko><body></body></html>",
        contentType: "text/html",
      });
    if (!/^\/editor\/[\w-]+\.(?:woff2|mjs)$/.test(url.pathname)) return route.abort();
    const path = join(dir, url.pathname);
    assets.push({ file: url.pathname, size: statSync(path).size });
    return route.fulfill({
      headers,
      path,
      contentType: url.pathname.endsWith(".mjs") ? "text/javascript" : "font/woff2",
    });
  });
  try {
    await page.goto(origin + "/editor/index.html");
    await page.evaluate(mockOrca, { saved: { seen: true }, remembered: true, backups: {} });
    await page.evaluate(seed, { count, turns, tail, trace, mixed });
    const start = await metrics(session);
    const first = await page.evaluate(async () => {
      const t = performance.now();
      await import("/editor/runtime.mjs");
      const imported = performance.now() - t;
      const until = t + 18000;
      while (performance.now() < until) {
        await new Promise((r) => requestAnimationFrame(r));
        if (
          document.querySelectorAll(".pane .compose textarea:enabled").length ===
            bench.ids.length &&
          document.querySelectorAll(".pane [data-message-id$='-last'] .prose").length ===
            bench.ids.length
        ) {
          document.querySelector(".stage").getBoundingClientRect();
          return { imported, ready: performance.now() - t };
        }
      }
      throw Error("Grid boot failed " + JSON.stringify(bench.records) + " " + bench.errors);
    });
    const readyButtons = await page.evaluate(async () => {
      const t = performance.now();
      while (
        !bench.ids.every((id, i) =>
          document.querySelector('[data-slot="' + i + '"] .model-trigger:not([hidden]) button'),
        ) &&
        performance.now() - t < 3000
      )
        await new Promise((r) => requestAnimationFrame(r));
      const buttons = document.querySelectorAll(".model-trigger:not([hidden]) button");
      return { count: buttons.length, extra: performance.now() - t };
    });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    assert.equal(readyButtons.count, count);
    const loaded = await metrics(session);
    const startupBytes = assets.reduce((s, x) => s + x.size, 0);
    if (trace) {
      await session.send("Profiler.enable");
      await session.send("Profiler.setSamplingInterval", { interval: 400 });
      await session.send("Profiler.start");
    }
    const stats = async () => page.evaluate(() => ({ ...bench.counters }));
    const c0 = await stats();
    const batchStart = await metrics(session);
    const result = await page.evaluate(async (samples) => {
      const rows = bench.ids.map((id) =>
        document.querySelector('[data-message-id="' + id + '-last"]').closest(".pane"),
      );
      const views = rows.map((p) => p.querySelector(".transcript"));
      const paint = () => new Promise((r) => requestAnimationFrame(r));
      const h = views[0].scrollHeight;
      const render = [],
        sync = [],
        ack = [];
      const before = bench.records["grid.read"];
      const begun = performance.now();
      let previous = begun;
      for (let i = 1; i <= samples; i++) {
        if (i > 1)
          await new Promise((r) => setTimeout(r, Math.max(0, 90 - performance.now() + previous)));
        previous = performance.now();
        sync.push(bench.step(i));
        await paint();
        const ready = () =>
          bench.ids.every((id, k) =>
            rows[k]
              .querySelector('[data-message-id="' + id + '-last"] .prose')
              .textContent.endsWith("update " + i),
          );
        if (!ready()) await paint();
        if (!ready()) throw Error("missed delta " + i);
        for (const v of views)
          if (v.scrollHeight - v.clientHeight - v.scrollTop > 5) throw Error("scroll drift");
        render.push(performance.now() - previous);
        await paint();
        ack.push(performance.now() - previous);
      }
      return {
        samples,
        initialHeight: h,
        sync,
        render,
        ack,
        reads: bench.records["grid.read"] - before,
        elapsed: performance.now() - begun,
      };
    }, samples);
    const batchEnd = await metrics(session);
    const c1 = await stats();
    if (trace) {
      const { profile } = await session.send("Profiler.stop");
      writeFileSync(
        join(output, "renderer-" + index + "-" + count + ".cpuprofile"),
        JSON.stringify(profile),
      );
    }
    const input = page.locator('[data-slot="0"] .compose textarea');
    await input.focus();
    await page.evaluate(() => {
      let t;
      const input = document.querySelector('[data-slot="0"] .compose textarea');
      document.addEventListener(
        "input",
        (e) => {
          if (e.target === input) t = performance.now();
        },
        true,
      );
      document.addEventListener("input", (e) => {
        if (e.target === input) {
          input.getBoundingClientRect();
          bench.eventDurations.push(performance.now() - t);
        }
      });
    });
    const typingStart = await metrics(session);
    for (let i = 0; i < 30; i++) await page.keyboard.insertText("가");
    const typingEnd = await metrics(session);
    const c2 = await stats();
    assert.equal(await input.inputValue(), "가".repeat(30));
    const type = await page.evaluate(() => bench.eventDurations);
    assert.equal(type.length, 30);
    const kept = await page.evaluate(
      (samples) =>
        bench.ids.every((id) => {
          const content = document.querySelector(
            '[data-message-id="' + id + '-last"] .prose',
          ).textContent;
          const ids = [...content.matchAll(/· update (\d+)/g)].map((m) => Number(m[1]));
          return ids.length === samples && ids.every((v, i) => v === i + 1);
        }),
      samples,
    );
    assert(kept);
    const switchTimes = [];
    const switchStart = await metrics(session);
    for (const target of [count, count + 1, 0]) {
      const id = "perf-chat-" + target;
      const row = page
        .locator(".rail-session")
        .filter({ hasText: new RegExp("^Session " + target + "$") })
        .first();
      await row.scrollIntoViewIfNeeded();
      await row.evaluate((n) =>
        n.addEventListener(
          "click",
          () => {
            bench.switchStart = performance.now();
          },
          { capture: true, once: true },
        ),
      );
      await row.click();
      await page
        .locator('[data-slot="0"] [data-message-id="' + id + '-last"]')
        .waitFor({ state: "attached" });
      switchTimes.push(
        await page.evaluate(() => {
          document.querySelector(".stage").getBoundingClientRect();
          return performance.now() - bench.switchStart;
        }),
      );
    }
    const switchEnd = await metrics(session);
    assert.equal(await input.inputValue(), "가".repeat(30));
    const c3 = await stats();
    await session.send("HeapProfiler.collectGarbage");
    const memory = await metrics(session);
    let resize;
    if (interactions && count > 1) {
      const { resizeWhileTyping } = require("./mixed-input.cjs");
      const before = await metrics(session);
      const series = await resizeWhileTyping(page, session, count, samples);
      resize = { ...series, work: span(before, await metrics(session)) };
    }
    const actual = await page.evaluate(() => ({
      records: bench.records,
      errors: bench.errors,
      panes: document.querySelectorAll(".pane").length,
      sent: testGrid.sends.length,
      dom: document.getElementsByTagName("*").length,
      notices: document.querySelectorAll(".note.error:not([hidden])").length,
    }));
    assert.deepEqual(errors, []);
    assert.deepEqual(actual.errors, []);
    assert.equal(actual.panes, count);
    assert.equal(actual.sent, 0);
    assert.equal(actual.notices, 0);
    return {
      index,
      count,
      turns,
      tail,
      first,
      readyButtons,
      initial: span(start, loaded),
      startupBytes,
      assets: assets.map((x) => x.file),
      stream: span(batchStart, batchEnd),
      streamSync: r2(median(result.sync)),
      streamFrame: r2(median(result.render)),
      streamNext: r2(median(result.ack)),
      typing: span(typingStart, typingEnd),
      input: r2(median(type)),
      switching: span(switchStart, switchEnd),
      switchTime: r2(median(switchTimes)),
      heap: r2(memory.JSHeapUsedSize / 1048576),
      nodes: memory.Nodes,
      listeners: memory.JSEventListeners,
      trace: trace ? { stream: span(c0, c1), input: span(c1, c2), swap: span(c2, c3) } : undefined,
      result,
      type,
      switchTimes,
      resize,
      ...actual,
    };
  } finally {
    await context.close();
  }
}
async function main() {
  if (!output || !source)
    throw Error(
      "Usage: GRID_RESULTS=output node tools/browser/benchmark.cjs baseline [candidate] [rounds]",
    );
  assert.ok(Number.isSafeInteger(rounds) && rounds >= 1);
  assert.ok(Number.isSafeInteger(samples) && samples >= 1);
  assert.ok(counts.every((n) => Number.isSafeInteger(n) && n >= 1 && n <= 8));
  mkdirSync(output, { recursive: true });
  const executablePath = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((x) => x && existsSync(x));
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: [
      "--disable-background-networking",
      "--disable-extensions",
      "--use-mock-keychain",
      "--password-store=basic",
      "--no-first-run",
    ],
  });
  const data = {
    version: browser.version(),
    cores: cpus().length,
    loadStart: loadavg(),
    trace,
    mixed,
    rounds,
    samples,
    counts,
    runs: [],
  };
  try {
    for (let i = 0; i < rounds; i++)
      for (const count of counts) {
        const pair = [
          ["A", source],
          ["B", variant],
        ].filter(([, p]) => p);
        if (i % 2) pair.reverse();
        for (const [side, root] of pair) {
          const row = await run(browser, resolve(root), count, side + "-" + i);
          data.runs.push(row);
          if (row.resize) {
            const { moves, applied, frames, long } = row.resize;
            console.log(
              row.index,
              count,
              "panes • moves",
              moves,
              "• resize notifications",
              applied.length,
              "• frame gaps over 34 ms",
              frames.filter((ms) => ms > 34).length,
              "• long tasks",
              long.length,
            );
          }
          data.loadEnd = loadavg();
          writeFileSync(join(output, "runs.json"), JSON.stringify(data, null, 2) + "\n");
          console.log(
            row.index,
            count,
            "panes • ready",
            r2(row.first.ready),
            "ms • stream task time",
            row.stream.TaskDuration,
            "ms • layouts",
            row.stream.LayoutCount,
            "• switch",
            row.switchTime,
            "ms • heap",
            row.heap,
            "MiB • extra reads",
            row.result.reads,
          );
        }
      }
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
