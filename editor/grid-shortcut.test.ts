import { assert, test } from "orca/testing";
import { isGridShortcut } from "./grid-shortcut";
test("only the Mac Grid shortcut is handled; source control keys are left alone", () => {
  const event = {
    metaKey: true,
    ctrlKey: false,
    altKey: true,
    shiftKey: false,
    code: "KeyG",
  };
  assert.equal(isGridShortcut(event), true);
  for (const change of [
    { metaKey: false },
    { altKey: false },
    { ctrlKey: true },
    { shiftKey: true },
    { code: "KeyF" },
  ]) {
    assert.equal(isGridShortcut({ ...event, ...change }), false);
  }
});
