import type { Box } from "./layout";
import type { Drop } from "./tiling";

type Pane = Box & { slot: number; header: number };
type Point = { x: number; y: number };
type Actions = {
  canDrag: () => boolean;
  preview: (drop: Drop) => Box | undefined;
  move: (drop: Drop) => void;
  cancel: () => void;
};

export function paneDrop(
  panes: readonly Pane[],
  from: number,
  point: Point,
  alt = false,
): Drop | undefined {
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
  if (y < 0) {
    if (own) return;
    return { target, zone: x < width / 2 ? "left" : "right" };
  }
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
  return own || alt ? { target, zone, outer: true } : { target, zone };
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
};

function showDrag(
  handle: HTMLButtonElement,
  owner: HTMLElement,
  root: HTMLElement,
  stage: HTMLElement,
  down: PointerEvent,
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
      };
    },
  );
  const tab = handle.getBoundingClientRect();
  const offsetX = down.target === handle.parentElement ? tab.width / 2 : down.clientX - tab.left;
  const offsetY = down.clientY - tab.top;
  const ghost = document.createElement("div");
  ghost.className = "grid-drag-tab";
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.width = Math.max(94, tab.width) + "px";
  ghost.style.height = tab.height + "px";
  ghost.append(...Array.from(handle.childNodes, (node) => node.cloneNode(true)));

  const overlay = document.createElement("div");
  overlay.setAttribute("role", "status");
  const label = document.createElement("span");
  const title = document.createElement("bdi");
  const action = document.createTextNode("");
  label.append(title, action);
  overlay.append(label);
  let anchor: HTMLElement | null = null;
  owner.classList.add("drag-origin");
  root.classList.add("dragging");
  document.body.append(ghost);

  let point = down;
  let drawn: PointerEvent | undefined;
  let alt = down.altKey;
  let current: Drop | undefined;
  let frame = 0;
  function sameTarget(next: Drop | undefined) {
    return (
      next?.target === current?.target &&
      next?.zone === current?.zone &&
      next?.outer === current?.outer
    );
  }
  function target(event: PointerEvent, outer: boolean) {
    const x = event.clientX - view.left;
    const y = event.clientY - view.top;
    if (x < 0 || x > width || y < 0 || y > height) return;
    return paneDrop(panes, from, { x: x + stage.scrollLeft, y: y + stage.scrollTop }, outer);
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
      const box = next && actions.preview(next);
      anchor?.removeAttribute("data-drop-target");
      anchor = null;
      if (next && box) {
        overlay.dataset.gridDrop = next.zone;
        overlay.toggleAttribute("data-outer", !!next.outer);
        overlay.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px`;
        if (!next.outer) {
          anchor = root.querySelector<HTMLElement>(
            '.pane[data-slot="' + next.target + '"] .choose',
          );
          anchor?.setAttribute("data-drop-target", "");
        }
        title.textContent = anchor?.querySelector(".clip")?.textContent ?? "";
        action.data = (next.outer ? "맨 " : "") + labels[next.zone];
        if (!overlay.isConnected) root.append(overlay);
      } else overlay.remove();
    }
    if (drawn !== point) {
      ghost.style.transform = `translate3d(${point.clientX - offsetX}px,${point.clientY - offsetY}px,0)`;
      drawn = point;
    }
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
    owner.classList.remove("drag-origin");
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
      return next && actions.preview(next) ? next : undefined;
    },
  };
}

export function dragTitle(handle: HTMLButtonElement, owner: HTMLElement, actions: Actions) {
  let cancelPress: (() => void) | undefined;
  let ignoreClick = false;
  function afterDrag(event: MouseEvent) {
    if (ignoreClick && event.detail && handle.parentElement?.contains(event.target as Node)) {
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
      const head = handle.parentElement;
      const grab =
        down.target === head ? head : handle.contains(down.target as Node) ? handle : null;
      const root = owner.parentElement,
        stage = root?.parentElement;
      if (
        !grab ||
        !root ||
        !stage ||
        handle.disabled ||
        root.classList.contains("dragging") ||
        !actions.canDrag()
      )
        return;

      const controller = new AbortController();
      const { signal } = controller;
      const capture = { signal, capture: true };
      const id = down.pointerId;
      let drag: ReturnType<typeof showDrag> | undefined;
      let confirmation: number | undefined;
      const finish = (drop?: Drop) => {
        if (signal.aborted) return;
        cancelPress = undefined;
        window.clearTimeout(confirmation);
        controller.abort();
        if (grab.hasPointerCapture(id)) grab.releasePointerCapture(id);
        if (drop) actions.move(drop);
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
          if (!actions.canDrag() || !grab.isConnected || root.classList.contains("dragging"))
            return cancel();
          drag = showDrag(handle, owner, root, stage, down, actions, signal);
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
          finish(
            drag && grab.isConnected && !handle.disabled && actions.canDrag()
              ? drag.drop(event)
              : undefined,
          );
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
 .dragging,.dragging .pane-head,.dragging .choose{cursor:grabbing!important;user-select:none}
 .drag-origin .choose{opacity:.5}
 .dragging .choose[data-drop-target]{color:var(--fg);background:rgba(59,130,246,.15);box-shadow:inset 0 0 0 1px rgba(59,130,246,.55)}
 .grid-drag-tab{position:fixed;top:0;left:0;z-index:10001;pointer-events:none;will-change:transform;display:flex;align-items:center;gap:5px;padding:4px 8px;border:1px solid var(--line);border-radius:6px;background:var(--orca-popover,var(--bg));color:var(--fg);box-shadow:0 4px 16px #0002,0 1px 3px #0002;font-size:12px;font-weight:500;white-space:nowrap}
 .grid-drag-tab svg{width:13px;height:13px;color:var(--muted)}
 [data-grid-drop]{position:absolute;z-index:9;pointer-events:none;display:flex;align-items:flex-start;justify-content:center;border:2px solid rgba(59,130,246,.5);border-radius:6px;background:rgba(59,130,246,.2)}
 [data-grid-drop=center]{border-style:dashed}
 [data-grid-drop] span{position:sticky;top:44px;left:8px;right:8px;margin-top:12px;padding:3px 9px;display:flex;align-items:center;gap:6px;max-width:calc(100% - 16px);font-size:11px;font-weight:500;white-space:nowrap;color:var(--fg);background:var(--orca-popover,var(--bg));border-radius:6px;box-shadow:0 1px 6px #0002}
 [data-grid-drop] bdi{overflow:hidden;text-overflow:ellipsis;color:var(--muted)}
 [data-grid-drop] bdi:empty{display:none}
`;
