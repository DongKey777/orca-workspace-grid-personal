import {
  boardTree,
  closePane,
  insertAt,
  insertPane,
  movePane,
  type Board,
  type Placement,
  type Slot,
} from "./board";
import { MAX_PANES, type Drop } from "./tiling";

export const MAX_TABS = 64;

export function reconcile(slots: readonly Slot[], groups: Board["groups"]) {
  const shown = new Set(slots.filter((id) => id !== null));
  const seen = new Set<string>();
  let room = MAX_TABS - shown.size;
  const kept: string[][] = [];
  for (const group of groups ?? []) {
    const ids = [...new Set(group)].filter((id) => !seen.has(id));
    const front = ids.find((id) => shown.has(id));
    if (front === undefined) continue;
    const tabs = ids.filter((id) => id === front || (!shown.has(id) && room-- > 0));
    if (tabs.length < 2) continue;
    for (const id of tabs) seen.add(id);
    kept.push(tabs);
  }
  return kept.length ? kept : undefined;
}

export function normalize({ groups, ...board }: Board): Board {
  const kept = reconcile(board.slots, groups);
  return kept ? { ...board, groups: kept } : board;
}

export function tabsOf({ slots, groups }: Board, pane: number): readonly string[] {
  const shown = slots[pane];
  if (!shown) return [];
  return groups?.find((group) => group.includes(shown)) ?? [shown];
}

export function allTabs(board: Board): string[] {
  return board.slots.flatMap((_, pane) => tabsOf(board, pane));
}

export function paneOf(board: Board, id: string): number {
  return board.slots.findIndex((_, pane) => tabsOf(board, pane).includes(id));
}

/** Where every open chat is, in the words the session list and the picker use. */
export function placeNames(board: Board, active: number): Map<string, string> {
  const names = new Map<string, string>();
  board.slots.forEach((shown, pane) => {
    for (const id of tabsOf(board, pane)) {
      const place = pane + 1 + "번 칸";
      names.set(id, id !== shown ? place + " 탭" : pane === active ? "현재" : place);
    }
  });
  return names;
}

function withTabs(board: Board, pane: number, tabs: string[], shown: Slot): Board {
  const old = board.slots[pane];
  const slots = board.slots.slice();
  slots[pane] = shown;
  const groups = board.groups?.slice() ?? [];
  const index = groups.findIndex((group) => old !== null && group.includes(old));
  if (index < 0) groups.push(tabs);
  else groups[index] = tabs;
  return normalize({ ...board, slots, groups });
}

// Undefined when the id is open already or the Grid is full.
export function addTab(board: Board, pane: number, id: string, at?: number): Board | undefined {
  const open = allTabs(board);
  if (open.includes(id) || open.length >= MAX_TABS) return;
  const tabs = tabsOf(board, pane).slice();
  tabs.splice(at ?? tabs.indexOf(board.slots[pane]!) + 1, 0, id);
  return withTabs(board, pane, tabs, id);
}

export function showTab(board: Board, pane: number, id: string): Board {
  const tabs = tabsOf(board, pane);
  return tabs.includes(id) ? withTabs(board, pane, tabs.slice(), id) : board;
}

// Undefined when the id is open already. An empty pane also needs room, as in `addTab`.
export function replaceTab(board: Board, pane: number, id: string): Board | undefined {
  const old = board.slots[pane];
  if (old === null) return addTab(board, pane, id);
  if (paneOf(board, id) >= 0) return;
  const tabs = tabsOf(board, pane).map((tab) => (tab === old ? id : tab));
  return withTabs(board, pane, tabs, id);
}

// `next` takes over when the removed tab was shown, else its left neighbour, else its right one.
// Taking the last tab leaves an empty pane. Use `closePane` to take the pane with it.
export function removeTab(board: Board, pane: number, id: string, next?: string): Board {
  const tabs = tabsOf(board, pane);
  const index = tabs.indexOf(id);
  if (index < 0) return board;
  const rest = tabs.filter((tab) => tab !== id);
  let shown: Slot = board.slots[pane];
  if (shown === id)
    shown = next && rest.includes(next) ? next : (rest[Math.max(0, index - 1)] ?? null);
  return withTabs(board, pane, rest, shown);
}

// `at` counts the gaps between all tabs of the pane before the move, folded ones included, so both
// gaps next to a tab leave it in place.
// `next` is what the pane it leaves shows, as in `removeTab`.
export function moveTab(
  board: Board,
  id: string,
  pane: number,
  at: number,
  next?: string,
): Placement {
  const from = paneOf(board, id);
  if (from < 0) return { board, active: pane };
  const source = tabsOf(board, from);
  if (from === pane) {
    const tabs = source.filter((tab) => tab !== id);
    tabs.splice(at - Number(at > source.indexOf(id)), 0, id);
    return { board: withTabs(board, pane, tabs, board.slots[pane]), active: pane };
  }
  const moved = addTab(removeTab(board, from, id, next), pane, id, at)!;
  return source.length > 1 ? { board: moved, active: pane } : closePane(moved, from, pane);
}

export function joinPane(
  board: Board,
  from: number,
  pane: number,
  at: number,
): Placement | undefined {
  const moving = tabsOf(board, from);
  if (from === pane || !moving.length) return;
  const tabs = tabsOf(board, pane).slice();
  tabs.splice(at, 0, ...moving);
  const joined = withTabs(withTabs(board, from, [], null), pane, tabs, board.slots[from]);
  return closePane(joined, from, pane);
}

export function swapTabs(board: Board, id: string, pane: number, next?: string): Placement {
  const from = paneOf(board, id);
  if (from < 0 || from === pane) return { board, active: pane };
  const other = board.slots[pane];
  if (other === null)
    return { board: addTab(removeTab(board, from, id, next), pane, id)!, active: pane };
  const trade = (tab: string) => (tab === id ? other : tab === other ? id : tab);
  const slots = board.slots.map((slot) => slot && trade(slot));
  const groups = board.groups?.map((group) => group.map(trade));
  return { board: normalize({ ...board, slots, groups }), active: pane };
}

export function splitOut(
  board: Board,
  id: string,
  drop: Drop,
  next?: string,
): Placement | undefined {
  const from = paneOf(board, id);
  if (from < 0) return;
  if (tabsOf(board, from).length === 1) return movePane(board, from, drop);
  return insertAt(removeTab(board, from, id, next), drop, id);
}

/** A place to drop a tab or a pane on. `at` counts the gaps of the strip as in `moveTab`. */
export type TabDrop = Drop | { target: number; zone: "strip"; at: number };

/**
 * What dropping the tab `id`, or without it the whole pane `from`, leads to. `next` is what the pane
 * the tab leaves shows, as in `removeTab`. Undefined when nothing would change.
 */
export function applyDrop(
  { board, from, id, next }: { board: Board; from: number; id?: string; next?: string },
  drop: TabDrop,
): Placement | undefined {
  let placed: Placement | undefined;
  if (drop.zone === "strip")
    placed = id
      ? moveTab(board, id, drop.target, drop.at, next)
      : joinPane(board, from, drop.target, drop.at);
  else if (!id) placed = movePane(board, from, drop);
  else if (drop.zone === "center") placed = swapTabs(board, id, drop.target, next);
  else placed = splitOut(board, id, drop, next);
  if (placed && layoutOf(normalize(placed.board)) !== layoutOf(board)) return placed;
}

type Removal = { before: Placement; after?: string; removed: string[] };
type Known = (id: string) => boolean;
const layoutOf = (board: Board) =>
  JSON.stringify([board.slots, boardTree(board), board.groups ?? []]);

function putBack(
  { board, active }: Placement,
  { before, after, removed }: Removal,
  known: Known,
): Placement | undefined {
  const open = (id: string) => paneOf(board, id) >= 0;
  const missing = removed.filter((id) => known(id) && !open(id));
  if (missing.length === removed.length && layoutOf(board) === after) return before;
  const placed = missing.slice(0, MAX_TABS - allTabs(board).length);
  for (const id of placed) {
    const tabs = tabsOf(before.board, paneOf(before.board, id));
    const index = tabs.indexOf(id);
    const left = tabs.slice(0, index).reverse().find(open);
    const neighbour = left ?? tabs.slice(index + 1).find(open);
    if (!neighbour && board.slots[active] !== null && board.slots.length < MAX_PANES) {
      ({ board, active } = insertPane(board, active, "x", id));
      continue;
    }
    const pane = neighbour ? paneOf(board, neighbour) : active;
    const shown = board.slots[pane];
    const at = neighbour
      ? tabsOf(board, pane).indexOf(neighbour) + Number(neighbour === left)
      : undefined;
    board = addTab(board, pane, id, at)!;
    // A tab that was in the background comes back there.
    if (shown && !before.board.slots.includes(id)) board = showTab(board, pane, shown);
  }
  if (!placed.length) return;
  const current = before.board.slots[before.active];
  const focus = current && placed.includes(current) ? current : placed[placed.length - 1];
  return { board, active: paneOf(board, focus) };
}

// Apply what `restore` returns without recording it. If it cannot be applied, `record(result,
// current)` puts it back.
export function createHistory(limit = 32) {
  const removals: Removal[] = [];
  return {
    record(before: Placement, next: Board) {
      const board = normalize(next);
      const left = new Set(allTabs(board));
      const removed = allTabs(before.board).filter((id) => !left.has(id));
      if (!removed.length) return;
      removals.unshift({ before, after: layoutOf(board), removed });
      removals.length = Math.min(removals.length, limit);
    },
    restore(current: Placement, known: Known): Placement | undefined {
      for (const [index, removal] of removals.entries()) {
        const next = putBack(current, removal, known);
        if (!next) continue;
        const open = new Set(allTabs(next.board));
        const left = removal.removed.filter((id) => known(id) && !open.has(id));
        if (left.length) removals[index] = { before: removal.before, removed: left };
        else removals.splice(index, 1);
        return next;
      }
    },
    available: (current: Placement, known: Known) =>
      removals.some((removal) => !!putBack(current, removal, known)),
  };
}
