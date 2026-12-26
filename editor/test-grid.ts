import type { Board } from "./board";
import { createBudget } from "./requests";
import { createWriter, followLayout, parseBoard, restore, tabsKey } from "./sync";
import { normalize } from "./tabs";

export const layoutName = "grid.layout.v2.default";
export const tabsName = tabsKey(layoutName);
export const blank = parseBoard("")!;
export const names = (count: number) => Array.from({ length: count }, (_, i) => "session-" + i);
export const grouped = (...groups: string[][]) => JSON.stringify({ version: 1, groups });

export async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

export function fakeClock() {
  const real = { setTimeout, clearTimeout };
  const original = performance.now;
  const timers = new Map<number, { at: number; run: () => void }>();
  let now = 0;
  let next = 0;
  performance.now = () => now;
  Object.assign(globalThis, {
    setTimeout(run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) {
      timers.set(++next, { at: now + ms, run: () => run(...args) });
      return next;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
  });
  return {
    async advance(ms: number) {
      const end = now + ms;
      await settle();
      for (;;) {
        const at = Math.min(...Array.from(timers.values(), (timer) => timer.at));
        if (at > end) break;
        now = at;
        for (const [id, timer] of timers) {
          if (timer.at !== now) continue;
          timers.delete(id);
          timer.run();
        }
        await settle();
      }
      now = end;
    },
    restore() {
      performance.now = original;
      Object.assign(globalThis, real);
    },
  };
}

/**
 * Orca: one store for the plugin, and a budget of 120 messages per sliding 10 s for each frame.
 * Everything a frame sends counts, two per keydown with ⌘ or ⌃ included, and what it refuses does
 * not. It says when the refused message may come back.
 */
export function plugin(values: Record<string, string> = {}) {
  const windows: ((change: { key: string }) => void)[] = [];
  const later = () => new Promise<void>((resolve) => setTimeout(resolve, 4));
  function put(key: string, value: string) {
    values[key] = value;
    for (const tell of windows) tell({ key });
  }
  function connect() {
    const messages: { at: number; name: string }[] = [];
    const refused: string[] = [];
    function count(name: string, refusable = true) {
      const at = performance.now();
      const live = messages.filter((message) => message.at > at - 10_000);
      if (live.length >= 120) {
        if (!refusable) return;
        refused.push(name);
        throw {
          code: "rate_limited",
          retryAfterMs: Math.ceil(live[live.length - 120].at + 10_000 - at),
        };
      }
      messages.push({ at, name });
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
      messages,
      refused,
      async request(name: string) {
        count(name);
        await later();
      },
      /** The keys Orca posts itself. The page cannot stop them or see a refusal. */
      press(keys: number) {
        for (let i = 0; i < keys * 2; i++) count("key", false);
      },
      /** The most messages this frame had in any 10 s window. */
      busiest() {
        return Math.max(
          0,
          ...messages.map(
            ({ at }) => messages.filter((m) => m.at >= at && m.at < at + 10_000).length,
          ),
        );
      },
    };
  }
  return { values, put, connect };
}

// The part of main.ts that loads, applies, saves and follows a board.
export async function openGrid(host: ReturnType<typeof plugin>, clock: ReturnType<typeof fakeClock>) {
  const frame = host.connect();
  const { store } = frame;
  const budget = createBudget();
  const write = createWriter(store, budget);
  let saving = 0;
  const loading = restore(store, blank, budget);
  await clock.advance(20);
  let board = await loading;
  const grid = {
    ...frame,
    budget,
    busy: false,
    get board() {
      return board;
    },
    /** The person goes to another window, or comes here. */
    leave: write.flush,
    enter: () => follower.refresh(),
    set(next: Board) {
      board = normalize(next);
      saving++;
      void write(layoutName, board).then(() => {
        saving--;
        if (!saving) follower.resume();
      });
    },
  };
  const follower = followLayout(
    store,
    layoutName,
    () => !saving && !grid.busy,
    () => board,
    (next) => {
      board = next;
      return true;
    },
    budget,
  );
  const tick = () => {
    follower.resume();
    setTimeout(tick, 450);
  };
  tick();
  return grid;
}
