import { legacyRows, validSplits } from "./layout";
import { boardTree, weights, type Board, type Slot } from "./board";
import { normalize } from "./tabs";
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
export function resize(slots: Slot[], count: number, keep: number): Slot[] {
  const next = slots.slice();
  while (next.length < count) next.push(null);
  while (next.length > count) {
    let index = next.lastIndexOf(null);
    if (index < 0) index = next.length - 1 === keep ? next.length - 2 : next.length - 1;
    if (index < keep) keep--;
    next.splice(index, 1);
  }
  return next;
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
  // What this window last took over from the store or wrote to it, by key. A save then touches only
  // what changed here, and leaves alone the tabs another window added meanwhile.
  known: Map<string, string>;
  hold: (count: number, keep?: number) => number;
};
const links = new WeakMap<object, Link>();
function linkOf(store: object) {
  let link = links.get(store);
  if (!link) links.set(store, (link = { known: new Map(), hold: limiter() }));
  return link;
}
function learn({ known }: Link, key: string, raw: unknown, tabs: unknown) {
  known.set(key, String(raw));
  if (readTabs(tabs)) known.set(tabsKey(key), String(tabs));
  else known.delete(tabsKey(key));
}

// requests.ts leaves 28 of Orca's 120 frame messages per 10 s for storage and interaction. The
// layout takes at most 26 of them: sixteen at once, then one per second.
function limiter() {
  const burst = 16;
  const interval = 1000;
  let spent = 0;
  // Returns 0 when `count` messages may go out now and leave `keep`, else how long to wait.
  return (count: number, keep = 0) => {
    const now = performance.now();
    const next = Math.max(spent, now) + count * interval;
    const wait = Math.max(0, next + (keep - burst) * interval - now);
    if (!wait) spent = next;
    return wait;
  };
}

export function followLayout(
  store: Pick<typeof orca.storage, "get" | "onDidChange">,
  key: string,
  ready: () => boolean,
  current: () => Board,
  apply: (next: Board) => boolean,
) {
  const link = linkOf(store);
  let pending = false,
    reading = false,
    disposed = false,
    generation = 0;
  async function flush() {
    // Saves go first. A read that is held back happens at one of the next calls to `resume`.
    if (!pending || reading || disposed || !ready() || link.hold(2, 6)) return;
    reading = true;
    const request = generation;
    try {
      const [raw, tabs] = await Promise.all([store.get(key), store.get(tabsKey(key))]);
      if (disposed || request !== generation || !ready()) return;
      pending = false;
      const layout = readSnapshot(raw);
      if (!layout) return;
      const board = current();
      const next = normalize({ ...layout, groups: readTabs(tabs) });
      const same = raw === snapshot(board) && tabsValue(next.groups) === tabsValue(board.groups);
      if (same || apply(next)) learn(link, key, raw, tabs);
      else pending = true;
    } finally {
      reading = false;
      if (request !== generation) resume();
    }
  }
  function resume() {
    void flush().catch(() => {});
  }
  function refresh() {
    generation++;
    pending = true;
    resume();
  }
  const subscription = store.onDidChange((change) => {
    if (change.key === key || change.key === tabsKey(key)) refresh();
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

export async function restore(store: Store, seed: Board): Promise<Board> {
  const key = layoutKey(seed);
  const [raw, tabs] = await Promise.all([store.get(key), store.get(tabsKey(key))]);
  if (raw !== null) {
    const parsed = readSnapshot(raw);
    if (!parsed) throw Error("Invalid saved layout");
    learn(linkOf(store), key, raw, tabs);
    return normalize({ ...parsed, groups: readTabs(tabs) });
  }
  const seen = new Set<string>();
  const slots: Slot[] = [];
  for (const ref of seed.slots) {
    const id = ref && (await store.get("grid.slot." + ref));
    if (isChatId(id) && !seen.has(id)) {
      seen.add(id);
      slots.push(id);
    } else slots.push(null);
  }
  return { ...seed, slots };
}

type Save = { layout: string; tabs: string };

// Start the first write immediately. While one is in flight or held back, only the newest board of
// a layout waits. `flush` sends that one at once, for when the frame goes away.
export function createWriter(store: Store) {
  const { known, hold } = linkOf(store);
  const running = new Map<string, Promise<void>>();
  const waiting = new Map<string, { save: Save; done: Promise<void> }>();
  function changes(key: string, { layout, tabs }: Save) {
    const list: [key: string, value: string][] = [];
    // Tabs go first, so whoever hears about the new layout finds both.
    if (tabs !== (known.get(tabsKey(key)) ?? noTabs)) list.push([tabsKey(key), tabs]);
    if (layout !== known.get(key)) list.push([key, layout]);
    return list;
  }
  function start(key: string, save: Save) {
    const writes = changes(key, save).map(async ([name, value]) => {
      // Matches no value, so the next save repeats a write that failed.
      known.set(name, "");
      await store.set(name, value);
      known.set(name, value);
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
    const save = { layout: snapshot(board), tabs: tabsValue(board.groups) };
    const queued = waiting.get(key);
    if (queued) {
      queued.save = save;
      return queued.done;
    }
    const before = running.get(key);
    if (!before && !hold(changes(key, save).length)) return start(key, save);
    const next = { save, done: Promise.resolve() };
    waiting.set(key, next);
    next.done = (async () => {
      await before?.catch(() => {});
      let wait: number;
      while ((wait = hold(changes(key, next.save).length)))
        await new Promise((resolve) => setTimeout(resolve, wait));
      waiting.delete(key);
      await start(key, next.save);
    })();
    return next.done;
  }
  function flush() {
    for (const [key, { save }] of waiting) start(key, save).catch(() => {});
  }
  return Object.assign(write, { flush });
}
