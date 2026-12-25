import { assert, test } from "orca/testing";
import { tabsInView } from "./tab-strip";

test("tabs next to the shown one keep their place in the header the longest", () => {
  // Six tabs, the third one is shown.
  const view = (room: number) => tabsInView(6, 2, room);
  assert.deepEqual(view(84 + 5 * 66), [0, 6]);
  assert.deepEqual(view(84 + 5 * 66 - 1), [0, 5]);
  assert.deepEqual(view(84 + 46 + 3 * 66), [1, 5]);
  assert.deepEqual(view(84 + 46 + 2 * 66), [1, 4]);
  assert.deepEqual(view(84 + 46 + 66), [2, 4]);
  assert.deepEqual(view(84 + 46 + 65), [2, 3]);
  assert.deepEqual(view(20), [2, 3]);
});

test("tabs at either end fill the room from the other side", () => {
  assert.deepEqual(tabsInView(5, 4, 84 + 46 + 2 * 66), [2, 5]);
  assert.deepEqual(tabsInView(5, 0, 84 + 46 + 2 * 66), [0, 3]);
  assert.deepEqual(tabsInView(1, 0, 10), [0, 1]);
});
