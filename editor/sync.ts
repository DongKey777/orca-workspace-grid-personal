import { legacyRows, validSplits } from "./layout";
import { boardTree, weights, type Board, type Slot } from "./board";
import { frameBudget, readWithRetry, retryAfter, SAVE_RESERVE } from "./requests";
import { MAX_TABS, normalize, paneOf, showTab, tabsOf } from "./tabs";
import { MAX_PANES, readTile, type Tile, type Part } from "./tiling";
export type { Board, Slot } from "./board";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = 64 | (bytes[6] & 15);
  bytes[8] = 128 | (bytes[8] & 63);
  return Array.from(
    bytes,
    (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0"),
  ).join("");
}
export function parseBoard(text: string): Board | null {
  if (!text.trim()) return { version: 1, slots: [null, null, null], splits: {} };
  return parseLayout(text, 1);
}

function previousGrid(
  count: number,
  cuts: number[] | undefined,
  preset: boolean,
): Tile | undefined {
  if (count < 4 || count >= legacyRows.length) return;
  const defaults = validSplits(count, undefined);
  if (!preset && (!cuts || defaults.every((v, i) => Math.abs(cuts[i] - v) < 1e-8))) return;
  const values = cuts ?? defaults;
  const heights = weights(values.slice(-1));
  let slot = 0,
    offset = 0;
  const parts = legacyRows[count].map((length, i): Part => {
    const spans = weights(values.slice(offset, offset + length - 1));
    offset += length - 1;
    return [heights[i], { axis: "x", parts: spans.map((w): Part => [w, slot++]) }];
  });
  return { axis: "y", parts };
}

function parseLayout(text: string, version: 1 | 2, preset = false): Board | null {
  if (text.length > 8192) return null;
  try {
    const record = JSON.parse(text);
    if (
      record.version !== version ||
      Object.keys(record).some((k) => !["version", "slots", "splits", "tree"].includes(k))
    )
      return null;
    const slots = record.slots;
    if (
      !Array.isArray(slots) ||
      slots.length < 1 ||
      slots.length > MAX_PANES ||
      slots.some(
        (s) =>
          s !== null && (typeof s !== "string" || (version === 1 ? !uuid.test(s) : !isChatId(s))),
      )
    )
      return null;
    const active = slots.filter(Boolean);
    if (new Set(active).size !== active.length) return null;
    const splits: Board["splits"] = {};
    for (const [key, value] of Object.entries(record.splits ?? {})) {
      if (!/^[2-6]$/.test(key)) return null;
      const count = Number(key);
      const savedColumnWidths = version === 2 && count <= 3;
      splits[key] = validSplits(count, value, savedColumnWidths ? 0 : undefined);
    }
    const tree =
      record.tree === undefined
        ? previousGrid(slots.length, splits[slots.length], preset)
        : readTile(record.tree, slots.length);
    if (record.tree !== undefined && tree === undefined) return null;
    return { version: 1, slots, splits, ...(tree === undefined ? {} : { tree }) };
  } catch {
    return null;
  }
}
export function start() {
  if (!orca.document) throw Error("Workspace Grid needs a custom editor");
  return orca.document.session<string>();
}

type Store = Pick<typeof orca.storage, "get" | "set">;
const sessionId = /^[A-Za-z0-9_-]{8,128}$/;
function isChatId(value: unknown): value is string {
  return typeof value === "string" && sessionId.test(value) && !value.startsWith("term_");
}

// Frames receive contents but no path. Empty launchers share a profile default.
// A pre-0.3 file's stable slot references keep its layout separate from that default.
export function layoutKey(seed: Board) {
  return (
    "grid.layout.v2." +
    (seed.slots.some(Boolean) ? seed.slots.map((ref) => ref ?? "_").join(".") : "default")
  );
}

export function readSnapshot(raw: unknown, preset = false) {
  return typeof raw === "string" ? parseLayout(raw, 2, preset) : null;
}
export function snapshot(board: Board) {
  const tree = board.tree ?? (board.slots.length >= 4 ? boardTree(board) : undefined);
  return JSON.stringify({ version: 2, slots: board.slots, splits: board.splits, tree });
}

// Tabs have their own key, so that Grid versions without tabs still read and write the layout.
export const tabsKey = (key: string) => key + ".tabs";
function tabsValue(groups: Board["groups"]) {
  return JSON.stringify({ version: 1, groups: groups ?? [] });
}
const noTabs = tabsValue(undefined);
export function readTabs(raw: unknown): string[][] | undefined {
  if (typeof raw !== "string" || raw.length > 16_384) return;
  try {
    const { version, groups } = JSON.parse(raw);
    const valid = (group: unknown) => Array.isArray(group) && group.every(isChatId);
    if (version === 1 && Array.isArray(groups) && groups.every(valid)) return groups;
  } catch {
    // A broken value must not block the layout.
  }
}

// Saving and following share one record per store.
type Link = {
  // The window's last local or accepted layout. A save touches only what changed here.
  known: Map<string, string>;
  // Notifications from the store not yet applied in this window.
  unseen: Map<string, symbol>;
  hold: (count: number, keep?: number) => number;
  spend: (count?: number) => void;
  /** This window's own saves. A read that started before one cannot answer for it. */
  writes: number;
};
const links = new WeakMap<object, Link>();
// The first caller for a store settles which frame's budget its messages count against.
function linkOf(store: object, budget: typeof frameBudget) {
  let link = links.get(store);
  // The layout takes at most 26 messages per 10 s of its own, and the ledger in requests.ts keeps
  // it out of the room reads, keys and user actions need.
  if (!link)
    links.set(
      store,
      (link = {
        known: new Map(),
        unseen: new Map(),
        hold: budget.limiter(16, 1000),
        spend: budget.spend,
        writes: 0,
      }),
    );
  return link;
}
function learn({ known, unseen }: Link, key: string, raw: unknown, tabs: unknown) {
  unseen.delete(key);
  unseen.delete(tabsKey(key));
  known.set(key, String(raw));
  if (readTabs(tabs)) known.set(tabsKey(key), String(tabs));
  else known.delete(tabsKey(key));
}

function read(store: Pick<Store, "get">, name: string, link: Link) {
  let attempt = 0;
  return readWithRetry(() => {
    if (attempt++) link.spend();
    return store.get(name);
  });
}

export function followLayout(
  store: Pick<typeof orca.storage, "get" | "onDidChange">,
  key: string,
  ready: () => boolean,
  current: () => Board,
  apply: (next: Board) => boolean,
  budget = frameBudget,
) {
  const link = linkOf(store, budget);
  const names = [key, tabsKey(key)];
  const changed = new Set<string>();
  // Reads before this time do not wait for room.
  let eager = 0;
  let checked = -Infinity;
  let reading = false,
    disposed = false,
    generation = 0;
  async function flush() {
    if (!changed.size || reading || disposed || !ready()) return;
    // A key the store did not report keeps the value this window last saw, so a tab step
    // reads one of the two.
    const wanted = names.filter((name) => changed.has(name) || !link.known.has(name));
    const now = performance.now();
    // Saves go first. A read that is held back happens at one of the next calls to `resume`.
    const peerChange = wanted.some((name) => link.unseen.has(name));
    if (now < eager && (peerChange || budget.canPoll())) link.spend(wanted.length);
    else if (link.hold(wanted.length, SAVE_RESERVE)) return;
    eager = Math.min(eager, now + 1000);
    reading = true;
    const request = generation;
    const written = link.writes;
    const value = (name: string): Promise<unknown> =>
      wanted.includes(name)
        ? read(store, name, link)
        : Promise.resolve(link.known.get(name) ?? null);
    try {
      const [raw, tabs] = await Promise.all([value(key), value(tabsKey(key))]);
      if (disposed || request !== generation || written !== link.writes || !ready()) return;
      for (const name of wanted) changed.delete(name);
      const layout = readSnapshot(raw);
      if (!layout) return;
      const board = current();
      const next = normalize({ ...layout, groups: readTabs(tabs) });
      const same = raw === snapshot(board) && tabsValue(next.groups) === tabsValue(board.groups);
      if (same || apply(next)) {
        learn(link, key, raw, tabs);
        checked = performance.now();
      } else for (const name of wanted) changed.add(name);
    } finally {
      reading = false;
      if (request !== generation || written !== link.writes) resume();
    }
  }
  function resume() {
    void flush().catch(() => {});
  }
  /** An answer already on its way predates this change, so it no longer counts. */
  function hear(...keys: string[]) {
    generation++;
    for (const name of keys) changed.add(name);
    resume();
  }
  /**
   * For when a person comes to this window. A change made here on an old board would undo what
   * another window did, so this read does not wait, and neither do those of the next second: the
   * window they left sends its last save at the same moment.
   */
  function refresh() {
    // A background shortcut can focus and blur the frame on every key.
    if (!changed.size && performance.now() - checked < 1000) return;
    eager = Infinity;
    hear(...(changed.size ? changed : names));
  }
  const subscription = store.onDidChange((change) => {
    if (!names.includes(change.key)) return;
    link.unseen.set(change.key, Symbol());
    hear(change.key);
  });
  return {
    refresh,
    resume,
    dispose() {
      disposed = true;
      subscription.dispose();
    },
  };
}

export async function restore(store: Store, seed: Board, budget = frameBudget): Promise<Board> {
  const key = layoutKey(seed);
  const link = linkOf(store, budget);
  const [raw, tabs] = await Promise.all([
    read(store, key, link),
    read(store, tabsKey(key), link),
  ]);
  if (raw !== null) {
    const parsed = readSnapshot(raw);
    if (!parsed) throw Error("Invalid saved layout");
    learn(link, key, raw, tabs);
    return normalize({ ...parsed, groups: readTabs(tabs) });
  }
  const seen = new Set<string>();
  const slots: Slot[] = [];
  for (const ref of seed.slots) {
    if (ref) link.spend();
    const id = ref && (await read(store, "grid.slot." + ref, link));
    if (isChatId(id) && !seen.has(id)) {
      seen.add(id);
      slots.push(id);
    } else slots.push(null);
  }
  return { ...seed, slots };
}

type Save = { layout: string; tabs: string };
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Start the first write immediately. While one is in flight or held back, only the newest board of
// a layout waits. `flush` sends that one at once, for when the person or the frame goes away.
export function createWriter(store: Store, budget = frameBudget) {
  const link = linkOf(store, budget);
  const { known, hold, unseen } = link;
  const newest = new Map<string, Save>();
  const running = new Map<string, Promise<void>>();
  const waiting = new Map<string, { done: Promise<void>; send: () => void }>();
  function changes(key: string) {
    const { layout, tabs } = newest.get(key)!;
    const list: [key: string, value: string][] = [];
    // Tabs go first, so whoever hears about the new layout finds both.
    if (tabs !== (known.get(tabsKey(key)) ?? noTabs)) list.push([tabsKey(key), tabs]);
    if (layout !== known.get(key)) list.push([key, layout]);
    return list;
  }
  async function latestBoard(key: string) {
    link.spend(2);
    const [raw, tabs] = await Promise.all([
      read(store, key, link),
      read(store, tabsKey(key), link),
    ]);
    const board = readSnapshot(raw);
    return board && normalize({ ...board, groups: readTabs(tabs) });
  }
  // If a peer edit is still waiting to load, keep its version of panes we did not touch.
  async function mergePanes(key: string, save: Save): Promise<Save> {
    const prior = readSnapshot(known.get(key));
    const next = readSnapshot(save.layout);
    if (!prior || !next || prior.slots.length !== next.slots.length) return save;
    if (snapshot({ ...prior, slots: next.slots }) !== save.layout) return save;
    const before = normalize({ ...prior, groups: readTabs(known.get(tabsKey(key))) });
    const local = normalize({ ...next, groups: readTabs(save.tabs) });
    const peer = await latestBoard(key);
    if (!peer || peer.slots.length !== local.slots.length) return save;
    const panes = local.slots.map((id, i) => {
      const sameTabs = JSON.stringify(tabsOf(before, i)) === JSON.stringify(tabsOf(local, i));
      return id === before.slots[i] && sameTabs ? peer : local;
    });
    const slots = panes.map((board, i) => board.slots[i]);
    const groups = panes.map((board, i) => tabsOf(board, i).slice());
    const ids = groups.flat();
    if (ids.length > MAX_TABS || new Set(ids).size !== ids.length) return save;
    return {
      layout: snapshot({ ...peer, slots }),
      tabs: tabsValue(groups.filter((group) => group.length > 1)),
    };
  }
  // A busy window can queue several tab switches before it sees another window's changes.
  async function switchOnLatest(key: string, { layout, tabs }: Save) {
    const before = readSnapshot(known.get(key));
    const next = readSnapshot(layout);
    if (!before || !next) return layout;
    const ids = next.slots.flatMap((id, i) => (id && id !== before.slots[i] ? [id] : []));
    function replay(board: Board) {
      for (const id of ids) {
        const pane = paneOf(board, id);
        if (pane >= 0) board = showTab(board, pane, id);
      }
      return snapshot(board);
    }
    if (!ids.length || replay({ ...before, groups: readTabs(tabs) }) !== layout) {
      const merged = (await mergePanes(key, { layout, tabs })).layout;
      const shown = readSnapshot(merged)!.slots;
      const local = { ...next, groups: readTabs(tabs) };
      // A chat taken off here is back when panes changed places in the other window. Merging them
      // by position would then lose a third chat.
      const moved = before.slots.some((id) => id && paneOf(local, id) < 0 && shown.includes(id));
      return moved ? layout : merged;
    }
    const board = await latestBoard(key);
    if (!board) return;
    const updated = replay(board);
    if (updated !== snapshot(board)) return updated;
  }
  async function put(name: string, value: string, current: () => boolean) {
    for (let attempt = 0; ; attempt++) {
      try {
        await store.set(name, value);
        return true;
      } catch (error) {
        const again = retryAfter(error);
        if (again === undefined || attempt >= 9) throw error;
        await later(again || 1000);
        // A newer board may be saved already, and this value must not replace it.
        if (!current()) return false;
        link.spend();
      }
    }
  }
  function start(key: string) {
    link.writes++;
    const save = newest.get(key)!;
    const list = changes(key);
    const tabs = tabsKey(key);
    const peerChange = unseen.has(key) || unseen.has(tabs);
    const merged =
      peerChange && list.some(([name]) => name === tabs) ? mergePanes(key, save) : undefined;
    const writes = list.map(async ([name, value]) => {
      const other = name === key ? tabs : key;
      const version = unseen.get(name);
      const paired = unseen.get(other);
      // A two-key write also hears its own other half. A lone write has no such echo.
      const current = () =>
        newest.get(key) === save &&
        unseen.get(name) === version &&
        (list.length > 1 || unseen.get(other) === paired);
      let outgoing: string | undefined = value;
      if (merged) outgoing = (await merged)[name === key ? "layout" : "tabs"];
      else if (list.length === 1 && name === key && (version || paired))
        outgoing = await switchOnLatest(key, save);
      if (outgoing === undefined || !current()) return;
      // Matches no value, so the next save repeats a write that failed.
      const previous = known.get(name);
      known.set(name, "");
      if (await put(name, outgoing, current)) {
        // The next change in this window still starts from the local board until the read applies.
        known.set(name, value);
        if (value === outgoing) unseen.delete(name);
      } else if (known.get(name) === "") {
        // A refused save never reached the store. A queued switch still needs its starting board.
        if (previous === undefined) known.delete(name);
        else known.set(name, previous);
      }
    });
    const done = Promise.allSettled(writes).then((results) => {
      for (const result of results) if (result.status === "rejected") throw result.reason;
    });
    running.set(key, done);
    const release = () => {
      if (running.get(key) === done) running.delete(key);
    };
    done.then(release, release);
    return done;
  }
  function write(key: string, board: Board): Promise<void> {
    newest.set(key, { layout: snapshot(board), tabs: tabsValue(board.groups) });
    const queued = waiting.get(key);
    if (queued) return queued.done;
    const before = running.get(key);
    if (!before && !hold(changes(key).length)) return start(key);
    let send = () => {};
    const done = new Promise<void>((resolve) => {
      send = () => {
        waiting.delete(key);
        resolve(start(key));
      };
    });
    const next = { done, send };
    waiting.set(key, next);
    void (async () => {
      await before?.catch(() => {});
      // Until `flush` has sent it.
      while (waiting.get(key) === next) {
        const wait = hold(changes(key).length);
        if (wait) await later(wait);
        else send();
      }
    })();
    return done;
  }
  function flush() {
    for (const [key, { send }] of waiting) {
      link.spend(changes(key).length);
      send();
    }
    return Promise.allSettled(running.values());
  }
  return Object.assign(write, { flush });
}
