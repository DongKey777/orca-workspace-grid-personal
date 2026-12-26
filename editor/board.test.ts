import { assert, test } from "orca/testing";
import {
  addColumn,
  balance,
  boardTree,
  closePane,
  insertAt,
  insertPane,
  movePane,
  saveTree,
  selectColumns,
  type Board,
} from "./board";
import { geometry } from "./layout";
import { readSnapshot, snapshot } from "./sync";
import { columns, flat, leaves } from "./tiling";

const initial = (count: number): Board => ({
  version: 1,
  slots: Array.from({ length: count }, (_, i) => "demo-pane-" + i),
  splits: {},
});
const boxes = (board: Board) => geometry(boardTree(board), 1800, 900).boxes;
const old = (n: number, cuts?: number[]) =>
  JSON.stringify({ ...initial(n), version: 2, splits: cuts ? { [n]: cuts } : {} });
const restored = (board: Board) => readSnapshot(snapshot(board))!;

test("the default is a single strip even if the old grid remembered another pane count", () => {
  for (let count = 1; count <= 8; count++) {
    const board = readSnapshot(old(count))!;
    assert.deepEqual(boardTree(board), columns(count));
    assert.deepEqual(boxes(restored(board)), boxes(board));
  }
  const original = readSnapshot(
    JSON.stringify({
      ...initial(3),
      version: 2,
      splits: { 2: [45], 3: [30, 68], 4: [35, 45, 44] },
    }),
  )!;
  const next = addColumn(original);
  assert.equal(next.active, 3);
  assert.equal(flat(boardTree(next.board)), true);
  assert.equal(flat(boardTree(restored(next.board))), true);
  assert.deepEqual(boxes(closePane(next.board, 3, 3).board), boxes(original));
});

test("adding and then closing a new last column preserves earlier divider positions", () => {
  for (const n of [3, 4, 5, 6, 7]) {
    const before = saveTree(initial(n), columns(n, [2, 3, 4, 5, 6, 7, 8].slice(0, n)));
    const extra = restored(addColumn(before).board);
    const after = closePane(extra, n, n).board;
    for (const [i, rect] of boxes(before).entries()) {
      const other = boxes(after)[i];
      assert.ok(Math.abs(other.x - rect.x) < 1e-6 && Math.abs(other.width - rect.width) < 1e-6);
    }
  }
});

test("shrink removes blanks first and retains focused pane", () => {
  const row = { ...initial(4), slots: ["a", "b", null, "c"] };
  assert.deepEqual(selectColumns(row, 2, 3).slots, ["a", "c"]);
  assert.deepEqual(selectColumns({ ...row, slots: ["a"] }, 3, 0).slots, ["a", null, null]);
});

test("selecting a new column count keeps the widths of surviving panes", () => {
  const row = saveTree(initial(5), columns(5, [17, 16, 18, 24, 25]));
  const larger = restored(selectColumns(row, 6, 0));
  assert.deepEqual(boardTree(larger), columns(6, [17, 16, 18, 24, 25, 20]));
  assert.deepEqual(boxes(closePane(larger, 5, 5).board), boxes(row));

  row.slots[1] = row.slots[3] = null;
  const smaller = restored(selectColumns(row, 2, 4));
  assert.deepEqual(smaller.slots, [row.slots[0], row.slots[4]]);
  assert.deepEqual(boardTree(smaller), columns(2, [17, 25]));
  assert.deepEqual(boardTree(selectColumns(row, 4, 4)), columns(4, [17, 16, 18, 25]));
});

test("selecting a known count restores its widths without reopening removed chats", () => {
  const small = initial(1);
  const five = columns(5, [17, 16, 18, 24, 25]);
  const enlarged = restored(selectColumns(small, 5, 0, five));
  assert.deepEqual(enlarged.slots, [small.slots[0], null, null, null, null]);
  assert.deepEqual(boardTree(enlarged), five);
  const deck = movePane(initial(5), 4, { target: 2, zone: "down" })!.board;
  assert.deepEqual(boardTree(selectColumns(deck, 5, 0, five)), five);
  assert.deepEqual(boardTree(selectColumns(deck, 5, 0)), columns(5));
  const legacy = { ...initial(4), splits: { 3: [25, 65] } };
  assert.deepEqual(
    boardTree(selectColumns(legacy, 3, 0)),
    columns(3, [25, 40, 35]),
  );
});

test("choosing two or three panes leaves the widths of later closes and splits alone", () => {
  const four = selectColumns(selectColumns(initial(4), 3, 0), 4, 0);
  const wide = restored(saveTree(four, columns(4, [13, 37, 13, 37])));
  assert.deepEqual(boardTree(closePane(wide, 3, 3).board), columns(3, [13, 37, 50]));
  const two = selectColumns(selectColumns(initial(4), 3, 0), 2, 0);
  const narrow = restored(saveTree(two, columns(2, [32, 68])));
  const plain = saveTree(initial(2), columns(2, [32, 68]));
  assert.deepEqual(boxes(addColumn(narrow).board), boxes(addColumn(plain).board));
});

test("three panes come back with the row last used, not with an older drag", () => {
  const dragged = saveTree(initial(3), columns(3, [50, 25, 25]));
  const two = saveTree(closePane(dragged, 2, 2).board, columns(2, [18, 82]));
  const last = insertPane(two, 0, "x", null).board;
  const back = selectColumns(selectColumns(last, 2, 0), 3, 0, boardTree(last));
  assert.deepEqual(boxes(restored(back)), boxes(last));
});

test("a narrow column keeps its width after reopening, adding and closing another pane", () => {
  for (const count of [2, 3]) {
    const board = initial(count);
    const start = geometry(boardTree(board), 1440, 900);
    const narrow = saveTree(board, start.dividers[0].resize(190));
    const extended = restored(addColumn(restored(narrow)).board);
    const closed = closePane(extended, count, count).board;
    const after = geometry(boardTree(closed), 1440, 900).boxes;
    assert.ok(
      Math.abs(after[0].width - 190) < 1e-6,
      "restored first column width: " + after[0].width,
    );
  }
});

test("a divider can pass a minimum pane after restoring either layout format", () => {
  for (const count of [3, 5, 8]) {
    const base = initial(count);
    const widths = Array(count).fill(190);
    widths[count - 1] = 1800 - (count - 1) * 190;
    const start = restored(saveTree(base, columns(count, widths)));
    const handle = geometry(boardTree(start), 1800, 900).dividers[0];
    const moved = saveTree(start, handle.resize(310));
    widths[0] += 120;
    widths[count - 1] -= 120;
    const reopened = restored(moved);
    assert.deepEqual(reopened.slots, base.slots);
    assert.deepEqual(boxes(reopened).map((box) => Math.round(box.width)), widths);
    if (count === 3) {
      const legacy = readSnapshot(old(count, moved.splits[count]))!;
      assert.deepEqual(boxes(legacy).map((box) => Math.round(box.width)), widths);
    }
  }
});

test("custom legacy rows and saved presets retain widths and heights exactly", () => {
  const original = readSnapshot(old(4, [35, 55, 40]))!;
  assert.deepEqual(boxes(original), [
    { x: 0, y: 0, width: 630, height: 360 },
    { x: 630, y: 0, width: 1170, height: 360 },
    { x: 0, y: 360, width: 990, height: 540 },
    { x: 990, y: 360, width: 810, height: 540 },
  ]);
  assert.deepEqual(restored(original), original);
  for (const count of [4, 5, 6]) {
    const preset = readSnapshot(old(count), true)!;
    assert.equal(flat(boardTree(preset)), false);
    assert.equal(flat(boardTree(readSnapshot(snapshot(initial(count)), true)!)), true);
  }
});

test("seven and eight pane presets without a tree use columns and reject legacy cuts", () => {
  for (const count of [7, 8]) {
    const preset = readSnapshot(old(count), true);
    assert(preset);
    assert.deepEqual(boardTree(preset), columns(count));
    assert.deepEqual(readSnapshot(snapshot(preset), true), { ...preset, tree: columns(count) });
    assert.equal(readSnapshot(old(count, [50]), true), null);
  }
  assert.equal(readSnapshot(old(9)), null);
});

test("moves keep the selected conversation, blank panes and stable slot numbering", () => {
  const board = initial(5);
  board.slots[2] = board.slots[4] = null;
  const moved = movePane(board, 3, { target: 0, zone: "down" })!;
  assert.deepEqual(moved.board.slots, ["demo-pane-0", "demo-pane-3", "demo-pane-1", null, null]);
  assert.equal(moved.active, 1);
  assert.deepEqual(leaves(boardTree(moved.board)), [0, 1, 2, 3, 4]);
  assert.equal(boxes(moved.board)[1].y, 450);
  assert.equal(boxes(moved.board)[0].x, boxes(moved.board)[1].x);
  assert.deepEqual(restored(moved.board), moved.board);
  const more = addColumn(moved.board);
  assert.equal(boxes(more.board)[5].height, 900);
  assert.equal(boxes(more.board)[1].y, 450);
  const closed = closePane(more.board, 1, 1);
  assert.equal(closed.active, 0);
  assert.equal(boxes(closed.board)[0].height, 900);
  assert.equal(closed.board.slots[0], "demo-pane-0");
  assert.deepEqual(closePane(initial(1), 0, 0).board.slots, [null]);
});

test("balance and saving a divider keep the two-dimensional topology", () => {
  const deck = movePane(initial(3), 2, { target: 1, zone: "down" })!.board;
  const split = geometry(boardTree(deck), 1800, 900).dividers.find((d) => d.axis === "y")!;
  const adjusted = saveTree(deck, split.resize(580));
  assert.equal(boxes(adjusted)[1].height, 580);
  assert.equal(boxes(adjusted)[0].height, 900);
  assert.deepEqual(boxes(restored(adjusted)), boxes(adjusted));
  assert.deepEqual(boxes(balance(adjusted)), boxes(deck));
  assert.deepEqual(movePane(adjusted, 2, { target: 1, zone: "down" }), undefined);
});

test("reject snapshots that alias panes or smuggle foreign state into a split", () => {
  for (const tree of [
    null,
    1,
    {
      axis: "x",
      parts: [
        [1, 0],
        [1, 0],
      ],
    },
    {
      axis: "x",
      parts: [
        [1, 1],
        [1, 0],
      ],
    },
    {
      axis: "y",
      parts: [
        [1, 0],
        [0, 1],
      ],
    },
    {
      axis: "x",
      parts: [
        [1, 0],
        [1, 1],
      ],
      agent: "private",
    },
  ]) {
    assert.equal(readSnapshot(JSON.stringify({ ...initial(2), version: 2, tree })), null);
  }
});

test("a pane inserted after the last column is today's added column, restored widths included", () => {
  for (let count = 1; count < 8; count++) {
    const plain = initial(count);
    const resized = saveTree(plain, columns(count, [2, 3, 4, 5, 6, 7, 8].slice(0, count)));
    const reopened = { ...plain, splits: { 2: [57], 3: [26, 62] } };
    for (const board of [plain, resized, reopened]) {
      const added = addColumn(board);
      assert.deepEqual(insertPane(board, count - 1, "x", null), added);
      const filled = insertPane(board, count - 1, "x", "demo-new");
      assert.deepEqual(boxes(filled.board), boxes(added.board));
      assert.deepEqual(filled.board.slots, [...board.slots, "demo-new"]);
    }
  }
});

test("a pane inserted elsewhere keeps equal columns equal and halves the pane otherwise", () => {
  const equal = insertPane(initial(4), 1, "x", null);
  assert.deepEqual(equal.board.slots, [
    "demo-pane-0",
    "demo-pane-1",
    null,
    "demo-pane-2",
    "demo-pane-3",
  ]);
  assert.equal(equal.active, 2);
  assert.ok(boxes(equal.board).every((box) => Math.abs(box.width - 360) < 1e-6));

  const uneven = saveTree(initial(3), columns(3, [5, 3, 2]));
  const halved = insertPane(uneven, 0, "x", "demo-new");
  assert.deepEqual(
    boxes(halved.board).map((box) => Math.round(box.width)),
    [450, 450, 540, 360],
  );
  assert.equal(halved.active, 1);
  assert.deepEqual(boxes(closePane(halved.board, 1, 1).board), boxes(uneven));

  const below = insertPane(uneven, 2, "y", "demo-new");
  assert.equal(below.active, 3);
  assert.deepEqual(boxes(below.board).slice(0, 2), boxes(uneven).slice(0, 2));
  assert.deepEqual(boxes(below.board)[3], { x: 1440, y: 450, width: 360, height: 450 });
  const third = insertPane(below.board, 2, "y", null);
  assert.deepEqual(
    boxes(third.board)
      .slice(2)
      .map((box) => box.height),
    [300, 300, 300],
  );
  assert.deepEqual(third.board.slots.slice(2), ["demo-pane-2", null, "demo-new"]);
  assert.deepEqual(restored(third.board), third.board);
});

test("a full Grid takes no more panes and a pane needs a side to go to", () => {
  const board = initial(8);
  assert.deepEqual(insertPane(board, 7, "x", null), { board, active: 7 });
  assert.equal(insertAt(board, { target: 0, zone: "left" }, null), undefined);
  assert.equal(insertAt(initial(2), { target: 0, zone: "center" }, null), undefined);
  const row = insertAt(initial(2), { target: 1, zone: "up", outer: true }, "demo-new")!;
  assert.deepEqual(row.board.slots, ["demo-new", "demo-pane-0", "demo-pane-1"]);
  assert.equal(boxes(row.board)[0].width, 1800);
});

test("pane operations keep the tab groups for the next reconcile", () => {
  const board = { ...initial(3), groups: [["demo-pane-1", "demo-tab"]] };
  for (const { board: next } of [
    addColumn(board),
    closePane(board, 0, 1),
    insertPane(board, 0, "y", null),
    movePane(board, 0, { target: 2, zone: "down" })!,
    { board: balance(saveTree(board, columns(3, [1, 2, 3]))) },
  ])
    assert.deepEqual(next.groups, board.groups);
});
