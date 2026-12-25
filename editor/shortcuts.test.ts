import { assert, test } from "orca/testing";
import { createHold, HOLD_MS } from "./shortcut-hints";
import {
  type Action,
  ariaKeys,
  gridKeysHeld,
  keyText,
  matchShortcut,
  sheetGroups,
  shortcuts,
  tooltip,
} from "./shortcuts";
import { MAX_PANES } from "./tiling";

const plain = {
  code: "",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  isComposing: false,
  keyCode: 0,
  defaultPrevented: false,
};
const names = { "⌘": "metaKey", "⌃": "ctrlKey", "⌥": "altKey", "⇧": "shiftKey" } as const;
function press(chord: string, more: Partial<typeof plain> = {}) {
  const [, held, code] = /^([⌘⌃⌥⇧]*)(\w+)$/u.exec(chord)!;
  const event = { ...plain, code };
  for (const sign of held) event[names[sign as keyof typeof names]] = true;
  return matchShortcut({ ...event, ...more });
}
const actions = Object.keys(shortcuts) as Action[];

test("every key does the action of the approved table", () => {
  const expected: [string, Action][] = [
    ["⌘⌥KeyN", "new-tab"],
    ["⌘⌥Comma", "previous-tab"],
    ["⌘⌥Period", "next-tab"],
    ["⌘⌥Minus", "remove-tab"],
    ["⌘⌥NumpadSubtract", "remove-tab"],
    ["⌘⌥⇧Minus", "remove-pane"],
    ["⌘⌥⇧NumpadSubtract", "remove-pane"],
    ["⌘⌥KeyZ", "restore"],
    ["⌘⌥KeyK", "change-session"],
    ["⌘⌥KeyS", "split-right"],
    ["⌘⌥⇧KeyS", "split-down"],
    ["⌘⌥Enter", "zoom"],
    ["⌘⌥NumpadEnter", "zoom"],
    ["⌘⌥KeyE", "session-list"],
    ["⌘⌥KeyL", "layout-menu"],
    ["⌘⌥Slash", "all-shortcuts"],
  ];
  for (const [chord, action] of expected)
    assert.deepEqual(press(chord), { action, repeat: false }, chord);
  for (const row of ["Digit", "Numpad"]) {
    for (let pane = 1; pane <= MAX_PANES; pane++)
      assert.deepEqual(press("⌘⌥" + row + pane), { action: "go-pane", pane, repeat: false });
    for (const other of [0, 9]) assert.equal(press("⌘⌥" + row + other), undefined);
  }
});

test("the modifiers must match exactly", () => {
  for (const name of actions) {
    const { codes, shift } = shortcuts[name];
    for (const code of codes) {
      const held = shift ? "⌘⌥⇧" : "⌘⌥";
      assert.equal(press(held + code)?.action, name);
      for (const wrong of ["", "⌘", "⌥", "⇧", "⌘⇧", "⌥⇧", "⌘⌃⌥", "⌘⌃⌥⇧"])
        assert.equal(press(wrong + code), undefined, wrong + code);
    }
  }
  assert.equal(press("⌘⌥⇧KeyN"), undefined);
  assert.equal(press("⌘⌥⇧Digit1"), undefined);
});

test("the physical key counts, whatever character the layout or ⌥ makes of it", () => {
  // ⌥N is a dead key and a Korean layout reports ㅜ for the same key.
  for (const key of ["Dead", "ㅜ", "n", "˜"])
    assert.equal(press("⌘⌥KeyN", { key } as object)?.action, "new-tab");
  assert.equal(press("⌘⌥KeyX", { key: "n" } as object), undefined);
});

test("composition and handled events are left alone, and a held key is only swallowed", () => {
  for (const chord of ["⌘⌥KeyN", "⌃⌥KeyK", "⌃⌥ArrowLeft"]) {
    assert.equal(press(chord, { isComposing: true }), undefined);
    assert.equal(press(chord, { keyCode: 229 }), undefined);
    assert.equal(press(chord, { defaultPrevented: true }), undefined);
  }
  assert.equal(press("⌘⌥Minus", { repeat: true })?.repeat, true);
  assert.equal(press("⌃⌥KeyK", { repeat: true })?.repeat, true);
  assert.equal(press("⌃⌥ArrowLeft", { repeat: true })?.repeat, false);
});

test("the caller can say that a cancelled event is still free", () => {
  const enter = { ...plain, code: "Enter", metaKey: true, altKey: true, defaultPrevented: true };
  assert.equal(matchShortcut(enter), undefined);
  assert.equal(matchShortcut(enter, false)?.action, "zoom");
  assert.equal(matchShortcut({ ...enter, defaultPrevented: false }, true), undefined);
  assert.equal(matchShortcut({ ...enter, isComposing: true }, false), undefined);
});

test("a plain key is told apart from one of Grid's", () => {
  const held = (metaKey: boolean, ctrlKey: boolean, altKey: boolean) =>
    gridKeysHeld({ metaKey, ctrlKey, altKey });
  assert.deepEqual([held(true, false, true), held(false, true, true)], [true, true]);
  for (const [meta, ctrl, alt] of [
    [false, false, false],
    [true, false, false],
    [false, true, false],
    [false, false, true],
  ])
    assert.equal(held(meta, ctrl, alt), false);
});

test("the keys of earlier versions still work", () => {
  const old: [string, Action][] = [
    ["⌘⇧KeyT", "restore"],
    ["⌃⌥KeyK", "change-session"],
    ["⌃⌥Enter", "zoom"],
    ["⌃⌥KeyB", "session-list"],
    ["⌃⌥KeyL", "layout-menu"],
  ];
  for (const [chord, action] of old) assert.deepEqual(press(chord), { action, repeat: false });
  for (const arrow of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    assert.deepEqual(press("⌃⌥" + arrow), { action: "go-neighbor", arrow, repeat: false });
    assert.equal(press("⌃⌥⇧" + arrow), undefined);
  }
  assert.equal(press("⌃⌥KeyN"), undefined);
});

test("no two actions share a key, and none takes a key of Orca, macOS or the Grid toggle", () => {
  const chords = actions.flatMap((name) => {
    const { codes, shift, old } = shortcuts[name];
    return [...codes.map((code) => (shift ? "⌘⌥⇧" : "⌘⌥") + code), ...(old ? [old] : [])];
  });
  assert.equal(new Set(chords).size, chords.length);
  const taken = [
    ..."BPTWADHMIQG".split("").map((letter) => "Key" + letter),
    ...["BracketLeft", "BracketRight", "ArrowLeft", "ArrowRight", "Escape", "Space"],
  ];
  for (const code of taken) {
    assert.equal(press("⌘⌥" + code), undefined, code);
    assert.equal(press("⌘⌥⇧" + code), undefined, code);
  }
});

test("labels name the key, and the sheet lists every action once", () => {
  assert.equal(keyText("split-down"), "⌘⌥⇧S");
  assert.equal(tooltip("새 탭", "new-tab"), "새 탭 (⌘⌥N)");
  assert.equal(ariaKeys("split-right", "split-down"), "Meta+Alt+S Meta+Alt+Shift+S");
  assert.equal(ariaKeys("zoom"), "Meta+Alt+Enter");
  assert.equal(ariaKeys("remove-pane"), "Meta+Alt+Shift+-");
  assert.equal(ariaKeys("go-pane").split(" ").length, MAX_PANES);
  const listed = sheetGroups.flatMap(([, rows]) => rows.flat());
  assert.deepEqual(listed.toSorted(), actions.toSorted());
});

const both = { metaKey: true, altKey: true };
function holding(t: { mock: typeof import("node:test").mock }) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const state = { allowed: true, shown: false, changes: 0 };
  const hold = createHold(
    () => state.allowed,
    (on) => {
      state.shown = on;
      state.changes++;
    },
  );
  const start = () => {
    hold.handle({ type: "keydown", key: "Meta", metaKey: true });
    hold.handle({ type: "keydown", key: "Alt", ...both });
  };
  const wait = (ms = HOLD_MS) => t.mock.timers.tick(ms);
  return { ...hold, state, start, wait };
}

test("the hints appear after ⌘⌥ is held for a moment, in either order", (t) => {
  const { handle, state, start, wait } = holding(t);
  start();
  wait(HOLD_MS - 1);
  assert.equal(state.shown, false);
  wait(1);
  assert.equal(state.shown, true);
  handle({ type: "keydown", key: "Alt", ...both });
  handle({ type: "pointermove", ...both });
  handle({ type: "wheel", ...both });
  handle({ type: "keyup", key: "a", ...both });
  assert.deepEqual([state.shown, state.changes], [true, 1]);
  handle({ type: "keyup", key: "Alt", metaKey: true });
  assert.equal(state.shown, false);

  handle({ type: "keydown", key: "Alt", altKey: true });
  handle({ type: "keydown", key: "Meta", ...both });
  wait();
  assert.equal(state.shown, true);
});

test("anything but holding ⌘⌥ hides the hints or keeps them from appearing", (t) => {
  const { clear, handle, state, start, wait } = holding(t);
  const ends = [
    { type: "keyup", key: "Meta", altKey: true },
    { type: "keyup", key: "Alt", metaKey: true },
    // The right-hand key is still down.
    { type: "keyup", key: "Meta", ...both },
    { type: "keydown", key: "n", ...both },
    { type: "keydown", key: "Shift", shiftKey: true, ...both },
    { type: "pointerdown", ...both },
    { type: "pointermove", metaKey: false, altKey: false },
    { type: "pointermove", metaKey: true, altKey: false },
    { type: "wheel", metaKey: false, altKey: false },
    { type: "keyup", key: "a" },
    { type: "blur" },
    { type: "resize" },
    { type: "visibilitychange" },
  ];
  for (const event of ends) {
    start();
    wait();
    assert.equal(state.shown, true);
    handle(event);
    assert.equal(state.shown, false, "shown: " + JSON.stringify(event));
    wait(HOLD_MS * 3);
    assert.equal(state.shown, false, "stays away: " + JSON.stringify(event));

    start();
    wait(HOLD_MS / 2);
    handle(event);
    wait(HOLD_MS * 3);
    assert.equal(state.shown, false, "waiting: " + JSON.stringify(event));
  }
  start();
  wait();
  clear();
  assert.equal(state.shown, false);
});

test("no hints while composing, with other modifiers, or while a menu is open", (t) => {
  const { clear, handle, state, start, wait } = holding(t);
  for (const more of [
    { isComposing: true },
    { keyCode: 229 },
    { ctrlKey: true },
    { shiftKey: true },
  ]) {
    handle({ type: "keydown", key: "Alt", ...both, ...more });
    wait();
    assert.equal(state.shown, false, JSON.stringify(more));
  }
  state.allowed = false;
  start();
  wait();
  assert.equal(state.shown, false);

  // A menu that opened in the meantime also wins.
  state.allowed = true;
  start();
  state.allowed = false;
  wait();
  assert.equal(state.shown, false);
  clear();
  assert.equal(state.changes, 0);
});
