import { canOrder, manualId, moveInList } from "./manual-order";
import type { ManualOrder, Session, SessionOrder } from "./protocol";
import { pinned } from "./session-actions";
import type { Project, Worktree } from "./session-tree";

type Siblings = readonly (Project | Worktree | Session)[];

type Handle = {
  element: HTMLElement;
  id: string;
  kind: keyof ManualOrder;
  peers: Handle[];
  siblings: Siblings;
};

export function manualList(
  list: HTMLElement,
  change: (next: SessionOrder) => void,
  notify: (message: string) => void,
) {
  const handles = new Map<HTMLElement, Handle>();
  const groups = new Map<Siblings, { fixed: Handle[]; rest: Handle[] }>();
  let order: SessionOrder;
  let cancelPress: (() => void) | undefined;
  let ignoreClick = false;

  function start(next: SessionOrder) {
    cancelPress?.();
    for (const element of handles.keys()) {
      delete element.dataset.reorder;
      element.removeAttribute("aria-keyshortcuts");
    }
    handles.clear();
    groups.clear();
    order = next;
  }
  function add(
    element: HTMLElement,
    kind: keyof ManualOrder,
    row: Project | Worktree | Session,
    siblings: Siblings,
  ) {
    if ((kind === "projects" ? order.projectOrderBy : order.sortBy) !== "manual") return;
    const id = manualId(kind, row);
    if (!id) return;
    let group = groups.get(siblings);
    if (!group) {
      group = { fixed: [], rest: [] };
      groups.set(siblings, group);
    }
    const peers = kind === "chats" && pinned.has(id) ? group.fixed : group.rest;
    const handle = { element, id, kind, peers, siblings };
    peers.push(handle);
    function enable(item: Handle) {
      handles.set(item.element, item);
      item.element.dataset.reorder = kind;
      item.element.setAttribute("aria-keyshortcuts", "Alt+Shift+ArrowUp Alt+Shift+ArrowDown");
    }
    if (peers.length === 2) enable(peers[0]);
    if (peers.length > 1) enable(handle);
  }
  function move(source: Handle, target: Handle) {
    const { kind, peers, id } = source;
    const to = peers.indexOf(target);
    const index = to + Number(to > peers.indexOf(source));
    const visible = peers.map((row) => row.id);
    const all = source.siblings.flatMap((item) => {
      const key = manualId(kind, item);
      if (!key || (kind === "chats" && pinned.has(key) !== pinned.has(id))) return [];
      return [key];
    });
    if (!canOrder(kind, all))
      return notify("이 그룹은 항목이 너무 많거나 구분할 수 없어 수동 순서를 저장할 수 없어요.");
    const next = moveInList(order, kind, visible, id, index, all);
    if (next !== order) change(next);
  }
  function keydown(e: KeyboardEvent, row?: HTMLElement) {
    if (
      !e.isTrusted ||
      e.isComposing ||
      e.keyCode === 229 ||
      !e.altKey ||
      !e.shiftKey ||
      e.metaKey ||
      e.ctrlKey ||
      (e.key !== "ArrowUp" && e.key !== "ArrowDown")
    )
      return false;
    const source = row && handles.get(row);
    if (!source) return false;
    e.preventDefault();
    e.stopPropagation();
    const { peers } = source;
    const target = peers[peers.indexOf(source) + (e.key === "ArrowDown" ? 1 : -1)];
    if (target && !e.repeat && !cancelPress) move(source, target);
    return true;
  }

  list.addEventListener(
    "click",
    (event) => {
      if (!ignoreClick || !event.detail) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  list.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    cancelPress?.();
    ignoreClick = false;
    if (
      !event.isTrusted ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      !(event.target instanceof Element)
    )
      return;
    const row = event.target.closest<HTMLElement>("[data-reorder]");
    if (!row) return;
    const source = handles.get(row);
    if (source) track(event, source);
  });

  function track(event: PointerEvent, source: Handle) {
    const row = source.element;
    const { pointerId, clientX, clientY } = event;
    const life = new AbortController();
    const capture = { signal: life.signal, capture: true };
    let target: Handle | undefined;
    let scroll = 0;
    let point = event;
    function clearTarget() {
      if (target) delete target.element.dataset.insert;
      target = undefined;
    }
    function stop() {
      life.abort();
      cancelPress = undefined;
      cancelAnimationFrame(scroll);
      clearTarget();
      delete list.dataset.reordering;
      delete row.dataset.moving;
      if (row.hasPointerCapture(pointerId)) row.releasePointerCapture(pointerId);
    }
    cancelPress = stop;
    function hit() {
      const node = document.elementFromPoint(point.clientX, point.clientY);
      if (!node || !list.contains(node)) return;
      const element =
        source.kind === "projects"
          ? node
              .closest(".picker-project,.rail-project")
              ?.querySelector<HTMLElement>("[data-reorder=projects]")
          : source.kind === "workspaces"
            ? node.closest(".lineage-card")?.querySelector<HTMLElement>("[data-reorder=workspaces]")
            : node.closest<HTMLElement>("[data-reorder=chats]");
      const here = element && handles.get(element);
      if (here && here !== source && here.peers === source.peers) return here;
    }
    function preview() {
      cancelAnimationFrame(scroll);
      clearTarget();
      const bounds = list.getBoundingClientRect();
      const { clientX: x, clientY: y } = point;
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return;
      const step = y < bounds.top + 16 ? -9 : y > bounds.bottom - 16 ? 9 : 0;
      if (
        step &&
        (step < 0 ? list.scrollTop > 0 : list.scrollTop + list.clientHeight < list.scrollHeight)
      ) {
        list.scrollTop += step;
        scroll = requestAnimationFrame(preview);
      }
      target = hit();
      if (!target) return;
      const { peers } = target;
      target.element.dataset.insert =
        peers.indexOf(source) < peers.indexOf(target) ? "after" : "before";
    }
    window.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerId !== pointerId) return;
        if (!(e.buttons & 1) || !row.isConnected) return stop();
        if (!ignoreClick) {
          if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 5) return;
          ignoreClick = true;
          row.setPointerCapture(pointerId);
          row.dataset.moving = "";
          list.dataset.reordering = "";
        }
        point = e;
        preview();
        e.stopPropagation();
      },
      capture,
    );
    window.addEventListener(
      "pointerup",
      (e) => {
        if (e.pointerId !== pointerId) return;
        point = e;
        const drop = target && hit() === target ? target : undefined;
        stop();
        if (drop) move(source, drop);
      },
      capture,
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
        ignoreClick = true;
        stop();
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      capture,
    );
    const lost = (e: PointerEvent) => {
      if (e.pointerId === pointerId) stop();
    };
    window.addEventListener("pointercancel", lost, capture);
    window.addEventListener("lostpointercapture", lost, capture);
    window.addEventListener("blur", stop, { signal: life.signal });
    window.addEventListener("resize", stop, capture);
    document.addEventListener("visibilitychange", stop, capture);
  }

  return { start, add, keydown, cancel: () => cancelPress?.() };
}

export const reorderCss = `
:is(.picker,.session-rail) [data-reorder]{cursor:grab;user-select:none}
[data-reorder]::before{content:"";width:7px;height:12px;flex:none;background:radial-gradient(currentColor 1px,transparent 1.2px) 0 0/4px 4px;opacity:.45}
[data-reorder]:hover::before{opacity:.92}
[data-reordering],[data-reordering] [data-reorder]{cursor:grabbing}
[data-reordering] [data-moving]{opacity:.5}
:is(.picker,.session-rail) [data-insert=before]{box-shadow:inset 0 2px var(--fg)}
:is(.picker,.session-rail) [data-insert=after]{box-shadow:inset 0 -2px var(--fg)}
`;
