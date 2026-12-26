import { element as el } from "./markdown";
import { statusLabel } from "./protocol";
import { popupMenu } from "./session-actions";
import { clearKey, showKey } from "./shortcut-hints";
import type { Action } from "./shortcuts";
import { arrange, button, dot } from "./view";

export type Tab = {
  id: string;
  name: string;
  /** Project and workspace, for the tooltip. */
  detail: string;
  /** A session state, or "finished" for work that ended out of sight. */
  state?: string;
  /** Cannot leave the Grid now. */
  locked: boolean;
};

// The least room, in px, of the shown tab and of another one: a dot and two Korean syllables.
const SHOWN = 84;
const OTHER = 60;
const GAP = 2;

// Every chat has a strip of its own, so the run a pane showed last is kept here for the next one.
const runs: { start: number; room: number }[] = [];

/**
 * The run of tabs that fits in `room` next to a `+N` button that is `more` wide: the one that
 * started at `before` as long as the shown tab is in it, else the shown tab and its neighbours.
 */
export function tabsInView(
  count: number,
  shown: number,
  room: number,
  more: number,
  before?: number,
): [start: number, end: number] {
  const step = OTHER + GAP;
  const spare = room - SHOWN;
  if ((count - 1) * step <= spare) return [0, count];
  const size = 1 + Math.max(0, Math.floor((spare - more - GAP) / step));
  const stays = before !== undefined && before <= shown && shown < before + size;
  const start = stays ? before : shown - Math.floor((size - 1) / 2);
  const first = Math.max(0, Math.min(start, count - size));
  return [first, first + size];
}

// What a folded tab can tell on the `+N` button, the most urgent first.
const signs = ["waiting", "blocked", "failed", "finished"];

function describe({ name, detail, state }: Tab) {
  return [name, [detail, state && statusLabel(state)].filter(Boolean).join(" · ")]
    .filter(Boolean)
    .join("\n");
}

function tabView(id: string, go: (id: string) => void, remove: (id: string) => void) {
  const node = el("div", "tab");
  node.dataset.tab = id;
  const open = button("", "tab-go");
  open.dataset.hintAt = "start";
  open.onclick = () => go(id);
  const close = button("", "icon tab-close", "close");
  close.onclick = () => remove(id);
  node.append(open, close);
  let drawn = "";
  function update(tab: Tab, enabled: boolean, neighbour?: "previous-tab" | "next-tab") {
    const next = JSON.stringify([tab, enabled, neighbour]);
    if (next === drawn) return;
    drawn = next;
    open.replaceChildren(...(tab.state ? [dot(tab.state)] : []), el("span", "clip", tab.name));
    open.disabled = !enabled;
    open.setAttribute(
      "aria-label",
      [tab.name, tab.state && statusLabel(tab.state)].filter(Boolean).join(" · "),
    );
    if (neighbour)
      showKey(
        open,
        neighbour,
        describe(tab) + (neighbour === "next-tab" ? "\n다음 탭" : "\n이전 탭"),
      );
    else {
      clearKey(open);
      open.title = describe(tab);
    }
    close.title = tab.name + " 탭 빼기";
    close.setAttribute("aria-label", close.title);
    close.disabled = !enabled || tab.locked;
  }
  return { node, update };
}

/** The tabs of one pane. `change` is the button of the shown one, and its owner draws it. */
export function createTabStrip(
  change: HTMLButtonElement,
  go: (id: string) => void,
  remove: (id: string) => void,
) {
  const node = el("div", "tab-strip");
  const own = el("div", "tab on");
  const close = button("", "icon tab-close", "close");
  close.hidden = true;
  close.onclick = () => remove(tabs[shown].id);
  own.append(change, close);
  const more = button("", "tab-more");
  more.hidden = true;
  more.setAttribute("aria-haspopup", "dialog");
  more.onclick = openMore;
  node.append(own, more);
  node.addEventListener("auxclick", (event) => {
    const tab = (event.target as Element).closest(".tab");
    if (event.button !== 1 || !tab || tabs.length < 2) return;
    const id = (tab as HTMLElement).dataset.tab!;
    if (!tabs.find((item) => item.id === id)?.locked) remove(id);
  });
  const views = new Map<string, ReturnType<typeof tabView>>();
  let tabs: readonly Tab[] = [];
  let shown = 0;
  let pane = 0;
  let folded: readonly Tab[] = [];

  /** Hides what has no room. The owner calls this when something else in the header changed. */
  function fit() {
    const head = node.parentElement;
    if (!head?.clientWidth) return;
    const { paddingLeft, paddingRight } = getComputedStyle(head);
    let room = head.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    for (const item of head.children) {
      const width = item === node ? 0 : (item as HTMLElement).offsetWidth;
      if (width) room -= width + GAP;
    }
    const last = runs[pane];
    const before = last?.room === room ? last.start : undefined;
    let start = 0;
    let end = 0;
    // How wide `+N` is depends on what folds, so this goes on until its real width has room.
    for (let width = 0; ; width = more.offsetWidth) {
      [start, end] = tabsInView(tabs.length, shown, room, width, before);
      folded = tabs.filter((_, i) => i < start || i >= end);
      markMore();
      if (more.offsetWidth <= width) break;
    }
    runs[pane] = { start, room };
    tabs.forEach(({ id }, i) => {
      const view = views.get(id);
      const hidden = i < start || i >= end;
      if (view && view.node.hidden !== hidden) view.node.hidden = hidden;
    });
    node.classList.toggle("tight", end - start === 1);
  }
  /** Returns whether the button changed, and with it maybe its width. */
  function markMore() {
    if (more.hidden !== !folded.length) more.hidden = !folded.length;
    const sign = signs.find((state) => folded.some((tab) => tab.state === state));
    const label = `가려진 탭 ${folded.length}개 보기` + (sign ? " · " + statusLabel(sign) : "");
    if (more.title === label) return false;
    more.title = label;
    more.setAttribute("aria-label", label);
    more.replaceChildren(...(sign ? [dot(sign)] : []), "+" + folded.length);
    return true;
  }
  function openMore() {
    const menu = popupMenu(more, "가려진 탭");
    if (!menu) return;
    for (const tab of folded) {
      const { id, name, state } = tab;
      const row = el("button");
      row.type = "button";
      row.title = describe(tab);
      row.append(el("span", "clip", name));
      if (state) {
        row.prepend(dot(state));
        row.append(el("span", "tab-state", statusLabel(state)));
      }
      row.onclick = () => {
        menu.dismiss();
        go(id);
      };
      menu.dialog.append(row);
    }
    menu.open();
  }

  function update(next: readonly Tab[], at: number, index: number, enabled: boolean) {
    const many = next.length > 1;
    const moved = next.length !== tabs.length || next.some(({ id }, i) => id !== tabs[i].id);
    tabs = next;
    shown = at;
    pane = index;
    if (moved) {
      own.dataset.tab = next[at].id;
      for (const id of views.keys()) if (!next.some((tab) => tab.id === id)) views.delete(id);
      const nodes = next.map(({ id }, i) => {
        if (i === at) return own;
        const view = views.get(id) ?? tabView(id, go, remove);
        views.set(id, view);
        return view.node;
      });
      arrange(node, [...(many ? nodes : [own]), more]);
      close.hidden = !many;
      if (many) {
        node.setAttribute("role", "group");
        change.setAttribute("aria-current", "true");
      } else {
        node.removeAttribute("role");
        node.removeAttribute("aria-label");
        change.removeAttribute("aria-current");
      }
    }
    if (many) {
      const label = pane + 1 + "번 칸 탭";
      if (node.getAttribute("aria-label") !== label) node.setAttribute("aria-label", label);
      const name = next[at].name + " 탭 빼기";
      if (close.getAttribute("aria-label") !== name) {
        close.setAttribute("aria-label", name);
        showKey(close, "remove-tab");
      }
      close.disabled = !enabled || next[at].locked;
      const after = (at + 1) % next.length;
      const before = (at + next.length - 1) % next.length;
      next.forEach((tab, i) => {
        const key: Action | undefined =
          i === after ? "next-tab" : i === before ? "previous-tab" : undefined;
        views.get(tab.id)?.update(tab, enabled, key);
      });
    }
    folded = folded.flatMap(({ id }) => next.find((tab) => tab.id === id) ?? []);
    if (markMore() || moved) fit();
  }

  const sizes = new ResizeObserver(fit);
  return {
    node,
    update,
    fit,
    /** Follows the width of the header once the strip is in it. */
    watch: () => sizes.observe(node.parentElement!),
    dispose: () => sizes.disconnect(),
  };
}

// A single title takes all the room it needs, so `.extras` holds what is left between it and the
// buttons that always stay. Splitting gives way first, then zooming. Finding is in no menu and stays.
export const tabStripCss = `
.tab-strip{display:flex;align-items:center;gap:${GAP}px;min-width:0;flex:0 1 auto}
.tab-strip:has(+[hidden]),.new-tab{margin-right:auto}
.tab{position:relative;display:flex;min-width:${OTHER}px;max-width:180px;flex:0 99999 auto;align-items:center;border-radius:6px;color:var(--muted)}
.tab.on{--tab:color-mix(in srgb,var(--fg) 3.5%,var(--bg));min-width:0;max-width:none;flex-shrink:1}
.many .tab.on{min-width:${SHOWN}px;max-width:180px;background:var(--tab)}
.many .tight .tab.on{min-width:0}
.selected .tab.on{--tab:color-mix(in srgb,var(--fg) 9%,var(--bg))}
.many .choose{flex:1;justify-content:flex-start}
.many .choose,.many .choose:enabled:hover{background:none}
.many .choose>svg{display:none}
.tab-go{flex:1;min-width:0;height:26px;padding:4px 8px;justify-content:flex-start;font-weight:500}
.tab-go:enabled:hover{background:none;color:inherit}
.tab:not(.on){--tab:color-mix(in srgb,var(--fg) 4%,var(--bg))}
.tab:not(.on):is(:hover,:focus-within){background:var(--tab);color:var(--fg)}
.pane-head .tab-close{width:18px;height:18px;margin-right:4px;padding:3px}
.pane-head .tab-close svg{width:12px;height:12px}
.tab:not(.on)>.tab-close{position:absolute;right:0;margin:0 4px;background:var(--tab);box-shadow:-4px 0 3px var(--tab)}
.tab:not(.on):not(:hover)>.tab-close:not(:focus-visible){opacity:0;pointer-events:none}
.pane-head .tab-close:enabled:hover{background:color-mix(in srgb,var(--fg) 12%,var(--bg))}
.tab-more{position:relative;flex:none;height:22px;padding:0 6px;font-size:11px;color:var(--muted);background:color-mix(in srgb,var(--fg) 5%,transparent)}
:is(.tab,.tab-more,.session-menu) .dot:is([data-state=waiting],[data-state=blocked]){box-shadow:0 0 0 3px color-mix(in srgb,light-dark(#ad6a09,#f4b961) 28%,transparent)}
.session-menu .tab-state{margin-left:auto;padding-left:12px;font-size:12px;color:var(--muted)}
.extras{display:flex;justify-content:flex-end;gap:${GAP}px;flex:1;min-width:24px;container:extras/inline-size;pointer-events:none}
.extras>*{pointer-events:auto}
@container extras (max-width:75px){.split{display:none}}
@container extras (max-width:49px){.maximize{display:none}}
.many .extras{flex:none;min-width:0;container:none}
@container pane (max-width:470px){.many .find-trigger{display:none}}
@container pane (max-width:430px){.many .maximize{display:none}}
@container pane (max-width:400px){.many .extras{display:none}}
@container pane (max-width:310px){.extras{min-width:19px}.pane-head .find-trigger{width:19px}}
@container pane (max-width:239px){
 .pane-head:not(.many) .choose{padding-inline:3px;gap:2px}
 .pane-head:not(.many):has(.grid-toggle:not([hidden])){gap:1px}
 .pane-head:not(.many):has(.grid-toggle:not([hidden])) .icon{width:19px}
 .many .choose{padding-inline:6px}
 .on>.tab-close{position:absolute;right:0;margin:0 4px;background:var(--tab);box-shadow:-4px 0 3px var(--tab)}
 .on:not(:hover)>.tab-close:not(:focus-visible){opacity:0;pointer-events:none}
}
`;
