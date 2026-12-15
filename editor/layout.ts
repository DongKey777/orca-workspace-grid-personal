import { geometry, neighbor } from "./geometry";
import type { Tile } from "./tiling";
export { corner, geometry, minimum, type Box } from "./geometry";

export const legacyRows = [[], [1], [2], [3], [2, 2], [3, 2], [3, 3]] as const;
const floor = 15;
const epsilon = 1e-8;

function boundaries(count: number) {
  const rows = legacyRows[count] ?? [];
  const cuts = rows.flatMap((width) =>
    Array.from({ length: width - 1 }, (_, i) => ({
      initial: ((i + 1) * 100) / width,
      first: i === 0,
    })),
  );
  if (rows.length === 2) {
    cuts.push({ first: true, initial: 50 });
  }
  return cuts;
}

export function validSplits(count: number, input: unknown): number[] {
  const cuts = boundaries(count);
  if (
    !Array.isArray(input) ||
    input.length !== cuts.length ||
    !cuts.every(
      ({ first }, i) =>
        Number.isFinite(input[i]) &&
        input[i] >= floor - epsilon &&
        input[i] <= 100 - floor + epsilon &&
        (first || input[i] - input[i - 1] >= floor - epsilon),
    )
  ) {
    return cuts.map((cut) => cut.initial);
  }
  return [...input];
}

function sameShape(a: Tile, b: Tile): boolean {
  if (typeof a === "number" || typeof b === "number") return typeof a === typeof b;
  return (
    a.axis === b.axis &&
    a.parts.length === b.parts.length &&
    a.parts.every(([, child], i) => sameShape(child, b.parts[i][1]))
  );
}

type Drag = {
  index: number;
  id: number;
  offset: number;
  at?: number;
  listeners: AbortController;
};

export function layoutGrid(
  root: HTMLElement,
  cells: HTMLElement[],
  tile: Tile,
  commit: (next: Tile) => void,
) {
  const doc = root.ownerDocument;
  const win = doc.defaultView ?? window;
  const project = (tree: Tile) => geometry(tree, root.clientWidth, root.clientHeight);
  let view = project(tile);
  let drag: Drag | undefined;
  let frame = 0;
  const handles = view.dividers.map(({ axis }, i) => {
    const horizontal = axis === "y";
    const h = doc.createElement("div");
    h.dataset.gridDivider = String(i + 1);
    h.tabIndex = 0;
    h.setAttribute("role", "separator");
    h.setAttribute("aria-label", (horizontal ? "행 높이 조절 " : "열 너비 조절 ") + (i + 1));
    h.setAttribute("aria-orientation", horizontal ? "horizontal" : "vertical");
    h.title = "드래그 또는 방향키로 조절 · Shift로 크게 조절 · 더블클릭으로 두 칸 균등 분할";
    h.style.cssText =
      `position:absolute;z-index:5;touch-action:none;user-select:none;display:grid;place-items:center;outline:none;cursor:${horizontal ? "row" : "col"}-resize;` +
      (horizontal
        ? "height:8px;transform:translateY(-50%)"
        : "width:8px;transform:translateX(-50%)");
    const line = doc.createElement("span");
    line.style.cssText =
      "pointer-events:none;" + (horizontal ? "height:1px;width:100%" : "width:1px;height:100%");
    h.append(line);
    function highlight() {
      const lit = h.matches(":hover, :focus-visible") || drag?.index === i;
      h.style.background = lit ? "var(--hover)" : "transparent";
      line.style.background = lit ? "var(--accent)" : "var(--line)";
    }
    h.onpointerenter = h.onpointerleave = h.onfocus = h.onblur = highlight;
    function pointer(e: PointerEvent) {
      const rect = root.getBoundingClientRect();
      return horizontal
        ? ((e.clientY - rect.top) * root.clientHeight) / rect.height
        : ((e.clientX - rect.left) * root.clientWidth) / rect.width;
    }
    h.onpointerdown = (e) => {
      if (drag || e.button !== 0 || root.classList.contains("dragging")) return;
      e.preventDefault();
      const offset = pointer(e) - view.dividers[i].at;
      if (!Number.isFinite(offset)) return;
      h.setPointerCapture(e.pointerId);
      const listeners = new AbortController();
      drag = { index: i, id: e.pointerId, offset, listeners };
      root.classList.add("resizing");
      const { signal } = listeners;
      win.addEventListener("blur", cancel, { signal });
      doc.addEventListener("visibilitychange", cancel, { signal });
      win.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape" || event.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          cancel();
        },
        { signal, capture: true },
      );
      highlight();
    };
    h.onpointermove = (e) => {
      if (drag?.id !== e.pointerId || drag.index !== i) return;
      drag.at = pointer(e) - drag.offset;
      if (!Number.isFinite(drag.at)) return cancel();
      if (!frame)
        frame = win.requestAnimationFrame(() => {
          frame = 0;
          paint();
        });
    };
    h.onpointerup = (e) => {
      if (drag?.id !== e.pointerId || drag.index !== i) return;
      const { at } = drag;
      release();
      if (at !== undefined) save(i, at);
    };
    h.onlostpointercapture = h.onpointercancel = (e) => {
      if (drag?.id === e.pointerId && drag.index === i) cancel();
    };
    h.ondblclick = () => {
      if (!drag) save(i, "equal");
    };
    h.onkeydown = (e) => {
      if (drag || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const { at, start, end, min, max } = view.dividers[i];
      const step = (end - start) * (e.shiftKey ? 0.1 : 0.02);
      let value: number;
      if (e.key === "Home") value = min;
      else if (e.key === "End") value = max;
      else if (e.key === (horizontal ? "ArrowUp" : "ArrowLeft")) value = at - step;
      else if (e.key === (horizontal ? "ArrowDown" : "ArrowRight")) value = at + step;
      else return;
      e.preventDefault();
      e.stopPropagation();
      save(i, value);
    };
    root.append(h);
    highlight();
    return { h, highlight };
  });

  function release() {
    if (!drag) return;
    const { index, id, listeners } = drag;
    drag = undefined;
    listeners.abort();
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
    root.classList.remove("resizing");
    const { h, highlight } = handles[index];
    if (h.hasPointerCapture(id)) h.releasePointerCapture(id);
    highlight();
  }

  function cancel() {
    release();
    paint();
  }

  function save(index: number, at: number | "equal") {
    const next = view.dividers[index].resize(at);
    if (next === tile) return paint();
    tile = next;
    refresh();
    commit(next);
  }

  function paint() {
    const { boxes, dividers } =
      drag?.at === undefined ? view : project(view.dividers[drag.index].resize(drag.at));
    boxes.forEach(({ x, y, width, height }, i) => {
      Object.assign(cells[i].style, {
        position: "absolute",
        left: x + "px",
        top: y + "px",
        width: width + "px",
        height: height + "px",
      });
    });
    dividers.forEach(({ axis, start, end, at, cross, span, min, max }, i) => {
      const { h } = handles[i];
      h.style.left = (axis === "x" ? at : cross) + "px";
      h.style.top = (axis === "y" ? at : cross) + "px";
      h.style[axis === "x" ? "height" : "width"] = span + "px";
      const percent = (value: number) =>
        String(Math.round(((value - start) * 100) / (end - start)));
      h.setAttribute("aria-valuemin", percent(min));
      h.setAttribute("aria-valuemax", percent(max));
      h.setAttribute("aria-valuenow", percent(at));
    });
  }

  function refresh() {
    view = project(tile);
    paint();
  }

  paint();
  const observer = new ResizeObserver(refresh);
  observer.observe(root);
  return {
    reuse(next: HTMLElement[], tree: Tile) {
      if (drag || next.length !== cells.length || !sameShape(tile, tree)) return false;
      cells = next;
      tile = tree;
      refresh();
      return true;
    },
    neighbor(index: number, direction: string) {
      return neighbor(view.boxes, index, direction);
    },
    dispose() {
      release();
      observer.disconnect();
      for (const { h } of handles) h.remove();
    },
  };
}
