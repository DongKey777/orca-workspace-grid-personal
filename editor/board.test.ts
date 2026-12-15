import { assert, test } from "orca/testing";
import { addColumn, balance, boardTree, closePane, movePane, saveTree, type Board } from "./board";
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
