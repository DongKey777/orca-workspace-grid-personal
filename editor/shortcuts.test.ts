import { assert, test } from "orca/testing";
import { fakeClock } from "./test-grid";
import { createHold, HOLD_MS } from "./shortcut-hints";
import {
  type Action,
  ariaKeys,
  gridKeysHeld,
  hintKey,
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
  defaultPrevented: false,
};
const names = { "⌘": "metaKey", "⌃": "ctrlKey", "⌥": "altKey", "⇧": "shiftKey" } as const;
function press(chord: string, more: Partial<typeof plain> = {}) {
  const [, held, code] = /^([⌘⌃⌥⇧]*)(\w+)$/u.exec(chord)!;
  const event = { ...plain, code };
  for (const sign of held) event[names[sign as keyof typeof names]] = true;
  const match = matchShortcut({ ...event, ...more });
  return match && { action: match.action, repeat: match.repeat };
}
const actions = Object.keys(shortcuts) as Action[];

test("every key does the action of the approved table", () => {
  const expected: [string, Action][] = [
    ["⌘⌥KeyN", "new-tab"],
    ["⌘⌥KeyO", "add-pane"],
    ["⌘⌥KeyU", "balance"],
    ["⌘⌥KeyY", "one-row"],
    ["⌘⌥Comma", "previous-tab"],
    ["⌘⌥Period", "next-tab"],
    ["⌘⌥Minus", "remove-tab"],
    ["⌘⌥NumpadSubtract", "remove-tab"],
    ["⌘⌥KeyJ", "remove-pane"],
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
      assert.deepEqual(press("⌘⌥" + row + pane), { action: "go-pane", repeat: false });
    assert.equal(press("⌘⌥" + row + "9"), undefined);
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
  for (const letter of "OJUYZ") {
    assert.equal(press("⌘⌥⇧Key" + letter), undefined);
    assert.equal(press("⌃⌥Key" + letter), undefined);
  }
  assert.equal(press("⌘⌥⇧Digit1"), undefined);
});

test("the physical key counts, whatever character the layout or ⌥ makes of it", () => {
  // ⌥N is a dead key and a Korean layout reports ㅜ for the same key.
  for (const key of ["Dead", "ㅜ", "n", "˜"])
    assert.equal(press("⌘⌥KeyN", { key } as object)?.action, "new-tab");
  assert.equal(press("⌘⌥KeyO", { key: "ㅐ" } as object)?.action, "add-pane");
  assert.equal(press("⌘⌥KeyJ", { key: "ㅓ" } as object)?.action, "remove-pane");
  assert.equal(press("⌘⌥KeyU", { key: "ㅕ" } as object)?.action, "balance");
  assert.equal(press("⌘⌥KeyY", { key: "ㅛ" } as object)?.action, "one-row");
  assert.equal(press("⌘⌥⇧KeyN", { key: "ㅜ" } as object)?.action, "add-pane");
  assert.equal(press("⌘⌥⇧Digit0", { key: ")" } as object)?.action, "one-row");
  assert.equal(press("⌘⌥KeyX", { key: "n" } as object), undefined);
});

test("handled events are left alone, and a held key is only swallowed", () => {
  for (const chord of ["⌘⌥KeyN", "⌃⌥KeyK", "⌃⌥ArrowLeft"])
    assert.equal(press(chord, { defaultPrevented: true }), undefined);
  for (const chord of ["⌘⌥Minus", "⌘⌥KeyO", "⌘⌥KeyJ", "⌘⌥KeyU", "⌘⌥KeyY", "⌘⌥⇧Minus"]) {
    assert.equal(press(chord, { repeat: true })?.repeat, true);
    assert.equal(press(chord, { defaultPrevented: true }), undefined);
  }
  assert.equal(press("⌃⌥KeyK", { repeat: true })?.repeat, true);
  assert.equal(press("⌃⌥ArrowLeft", { repeat: true })?.repeat, false);
});

test("the caller can say that a cancelled event is still free", () => {
  const enter = { ...plain, code: "Enter", metaKey: true, altKey: true, defaultPrevented: true };
  assert.equal(matchShortcut(enter), undefined);
  assert.equal(matchShortcut(enter, false)?.action, "zoom");
  assert.equal(matchShortcut({ ...enter, defaultPrevented: false }, true), undefined);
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
    ["⌘⌥⇧KeyN", "add-pane"],
    ["⌘⌥Digit0", "balance"],
    ["⌘⌥Numpad0", "balance"],
    ["⌘⌥⇧Digit0", "one-row"],
    ["⌘⌥⇧Numpad0", "one-row"],
    ["⌘⌥⇧Minus", "remove-pane"],
    ["⌘⌥⇧NumpadSubtract", "remove-pane"],
    ["⌃⌥KeyK", "change-session"],
    ["⌃⌥Enter", "zoom"],
    ["⌃⌥KeyB", "session-list"],
    ["⌃⌥KeyL", "layout-menu"],
  ];
  for (const [chord, action] of old) assert.deepEqual(press(chord), { action, repeat: false });
  for (const arrow of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    assert.deepEqual(press("⌃⌥" + arrow), { action: "go-neighbor", repeat: false });
    assert.equal(press("⌃⌥⇧" + arrow), undefined);
  }
  assert.equal(press("⌃⌥KeyN"), undefined);
});

test("no two actions share a key, and none takes a key of Orca, macOS or the Grid toggle", () => {
  const chords = actions.flatMap((name) => {
    const { codes, shift, old } = shortcuts[name];
    return [...codes.map((code) => (shift ? "⌘⌥⇧" : "⌘⌥") + code), ...(old ?? [])];
  });
  assert.equal(new Set(chords).size, chords.length);
  const taken = [
    ..."BPTWADHMIQGXRFC".split("").map((letter) => "Key" + letter),
    ...["BracketLeft", "BracketRight", "ArrowLeft", "ArrowRight", "Escape", "Space"],
  ];
  for (const code of taken) {
    assert.equal(press("⌘⌥" + code), undefined, code);
    assert.equal(press("⌘⌥⇧" + code), undefined, code);
  }
});

test("labels name the key, and the sheet lists every action once", () => {
  assert.equal(keyText("split-down"), "⌘⌥⇧S");
  assert.equal(hintKey("new-tab"), "N");
  assert.equal(hintKey("add-pane"), "O");
  assert.equal(hintKey("remove-pane"), "J");
  assert.equal(hintKey("balance"), "U");
  assert.equal(hintKey("one-row"), "Y");
  assert.equal(ariaKeys("add-pane"), "Meta+Alt+O");
  assert.equal(ariaKeys("balance", "one-row"), "Meta+Alt+U Meta+Alt+Y");
  assert.equal(tooltip("새 탭", "new-tab"), "새 탭 (⌘⌥N)");
  assert.equal(ariaKeys("split-right", "split-down"), "Meta+Alt+S Meta+Alt+Shift+S");
  assert.equal(ariaKeys("zoom"), "Meta+Alt+Enter");
  assert.equal(ariaKeys("remove-pane"), "Meta+Alt+J");
  assert.equal(ariaKeys("go-pane").split(" ").length, MAX_PANES);
  const listed = sheetGroups.flatMap(([, rows]) => rows.flat());
  assert.deepEqual(listed.sort(), [...actions].sort());
});

const both = { metaKey: true, altKey: true };
function holding(clock: ReturnType<typeof fakeClock>) {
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
  const wait = (ms = HOLD_MS) => clock.advance(ms);
  return { ...hold, state, start, wait };
}

function testHold(name: string, run: (keys: ReturnType<typeof holding>) => Promise<void>) {
  test(name, async () => {
    const clock = fakeClock();
    try {
      await run(holding(clock));
    } finally {
      clock.restore();
    }
  });
}

testHold("the hints appear after ⌘⌥ is held for a moment, in either order", async ({ handle, state, start, wait }) => {
  start();
  await wait(HOLD_MS - 1);
  assert.equal(state.shown, false);
  await wait(1);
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
  await wait();
  assert.equal(state.shown, true);
});

testHold("anything but holding ⌘⌥ hides the hints or keeps them from appearing", async ({ clear, handle, state, start, wait }) => {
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
    await wait();
    assert.equal(state.shown, true);
    handle(event);
    assert.equal(state.shown, false, "shown: " + JSON.stringify(event));
    await wait(HOLD_MS * 3);
    assert.equal(state.shown, false, "stays away: " + JSON.stringify(event));

    start();
    await wait(HOLD_MS / 2);
    handle(event);
    await wait(HOLD_MS * 3);
    assert.equal(state.shown, false, "waiting: " + JSON.stringify(event));
  }
  start();
  await wait();
  clear();
  assert.equal(state.shown, false);
});

testHold("no hints while composing, with other modifiers, or while a menu is open", async ({ clear, handle, state, start, wait }) => {
  for (const more of [
    { isComposing: true },
    { keyCode: 229 },
    { ctrlKey: true },
    { shiftKey: true },
  ]) {
    handle({ type: "keydown", key: "Alt", ...both, ...more });
    await wait();
    assert.equal(state.shown, false, JSON.stringify(more));
  }
  state.allowed = false;
  start();
  await wait();
  assert.equal(state.shown, false);

  // A menu that opened in the meantime also wins.
  state.allowed = true;
  start();
  state.allowed = false;
  await wait();
  assert.equal(state.shown, false);
  clear();
  assert.equal(state.changes, 0);
});
