import { assert, test } from "orca/testing";
import type { Board } from "./board";
import { createBudget, readWithRetry } from "./requests";
import { createWriter, snapshot } from "./sync";
import { addTab, showTab, tabsOf } from "./tabs";
import {
  blank,
  fakeClock,
  grouped,
  layoutName,
  names,
  openGrid,
  plugin,
  tabsName,
} from "./test-grid";

const focusName = layoutName + ".focus";

async function activeGrid(
  host: ReturnType<typeof plugin>,
  clock: ReturnType<typeof fakeClock>,
  live = false,
) {
  const grid = await openGrid(host, clock);
  const { budget, request, store } = grid;
  budget.spend(3);
  void store.get(focusName);
  const visibleReport = budget.createLatest();
  const quietReport = budget.createLatest();
  const focusWrite = budget.createLatest();
  const chatRead = new Map<string, number>();
  const optionRead = new Map<string, number>();
  let active = 0;
  let savedFocus: number | undefined;
  let visibleIds = "";
  let visibleAt = -Infinity;
  let listAt = -Infinity;
  let quietAt = -Infinity;
  function rememberFocus() {
    if (active === savedFocus) return;
    const index = active;
    savedFocus = index;
    focusWrite.send(() => store.set(focusName, index));
  }
  function reportVisible() {
    const ids = JSON.stringify(grid.board.slots.filter(Boolean));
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
      const shown = () => grid.board.slots.includes(id);
      await budget.requestSlot(shown);
      if (shown()) return request(name);
    });
  }
  const readChat = (id: string, force = false) =>
    read("grid.read", id, chatRead, force ? 0 : live && budget.canPoll() ? 5000 : 12_500);
  const readOptions = (id: string) =>
    read("grid.options", id, optionRead, budget.canPoll() ? 8000 : 30_000);
  async function poll() {
    listAt = performance.now();
    reportVisible();
    await readWithRetry(async () => {
      await budget.requestSlot();
      return request("grid.list");
    });
  }
  function tick() {
    const now = performance.now();
    if (now - listAt >= (budget.canPoll() ? 3500 : 7000)) void poll();
    if (now - quietAt >= 3000) reportQuiet();
    for (const id of grid.board.slots) {
      if (!id) continue;
      void readChat(id);
      void readOptions(id);
    }
    setTimeout(tick, live ? 450 : 1850);
  }
  return {
    frame: grid,
    /** A keydown with ⌘ or ⌃: Orca posts two messages and the ledger in requests.ts hears about them. */
    press(keys: number) {
      grid.press(keys);
      for (let i = 0; i < keys; i++) budget.key();
    },
    get board() {
      return grid.board;
    },
    start: tick,
    /** What a tab step, a pane switch or any other board change sends. */
    apply(next: Board, pane = active) {
      grid.set(next);
      active = pane;
      rememberFocus();
      reportQuiet();
      reportVisible();
      const shown = grid.board.slots[pane];
      if (shown) {
        void readChat(shown, true);
        void readOptions(shown);
      }
    },
    step() {
      const tabs = tabsOf(grid.board, active);
      const at = tabs.indexOf(grid.board.slots[active]!);
      this.apply(showTab(grid.board, active, tabs[(at + 1) % tabs.length]));
    },
  };
}

test("a tab held down, then ten chords, stay inside Orca's message budget", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c, d, e, f, g] = names(7);
    const host = plugin({
      [layoutName]: snapshot({ ...blank, slots: [a, b, c, d] }),
      [tabsName]: grouped([a, e, f]),
    });
    const grid = await activeGrid(host, clock);
    grid.start();
    // Idle for a window, so that opening the Grid is not part of what follows.
    await clock.advance(10_000);
    const idle = grid.frame.busiest();

    // ⌘ and ⌥ go down, then fifteen taps of "next tab" while they stay down.
    grid.press(2);
    const calls = () => grid.frame.messages.filter(({ name }) => name !== "key").length;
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
    assert.equal(host.values[layoutName], snapshot(grid.board));
    assert.equal(host.values[tabsName], grouped(...grid.board.groups!));
    assert.equal(host.values[focusName], "0");
    assert.ok(grid.frame.busiest() <= 120, `${grid.frame.busiest()} messages in 10 s`);
    assert.ok(idle <= 24, `${idle} messages per idle 10 s`);
    // Coalescing may not swallow the reports, or a chat behind a tab would never stream or mute.
    const count = (name: string) => grid.frame.messages.filter((m) => m.name === name).length;
    assert.equal(count("key"), (2 + 15 + 10 * 3) * 2);
    assert.ok(count("grid.visible") >= 15, `${count("grid.visible")} visible reports`);
    assert.ok(count("grid.quiet") >= 15, `${count("grid.quiet")} quiet reports`);
    assert.ok(perStep <= 6, `${perStep} calls per tab step`);
  } finally {
    clock.restore();
  }
});

for (const [input, count, gap] of [
  ["click", 48, 250],
  ["key", 40, 125],
] as const)
  test(`eight busy panes save the last of ${count} tab changes by ${input}`, async () => {
    const clock = fakeClock();
    try {
      const slots = names(16);
      const group = [slots[0], ...slots.slice(8)];
      const host = plugin({
        [layoutName]: snapshot({ ...blank, slots: slots.slice(0, 8) }),
        [tabsName]: grouped(group),
      });
      const grid = await activeGrid(host, clock, true);
      grid.start();
      // Opening the Grid also reads preferences and the workspace list.
      for (let i = 0; i < 6; i++) void grid.frame.request("startup");
      await clock.advance(4000);
      if (input === "key") grid.press(2);
      for (let i = 0; i < count; i++) {
        if (input === "key") grid.press(1);
        grid.step();
        await clock.advance(gap);
      }
      await clock.advance(2000);
      assert.equal(JSON.parse(host.values[layoutName]).slots[0], group[count % group.length]);
      assert.ok(grid.frame.messages.filter((m) => m.name === "grid.read").length > 8);
      assert.ok(grid.frame.messages.filter((m) => m.name === "set " + layoutName).length > 1);
      if (input === "click") assert.deepEqual(grid.frame.refused, []);
      else assert.ok(grid.frame.refused.every((name) => name === "grid.read"));
    } finally {
      clock.restore();
    }
  });

test("refocusing the window for each chord leaves room to open the layout menu", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c, d, e] = names(5);
    const host = plugin({
      [layoutName]: snapshot({ ...blank, slots: [a, b, c] }),
      [tabsName]: grouped([a, d, e]),
    });
    const grid = await activeGrid(host, clock);
    const { frame } = grid;
    grid.start();
    await clock.advance(12_000);
    for (let i = 0; i < 10; i++) {
      frame.enter();
      await clock.advance(20);
      grid.press(3);
      grid.step();
      await clock.advance(15);
      frame.leave();
      await clock.advance(365);
    }
    frame.enter();
    await clock.advance(20);
    grid.press(3);
    const reads = ["presets", "quiet", "imageCache"].map(async (name) => {
      await frame.budget.requestSlot();
      return frame.request(name);
    });
    await clock.advance(15);
    frame.leave();
    await clock.advance(5000);
    await Promise.all(reads);
    assert.deepEqual(frame.refused, []);
    assert.deepEqual(JSON.parse(host.values[layoutName]).slots, [d, b, c]);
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
    const host = plugin({ [layoutName]: snapshot({ ...blank, slots: [a, b] }) });
    const left = await activeGrid(host, clock);
    const right = await activeGrid(host, clock);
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
