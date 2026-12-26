import {
  appendTile,
  columns,
  equalize,
  flat,
  insertTile,
  leaves,
  moveTile,
  removeTile,
  renumber,
  successor,
  MAX_PANES,
  type Axis,
  type Drop,
  type Tile,
} from "./tiling";

export type Slot = string | null;
// `slots` holds the chat each pane shows. `groups` holds the tabs, in order, of every pane with two
// or more, found by the shown one. The operations here may leave a group without its pane. Whoever
// applies the board calls `normalize` from tabs.ts.
export type Board = {
  version: 1;
  slots: Slot[];
  splits: Record<string, number[]>;
  tree?: Tile;
  groups?: string[][];
};
export type Placement = { board: Board; active: number };

export function weights(cuts: number[]) {
  return [...cuts, 100].map((right, i) => right - (cuts[i - 1] ?? 0));
}

export function boardTree(board: Board): Tile {
  if (board.tree !== undefined) return board.tree;
  const count = board.slots.length;
  const cuts = count <= 3 ? board.splits[count] : undefined;
  return columns(count, cuts && weights(cuts));
}

export function saveTree(board: Board, tree: Tile): Board {
  const count = board.slots.length;
  if (count > 3 || !flat(tree) || typeof tree === "number") return { ...board, tree };
  const splits = { ...board.splits };
  const sum = tree.parts.reduce((a, [w]) => a + w, 0);
  let prefix = 0;
  splits[count] = tree.parts.slice(0, -1).map(([w]) => ((prefix += w) * 100) / sum);
  return { ...board, splits, tree };
}

/** `splits` keeps only what a person dragged, because closing or adding a pane goes back to it. */
export function selectColumns(board: Board, count: number, keep: number, remembered?: Tile): Board {
  const slots = board.slots.slice();
  const current = boardTree(board);
  const widths =
    typeof current !== "number" && flat(current) ? current.parts.map(([width]) => width) : [];
  while (slots.length < count) slots.push(null);
  while (slots.length > count) {
    let index = slots.lastIndexOf(null);
    if (index < 0) index = slots.length - 1 === keep ? slots.length - 2 : slots.length - 1;
    if (index < keep) keep--;
    slots.splice(index, 1);
    widths.splice(index, 1);
  }

  const next = { ...board, slots, tree: undefined };
  if (count === 1) return next;
  if (remembered) return { ...next, tree: remembered };
  if (!widths.length || (count <= 3 && board.splits[count])) return next;
  let tree = columns(widths.length, widths);
  for (let i = widths.length; i < count; i++) tree = appendTile(tree, i);
  return { ...next, tree };
}

export function balance(board: Board): Board {
  const tree = boardTree(board);
  if (!flat(tree)) return { ...board, tree: equalize(tree) };
  const splits = { ...board.splits };
  delete splits[board.slots.length];
  return { ...board, splits, tree: undefined };
}

export function addColumn(board: Board, slot: Slot = null): Placement {
  const n = board.slots.length;
  const current = boardTree(board);
  const restoreWidths = flat(current) && n < 3 && board.splits[n + 1];
  const useDefault = board.tree === undefined && (n > 3 || !board.splits[n]);
  const tree = restoreWidths || useDefault ? undefined : appendTile(current, n);
  return { board: { ...board, slots: [...board.slots, slot], tree }, active: n };
}

export function insertAt(board: Board, drop: Drop, slot: Slot): Placement | undefined {
  const n = board.slots.length;
  if (n >= MAX_PANES) return;
  const current = boardTree(board);
  if (flat(current) && drop.target === n - 1 && drop.zone === "right")
    return addColumn(board, slot);
  const grown = insertTile(current, n, drop);
  if (grown === current) return;
  const order = leaves(grown);
  const slots = order.map((id) => (id === n ? slot : board.slots[id]));
  return { board: { ...board, slots, tree: renumber(grown) }, active: order.indexOf(n) };
}

export function insertPane(board: Board, pane: number, axis: Axis, slot: Slot): Placement {
  const zone = axis === "x" ? "right" : "down";
  return insertAt(board, { target: pane, zone }, slot) ?? { board, active: pane };
}

export function closePane(board: Board, index: number, active: number): Placement {
  const current = boardTree(board);
  const rest = removeTile(current, index);
  if (rest === null) return { board: { ...board, slots: [null], tree: undefined }, active: 0 };
  const next = active === index ? successor(current, index)! : active;
  const order = leaves(rest);
  const slots = order.map((id) => board.slots[id]);
  const tree =
    flat(current) && (board.tree === undefined || (slots.length <= 3 && board.splits[slots.length]))
      ? undefined
      : renumber(rest);
  return { board: { ...board, slots, tree }, active: order.indexOf(next) };
}

export function movePane(board: Board, from: number, drop: Drop): Placement | undefined {
  const current = boardTree(board);
  const moved = moveTile(current, from, drop);
  if (moved === current) return;
  const order = leaves(moved);
  const slots = order.map((id) => board.slots[id]);
  const next = { ...board, slots, tree: renumber(moved) };
  return { board: next, active: order.indexOf(from) };
}
