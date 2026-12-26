import { assert, test } from "orca/testing";
import {
  addColumn,
  balance,
  boardTree,
  closePane,
  insertPane,
  movePane,
  type Board,
  type Placement,
  type Slot,
} from "./board";
import {
  addTab,
  allTabs,
  applyDrop,
  createHistory,
  joinPane,
  MAX_TABS,
  moveTab,
  normalize,
  paneOf,
  placeNames,
  reconcile,
  removeTab,
  replaceTab,
  showTab,
  splitOut,
  swapTabs,
  tabsOf,
  type TabDrop,
} from "./tabs";
import { leaves, MAX_PANES } from "./tiling";

// Each pane is written as its tabs, with the shown one marked: "a b* c", or "" when empty.
function grid(...panes: string[]): Board {
  const slots: Slot[] = [];
  const groups: string[][] = [];
  for (const pane of panes) {
    const tabs = pane.split(" ").filter(Boolean);
    slots.push((tabs.find((id) => id.endsWith("*")) ?? tabs[0] ?? null)?.replace("*", "") ?? null);
    if (tabs.length > 1) groups.push(tabs.map((id) => id.replace("*", "")));
  }
  return { version: 1, slots, splits: {}, ...(groups.length ? { groups } : {}) };
}
const panes = (board: Board) =>
  board.slots.map((shown, pane) => {
    const tabs = tabsOf(board, pane);
    return tabs.length > 1
      ? tabs.map((id) => (id === shown ? id + "*" : id)).join(" ")
      : (tabs[0] ?? "");
  });
const layout = ({ board, active }: Placement) => [...panes(board), active];
const all = () => true;

test("groups settle around the shown sessions", () => {
  const settle = (slots: Slot[], ...groups: string[][]) => reconcile(slots, groups);
  assert.equal(reconcile(["a"], undefined), undefined);
  assert.equal(settle(["a"]), undefined);
  assert.deepEqual(settle(["b", null], ["a", "b", "c"]), [["a", "b", "c"]]);
  assert.equal(settle(["a"], ["b", "c"], ["a"], []), undefined);
  assert.deepEqual(settle(["c", "b", "d"], ["a", "b", "c"], ["d", "e"]), [
    ["a", "b"],
    ["d", "e"],
  ]);
  assert.equal(settle(["a", "b"], ["a", "b"]), undefined);
  assert.deepEqual(settle(["a", "b"], ["a", "b"], ["c", "b"]), [["c", "b"]]);
  assert.deepEqual(settle(["a", "d"], ["a", "b", "b", "a"], ["b", "d", "c"]), [
    ["a", "b"],
    ["d", "c"],
  ]);
  assert.deepEqual(settle(["a", "d"], ["b", "c"], ["d", "b"]), [["d", "b"]]);
});

test("the cap drops the last hidden tabs and never a shown one", () => {
  const ids = (name: string, count: number) => Array.from({ length: count }, (_, i) => name + i);
  const groups = [ids("a", 40), [...ids("b", 40), "last"]];
  const board = normalize({ version: 1, slots: ["a39", null, "last"], splits: {}, groups });
  assert.equal(allTabs(board).length, MAX_TABS);
  assert.deepEqual(tabsOf(board, 0), groups[0]);
  assert.deepEqual(tabsOf(board, 2), [...ids("b", 23), "last"]);
  assert.equal(addTab(board, 0, "more"), undefined);
  assert.equal(addTab(board, 1, "more"), undefined);
  assert.equal(replaceTab(board, 1, "more"), undefined);
  assert.equal(allTabs(replaceTab(board, 0, "more")!).length, MAX_TABS);
});

test("lookups cover hidden tabs and empty panes", () => {
  const board = grid("a b* c", "", "d");
  assert.deepEqual(tabsOf(board, 0), ["a", "b", "c"]);
  assert.deepEqual(tabsOf(board, 1), []);
  assert.deepEqual(tabsOf(board, 2), ["d"]);
  assert.deepEqual(tabsOf(board, 3), []);
  assert.deepEqual(allTabs(board), ["a", "b", "c", "d"]);
  assert.deepEqual(
    ["a", "c", "d", "x"].map((id) => paneOf(board, id)),
    [0, 0, 2, -1],
  );
});

test("every open chat has a place name", () => {
  const board = grid("a b* c", "", "d");
  assert.deepEqual(Object.fromEntries(placeNames(board, 0)), {
    a: "1번 칸 탭",
    b: "현재",
    c: "1번 칸 탭",
    d: "3번 칸",
  });
  assert.equal(placeNames(board, 2).get("b"), "1번 칸");
  assert.equal(placeNames(board, 1).size, 4);
});

test("a new tab opens right of the shown one or fills an empty pane", () => {
  const board = grid("a b* c", "", "d");
  assert.deepEqual(panes(addTab(board, 0, "x")!), ["a b x* c", "", "d"]);
  assert.deepEqual(panes(addTab(board, 0, "x", 0)!), ["x* a b c", "", "d"]);
  assert.deepEqual(panes(addTab(board, 0, "x", 3)!), ["a b c x*", "", "d"]);
  assert.deepEqual(panes(addTab(board, 2, "x")!), ["a b* c", "", "d x*"]);
  const filled = addTab(board, 1, "x")!;
  assert.deepEqual(panes(filled), ["a b* c", "x", "d"]);
  assert.equal(filled.groups!.length, 1);
  assert.equal(addTab(board, 1, "c"), undefined);
  assert.deepEqual(panes(board), ["a b* c", "", "d"]);
});

test("showing and replacing keep the order of the tabs", () => {
  const board = grid("a b* c", "", "d");
  assert.deepEqual(panes(showTab(board, 0, "c")), ["a b c*", "", "d"]);
  assert.equal(showTab(board, 0, "d"), board);
  assert.deepEqual(panes(replaceTab(board, 0, "x")!), ["a x* c", "", "d"]);
  assert.deepEqual(panes(replaceTab(board, 1, "x")!), ["a b* c", "x", "d"]);
  assert.deepEqual(panes(replaceTab(board, 2, "x")!), ["a b* c", "", "x"]);
  assert.equal(replaceTab(board, 2, "a"), undefined);
});

test("removing the shown tab falls back to the given tab, then the left, then the right", () => {
  const board = grid("a b* c d");
  assert.deepEqual(panes(removeTab(board, 0, "b", "d")), ["a c d*"]);
  assert.deepEqual(panes(removeTab(board, 0, "b", "gone")), ["a* c d"]);
  assert.deepEqual(panes(removeTab(board, 0, "b")), ["a* c d"]);
  assert.deepEqual(panes(removeTab(grid("a* b c"), 0, "a")), ["b* c"]);
  assert.deepEqual(panes(removeTab(board, 0, "d", "a")), ["a b* c"]);
  assert.equal(removeTab(board, 0, "x"), board);
  const single = removeTab(grid("a b*", "c"), 0, "b");
  assert.deepEqual(single, { version: 1, slots: ["a", "c"], splits: {} });
});

test("a tab moves within its strip, to another one, or takes its empty pane away", () => {
  const board = grid("a b* c", "d", "");
  const order = (id: string, at: number) => panes(moveTab(board, id, 0, at).board)[0];
  assert.deepEqual(
    [0, 1, 2, 3].map((at) => order("a", at)),
    ["a b* c", "a b* c", "b* a c", "b* c a"],
  );
  assert.deepEqual(
    [0, 1, 2, 3].map((at) => order("c", at)),
    ["c a b*", "a c b*", "a b* c", "a b* c"],
  );
  assert.deepEqual(layout(moveTab(board, "b", 1, 0)), ["a* c", "b* d", "", 1]);
  assert.deepEqual(layout(moveTab(board, "b", 1, 1, "c")), ["a c*", "d b*", "", 1]);
  assert.deepEqual(layout(moveTab(board, "a", 2, 0)), ["b* c", "d", "a", 2]);
  assert.deepEqual(layout(moveTab(board, "d", 0, 1)), ["a d* b c", "", 0]);
  assert.deepEqual(layout(moveTab(grid("d", "a b*"), "d", 1, 2)), ["a b d*", 0]);
});

test("a whole pane joins another strip in order", () => {
  const board = grid("a b* c", "", "d e*");
  assert.deepEqual(layout(joinPane(board, 0, 2, 1)!), ["", "d a b* c e", 1]);
  assert.deepEqual(layout(joinPane(board, 2, 1, 0)!), ["a b* c", "d e*", 1]);
  assert.equal(joinPane(board, 0, 0, 1), undefined);
  assert.equal(joinPane(board, 1, 0, 1), undefined);
});

test("two tabs trade places, an empty pane takes the tab", () => {
  const board = grid("a b* c", "d e*", "", "f");
  assert.deepEqual(layout(swapTabs(board, "b", 1)), ["a e* c", "d b*", "", "f", 1]);
  assert.deepEqual(layout(swapTabs(board, "c", 1)), ["a b* e", "d c*", "", "f", 1]);
  assert.deepEqual(layout(swapTabs(board, "f", 0)), ["a f* c", "d e*", "", "b", 0]);
  assert.deepEqual(layout(swapTabs(board, "b", 2, "c")), ["a c*", "d e*", "b", "f", 2]);
  assert.deepEqual(layout(swapTabs(board, "f", 2)), ["a b* c", "d e*", "f", "", 2]);
  assert.deepEqual(swapTabs(board, "a", 0), { board, active: 0 });
  const plain = grid("a", "b");
  const today = movePane(plain, 0, { target: 1, zone: "center" })!;
  assert.deepEqual(layout(swapTabs(plain, "a", 1)), layout(today));
});

test("a tab splits out beside a pane or along the whole Grid", () => {
  const board = grid("a b* c", "d");
  assert.deepEqual(layout(splitOut(board, "b", { target: 0, zone: "right" })!), [
    "a* c",
    "b",
    "d",
    1,
  ]);
  const down = splitOut(board, "a", { target: 1, zone: "down" })!;
  assert.deepEqual(layout(down), ["b* c", "d", "a", 2]);
  assert.deepEqual(boardTree(down.board), {
    axis: "x",
    parts: [
      [1, 0],
      [
        1,
        {
          axis: "y",
          parts: [
            [1, 1],
            [1, 2],
          ],
        },
      ],
    ],
  });
  const outer = splitOut(board, "b", { target: 0, zone: "up", outer: true }, "c")!;
  assert.deepEqual(layout(outer), ["b", "a c*", "d", 0]);
  assert.equal(splitOut(board, "b", { target: 1, zone: "center" }), undefined);
  assert.equal(splitOut(board, "x", { target: 1, zone: "left" }), undefined);
  const drop = { target: 0, zone: "left" } as const;
  assert.deepEqual(splitOut(board, "d", drop), movePane(board, 1, drop));
  const full = grid("a b*", ..."cdefghi");
  assert.equal(full.slots.length, MAX_PANES);
  assert.equal(splitOut(full, "b", { target: 0, zone: "right" }), undefined);
  assert.deepEqual(layout(splitOut(full, "c", drop)!), ["c", "a b*", ..."defghi", 0]);
});

test("a drop moves a tab or the whole pane, and one that changes nothing is none", () => {
  const board = grid("a b* c", "d", "");
  const tab = (id: string, drop: TabDrop, next?: string) => {
    const placed = applyDrop({ board, from: paneOf(board, id), id, next }, drop);
    return placed && layout(placed);
  };
  const pane = (from: number, drop: TabDrop) => {
    const placed = applyDrop({ board, from }, drop);
    return placed && layout(placed);
  };
  const strip = (target: number, at: number) => ({ target, zone: "strip", at }) as const;
  assert.deepEqual(
    [0, 1, 2, 3].map((at) => tab("b", strip(0, at))?.[0]),
    ["b* a c", undefined, undefined, "a c b*"],
  );
  assert.deepEqual(tab("b", strip(1, 0), "c"), ["a c*", "b* d", "", 1]);
  assert.deepEqual(tab("d", strip(0, 1)), ["a d* b c", "", 0]);
  assert.equal(tab("d", strip(1, 0)), undefined);
  assert.equal(tab("d", strip(1, 1)), undefined);
  assert.deepEqual(pane(0, strip(1, 1)), ["d a b* c", "", 0]);
  assert.deepEqual(pane(0, strip(2, 0)), ["d", "a b* c", 1]);
  assert.equal(pane(0, strip(0, 2)), undefined);
  assert.equal(pane(2, strip(1, 0)), undefined);
  const center = { target: 1, zone: "center" } as const;
  assert.deepEqual(tab("c", center), ["a b* d", "c", "", 1]);
  assert.deepEqual(pane(0, center), ["d", "a b* c", "", 1]);
  assert.deepEqual(tab("a", { target: 2, zone: "center" }), ["b* c", "d", "a", 2]);
  assert.equal(tab("a", { target: 0, zone: "center" }), undefined);
  assert.deepEqual(tab("b", { target: 0, zone: "right" }, "c"), ["a c*", "b", "d", "", 1]);
  assert.deepEqual(pane(0, { target: 1, zone: "right" }), ["d", "a b* c", "", 1]);
  assert.deepEqual(pane(1, { target: 0, zone: "left" }), ["d", "a b* c", "", 0]);
  assert.equal(pane(1, { target: 0, zone: "right" }), undefined);
});

test("a full Grid takes the last tab of a pane to an edge, but not one of several", () => {
  const board = grid("a b*", ..."cdefghi");
  const edge = { target: 3, zone: "down" } as const;
  assert.equal(applyDrop({ board, from: 0, id: "b" }, edge), undefined);
  assert.equal(applyDrop({ board, from: 0, id: "a" }, { ...edge, outer: true }), undefined);
  const { board: moved, active } = applyDrop({ board, from: 1, id: "c" }, edge)!;
  assert.equal(moved.slots.length, MAX_PANES);
  assert.deepEqual(layout({ board: moved, active }), ["a b*", ..."decfghi", 3].flat());
  assert.deepEqual(panes(applyDrop({ board, from: 0 }, edge)!.board)[3], "a b*");
  const strip = { target: 7, zone: "strip", at: 0 } as const;
  assert.deepEqual(panes(applyDrop({ board, from: 0, id: "a" }, strip)!.board)[7], "a* i");
});

test("moving chats around leaves nothing to undo", () => {
  const board = grid("a b* c", "d e", "f");
  const history = createHistory();
  for (const drop of [
    { target: 1, zone: "strip", at: 1 },
    { target: 1, zone: "center" },
    { target: 1, zone: "up" },
    { target: 2, zone: "right", outer: true },
  ] as TabDrop[])
    for (const id of [undefined, "a", "b"]) {
      const placed = applyDrop({ board, from: 0, id }, drop)!;
      assert.deepEqual(allTabs(placed.board).sort(), [..."abcdef"]);
      history.record({ board, active: 0 }, placed.board);
    }
  assert.equal(history.available({ board, active: 0 }, all), false);
});

test("undo returns the exact placement when nothing else changed", () => {
  const history = createHistory();
  const start = { board: grid("a b* c", "d"), active: 1 };
  const one = removeTab(start.board, 0, "b");
  history.record(start, one);
  const second = { board: one, active: 0 };
  const closed = closePane(one, 0, 0);
  history.record(second, closed.board);
  const current = { ...closed, board: normalize(closed.board) };
  assert.deepEqual(panes(current.board), ["d"]);
  assert.equal(history.available(current, all), true);
  assert.equal(
    history.available(current, () => false),
    false,
  );
  assert.equal(history.restore(current, all), second);
  assert.equal(history.restore({ ...second, active: 1 }, all), start);
  assert.equal(history.available(start, all), false);
  assert.equal(history.restore(start, all), undefined);
});

test("only a change that takes sessions off the Grid is remembered", () => {
  const history = createHistory();
  const board = grid("a b* c", "d");
  const start = { board, active: 0 };
  history.record(start, showTab(board, 0, "a"));
  history.record(start, addTab(board, 1, "x")!);
  history.record(start, moveTab(board, "d", 0, 0).board);
  history.record(start, addColumn(board).board);
  const later = { board: grid("x"), active: 0 };
  assert.equal(history.available(later, all), false);
  history.record(start, replaceTab(board, 0, "x")!);
  assert.deepEqual(layout(history.restore(later, all)!), ["x", "b", 1]);
});

test("undo after other changes puts tabs back beside their old neighbours", () => {
  const restore = (
    before: string[],
    active: number,
    next: Board,
    current: string[],
    at: number,
  ) => {
    const history = createHistory();
    history.record({ board: grid(...before), active }, next);
    const result = history.restore({ board: grid(...current), active: at }, all);
    return result && layout(result);
  };
  const tabs = ["a b* c", "d"];
  const noB = removeTab(grid(...tabs), 0, "b");
  assert.deepEqual(restore(tabs, 0, noB, ["d", "x a* c"], 0), ["d", "x a b* c", 1]);
  assert.deepEqual(restore(tabs, 0, noB, ["d", "c* x"], 0), ["d", "b* c x", 1]);
  assert.deepEqual(restore(tabs, 0, noB, ["d", ""], 1), ["d", "b", 1]);
  assert.deepEqual(restore(tabs, 0, noB, ["d", "x"], 0), ["d", "b", "x", 1]);
  const full = [..."stuvwxy", "d* z"];
  assert.deepEqual(restore(tabs, 0, noB, full, 7), [..."stuvwxy", "d b* z", 7]);
  const noC = removeTab(grid(...tabs), 0, "c");
  assert.deepEqual(restore(tabs, 0, noC, ["a* b", "d"], 1), ["a* b c", "d", 0]);
  const noPane = closePane(grid(...tabs), 0, 0).board;
  assert.deepEqual(restore(tabs, 0, noPane, ["d", "x"], 0), ["d", "a b* c", "x", 1]);
  assert.deepEqual(restore(tabs, 0, noPane, full, 0), ["s a b* c", ..."tuvwxy", "d* z", 0]);
  assert.deepEqual(restore(["a", "b"], 0, grid(""), ["x"], 0), ["x", "a", "b", 1]);
  assert.deepEqual(restore(["a", "b", "c"], 0, grid("a"), ["a* x"], 0), ["a* x", "b", "c", 2]);
});

test("undo keeps the rest of a pane when only one tab fits", () => {
  const other = Array.from({ length: MAX_TABS - 3 }, (_, i) => "s" + i).join(" ");
  const history = createHistory();
  history.record({ board: grid("a b* c", other), active: 0 }, grid(other));
  const full = history.restore({ board: grid(other + " x y"), active: 0 }, all)!;
  assert.equal(allTabs(full.board).length, MAX_TABS);
  assert.equal(history.available(full, all), false);
  const room = { board: grid(other, "a"), active: 1 };
  assert.ok(history.available(room, all));
  assert.deepEqual(panes(history.restore(room, all)!.board), panes(grid(other, "a b* c")));
  assert.equal(history.available(room, all), false);

  history.record({ board: grid("a b* c", other), active: 0 }, grid(other));
  history.restore({ board: grid(other + " x y"), active: 0 }, all);
  const rest = history.restore({ board: grid(other), active: 0 }, (id) => id !== "a");
  assert.deepEqual(panes(rest!.board), panes(grid(other, "b* c")));
});

test("undo skips what cannot come back and never opens a session twice", () => {
  const history = createHistory();
  const board = grid("a b* c", "d");
  history.record({ board, active: 0 }, removeTab(board, 0, "b"));
  history.record({ board, active: 0 }, grid("d"));
  const current = { board: grid("c", "a"), active: 0 };
  const known = (id: string) => id !== "d";
  assert.deepEqual(layout(history.restore(current, known)!), ["c", "a b*", 1]);
  const open = { board: grid("a", "b", "c", "d"), active: 0 };
  assert.equal(history.available(open, all), false);
  assert.equal(history.restore(open, all), undefined);

  const small = createHistory(2);
  for (const id of ["a", "b", "c"]) small.record({ board: grid(id), active: 0 }, grid(""));
  const x = { board: grid("x"), active: 0 };
  assert.deepEqual(layout(small.restore(x, all)!), ["x", "c", 1]);
  assert.deepEqual(layout(small.restore(x, all)!), ["x", "b", 1]);
  assert.equal(small.restore(x, all), undefined);
});

function checkBoard({ board, active }: Placement) {
  const count = board.slots.length;
  assert.ok(count >= 1 && count <= MAX_PANES);
  assert.ok(active >= 0 && active < count);
  assert.deepEqual(
    leaves(boardTree(board)),
    board.slots.map((_, i) => i),
  );
  const grouped = board.groups?.flat() ?? [];
  const single = board.slots.filter((id) => id !== null && !grouped.includes(id));
  const open = [...grouped, ...single] as string[];
  assert.equal(new Set(open).size, open.length);
  assert.ok(open.length <= MAX_TABS);
  assert.deepEqual(allTabs(board).sort(), open.sort());
  for (const group of board.groups ?? []) {
    assert.ok(group.length >= 2);
    assert.equal(group.filter((id) => board.slots.includes(id)).length, 1);
  }
  assert.ok(!("groups" in board) || board.groups!.length);
  assert.deepEqual(normalize(board), board);
}

for (const seed of [1, 2, 3, 4])
  test(`a random walk over every operation keeps all sessions (${seed})`, () => {
    let state = seed * 7919;
    const random = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
    const pick = <T>(list: readonly T[]) => list[random(list.length)];
    const zones = ["left", "right", "up", "down", "center"] as const;
    const history = createHistory();
    const recorded = new Set<Placement>();
    let names = 2;
    let exact = 0;
    let merged = 0;
    let most = 0;
    let now: Placement = { board: grid("s0", "s1", ""), active: 0 };
    // `gained` and `lost` are the sessions the step may add or take off.
    function step(next: Placement | undefined, gained: string[] = [], lost: string[] = []) {
      if (!next) return;
      const before = allTabs(now.board);
      const frozen = JSON.stringify(now);
      const applied = { ...next, board: normalize(next.board) };
      checkBoard(applied);
      const after = allTabs(applied.board);
      const expected = before.filter((id) => !lost.includes(id)).concat(gained);
      assert.deepEqual(after.sort(), expected.sort());
      history.record(now, next.board);
      if (lost.length) {
        recorded.add(now);
        assert.ok(history.available(applied, all));
        if (random(3) === 0) {
          assert.equal(history.restore(applied, all), now);
          assert.equal(JSON.stringify(now), frozen);
          exact++;
          return;
        }
      }
      now = applied;
      most = Math.max(most, after.length);
    }
    for (let i = 0; i < 4000; i++) {
      const { board, active } = now;
      const pane = random(board.slots.length);
      const open = allTabs(board);
      const id = pick(open) ?? "none";
      const from = Math.max(0, paneOf(board, id));
      const shown = board.slots[pane];
      const fresh = "s" + names++;
      const next = pick(open);
      const drop = {
        target: random(board.slots.length),
        zone: pick(zones),
        outer: random(4) === 0,
      };
      const only = (result: Board | undefined) => result && { board: result, active };
      switch (random(17)) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 4: {
          const at = random(2) ? undefined : random(tabsOf(board, pane).length + 1);
          const result = addTab(board, pane, fresh, at);
          assert.equal(!result, open.length >= MAX_TABS);
          step(only(result), [fresh]);
          break;
        }
        case 5:
          step(only(showTab(board, from, id)));
          break;
        case 6:
          step(only(replaceTab(board, pane, fresh)), [fresh], shown ? [shown] : []);
          break;
        case 7:
          step(only(removeTab(board, from, id, next)), [], open.length ? [id] : []);
          break;
        case 8:
          step(moveTab(board, id, pane, random(tabsOf(board, pane).length + 1), next));
          break;
        case 9:
          step(swapTabs(board, id, pane, next));
          break;
        case 10:
          step(joinPane(board, from, pane, random(tabsOf(board, pane).length + 1)));
          break;
        case 11:
          step(splitOut(board, id, drop, next));
          break;
        case 12:
          step(movePane(board, pane, drop));
          break;
        case 13:
          if (random(3) === 0) step(closePane(board, pane, active), [], [...tabsOf(board, pane)]);
          break;
        case 14:
          if (open.length < MAX_TABS && board.slots.length < MAX_PANES) {
            const slot = random(2) ? fresh : null;
            step(insertPane(board, pane, pick(["x", "y"]), slot), slot ? [slot] : []);
          }
          break;
        case 15:
          step(only(balance(board)));
          break;
        case 16: {
          const known = (session: string) => !session.endsWith("7");
          const expected = history.available(now, known);
          const result = history.restore(now, known);
          assert.equal(!!result, expected);
          if (!result) break;
          checkBoard(result);
          const after = allTabs(result.board);
          const back = after.filter((session) => !open.includes(session));
          assert.ok(back.length && back.every(known));
          if (!recorded.has(result)) {
            assert.deepEqual(after.sort(), open.concat(back).sort());
            merged++;
          }
          now = result;
        }
      }
    }
    assert.ok(exact > 50 && merged > 50, `${exact} exact, ${merged} merged`);
    assert.ok(most > 20, `${most} tabs at most`);
  });
