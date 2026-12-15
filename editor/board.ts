import {
  appendTile,
  columns,
  equalize,
  flat,
  leaves,
  moveTile,
  removeTile,
  renumber,
  successor,
  type Drop,
  type Tile,
} from "./tiling";

export type Slot = string | null;
export type Board = { version: 1; slots: Slot[]; splits: Record<string, number[]>; tree?: Tile };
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

export function balance(board: Board): Board {
  const tree = boardTree(board);
  if (!flat(tree)) return { ...board, tree: equalize(tree) };
  const splits = { ...board.splits };
  delete splits[board.slots.length];
  return { ...board, splits, tree: undefined };
}

export function addColumn(board: Board): Placement {
  const n = board.slots.length;
  const current = boardTree(board);
  const restoreWidths = flat(current) && n < 3 && board.splits[n + 1];
  const useDefault = board.tree === undefined && (n > 3 || !board.splits[n]);
  const tree = restoreWidths || useDefault ? undefined : appendTile(current, n);
  return { board: { ...board, slots: [...board.slots, null], tree }, active: n };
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
