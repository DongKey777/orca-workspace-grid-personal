export type Shortcut = {
  /** Name in the shortcut sheet and in menus. */
  label: string;
  /** Name in the line shown while ⌘⌥ is held, for the actions that can be in it. */
  short?: string;
  /** The key as people see it, without the modifiers. */
  key: string;
  /** Physical keys, so that a Korean layout or ⌥ characters make no difference. */
  codes: string[];
  shift?: true;
  /** Physical chords kept for compatibility. Hints show the primary key. */
  old?: string[];
  /** Does nothing on a board that cannot be written. */
  edits?: true;
  /** Left to the file editor while focus is in the file pane. */
  chatOnly?: true;
};

const table = {
  "new-tab": {
    label: "새 탭으로 세션 추가",
    short: "새 탭",
    key: "N",
    codes: ["KeyN"],
    edits: true,
  },
  "previous-tab": {
    label: "이전 탭",
    short: "탭 이동",
    key: ",",
    codes: ["Comma"],
    edits: true,
  },
  "next-tab": {
    label: "다음 탭",
    key: ".",
    codes: ["Period"],
    edits: true,
  },
  "remove-tab": {
    label: "현재 탭 빼기",
    short: "탭 빼기",
    key: "-",
    codes: ["Minus", "NumpadSubtract"],
    edits: true,
    chatOnly: true,
  },
  restore: {
    label: "방금 뺀 것 되돌리기",
    short: "되돌리기",
    key: "Z",
    codes: ["KeyZ"],
    edits: true,
  },
  "change-session": {
    label: "현재 탭의 세션 바꾸기",
    key: "K",
    codes: ["KeyK"],
    old: ["⌃⌥KeyK"],
    edits: true,
  },
  "add-pane": {
    label: "오른쪽 끝에 칸 추가",
    short: "새 칸",
    key: "O",
    codes: ["KeyO"],
    old: ["⌘⌥⇧KeyN"],
    edits: true,
  },
  balance: {
    label: "균등하게 나누기",
    short: "균등 분할",
    key: "U",
    codes: ["KeyU"],
    old: ["⌘⌥Digit0", "⌘⌥Numpad0"],
    edits: true,
    chatOnly: true,
  },
  "one-row": {
    label: "한 줄로 펼치기",
    short: "한 줄로",
    key: "Y",
    codes: ["KeyY"],
    old: ["⌘⌥⇧Digit0", "⌘⌥⇧Numpad0"],
    edits: true,
    chatOnly: true,
  },
  "split-right": {
    label: "오른쪽으로 나누기",
    short: "오른쪽 분할",
    key: "S",
    codes: ["KeyS"],
    edits: true,
  },
  "split-down": {
    label: "아래로 나누기",
    key: "S",
    codes: ["KeyS"],
    shift: true,
    edits: true,
  },
  "go-pane": {
    label: "1–8번 칸으로 이동",
    short: "칸 이동",
    key: "1–8",
    codes: ["Digit", "Numpad"].flatMap((row) => Array.from("12345678", (n) => row + n)),
    chatOnly: true,
  },
  "remove-pane": {
    label: "칸 전체 빼기",
    short: "칸 닫기",
    key: "J",
    codes: ["KeyJ"],
    old: ["⌘⌥⇧Minus", "⌘⌥⇧NumpadSubtract"],
    edits: true,
    chatOnly: true,
  },
  zoom: {
    label: "칸 확대 / 복원",
    short: "확대",
    key: "↩",
    codes: ["Enter", "NumpadEnter"],
    old: ["⌃⌥Enter"],
  },
  "session-list": {
    label: "세션 목록",
    key: "E",
    codes: ["KeyE"],
    old: ["⌃⌥KeyB"],
  },
  "layout-menu": {
    label: "분할 및 배치",
    key: "L",
    codes: ["KeyL"],
    old: ["⌃⌥KeyL"],
  },
  "all-shortcuts": {
    label: "단축키 전체",
    short: "전체 보기",
    key: "/",
    codes: ["Slash"],
  },
  // grid-shortcut.ts handles this one, so there is no code to match here.
  "toggle-grid": {
    label: "Grid 열기 / 돌아가기",
    key: "G",
    codes: [],
  },
} satisfies Record<string, Shortcut>;

export type Action = keyof typeof table;
export const shortcuts: Record<Action, Shortcut> = table;
const actions = Object.keys(table) as Action[];

/** The sheet: groups of rows. Actions in one row share a line. */
export const sheetGroups: [string, Action[][]][] = [
  [
    "탭",
    [["new-tab"], ["previous-tab", "next-tab"], ["remove-tab"], ["restore"], ["change-session"]],
  ],
  ["칸", [["split-right"], ["split-down"], ["go-pane"], ["remove-pane"], ["zoom"]]],
  ["전체 배치", [["add-pane"], ["balance"], ["one-row"], ["layout-menu"]]],
  ["보기", [["session-list"], ["all-shortcuts"], ["toggle-grid"]]],
];

/** The line shown while ⌘⌥ is held. */
export const holdLine: Action[][] = [
  ["new-tab"],
  ["add-pane"],
  ["remove-pane"],
  ["previous-tab", "next-tab"],
  ["remove-tab"],
  ["split-right"],
  ["balance"],
  ["one-row"],
  ["go-pane"],
  ["restore"],
  ["all-shortcuts"],
];

export type ShortcutMatch = {
  action: Action | "go-neighbor";
  code: string;
  /** The key is being held down: swallow the event, but do not act again. */
  repeat: boolean;
};

/** `claimed`: something inside Grid has used the event. */
export function matchShortcut(
  event: Pick<
    KeyboardEvent,
    | "code"
    | "metaKey"
    | "ctrlKey"
    | "altKey"
    | "shiftKey"
    | "repeat"
    | "defaultPrevented"
  >,
  claimed = event.defaultPrevented,
): ShortcutMatch | undefined {
  if (claimed || !gridKeysHeld(event)) return;
  const { code, repeat } = event;
  const held =
    (event.metaKey ? "⌘" : "") +
    (event.ctrlKey ? "⌃" : "") +
    (event.altKey ? "⌥" : "") +
    (event.shiftKey ? "⇧" : "");
  if (held === "⌃⌥" && code.startsWith("Arrow"))
    return { action: "go-neighbor", code, repeat: false };
  const chord = held + code;
  const action = actions.find((name) => {
    const { codes, shift, old } = shortcuts[name];
    return (held === (shift ? "⌘⌥⇧" : "⌘⌥") && codes.includes(code)) || old?.includes(chord);
  });
  return action && { action, code, repeat };
}

/** Grid's modifiers are held. A plain key inside Grid, like Enter in a menu, must not react then. */
export function gridKeysHeld({
  metaKey,
  ctrlKey,
  altKey,
}: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey">) {
  return altKey && (metaKey || ctrlKey);
}

/** The two keys to hold, one entry per key cap. */
export const heldCaps = ["⌘", "⌥"];

/** One entry per key cap: ⌘, ⌥, ⇧ and the key. */
export function keyCaps(action: Action) {
  const { shift, key } = shortcuts[action];
  return [...heldCaps, ...(shift ? ["⇧"] : []), key];
}

/** Keys that remain to be pressed while ⌘⌥ is held. */
export function hintKey(action: Action) {
  return keyCaps(action).slice(heldCaps.length).join("");
}

/** "⌘⌥N", for running text. */
export function keyText(action: Action) {
  return keyCaps(action).join("");
}

/** "새 탭 (⌘⌥N)", for title attributes. */
export function tooltip(label: string, action: Action) {
  return label + " (" + keyText(action) + ")";
}

/** Value for aria-keyshortcuts. Several actions on one button become alternatives. */
export function ariaKeys(...names: Action[]) {
  return names
    .flatMap((name) => {
      const { key, shift } = shortcuts[name];
      const keys = name === "go-pane" ? Array.from("12345678") : [key === "↩" ? "Enter" : key];
      return keys.map((k) => "Meta+Alt+" + (shift ? "Shift+" : "") + k);
    })
    .join(" ");
}
