import { assert, test } from "orca/testing";
import { balance, boardTree, movePane, saveTree, selectColumns, type Board } from "./board";
import { columnWidths } from "./column-widths";
import { fakeClock } from "./test-grid";
import { columns } from "./tiling";

const original: Board = {
  version: 1,
  slots: Array(5).fill(null),
  splits: {},
  tree: columns(5, [17, 16, 18, 24, 25]),
};
const single = selectColumns(original, 1, 0);

function storage() {
  const saved = new Map<string, unknown>();
  return {
    saved,
    get: async (key: string) => saved.get(key),
    set: async (key: string, widths: number[]) => {
      saved.set(key, widths);
    },
  };
}

test("column counts remember only their numbers across reopen, including a row of blank panes", async () => {
  const store = storage();
  const widths = columnWidths(store);
  await widths.remember("a", original, single);
  const reopened = columnWidths(store);
  const choose = async (key: string) =>
    selectColumns(single, 5, 0, await reopened.read(key, 5));
  assert.deepEqual(Array.from(store.saved.values()), [[17, 16, 18, 24, 25]]);
  assert.deepEqual(await choose("a"), original);
  assert.deepEqual(boardTree(await choose("b")), columns(5));

  const resized = saveTree(original, columns(5, [1, 2, 3, 4, 5]));
  const stacked = movePane(resized, 4, { target: 2, zone: "down" })!.board;
  await widths.remember("a", resized, stacked);
  await widths.remember("a", stacked, single);
  assert.deepEqual(await choose("a"), resized);
  await widths.remember("a", balance(resized), single);
  assert.deepEqual(boardTree(await choose("a")), columns(5));
});

test("a tab switch does not store widths and a corrupt remembered row cannot alter the layout", async () => {
  const store = storage();
  const widths = columnWidths(store);
  await widths.remember("a", original, { ...original, slots: [...original.slots.slice(1), "chat-123"] });
  assert.equal(store.saved.size, 0);
  await widths.remember("a", original, single);
  const [key] = store.saved.keys();
  for (const raw of [[1, 2], [1, 1, 1, 1, -1], [1, 2, 3, 4, "5"], null]) {
    store.saved.set(key, raw);
    assert.equal(await widths.read("a", 5), undefined);
  }
});

test("a later reset takes effect while an older width save is in progress", async () => {
  const store = storage();
  const save = store.set;
  let resume = () => {};
  const wait = new Promise<void>((resolve) => { resume = resolve; });
  store.set = async (key, values) => {
    await wait;
    await save(key, values);
  };
  const widths = columnWidths(store);
  const writing = widths.remember("a", original, single);
  assert.deepEqual(await widths.read("a", 5), original.tree);
  await widths.remember("a", balance(original), single);
  assert.deepEqual(await widths.read("a", 5), columns(5));
  const onReload = widths.flush().then(() => columnWidths(store).read("a", 5));
  await Promise.resolve();
  resume();
  await writing;
  assert.deepEqual(await onReload, columns(5));
  assert.deepEqual(await columnWidths(store).read("a", 5), columns(5));
});

test("a busy Orca does not hold up the choice of a pane count", async () => {
  const clock = fakeClock();
  try {
    const store = storage();
    store.get = async () => { throw { code: "rate_limited", retryAfterMs: 6000 }; };
    const reading = columnWidths(store).read("a", 5).then(() => "read", () => "gave up");
    await clock.advance(1000);
    assert.equal(await Promise.race([reading, "waiting"]), "gave up");
  } finally {
    clock.restore();
  }
});

test("a failed write keeps the new widths in this window until the next successful save", async () => {
  const store = storage();
  const widths = columnWidths(store);
  await widths.remember("a", balance(original), single);
  const save = store.set;
  store.set = async () => { throw Error("unavailable"); };
  await assert.rejects(widths.remember("a", original, single), /unavailable/);
  assert.deepEqual(await widths.read("a", 5), original.tree);
  store.set = save;
  await widths.remember("a", original, single);
  assert.deepEqual(await columnWidths(store).read("a", 5), original.tree);
});
