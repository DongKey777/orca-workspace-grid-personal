import { element as el } from "./markdown";
import {
  type Action,
  ariaKeys,
  heldCaps,
  hintKey,
  holdLine,
  keyCaps,
  matchShortcut,
  sheetGroups,
  shortcuts,
  tooltip,
} from "./shortcuts";
import { button } from "./view";

export const HOLD_MS = 400;

type HoldEvent = Pick<Event, "type"> &
  Partial<
    Pick<
      KeyboardEvent,
      "key" | "metaKey" | "altKey" | "ctrlKey" | "shiftKey" | "isComposing" | "keyCode"
    >
  >;

/** Decides when the hints show. Give it every event that may start or end holding ⌘⌥. */
export function createHold(allowed: () => boolean, toggle: (on: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown = false;
  function clear() {
    clearTimeout(timer);
    timer = undefined;
    if (!shown) return;
    shown = false;
    toggle(false);
  }
  function handle(event: HoldEvent) {
    const held = event.metaKey && event.altKey;
    const modifier = event.key === "Meta" || event.key === "Alt";
    const composing = event.isComposing || event.keyCode === 229;
    if (
      event.type === "keydown" &&
      modifier &&
      held &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !composing
    ) {
      if (shown || timer !== undefined || !allowed()) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!allowed()) return;
        shown = true;
        toggle(true);
      }, HOLD_MS);
      return;
    }
    const ends = event.type === "keydown" || event.type === "pointerdown" || modifier;
    // Orca can swallow a key and the release of ⌘⌥, so any event without them ends the hint too.
    if (ends || !held) clear();
  }
  return { handle, clear };
}

function capGroup(caps: string[]) {
  const group = el("span", "keys");
  for (const cap of caps) group.append(el("kbd", "", cap));
  return group;
}

/** The keys of an action as caps, for the sheet and for menu rows. */
export function keys(action: Action) {
  return capGroup(keyCaps(action));
}

/** Says in an empty pane how to see the keys. */
export function holdTip() {
  const tip = el("div", "hold-tip");
  tip.append(capGroup(heldCaps), "를 누르고 있으면 단축키가 보여요.");
  return tip;
}

/** Names the key on a button: its tooltip, aria-keyshortcuts and the chip shown while ⌘⌥ is held. */
export function showKey(
  host: HTMLElement,
  action: Action,
  label = host.getAttribute("aria-label") ?? "",
) {
  host.title = tooltip(label, action);
  host.setAttribute("aria-keyshortcuts", ariaKeys(action));
  host.dataset.hint = action;
  host.dataset.hintKey = hintKey(action);
}

/** Undoes `showKey` for a button that lost its key to another. The caller sets the tooltip. */
export function clearKey(host: HTMLElement) {
  host.removeAttribute("aria-keyshortcuts");
  delete host.dataset.hint;
  delete host.dataset.hintKey;
}

function line(frame: HTMLElement, usable: (action: Action) => boolean, narrow: boolean) {
  const bar = el("div", "hold-line");
  bar.setAttribute("aria-hidden", "true");
  // A usable button that lost its place in a narrow header cannot carry its chip.
  const crowded = Array.from(
    frame.querySelectorAll<HTMLElement>(
      ":is(.pane.selected *,.grid-toolbar *)[data-hint]:not([hidden],:disabled)",
    ),
  )
    .filter((host) => !host.checkVisibility())
    .map((host) => host.dataset.hint as Action);
  const rows = [...holdLine];
  for (const action of new Set(crowded))
    if (!holdLine.flat().includes(action)) rows.splice(-1, 0, [action]);
  for (const row of rows) {
    if (!usable(row[0])) continue;
    if (narrow && ["previous-tab", "remove-tab", "restore"].includes(row[0])) continue;
    const item = el("span");
    const caps = row.map(hintKey).join(" ");
    item.append(el("kbd", "", caps), shortcuts[row[0]].short ?? "");
    bar.append(item);
  }
  return bar;
}

/**
 * Shows the keys while ⌘⌥ is held. `stage` is the area with the panes inside `frame`.
 */
export function registerHints(
  frame: HTMLElement,
  stage: HTMLElement,
  allowed: () => boolean,
  usable: (action: Action) => boolean,
) {
  let bar: HTMLElement | undefined;
  const { handle } = createHold(allowed, (on) => {
    bar?.remove();
    if (on) {
      const width = stage.offsetWidth;
      bar = line(frame, usable, width < 360);
      bar.style.left = stage.offsetLeft + width / 2 + "px";
      bar.style.maxWidth = Math.max(0, width - 24) + "px";
      frame.append(bar);
      // A wrapped hint bar can cover the number in a short bottom pane.
      frame.style.setProperty("--hint-clearance", bar.offsetHeight + 16 + "px");
    }
    frame.classList.toggle("hinting", on);
  });
  const options = { capture: true, passive: true };
  for (const type of ["keydown", "keyup", "pointerdown", "pointermove", "wheel"] as const)
    window.addEventListener(type, handle, options);
  // ⌘⌥B toggles Orca's sidebar without telling Grid about the key, but it does resize the frame.
  for (const type of ["blur", "resize"] as const) window.addEventListener(type, handle);
  document.addEventListener("visibilitychange", handle);
}

/** Opens the sheet with every key. Focus goes back by itself when it closes. */
export function openShortcuts() {
  if (document.querySelector("dialog[open]")) return;
  const dialog = el("dialog", "shortcut-sheet");
  const heading = el("h2", "", "단축키");
  heading.id = "grid-shortcuts-title";
  dialog.setAttribute("aria-labelledby", heading.id);
  dialog.tabIndex = -1;
  const close = button("닫기", "icon", "close");
  close.onclick = () => dialog.close();
  const head = el("header");
  head.append(heading, close);
  const groups = el("div", "shortcut-groups");
  for (const [name, rows] of sheetGroups) {
    const section = el("section");
    const list = el("dl");
    for (const row of rows) {
      const entry = el("div");
      const combos = el("dd");
      combos.append(...row.map(keys));
      const label = row.map((action) => shortcuts[action].label).join(" / ");
      entry.append(el("dt", "", label), combos);
      list.append(entry);
    }
    section.append(el("h3", "", name), list);
    groups.append(section);
  }
  const card = el("div", "shortcut-card");
  card.append(head, groups);
  dialog.append(card);
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    const match = matchShortcut(e);
    if (match?.action !== "all-shortcuts") return;
    e.preventDefault();
    if (!match.repeat) dialog.close();
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  // The dialog itself scrolls, so it takes the focus instead of the close button.
  dialog.focus();
}

const hinted = ".hinting :is(.pane.selected *,:not(.pane *))[data-hint]:not(:disabled)";

export const shortcutCss = `
.keys{display:inline-flex;gap:2px;flex:none}
:is(.keys,.hold-line) kbd{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 4px;border-radius:4px;border:1px solid var(--line);background:color-mix(in srgb,var(--fg) 5%,var(--orca-popover,var(--bg)));color:var(--fg);font:500 11px/1 var(--app-font)}
:where(${hinted}){position:relative}
${hinted}{opacity:1}
${hinted}::before{content:attr(data-hint-key) / "";box-sizing:border-box;position:absolute;z-index:3;top:50%;left:50%;translate:-50% -50%;width:max-content;min-width:min(20px,100%);height:20px;padding:0 5px;display:grid;place-items:center;border-radius:5px;background:var(--accent);color:var(--orca-primary-foreground,var(--bg));font:600 11px/1 var(--app-font)}
${hinted}[data-hint-at=start]::before{left:0;translate:0 -50%}
.grid-toolbar .layout-trigger{position:relative}
.grid-frame:not(.hinting) .grid-toolbar :is(.add-column,.layout-trigger[aria-expanded=false]):focus-visible:not(:hover)::before{
  content:attr(title) / "";position:absolute;z-index:20;top:calc(100% + 4px);right:0;width:max-content;
  max-width:calc(100cqw - 14px);white-space:normal;word-break:keep-all;pointer-events:none;
  padding:4px 8px;border:1px solid var(--line);border-radius:6px;background:var(--orca-popover,var(--bg));
  color:var(--orca-popover-foreground,var(--fg));font:12px/1.5 var(--app-font);box-shadow:0 3px 12px #0002
}
.hinting .pane[data-number]::before{content:"";position:absolute;z-index:6;inset:36px 0 0;pointer-events:none;background:color-mix(in srgb,var(--chat-canvas) 55%,transparent)}
.hinting .pane[data-number]::after{content:attr(data-number) / "";box-sizing:border-box;position:absolute;z-index:7;inset-inline:0;margin-inline:auto;top:clamp(36px,50% - 7px,100% - 50px - var(--hint-clearance));width:50px;height:50px;pointer-events:none;display:grid;place-items:center;border:1px solid var(--line);border-radius:13px;background:var(--orca-popover,var(--bg));color:var(--fg);box-shadow:0 4px 16px #0002;font:600 24px/1 var(--app-font)}
.hinting .pane.selected[data-number]::after{border-color:transparent;background:var(--accent);color:var(--orca-primary-foreground,var(--bg))}
.hold-line{position:absolute;z-index:20;bottom:12px;transform:translateX(-50%);width:max-content;display:flex;flex-wrap:wrap;justify-content:center;gap:4px 12px;padding:8px 13px;pointer-events:none;border:1px solid var(--line);border-radius:11px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 8px 28px #0002;font-size:12px}
.hold-tip{padding:0 10px;font-size:12px;line-height:20px;text-align:center;text-wrap:balance;word-break:keep-all}
.hold-tip .keys{margin-right:3px}
.hold-line span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
@media(max-width:359px){.hold-line{gap:3px 7px;padding:5px 7px;font-size:11px}.hold-line span{gap:3px}}
.shortcut-sheet{width:min(620px,calc(100vw - 24px));max-height:calc(100vh - 24px);padding:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;outline:none;border:1px solid var(--line);border-radius:13px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 12px 40px #0002}
.shortcut-sheet::backdrop{background:color-mix(in srgb,var(--bg) 60%,transparent)}
.shortcut-card{padding:14px 18px 12px}
.shortcut-card header{display:flex;align-items:center;justify-content:space-between}
.shortcut-card :is(h2,h3,dl,dd){margin:0}
.shortcut-card h2{font-size:14px;font-weight:600}
.shortcut-card h3{margin:8px 0 2px;font-size:12px;font-weight:500;color:var(--muted)}
.shortcut-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:0 26px}
.shortcut-groups dl>div{display:flex;flex-wrap:wrap;align-items:center;gap:2px 10px;min-height:27px;padding:3px 0;word-break:keep-all;border-bottom:1px solid color-mix(in srgb,var(--line) 60%,transparent)}
.shortcut-groups dd{display:flex;gap:4px;margin-left:auto}
@media(prefers-reduced-motion:no-preference){
 .hold-line,.shortcut-sheet{animation:grid-reveal 115ms cubic-bezier(.2,.8,.2,1)}
 ${hinted}::before,.hinting .pane[data-number]:is(::before,::after){animation:grid-appear 105ms ease-out}
}
`;
