import { assert, test } from "orca/testing";
import { tabsInView } from "./tab-strip";

// The room that `size` tabs need beside a `+N` button of 26 px.
const roomFor = (size: number) => 84 + 28 + (size - 1) * 62;

test("tabs next to the shown one keep their place in the header the longest", () => {
  // Six tabs, the third one is shown.
  const view = (room: number) => tabsInView(6, 2, room, 26);
  assert.deepEqual(view(84 + 5 * 62), [0, 6]);
  assert.deepEqual(view(84 + 5 * 62 - 1), [0, 5]);
  assert.deepEqual(view(roomFor(4)), [1, 5]);
  assert.deepEqual(view(roomFor(3)), [1, 4]);
  assert.deepEqual(view(roomFor(2)), [2, 4]);
  assert.deepEqual(view(roomFor(2) - 1), [2, 3]);
  assert.deepEqual(view(20), [2, 3]);
});

test("tabs at either end fill the room from the other side", () => {
  assert.deepEqual(tabsInView(5, 4, roomFor(3), 26), [2, 5]);
  assert.deepEqual(tabsInView(5, 0, roomFor(3), 26), [0, 3]);
  assert.deepEqual(tabsInView(1, 0, 10, 0), [0, 1]);
});

test("the run stays where it was while the shown tab is in it", () => {
  const view = (shown: number, before: number, count = 8) =>
    tabsInView(count, shown, roomFor(3), 26, before);
  for (const shown of [2, 3, 4]) assert.deepEqual(view(shown, 2), [2, 5]);
  assert.deepEqual(view(1, 2), [0, 3]);
  assert.deepEqual(view(5, 2), [4, 7]);
  // The last tab of the run was removed.
  assert.deepEqual(view(6, 5, 7), [4, 7]);
});
