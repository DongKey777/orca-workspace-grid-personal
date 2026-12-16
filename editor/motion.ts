type Pane = { node: HTMLElement; stream: HTMLElement };

const reduced = matchMedia("(prefers-reduced-motion: reduce)");

function center(node: HTMLElement) {
  const { left, top, width, height } = node.style;
  return [parseFloat(left) + parseFloat(width) / 2, parseFloat(top) + parseFloat(height) / 2];
}

export function prepareMove(panes: Pane[]) {
  if (reduced.matches || document.hidden) return;
  const before = new Map(panes.filter((p) => !p.node.hidden).map((p) => [p.node, center(p.node)]));
  return (next: Pane[]) => {
    for (const { node, stream } of next) {
      const from = before.get(node);
      if (!from || node.hidden) continue;
      const [x, y] = center(node);
      const dx = from[0] - x;
      const dy = from[1] - y;
      const distance = Math.hypot(dx, dy);
      if (!(distance > 1)) continue;
      const scale = Math.min(1, 12 / distance);
      stream.animate(
        [
          { translate: `${dx * scale}px ${dy * scale}px`, opacity: 0.86 },
          { translate: "0px 0px", opacity: 1 },
        ],
        { duration: 140, easing: "cubic-bezier(.2,.8,.2,1)" },
      );
    }
  };
}
