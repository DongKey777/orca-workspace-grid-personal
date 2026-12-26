import { geometry } from "./geometry";
import type { Tile } from "./tiling";
export { geometry, minimum, type Box } from "./geometry";

export const legacyRows = [[], [1], [2], [3], [2, 2], [3, 2], [3, 3]] as const;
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

export function validSplits(count: number, input: unknown, minPercent = 15): number[] {
  const cuts = boundaries(count);
  const fits = (width: number) => width > 0 && width + epsilon >= minPercent;
  if (
    !Array.isArray(input) ||
    input.length !== cuts.length ||
    !cuts.every(
      ({ first }, i) =>
        Number.isFinite(input[i]) &&
        fits(input[i]) &&
        fits(100 - input[i]) &&
        (first || fits(input[i] - input[i - 1])),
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
  client: number;
  listeners: AbortController;
};

export function layoutGrid(
  root: HTMLElement,
  cells: HTMLElement[],
  tile: Tile,
  commit: (next: Tile) => void,
  settled: () => void,
) {
  const doc = root.ownerDocument;
  const win = doc.defaultView ?? window;
  const project = () => {
    const width = root.clientWidth,
      height = root.clientHeight;
    return { width, height, ...geometry(tile, width, height) };
  };
  let view = project();
  let painted: ReturnType<typeof geometry> | undefined;
  let drag: Drag | undefined;
  let frame = 0;

  function pointer(index: number, client: number) {
    const rect = root.getBoundingClientRect();
    return view.dividers[index].axis === "y"
      ? ((client - rect.top) * view.height) / rect.height
      : ((client - rect.left) * view.width) / rect.width;
  }

  const handles = view.dividers.map(({ axis }, i) => {
    const horizontal = axis === "y";
    const h = doc.createElement("div");
    h.dataset.gridDivider = String(i + 1);
    h.tabIndex = 0;
    h.setAttribute("role", "separator");
    h.setAttribute("aria-label", (horizontal ? "행 높이 조절 " : "열 너비 조절 ") + (i + 1));
    h.setAttribute("aria-orientation", horizontal ? "horizontal" : "vertical");
    const instructions =
      "드래그 또는 방향키로 가까운 칸부터 조절 · Shift로 크게 조절 · 더블클릭으로 두 칸 균등 분할";
    const limit = horizontal
      ? "이 열의 모든 칸이 최소 높이입니다."
      : "이 행의 모든 칸이 최소 너비입니다.";
    function availability(fixed: boolean) {
      h.title = fixed ? limit + " 공간을 넓히거나 더블클릭으로 비율을 초기화하세요." : instructions;
      if (fixed) h.setAttribute("aria-valuetext", limit);
      else h.removeAttribute("aria-valuetext");
      h.style.cursor = fixed ? "not-allowed" : horizontal ? "row-resize" : "col-resize";
      h.style.touchAction = fixed ? "auto" : "none";
    }
    h.style.cssText =
      "position:absolute;z-index:5;user-select:none;display:grid;place-items:center;outline:none;" +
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
    const coordinate = (e: PointerEvent) => (horizontal ? e.clientY : e.clientX);
    h.onpointerdown = (e) => {
      if (drag || e.button !== 0 || root.classList.contains("dragging")) return;
      const { max, min } = view.dividers[i];
      if (max - min < epsilon) return;
      e.preventDefault();
      const client = coordinate(e);
      const offset = pointer(i, client) - view.dividers[i].at;
      if (!Number.isFinite(offset)) return;
      h.setPointerCapture(e.pointerId);
      const listeners = new AbortController();
      drag = { index: i, id: e.pointerId, client, offset, listeners };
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
      drag.client = coordinate(e);
      if (!frame)
        frame = win.requestAnimationFrame(() => {
          frame = 0;
          paint();
        });
    };
    h.onpointerup = (e) => {
      if (drag?.id !== e.pointerId || drag.index !== i) return;
      const at = pointer(i, coordinate(e)) - drag.offset;
      if (!Number.isFinite(at)) return cancel();
      release();
      save(i, at);
      settled();
    };
    h.onlostpointercapture = h.onpointercancel = (e) => {
      if (drag?.id === e.pointerId && drag.index === i) cancel();
    };
    h.ondblclick = () => {
      if (!drag) save(i, "equal");
    };
    h.onkeydown = (e) => {
      if (drag || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const { at, pairSpan, min, max } = view.dividers[i];
      const step = pairSpan * (e.shiftKey ? 0.1 : 0.02);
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
    return { h, highlight, availability };
  });

  function release() {
    if (!drag) return;
    const { index, id, listeners } = drag;
    drag = undefined;
    listeners.abort();
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
    root.classList.remove("resizing");
    for (const cell of cells) cell.removeAttribute("data-resize-width");
    const { h, highlight } = handles[index];
    if (h.hasPointerCapture(id)) h.releasePointerCapture(id);
    highlight();
  }

  function cancel() {
    release();
    paint();
    settled();
  }

  function save(index: number, at: number | "equal") {
    const next = view.dividers[index].resize(at);
    if (next === tile) return paint();
    tile = next;
    view = { ...view, ...geometry(tile, view.width, view.height) };
    paint();
    commit(next);
  }

  function paint() {
    let next: ReturnType<typeof geometry> = view;
    if (drag) {
      const { index, client, offset } = drag;
      const at = pointer(index, client) - offset;
      if (!Number.isFinite(at)) return cancel();
      const preview = view.dividers[index].resize(at);
      if (preview !== tile) next = geometry(preview, view.width, view.height);
    }
    if (next === painted) return;
    next.boxes.forEach(({ x, y, width, height }, i) => {
      const before = painted?.boxes[i];
      const style = cells[i].style;
      if (!before) style.position = "absolute";
      if (before?.x !== x) style.left = x + "px";
      if (before?.y !== y) style.top = y + "px";
      if (before?.width !== width) {
        if (drag) cells[i].toggleAttribute("data-resize-width", true);
        style.width = width + "px";
      }
      if (before?.height !== height) style.height = height + "px";
    });
    next.dividers.forEach(({ axis, start, end, at, cross, span, min, max }, i) => {
      const before = painted?.dividers[i];
      const { h } = handles[i];
      const fixed = max - min < epsilon;
      if (!before || before.max - before.min < epsilon !== fixed) handles[i].availability(fixed);
      if (before?.at !== at) h.style[axis === "x" ? "left" : "top"] = at + "px";
      if (before?.cross !== cross) h.style[axis === "x" ? "top" : "left"] = cross + "px";
      if (before?.span !== span) h.style[axis === "x" ? "height" : "width"] = span + "px";
      const rangeChanged = before?.start !== start || before.end !== end;
      const percent = (name: string, value: number) => {
        const text = String(Math.round(((value - start) * 100) / (end - start)));
        if (h.getAttribute(name) !== text) h.setAttribute(name, text);
      };
      if (rangeChanged || before.min !== min) percent("aria-valuemin", min);
      if (rangeChanged || before.max !== max) percent("aria-valuemax", max);
      if (rangeChanged || before.at !== at) percent("aria-valuenow", at);
    });
    painted = next;
  }

  function refresh() {
    view = project();
    paint();
  }

  paint();
  const observer = new ResizeObserver(refresh);
  observer.observe(root);
  return {
    reuse(next: HTMLElement[], tree: Tile) {
      if (drag || next.length !== cells.length || !sameShape(tile, tree)) return false;
      if (next.some((node, i) => node !== cells[i])) painted = undefined;
      cells = next;
      tile = tree;
      refresh();
      return true;
    },
    dispose() {
      release();
      observer.disconnect();
      for (const { h } of handles) h.remove();
    },
  };
}
