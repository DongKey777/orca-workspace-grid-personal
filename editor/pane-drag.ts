import type { Box } from "./layout";
import type { TabDrop } from "./tabs";
import type { Drop } from "./tiling";

/** A tab on screen. `at` is its place among all tabs of the pane, folded ones included. */
type TabBox = { at: number; x: number; width: number };
type Pane = Box & { slot: number; header: number; tabs: readonly TabBox[] };
type Point = { x: number; y: number };
/** `mark` is where the insertion mark goes. An empty pane has none. */
type Place = TabDrop & { mark?: number };
/** `tab` is the id of the dragged tab. Without it the whole pane is dragged. */
type Actions = {
  canDrag: (tab?: string) => boolean;
  preview: (drop: TabDrop, tab?: string) => Box | undefined;
  move: (drop: TabDrop, tab?: string) => void;
  cancel: () => void;
};

function stripDrop({ slot: target, tabs }: Pane, x: number): Place {
  const next = tabs.find((tab) => x < tab.x + tab.width / 2);
  if (next) return { target, zone: "strip", at: next.at, mark: next.x - 1 };
  const last = tabs[tabs.length - 1];
  if (!last) return { target, zone: "strip", at: 0 };
  return { target, zone: "strip", at: last.at + 1, mark: last.x + last.width + 1 };
}

/** `apart` drags one of several tabs, so its own pane stays where it is and is a target too. */
export function paneDrop(
  panes: readonly Pane[],
  from: number,
  point: Point,
  alt = false,
  apart = false,
): Place | undefined {
  let nearest: Pane | undefined;
  let reach = 6;
  for (const pane of panes) {
    const dx = Math.max(pane.x - point.x, 0, point.x - pane.x - pane.width);
    const dy = Math.max(pane.y - point.y, 0, point.y - pane.y - pane.height);
    const distance = Math.hypot(dx, dy);
    if (distance > reach) continue;
    nearest = pane;
    if (!distance) break;
    reach = distance;
  }
  if (!nearest) return;
  const { slot: target, width, height, header } = nearest;
  const own = from === target;
  const x = point.x - nearest.x;
  const y = point.y - nearest.y - header;
  if (y < 0) return own && !apart ? undefined : stripDrop(nearest, point.x);
  if (own && y < 18) return;
  const body = height - header;
  const bottom = y > body * 0.8;
  const pullStraightDown = own && bottom;
  let zone: Drop["zone"];
  if (pullStraightDown) zone = "down";
  else if (x < width * 0.2) zone = "left";
  else if (x > width * 0.8) zone = "right";
  else if (y < body * 0.2) zone = "up";
  else if (bottom) zone = "down";
  else return own ? undefined : { target, zone: "center" };
  return (own && !apart) || alt ? { target, zone, outer: true } : { target, zone };
}

export function scrollStep(at: number, size: number) {
  if (at < 0 || at > size) return 0;
  const band = Math.min(36, size / 3);
  const distance = Math.min(at, size - at);
  if (distance >= band) return 0;
  const speed = Math.ceil((1 - distance / band) * 14);
  return at < band ? -speed : speed;
}

type Sample = Pick<PointerEvent, "clientX" | "clientY" | "timeStamp">;

// Orca waits for a second sample or 50 ms because the first move after focus can be stale.
export function dragDelay(down: Sample, event: Sample, sampled: boolean) {
  if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) <= 12) return;
  return sampled ? 0 : Math.max(0, 50 - (event.timeStamp - down.timeStamp));
}

const labels = {
  left: "왼쪽에 놓기",
  right: "오른쪽에 놓기",
  up: "위에 놓기",
  down: "아래에 놓기",
  center: "위치 교환",
  strip: "탭으로 추가",
};

function showDrag(
  handle: HTMLButtonElement,
  owner: HTMLElement,
  root: HTMLElement,
  stage: HTMLElement,
  down: PointerEvent,
  tab: string | undefined,
  actions: Actions,
  signal: AbortSignal,
) {
  const from = Number(owner.dataset.slot);
  const origin = root.getBoundingClientRect();
  const view = stage.getBoundingClientRect();
  const width = stage.clientWidth,
    height = stage.clientHeight;
  const panes = Array.from(
    root.querySelectorAll<HTMLElement>(":scope > .pane[data-slot]:not([hidden])"),
    (pane) => {
      const box = pane.getBoundingClientRect();
      return {
        slot: Number(pane.dataset.slot),
        x: box.left - origin.left,
        y: box.top - origin.top,
        width: box.width,
        height: box.height,
        header: pane.querySelector(".pane-head")!.getBoundingClientRect().height,
        // Read when needed, because a new title or state changes the widths during a drag.
        get tabs() {
          const shift = box.left - origin.left - pane.getBoundingClientRect().left;
          return Array.from(pane.querySelectorAll(".pane-head [data-tab]"), (node, at) => {
            const { left, width } = node.getBoundingClientRect();
            return { at, x: left + shift, width };
          }).filter(({ width }) => width);
        },
      };
    },
  );
  const grabbed = handle.getBoundingClientRect();
  const offsetX = handle.contains(down.target as Node)
    ? down.clientX - grabbed.left
    : grabbed.width / 2;
  const offsetY = down.clientY - grabbed.top;
  const ghost = document.createElement("div");
  ghost.className = "grid-drag-tab";
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.width = Math.max(94, grabbed.width) + "px";
  ghost.style.height = grabbed.height + "px";
  for (const node of handle.children)
    if (node.checkVisibility()) ghost.append(node.cloneNode(true));

  const overlay = document.createElement("div");
  overlay.setAttribute("role", "status");
  const label = document.createElement("span");
  const title = document.createElement("bdi");
  const action = document.createTextNode("");
  label.append(title, action);
  const mark = document.createElement("i");
  overlay.append(label, mark);
  let anchor: HTMLElement | null = null;
  const lifted = handle.closest(tab ? ".tab" : ".tab-strip");
  lifted?.classList.add("drag-origin");
  root.classList.add("dragging");
  document.body.append(ghost);

  let point = down;
  let alt = down.altKey;
  let current: Place | undefined;
  let frame = 0;
  const apart = () => !!tab && !!handle.closest(".many");
  const sameTarget = (next: Place | undefined) => JSON.stringify(next) === JSON.stringify(current);
  const paneOf = ({ target }: Place) => panes.find(({ slot }) => slot === target)!;
  function target(event: PointerEvent, outer: boolean) {
    const x = event.clientX - view.left;
    const y = event.clientY - view.top;
    if (x < 0 || x > width || y < 0 || y > height) return;
    const at = { x: x + stage.scrollLeft, y: y + stage.scrollTop };
    return paneDrop(panes, from, at, outer, apart());
  }
  function show(next: Place, result: Box) {
    const pane = paneOf(next);
    const own = next.target === from;
    const strip = next.zone === "strip";
    const outer = !strip && !!next.outer;
    const { x, y, width, height } = strip ? { ...pane, height: pane.header } : result;
    overlay.dataset.gridDrop = next.zone;
    overlay.toggleAttribute("data-outer", outer);
    overlay.style.cssText = `left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
    mark.hidden = next.mark === undefined;
    if (next.mark !== undefined) mark.style.left = next.mark - x + "px";
    if (!strip && !outer && !own) {
      anchor = root.querySelector<HTMLElement>('.pane[data-slot="' + next.target + '"] .choose');
      anchor?.setAttribute("data-drop-target", "");
    }
    const beside = pane.tabs.length ? anchor?.querySelector(".clip")?.textContent : "";
    title.textContent = beside ?? "";
    action.data = (outer ? "맨 " : "") + labels[next.zone];
    if (strip && own) action.data = "탭 순서 바꾸기";
    // An empty pane has nothing to give back to a pane that keeps other tabs.
    if (next.zone === "center" && apart() && !pane.tabs.length) action.data = "여기로 옮기기";
    if (!overlay.isConnected) root.append(overlay);
  }
  function paint() {
    frame = 0;
    const x = point.clientX - view.left,
      y = point.clientY - view.top;
    if (x >= 0 && x <= width && y >= 0 && y <= height) {
      const dx = scrollStep(x, width),
        dy = scrollStep(y, height);
      if (dx || dy) stage.scrollBy(dx, dy);
    }
    const next = target(point, alt);
    if (!sameTarget(next)) {
      current = next;
      const result = next && actions.preview(next, tab);
      anchor?.removeAttribute("data-drop-target");
      anchor = null;
      if (next && result) show(next, result);
      else overlay.remove();
    }
    let top = point.clientY - offsetY;
    // Below the header, where it does not cover the tabs around the mark.
    if (next?.zone === "strip") {
      const pane = paneOf(next);
      top = view.top - stage.scrollTop + pane.y + pane.header + 6;
    }
    ghost.style.transform = `translate3d(${point.clientX - offsetX}px,${top}px,0)`;
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(paint);
  }
  stage.addEventListener("scroll", schedule, { signal });
  signal.addEventListener("abort", () => {
    if (frame) cancelAnimationFrame(frame);
    anchor?.removeAttribute("data-drop-target");
    overlay.remove();
    ghost.remove();
    lifted?.classList.remove("drag-origin");
    root.classList.remove("dragging");
  });
  return {
    update(event: PointerEvent | KeyboardEvent) {
      if ("clientX" in event) point = event;
      alt = event.altKey;
      schedule();
    },
    drop(event: PointerEvent) {
      const next = target(event, event.altKey);
      if (sameTarget(next) && overlay.isConnected) return next;
      return next && actions.preview(next, tab) ? next : undefined;
    },
  };
}

/** Tabs drag themselves. The empty part of the header drags the pane, with `shown` as its title. */
export function dragTitle(shown: HTMLButtonElement, owner: HTMLElement, actions: Actions) {
  const head = shown.closest(".pane-head")!;
  let cancelPress: (() => void) | undefined;
  let ignoreClick = false;
  function afterDrag(event: MouseEvent) {
    if (ignoreClick && event.detail && head.contains(event.target as Node)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  owner.addEventListener("click", afterDrag, true);
  owner.addEventListener("dblclick", afterDrag, true);
  owner.addEventListener(
    "pointerdown",
    (down) => {
      if (cancelPress || !down.isPrimary || down.button !== 0) return;
      ignoreClick = false;
      const whole = down.target === head;
      const handle = whole
        ? shown
        : (down.target as Element).closest<HTMLButtonElement>(".choose,.tab-go");
      const grab = whole ? head : handle;
      const tab = whole ? undefined : handle?.closest<HTMLElement>("[data-tab]")?.dataset.tab;
      const allowed = () => !!grab?.isConnected && !handle?.disabled && actions.canDrag(tab);
      const root = owner.parentElement,
        stage = root?.parentElement;
      if (!handle || !grab || !root || !stage || root.classList.contains("dragging") || !allowed())
        return;

      const controller = new AbortController();
      const { signal } = controller;
      const capture = { signal, capture: true };
      const id = down.pointerId;
      let drag: ReturnType<typeof showDrag> | undefined;
      let confirmation: number | undefined;
      const finish = (drop?: TabDrop) => {
        if (signal.aborted) return;
        cancelPress = undefined;
        window.clearTimeout(confirmation);
        controller.abort();
        if (grab.hasPointerCapture(id)) grab.releasePointerCapture(id);
        if (drop) actions.move(drop, tab);
        else if (drag) actions.cancel();
      };
      const cancel = () => finish();
      cancelPress = cancel;
      grab.setPointerCapture(id);
      const move = (event: PointerEvent) => {
        if (!drag) {
          const wait = dragDelay(down, event, confirmation !== undefined);
          window.clearTimeout(confirmation);
          confirmation = undefined;
          if (wait === undefined) return;
          if (wait) {
            confirmation = window.setTimeout(() => move(event), wait);
            return;
          }
          ignoreClick = true;
          if (!allowed() || root.classList.contains("dragging")) return cancel();
          drag = showDrag(handle, owner, root, stage, down, tab, actions, signal);
          const changes = new MutationObserver(() => {
            if (!handle.isConnected || owner.parentElement !== root || root.parentElement !== stage)
              cancel();
          });
          for (let node = handle.parentElement; node; node = node.parentElement)
            changes.observe(node, { childList: true });
          signal.addEventListener("abort", () => changes.disconnect());
        }
        drag.update(event);
      };
      window.addEventListener(
        "pointermove",
        (event) => {
          if (event.pointerId !== id) return;
          if (!(event.buttons & 1)) return cancel();
          move(event);
        },
        capture,
      );
      window.addEventListener(
        "pointerup",
        (event) => {
          if (event.pointerId !== id) return;
          if (confirmation !== undefined) move(event);
          finish(drag && allowed() ? drag.drop(event) : undefined);
        },
        capture,
      );
      const lost = (event: PointerEvent) => {
        if (event.pointerId === id) cancel();
      };
      window.addEventListener("pointercancel", lost, capture);
      window.addEventListener("lostpointercapture", lost, capture);
      const key = (event: KeyboardEvent) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Alt") drag?.update(event);
        if (event.key === "Escape" && event.type === "keydown") {
          event.preventDefault();
          event.stopImmediatePropagation();
          ignoreClick = true;
          cancel();
        }
      };
      window.addEventListener("keydown", key, capture);
      window.addEventListener("keyup", key, capture);
      window.addEventListener("blur", cancel, { signal });
      window.addEventListener("resize", cancel, { signal });
      document.addEventListener("visibilitychange", cancel, { signal });
      document.addEventListener("compositionstart", cancel, capture);
    },
    true,
  );
  return () => cancelPress?.();
}

export const dragCss = `
 .pane-head{touch-action:none}
 .grid.dragging{overflow:clip}
 .dragging,.dragging :is(.pane-head,.choose,.tab-go){cursor:grabbing!important;user-select:none}
 .drag-origin{opacity:.5}
 .dragging .choose[data-drop-target]{color:var(--fg);background:rgba(59,130,246,.15);box-shadow:inset 0 0 0 1px rgba(59,130,246,.55)}
 .grid-drag-tab{position:fixed;top:0;left:0;z-index:10001;pointer-events:none;will-change:transform;display:flex;align-items:center;gap:5px;padding:4px 8px;border:1px solid var(--line);border-radius:6px;background:var(--orca-popover,var(--bg));color:var(--fg);box-shadow:0 4px 16px #0002,0 1px 3px #0002;font-size:12px;font-weight:500;letter-spacing:normal;white-space:nowrap}
 .grid-drag-tab svg{width:13px;height:13px;color:var(--muted)}
 [data-grid-drop]{position:absolute;z-index:9;pointer-events:none;display:flex;align-items:flex-start;justify-content:center;border:2px solid rgba(59,130,246,.5);border-radius:6px;background:rgba(59,130,246,.2)}
 [data-grid-drop=center]{border-style:dashed}
 [data-grid-drop] i{position:absolute;top:2px;bottom:2px;width:3px;margin-left:-3.5px;border-radius:2px;background:rgb(59,130,246)}
 [data-grid-drop] span{position:sticky;top:44px;left:8px;right:8px;margin-top:12px;padding:3px 9px;display:flex;align-items:center;gap:6px;max-width:calc(100% - 16px);font-size:11px;font-weight:500;white-space:nowrap;color:var(--fg);background:var(--orca-popover,var(--bg));border-radius:6px;box-shadow:0 1px 6px #0002}
 [data-grid-drop=strip] span{position:absolute;top:100%;left:auto;right:auto;margin-top:38px}
 [data-grid-drop] bdi{overflow:hidden;text-overflow:ellipsis;color:var(--muted)}
 [data-grid-drop] bdi:empty{display:none}
`;
