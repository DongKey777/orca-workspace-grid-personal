import { assert, test } from "orca/testing";
import type { Board } from "./board";
import { createBudget, readWithRetry } from "./requests";
import { createWriter, followLayout, parseBoard, restore, snapshot, tabsKey } from "./sync";
import { addTab, normalize, showTab, tabsOf } from "./tabs";

const layoutName = "grid.layout.v2.default";
const tabsName = tabsKey(layoutName);
const focusName = layoutName + ".focus";
const blank = parseBoard("")!;
const names = (count: number) => Array.from({ length: count }, (_, i) => "session-" + i);
const grouped = (...groups: string[][]) => JSON.stringify({ version: 1, groups });

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function fakeClock() {
  const real = { setTimeout: globalThis.setTimeout, now: performance.now };
  let timers: { at: number; run: () => void }[] = [];
  let now = 0;
  performance.now = () => now;
  const schedule = (run: () => void, ms = 0) => timers.push({ at: now + ms, run });
  globalThis.setTimeout = schedule as unknown as typeof setTimeout;
  return {
    async advance(ms: number) {
      const end = now + ms;
      await settle();
      for (;;) {
        const at = Math.min(...timers.map((timer) => timer.at));
        if (at > end) break;
        now = at;
        const due = timers.filter((timer) => timer.at === at);
        timers = timers.filter((timer) => timer.at !== at);
        for (const timer of due) timer.run();
        await settle();
      }
      now = end;
    },
    restore() {
      performance.now = real.now;
      globalThis.setTimeout = real.setTimeout;
    },
  };
}

/**
 * Orca: one store for the plugin, and a budget of 120 messages per sliding 10 s for each frame.
 * Everything a frame sends counts, two per keydown with ⌘ or ⌃ included, and what it refuses does
 * not. It says when the refused message may come back.
 */
function fakeOrca(values: Record<string, string> = {}) {
  const windows: ((change: { key: string }) => void)[] = [];
  const later = () => new Promise<void>((resolve) => setTimeout(resolve, 4));
  function put(key: string, value: string) {
    values[key] = value;
    for (const tell of windows) tell({ key });
  }
  function connect() {
    const sent: { at: number; name: string }[] = [];
    const refused: string[] = [];
    function count(name: string, refusable = true) {
      const at = performance.now();
      const live = sent.filter((message) => message.at > at - 10_000);
      if (refusable && live.length >= 120) {
        refused.push(name);
        throw {
          code: "rate_limited",
          retryAfterMs: Math.ceil(live[live.length - 120].at + 10_000 - at),
        };
      }
      sent.push({ at, name });
    }
    const store = {
      async get(key: string) {
        count("get " + key);
        await later();
        return values[key] ?? null;
      },
      async set(key: string, value: unknown) {
        count("set " + key);
        await later();
        put(key, String(value));
        await later();
      },
      onDidChange(listener: (change: { key: string }) => void) {
        windows.push(listener);
        return { dispose: () => windows.splice(windows.indexOf(listener), 1) };
      },
    };
    return {
      store,
      sent,
      refused,
      async request(name: string) {
        count(name);
        await later();
      },
      /** The keys Orca posts itself. The page cannot stop them and Orca never refuses them. */
      press(keys: number) {
        for (let i = 0; i < keys; i++) count("key", false);
        for (let i = 0; i < keys; i++) count("key", false);
      },
      /** The most messages this frame had in any 10 s window. */
      busiest() {
        return Math.max(
          0,
          ...sent.map(
            ({ at }) => sent.filter((m) => m.at >= at && m.at < at + 10_000).length,
          ),
        );
      },
    };
  }
  return { values, put, connect };
}

/** One Grid window: what main.ts sends while it is open. */
async function openGrid(host: ReturnType<typeof fakeOrca>, clock: ReturnType<typeof fakeClock>) {
  const frame = host.connect();
  const { store, request, press } = frame;
  const budget = createBudget();
  const write = createWriter(store, budget);
  const visibleReport = budget.createLatest();
  const quietReport = budget.createLatest();
  const focusWrite = budget.createLatest();
  const chatRead = new Map<string, number>();
  const optionRead = new Map<string, number>();
  let board = blank;
  let active = 0;
  let saving = false;
  let saves = 0;
  let saveError = 0;
  let savedFocus: number | undefined;
  let visibleIds = "";
  let visibleAt = -Infinity;
  let listAt = -Infinity;
  let quietAt = -Infinity;
  const loading = restore(store, blank, budget);
  await clock.advance(20);
  board = await loading;
  const follower = followLayout(
    store,
    layoutName,
    () => !saving,
    () => board,
    (next) => {
      board = next;
      return true;
    },
    budget,
  );
  function persist() {
    saving = true;
    const number = ++saves;
    void write(layoutName, board).then(
      () => {
        if (number !== saves) return;
        saving = false;
        follower.resume();
      },
      () => {
        if (number !== saves) return;
        saving = false;
        saveError++;
      },
    );
  }
  function rememberFocus() {
    if (active === savedFocus) return;
    const index = active;
    savedFocus = index;
    focusWrite.send(() => store.set(focusName, index));
  }
  function reportVisible() {
    const ids = JSON.stringify(board.slots.filter(Boolean));
    const now = performance.now();
    if (ids === visibleIds && now - visibleAt < 10_000) return;
    visibleIds = ids;
    visibleAt = now;
    visibleReport.send(() => request("grid.visible"));
  }
  function reportQuiet() {
    quietAt = performance.now();
    quietReport.send(() => request("grid.quiet"));
  }
  async function read(name: string, id: string, seen: Map<string, number>, every: number) {
    if (performance.now() - (seen.get(id) ?? -Infinity) < every) return;
    seen.set(id, performance.now());
    await readWithRetry(async () => {
      await budget.requestSlot();
      return request(name);
    });
  }
  const readChat = (id: string, force = false) =>
    read("grid.read", id, chatRead, force ? 0 : 12_500);
  const readOptions = (id: string) => read("grid.options", id, optionRead, 8000);
  async function poll() {
    listAt = performance.now();
    reportVisible();
    await readWithRetry(async () => {
      await budget.requestSlot();
      return request("grid.list");
    });
  }
  /** main.ts' own 1.85 s tick, plus the 3 s heartbeat that renews the quiet report. */
  function tick() {
    const now = performance.now();
    follower.resume();
    if (now - listAt >= 3500) void poll();
    if (now - quietAt >= 3000) reportQuiet();
    for (const id of board.slots) {
      if (!id) continue;
      void readChat(id);
      void readOptions(id);
    }
    setTimeout(tick, 1850);
  }
  return {
    frame,
    /** A keydown with ⌘ or ⌃: Orca posts two messages and the ledger in requests.ts hears about them. */
    press(keys: number) {
      press(keys);
      budget.spend(2 * keys);
    },
    get board() {
      return board;
    },
    get saveError() {
      return saveError;
    },
    start: tick,
    /** What a tab step, a pane switch or any other board change sends. */
    apply(next: Board, pane = active) {
      board = normalize(next);
      active = pane;
      persist();
      rememberFocus();
      reportQuiet();
      reportVisible();
      const shown = board.slots[pane];
      if (shown) {
        void readChat(shown, true);
        void readOptions(shown);
      }
    },
    step() {
      const tabs = tabsOf(board, active);
      const at = tabs.indexOf(board.slots[active]!);
      this.apply(showTab(board, active, tabs[(at + 1) % tabs.length]));
    },
  };
}

test("a tab held down, then ten chords, stay inside Orca's message budget", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c, d, e, f, g] = names(7);
    const host = fakeOrca({
      [layoutName]: snapshot({ ...blank, slots: [a, b, c, d] }),
      [tabsName]: grouped([a, e, f]),
    });
    const grid = await openGrid(host, clock);
    grid.start();
    // Idle for a window, so that opening the Grid is not part of what follows.
    await clock.advance(10_000);
    const idle = grid.frame.busiest();

    // ⌘ and ⌥ go down, then fifteen taps of "next tab" while they stay down.
    grid.press(2);
    const calls = () => grid.frame.sent.filter(({ name }) => name !== "key").length;
    const before = calls();
    for (let i = 0; i < 15; i++) {
      grid.press(1);
      if (i === 0) grid.apply(addTab(grid.board, 0, g)!);
      else grid.step();
      await clock.advance(660);
    }
    const perStep = (calls() - before) / 15;

    // Ten separate chords: each one presses ⌘, ⌥ and a key.
    for (let i = 0; i < 10; i++) {
      grid.press(3);
      grid.step();
      await clock.advance(1000);
    }
    await clock.advance(6000);

    assert.deepEqual(grid.frame.refused, []);
    assert.equal(grid.saveError, 0);
    assert.equal(host.values[layoutName], snapshot(grid.board));
    assert.equal(host.values[tabsName], grouped(...grid.board.groups!));
    assert.equal(host.values[focusName], "0");
    assert.ok(grid.frame.busiest() <= 120, `${grid.frame.busiest()} messages in 10 s`);
    assert.ok(idle <= 24, `${idle} messages per idle 10 s`);
    // Coalescing may not swallow the reports, or a chat behind a tab would never stream or mute.
    const count = (name: string) => grid.frame.sent.filter((m) => m.name === name).length;
    assert.ok(count("grid.visible") >= 15, `${count("grid.visible")} visible reports`);
    assert.ok(count("grid.quiet") >= 15, `${count("grid.quiet")} quiet reports`);
    // The Grid sent eight calls per tab step before this, plus the two Orca posts for the key.
    assert.ok(perStep <= 6, `${perStep} calls per tab step`);
  } finally {
    clock.restore();
  }
});

test("a stream of reports never puts a read behind it", async () => {
  const clock = fakeClock();
  try {
    const budget = createBudget();
    const report = budget.createLatest();
    let reports = 0;
    const waits: number[] = [];
    for (let round = 0; round < 40; round++) {
      report.send(async () => {
        reports++;
      });
      const asked = performance.now();
      void budget.requestSlot().then(() => waits.push(performance.now() - asked));
      await clock.advance(50);
    }
    await clock.advance(1000);
    // The newest report goes out, the rest are dropped, and no read waited for one.
    assert.ok(reports < 10, `${reports} reports`);
    assert.equal(waits.length, 40);
    assert.ok(Math.max(...waits) < 300, `a read waited ${Math.max(...waits)} ms`);
  } finally {
    clock.restore();
  }
});

test("a save Orca refuses goes again with the newest board and shows no error", async () => {
  const clock = fakeClock();
  try {
    const [a, b] = names(2);
    const values: Record<string, string> = {};
    const calls: string[] = [];
    let refuse = true;
    const budget = createBudget();
    const write = createWriter(
      {
        get: async (key: string) => values[key] ?? null,
        async set(key: string, value: unknown) {
          calls.push(key);
          if (refuse) {
            refuse = false;
            throw { code: "rate_limited", retryAfterMs: 400 };
          }
          values[key] = String(value);
        },
      },
      budget,
    );
    const board: Board = { ...blank, slots: [a, null] };
    const saved = write(layoutName, board);
    await clock.advance(10);
    assert.equal(values[layoutName], undefined);
    const newest = { ...board, slots: [b, null] };
    const last = write(layoutName, newest);
    await clock.advance(2000);
    await Promise.all([saved, last]);
    assert.equal(values[layoutName], snapshot(newest));
    assert.deepEqual(calls, [layoutName, layoutName]);
  } finally {
    clock.restore();
  }
});

test("two windows changing layout and tabs at once end up with the same board", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c, d, e] = names(5);
    const host = fakeOrca({ [layoutName]: snapshot({ ...blank, slots: [a, b] }) });
    const left = await openGrid(host, clock);
    const right = await openGrid(host, clock);
    left.start();
    right.start();
    await clock.advance(10_000);
    left.apply(addTab(left.board, 0, c)!);
    right.apply(addTab(right.board, 1, d)!, 1);
    await clock.advance(1200);
    left.apply(addTab(left.board, 0, e)!);
    right.step();
    await clock.advance(1200);
    for (let i = 0; i < 6; i++) {
      left.step();
      right.press(3);
      await clock.advance(900);
    }
    await clock.advance(12_000);

    assert.deepEqual(left.frame.refused, []);
    assert.deepEqual(right.frame.refused, []);
    assert.deepEqual(
      [right.board.slots, right.board.groups],
      [left.board.slots, left.board.groups],
    );
    assert.equal(host.values[layoutName], snapshot(left.board));
    assert.equal(host.values[tabsName], grouped(...left.board.groups!));
  } finally {
    clock.restore();
  }
});
