import { assert, mockEditorHost, test } from "orca/testing";
import type { Board } from "./board";
import {
  parseBoard,
  readSnapshot,
  resize,
  start,
  layoutKey,
  createWriter,
  restore,
  followLayout,
  snapshot,
  tabsKey,
} from "./sync";
import {
  addTab,
  allTabs,
  moveTab,
  normalize,
  removeTab,
  replaceTab,
  showTab,
  tabsOf,
} from "./tabs";
import { createBudget } from "./requests";
// Each simulated window counts its messages against its own frame budget.
const frame = () => createBudget();
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get: async (key: string) => map.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      map.set(key, String(value));
    },
  };
}
const key = "dc932c3d-b0dc-49e5-9b9e-24f447a33ed9";
const chat = "f241d98e-a16b-47a8-8208-14c39d1dc081";
test("autosave survives reopening without changing the editor or its dirty state", async () => {
  const original = '{"version":1,"slots":[null,null,null],"splits":{}}';
  const storage = memoryStorage();
  const h = mockEditorHost({ text: original });
  const doc = await start();
  const seed = parseBoard(doc.value)!;
  const board = await restore(storage, seed);
  board.slots = [chat, null];
  board.splits["2"] = [37];
  await createWriter(storage, frame())(layoutKey(seed), board);
  await h.flush();
  assert.equal(h.text, original);
  assert.deepEqual(h.edits, []);
  assert.deepEqual(await restore(storage, parseBoard("")!), board);
  doc.dispose();
  h.dispose();
});
test("legacy references restore once and leave the default layout independent", async () => {
  const seed = parseBoard(JSON.stringify({ version: 1, slots: [key, null], splits: { 2: [41] } }))!;
  const blank = parseBoard("")!;
  const storage = memoryStorage();
  await storage.set("grid.slot." + key, chat);
  const board = await restore(storage, seed);
  assert.deepEqual(board.slots, [chat, null]);
  assert.deepEqual(board.splits["2"], [41]);
  board.slots = [null];
  await createWriter(storage, frame())(layoutKey(seed), board);
  assert.deepEqual((await restore(storage, seed)).slots, [null]);
  assert.deepEqual(await restore(storage, blank), blank);
});
test("rapid saves capture independent snapshots, skip superseded ones and recover from a failed write", async () => {
  const seed = parseBoard("")!;
  let unblock = () => {};
  const delay = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const calls: number[] = [];
  const save = createWriter({
    get: async () => null,
    set: async (_, value) => {
      calls.push(JSON.parse(String(value)).slots.length);
      if (calls.length === 1) {
        await delay;
        throw Error("unavailable");
      }
    },
  }, frame());
  const first = save("x", seed).then(
    () => false,
    () => true,
  );
  seed.slots.pop();
  const second = save("x", seed);
  seed.slots.pop();
  const last = save("x", seed);
  assert.deepEqual(calls, [3]);
  unblock();
  assert.ok(await first);
  await Promise.all([second, last]);
  assert.deepEqual(calls, [3, 1]);
});
test("seven and eight slots import without a legacy row layout", () => {
  for (const count of [7, 8]) {
    const slots = Array(count).fill(null);
    for (const ref of [null, key]) {
      slots[count - 1] = ref;
      const board = { version: 1, slots, splits: { 2: [41] } };
      assert.deepEqual(parseBoard(JSON.stringify(board)), board);
    }
  }
});
test("reject injected fields, invalid references, duplicate refs and excess panes", () => {
  for (const slots of [[key, key], [], [1], ["__proto__"], Array(9).fill(null)]) {
    assert.equal(parseBoard(JSON.stringify({ version: 1, slots })), null);
  }
  assert.equal(parseBoard('{"version":1,"slots":[null],"send":"anything"}'), null);
  assert.equal(parseBoard('{"version":2,"slots":[null]}'), null);
});
test("shrink removes blanks first and retains focused pane", () => {
  assert.deepEqual(resize(["a", "b", null, "c"], 2, 3), ["a", "c"]);
  assert.deepEqual(resize(["a"], 3, 0), ["a", null, null]);
});

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function sharedStore() {
  let notify: ((change: { key: string }) => void) | undefined;
  let raw: string | null = null;
  const board = parseBoard("")!;
  const sharedKey = layoutKey(board);
  const store = {
    get: async (_key: string): Promise<string | null> => raw,
    onDidChange(listener: (change: { key: string }) => void) {
      notify = listener;
      return {
        dispose: () => {
          notify = undefined;
        },
      };
    },
  };
  return {
    board,
    sharedKey,
    store,
    change(value: string, key = sharedKey) {
      raw = value;
      notify?.({ key });
    },
  };
}

test("shared layouts ignore own writes, unrelated keys and invalid snapshots", async () => {
  const { board, sharedKey, store, change } = sharedStore();
  const updates: string[] = [];
  const observer = followLayout(
    store,
    sharedKey,
    () => true,
    () => board,
    (next) => {
      updates.push(snapshot(next));
      return true;
    },
    frame(),
  );
  const alternate = snapshot({ ...board, slots: [chat, null], splits: { 2: [41] } });
  change(alternate, sharedKey + ".focus");
  await settle();
  change(snapshot(board));
  await settle();
  change('{"version":2,"slots":["term_fake"]}');
  await settle();
  assert.deepEqual(updates, []);
  change(alternate);
  await settle();
  observer.dispose();
  change(alternate);
  await settle();
  assert.deepEqual(updates, [alternate]);
});

test("busy editors defer external changes and resume only with the latest layout", async () => {
  const { board, sharedKey, store, change } = sharedStore();
  let idle = false,
    focused = true;
  const updates: number[] = [];
  const observer = followLayout(
    store,
    sharedKey,
    () => idle,
    () => board,
    (next) => {
      if (focused) return false;
      updates.push(next.slots.length);
      return true;
    },
    frame(),
  );
  change(snapshot({ ...board, slots: [chat] }));
  change(snapshot({ ...board, slots: [chat, null] }));
  idle = true;
  observer.resume();
  await settle();
  assert.deepEqual(updates, []);
  focused = false;
  observer.resume();
  await settle();
  observer.resume();
  await settle();
  assert.deepEqual(updates, [2]);
  observer.dispose();
});

test("an outstanding snapshot read cannot undo a newer local save or a document replacement", async () => {
  const { board, sharedKey, store, change } = sharedStore();
  let resolve: (raw: string) => void = () => {};
  store.get = (name) =>
    name === tabsKey(sharedKey)
      ? Promise.resolve(null)
      : new Promise<string>((r) => {
          resolve = r;
        });
  const updates: number[] = [];
  const observer = followLayout(
    store,
    sharedKey,
    () => true,
    () => board,
    (next) => {
      updates.push(next.slots.length);
      return true;
    },
    frame(),
  );
  const stale = snapshot({ ...board, slots: [chat] });
  change(stale);
  await settle();
  board.slots = [chat, null];
  observer.refresh();
  resolve(stale);
  await settle();
  resolve(snapshot(board));
  await settle();
  change(stale);
  await settle();
  observer.dispose();
  resolve(stale);
  await settle();
  assert.deepEqual(updates, []);
});

const layoutName = "grid.layout.v2.default";
const tabsName = layoutName + ".tabs";
const blank = parseBoard("")!;
const saved = (slots: (string | null)[]) => snapshot({ version: 1, slots, splits: {} });
const grouped = (...groups: string[][]) => JSON.stringify({ version: 1, groups });
const names = (count: number) => Array.from({ length: count }, (_, i) => "session-" + i);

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

// Orca's store: one per plugin, a few milliseconds away, and it tells every window what changed.
function plugin(values: Record<string, string> = {}) {
  const windows: ((change: { key: string }) => void)[] = [];
  const later = () => new Promise<void>((resolve) => setTimeout(resolve, 4));
  function put(key: string, value: string) {
    values[key] = value;
    for (const tell of windows) tell({ key });
  }
  function connect() {
    const messages: { at: number; name: string }[] = [];
    const store = {
      async get(key: string) {
        messages.push({ at: performance.now(), name: "get " + key });
        await later();
        return values[key] ?? null;
      },
      async set(key: string, value: unknown) {
        messages.push({ at: performance.now(), name: "set " + key });
        await later();
        put(key, String(value));
        await later();
      },
      onDidChange(listener: (change: { key: string }) => void) {
        windows.push(listener);
        return { dispose: () => windows.splice(windows.indexOf(listener), 1) };
      },
    };
    return { store, messages };
  }
  return { values, put, connect };
}

// The part of main.ts that loads, applies, saves and follows a board.
async function openGrid(host: ReturnType<typeof plugin>, clock: ReturnType<typeof fakeClock>) {
  const { store, messages } = host.connect();
  const budget = frame();
  const write = createWriter(store, budget);
  let board = blank;
  let last = 0;
  let saving = false;
  const loading = restore(store, blank);
  await clock.advance(20);
  board = await loading;
  const grid = {
    messages,
    busy: false,
    get board() {
      return board;
    },
    /** The person goes to another window, or comes here. */
    leave: write.flush,
    enter: () => follower.refresh(),
    set(next: Board) {
      board = normalize(next);
      saving = true;
      const number = ++last;
      void write(layoutName, board).then(() => {
        if (number !== last) return;
        saving = false;
        follower.resume();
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

test("tabs restore from their own key, fitted to the panes in the layout", async () => {
  const [a, b, c, d, e] = names(5);
  const storage = memoryStorage();
  await storage.set(layoutName, saved([b, null, d]));
  await storage.set(tabsName, grouped([a, b, c], [d, a, e], ["orphan-1", "orphan-2"]));
  const board = await restore(storage, blank);
  assert.deepEqual(board.slots, [b, null, d]);
  assert.deepEqual(board.groups, [
    [a, b, c],
    [d, e],
  ]);
});

test("a tabs value that cannot be read leaves the layout alone and is not overwritten", async () => {
  const [a, b] = names(2);
  const broken = [
    "",
    "{",
    "null",
    "[]",
    '{"version":1}',
    '{"version":1,"groups":{}}',
    '{"version":2,"groups":[["session-0","session-1"]]}',
    grouped([a, b], ["short"]),
    grouped([a, "term_12345678"]),
    '{"version":1,"groups":[["session-0",null]]}',
    '{"version":1,"groups":["session-0"]}',
    grouped([a, ...Array.from({ length: 300 }, (_, i) => "x".repeat(60) + i)]),
  ];
  for (const value of broken) {
    const storage = memoryStorage();
    await storage.set(layoutName, saved([a, b]));
    await storage.set(tabsName, value);
    const board = await restore(storage, blank);
    assert.deepEqual(board, readSnapshot(saved([a, b])), value);
    await createWriter(storage, frame())(layoutName, { ...board, slots: [a] });
    assert.equal(await storage.get(tabsName), value);
    assert.equal(await storage.get(layoutName), saved([a]));
  }
});

test("a layout with tabs is saved in the format older versions read", () => {
  const board = { ...blank, slots: names(2) };
  assert.equal(snapshot({ ...board, groups: [["session-0", "hidden-1"]] }), snapshot(board));
});

test("each key is written only when its value changed, tabs first and both at once", async () => {
  const clock = fakeClock();
  const [a, b, c] = names(3);
  const calls: string[] = [];
  const values = new Map<string, string>();
  let fail = "";
  const storage = {
    get: async (name: string) => values.get(name) ?? null,
    async set(name: string, value: unknown) {
      calls.push(name);
      if (name === fail) throw Error("unavailable");
      values.set(name, String(value));
    },
  };
  const write = createWriter(storage, frame());
  const expect = async (board: Board, ...keys: string[]) => {
    const saving = write(layoutName, board);
    assert.deepEqual(calls.splice(0), keys);
    await saving;
    await clock.advance(2000);
  };
  let board: Board = { ...blank, slots: [a, null] };
  await expect(board, layoutName);
  await expect(board);
  board = { ...board, slots: [b, null] };
  await expect(board, layoutName);
  board = addTab(board, 0, c)!;
  await expect(board, tabsName, layoutName);
  assert.equal(values.get(tabsName), grouped([b, c]));
  await expect(board);
  board = showTab(board, 0, b);
  await expect(board, layoutName);
  board = moveTab(board, b, 0, 2).board;
  await expect(board, tabsName);
  assert.equal(values.get(tabsName), grouped([c, b]));

  fail = tabsName;
  board = addTab(board, 1, a)!;
  board = addTab(board, 1, "session-9")!;
  await assert.rejects(write(layoutName, board));
  assert.deepEqual(calls.splice(0), [tabsName, layoutName]);
  fail = "";
  await expect(board, tabsName);
  // The store may hold a value whose answer got lost, so going back is written too.
  fail = layoutName;
  await assert.rejects(write(layoutName, showTab(board, 1, a)));
  assert.deepEqual(calls.splice(0), [layoutName]);
  fail = "";
  await expect(board, layoutName);

  board = removeTab(removeTab(board, 0, c), 1, a);
  await expect(board, tabsName);
  assert.equal(values.get(tabsName), grouped());
  await expect({ ...board, slots: [b, null] }, layoutName);
  clock.restore();
});

test("reopening a Grid with tabs and removing the last hidden one empties the tabs key", async () => {
  const [a, b] = names(2);
  const storage = memoryStorage();
  await storage.set(layoutName, saved([a]));
  await storage.set(tabsName, grouped([a, b]));
  const board = await restore(storage, blank);
  await createWriter(storage, frame())(layoutName, removeTab(board, 0, b));
  assert.equal(await storage.get(tabsName), grouped());
  assert.deepEqual(await restore(storage, blank), readSnapshot(saved([a])));
});

test("only the newest waiting board is written and everyone waiting gets its result", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c] = names(3);
    const host = plugin();
    const { store, messages } = host.connect();
    const write = createWriter(store, frame());
    const base: Board = { ...blank, slots: [a] };
    const settled: string[] = [];
    const save = (name: string, board: Board, key = layoutName) =>
      void write(key, board).then(() => settled.push(name));
    save("first", addTab(base, 0, b)!);
    save("second", addTab(base, 0, c)!);
    save("other layout", { ...blank, slots: [c] }, "grid.layout.v2.other");
    save("third", base);
    assert.equal(messages.length, 3);
    await clock.advance(9);
    assert.deepEqual(settled, ["first", "other layout"]);
    assert.equal(messages.length, 5);
    await clock.advance(9);
    assert.deepEqual(settled, ["first", "other layout", "second", "third"]);
    assert.equal(host.values[layoutName], saved([a]));
    assert.equal(host.values[tabsName], grouped());
    assert.equal(host.values["grid.layout.v2.other"], saved([c]));
  } finally {
    clock.restore();
  }
});

for (const [name, change] of [
  ["switching tabs", (board: Board, next: string) => showTab(board, 0, next)],
  [
    "moving and switching tabs",
    (board: Board, next: string) => showTab(moveTab(board, next, 0, 0).board, 0, next),
  ],
] as const)
  test(`${name} quickly stays inside the message reserve and saves the last one`, async () => {
    const clock = fakeClock();
    try {
      const tabs = names(5);
      const host = plugin({ [layoutName]: saved([tabs[0]]), [tabsName]: grouped(tabs) });
      const grid = await openGrid(host, clock);
      const other = await openGrid(host, clock);
      for (let i = 0; i < 900; i++) {
        const all = tabsOf(grid.board, 0);
        grid.set(change(grid.board, all[(all.indexOf(grid.board.slots[0]!) + 1) % all.length]));
        await clock.advance(33);
      }
      const newest = grid.board;
      await clock.advance(4000);
      assert.equal(host.values[layoutName], snapshot(newest));
      assert.equal(host.values[tabsName], grouped(...newest.groups!));
      await clock.advance(5000);
      for (const { board, messages } of [grid, other]) {
        assert.deepEqual([board.slots, board.groups], [newest.slots, newest.groups]);
        const loaded = messages.slice(2);
        const busiest = Math.max(
          ...loaded.map(({ at }) => loaded.filter((m) => m.at >= at && m.at < at + 10_000).length),
        );
        assert.ok(busiest <= 26, `${busiest} messages in 10 s`);
      }
      assert.ok(grid.messages.filter((m) => m.name === "set " + layoutName).length >= 12);
    } finally {
      clock.restore();
    }
  });

test("ten changes in two seconds are each saved at once", async () => {
  const clock = fakeClock();
  try {
    const tabs = names(3);
    const host = plugin({ [layoutName]: saved([tabs[0]]), [tabsName]: grouped(tabs) });
    const grid = await openGrid(host, clock);
    for (let i = 1; i <= 10; i++) {
      grid.set(showTab(grid.board, 0, tabs[i % 3]));
      await clock.advance(20);
      assert.equal(host.values[layoutName], saved([tabs[i % 3]]));
      await clock.advance(180);
    }
  } finally {
    clock.restore();
  }
});

test("a save held back by the message limit goes out when the Grid closes", async () => {
  const clock = fakeClock();
  try {
    const tabs = names(3);
    const host = plugin();
    const { store, messages } = host.connect();
    const write = createWriter(store, frame());
    let board: Board = { ...blank, slots: [tabs[0]], groups: [tabs] };
    for (let i = 1; i < 24; i++) {
      board = showTab(board, 0, tabs[i % 3]);
      void write(layoutName, board);
      await clock.advance(20);
    }
    assert.notEqual(host.values[layoutName], snapshot(board));
    write.flush();
    await clock.advance(10);
    assert.equal(host.values[layoutName], snapshot(board));
    const sent = messages.length;
    await clock.advance(5000);
    assert.equal(messages.length, sent);
  } finally {
    clock.restore();
  }
});

test("a person who changes windows after quick changes goes on from there", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c, d, e, f] = names(6);
    const host = plugin({ [layoutName]: saved([a, d]), [tabsName]: grouped([a, b, c], [e, d]) });
    const left = await openGrid(host, clock);
    const right = await openGrid(host, clock);
    for (let i = 1; i <= 24; i++) {
      right.set(showTab(right.board, 0, [a, b, c][i % 3]));
      await clock.advance(40);
    }
    right.set(showTab(right.board, 0, b));
    // The last save and the read cross on their way.
    left.enter();
    right.leave();
    await clock.advance(20);
    assert.equal(left.board.slots[0], b);
    left.set(replaceTab(left.board, 1, f)!);
    left.leave();
    right.enter();
    await clock.advance(20);
    assert.equal(right.board.slots[1], f);
    right.set(showTab(right.board, 0, c));
    await clock.advance(9000);
    for (const { board } of [left, right]) {
      assert.deepEqual(board.slots, [c, f]);
      assert.deepEqual(board.groups, [
        [a, b, c],
        [e, f],
      ]);
    }
    const sent = left.messages.length;
    left.enter();
    await clock.advance(1000);
    assert.deepEqual(
      left.messages.slice(sent).map((m) => m.name),
      ["get " + layoutName, "get " + tabsName],
    );
  } finally {
    clock.restore();
  }
});

test("a save Orca refused goes again, but never over a newer one", async () => {
  const clock = fakeClock();
  try {
    const [a, b] = names(2);
    const host = plugin();
    const { store, messages } = host.connect();
    let refusals = 1;
    const set = store.set;
    store.set = async (key, value) => {
      if (refusals-- > 0) throw { code: "rate_limited", retryAfterMs: 400 };
      return set(key, value);
    };
    const write = createWriter(store, frame());
    const board = (id: string): Board => ({ ...blank, slots: [id] });
    const first = write(layoutName, board(a));
    await clock.advance(500);
    await first;
    assert.equal(host.values[layoutName], saved([a]));

    refusals = 1;
    const refused = write(layoutName, board(b));
    const newest = write(layoutName, board(a));
    write.flush();
    await clock.advance(2000);
    await Promise.all([refused, newest]);
    assert.equal(host.values[layoutName], saved([a]));
    assert.equal(messages.length, 2);
  } finally {
    clock.restore();
  }
});

test("tabs follow into another window, and a busy window keeps both sides' tabs", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c, d] = names(4);
    const host = plugin({ [layoutName]: saved([a, b]) });
    const left = await openGrid(host, clock);
    const right = await openGrid(host, clock);
    left.set(addTab(left.board, 0, c)!);
    await clock.advance(50);
    assert.deepEqual(right.board, left.board);
    assert.deepEqual(right.board.groups, [[a, c]]);

    right.busy = true;
    left.set(addTab(left.board, 1, d)!);
    await clock.advance(50);
    assert.deepEqual(allTabs(right.board), [a, c, b]);
    right.set(showTab(right.board, 0, a));
    await clock.advance(50);
    right.busy = false;
    await clock.advance(3000);
    assert.deepEqual(right.board, left.board);
    assert.deepEqual(right.board.slots, [a, b]);
    assert.deepEqual(right.board.groups, [
      [a, c],
      [b, d],
    ]);
    left.set(removeTab(removeTab(left.board, 0, c), 1, d));
    await clock.advance(3000);
    assert.deepEqual(right.board, readSnapshot(saved([a, b])));
  } finally {
    clock.restore();
  }
});

test("an older version changes only the layout and the tabs settle around its panes", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c, d, e] = names(5);
    const tabs = grouped([a, b, c], [d, e]);
    const host = plugin({ [layoutName]: saved([a, d]), [tabsName]: tabs });
    const grid = await openGrid(host, clock);
    host.put(layoutName, saved([b, d, "session-9"]));
    await clock.advance(50);
    assert.deepEqual(grid.board.slots, [b, d, "session-9"]);
    assert.deepEqual(grid.board.groups, [
      [a, b, c],
      [d, e],
    ]);
    host.put(layoutName, saved([b, "session-9", c]));
    await clock.advance(50);
    assert.deepEqual(grid.board.slots, [b, "session-9", c]);
    assert.deepEqual(grid.board.groups, [[a, b]]);
    assert.equal(host.values[tabsName], tabs);
    assert.deepEqual((await openGrid(host, clock)).board, grid.board);
    grid.set({ ...grid.board, slots: [b, null, c] });
    await clock.advance(50);
    assert.equal(host.values[tabsName], grouped([a, b]));
  } finally {
    clock.restore();
  }
});

test("a Grid that never had tabs never writes the tabs key", async () => {
  const clock = fakeClock();
  try {
    const [a, b, c] = names(3);
    const host = plugin();
    const grid = await openGrid(host, clock);
    for (const slots of [[a, null], [a, b], [c, b], [b]]) {
      grid.set({ ...grid.board, slots });
      await clock.advance(700);
    }
    assert.deepEqual(Object.keys(host.values), [layoutName]);
    assert.ok(grid.messages.every((m) => m.name !== "set " + tabsName));
  } finally {
    clock.restore();
  }
});
