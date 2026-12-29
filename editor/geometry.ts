import {
  appendTile,
  leaves,
  MAX_PANES,
  normalizeParts,
  type Axis,
  type Part,
  type Tile,
} from "./tiling";

export type Box = { x: number; y: number; width: number; height: number };
type Size = Pick<Box, "width" | "height">;
type Divider = {
  axis: Axis;
  start: number;
  end: number;
  cross: number;
  span: number;
  pairSpan: number;
  at: number;
  min: number;
  max: number;
  resize: (position: number | "equal") => Tile;
};

const epsilon = 1e-8;

export function minimum(tile: Tile): Size {
  if (typeof tile === "number") return { width: 190, height: 185 };
  const sizes = tile.parts.map(([, child]) => minimum(child));
  const width = sizes.map((size) => size.width);
  const height = sizes.map((size) => size.height);
  return {
    width: tile.axis === "x" ? width.reduce((a, b) => a + b) : Math.max(...width),
    height: tile.axis === "y" ? height.reduce((a, b) => a + b) : Math.max(...height),
  };
}

function pixelsPerWeight(parts: Part[], minima: number[], extent: number) {
  const flexible = parts.map(([weight], i) => ({ weight, min: minima[i] }));
  while (flexible.length) {
    const scale = extent / flexible.reduce((sum, part) => sum + part.weight, 0);
    const index = flexible.findIndex(({ weight, min }) => weight * scale < min);
    if (index < 0) return scale;
    const [fixed] = flexible.splice(index, 1);
    extent -= fixed.min;
  }
  return 0;
}

export function pullColumn(
  root: Tile,
  width: number,
  distance: number,
): { tree: Tile; width: number } | undefined {
  const id = leaves(root).length;
  if (id >= MAX_PANES) return;
  const parts: Part[] =
    typeof root !== "number" && root.axis === "x" ? root.parts.slice() : [[1, root]];
  const minima = parts.map(([, child]) => minimum(child).width);
  const min = minimum(id).width;
  const available = width - minima.reduce((sum, value) => sum + value, 0);
  if (available <= min) return { tree: appendTile(root, id), width: min };

  const scale = pixelsPerWeight(parts, minima, width);
  const size = Math.max(min, Math.min(distance, available));
  let remaining = size;
  for (let i = parts.length - 1; i >= 0 && remaining > epsilon; i--) {
    const [weight, child] = parts[i];
    const extent = weight * scale;
    if (extent <= minima[i]) continue;
    const take = Math.min(remaining, extent - minima[i]);
    parts[i] = [(extent - take) / scale, child];
    remaining -= take;
  }
  parts.push([size / scale, id]);
  return { tree: { axis: "x", parts: normalizeParts(parts) }, width: size };
}

export function geometry(root: Tile, width: number, height: number) {
  const boxes: Box[] = [];
  const dividers: Divider[] = [];
  function place(tile: Tile, box: Box, rebuild: (next: Tile) => Tile) {
    if (typeof tile === "number") {
      boxes[tile] = box;
      return;
    }
    const { axis, parts } = tile;
    const alongX = axis === "x";
    const size = alongX ? "width" : "height";
    const minima = parts.map(([, child]) => minimum(child)[size]);
    const scale = pixelsPerWeight(parts, minima, box[size]);
    const edges = [box[axis]];
    parts.forEach(([weight], i) => edges.push(edges[i] + Math.max(minima[i], weight * scale)));
    edges[parts.length] = box[axis] + box[size];

    const slack = Math.max(0, box[size] - minima.reduce((sum, value) => sum + value, 0));
    const length = (index: number) => edges[index + 1] - edges[index];
    let minimumEdge = box[axis];
    parts.forEach(([weight, child], i) => {
      minimumEdge += minima[i];
      const start = edges[i],
        at = edges[i + 1];
      if (i + 1 < parts.length) {
        const pairSpan = edges[i + 2] - start;
        const min = minimumEdge,
          max = min + slack;
        dividers.push({
          axis,
          start: box[axis],
          end: box[axis] + box[size],
          pairSpan,
          at,
          min,
          max,
          cross: alongX ? box.y : box.x,
          span: alongX ? box.height : box.width,
          resize(position) {
            const next = parts.slice();
            if (position === "equal") {
              const [other, sibling] = parts[i + 1];
              if (weight === other) return root;
              const largerMin = Math.max(minima[i], minima[i + 1]);
              const available = Math.min(pairSpan / 2, pairSpan - largerMin) / scale;
              const fixed = pairSpan - minima[i] - minima[i + 1] < epsilon;
              const equal = fixed ? Math.min((weight + other) / 2, available) : available;
              next[i] = [equal, child];
              next[i + 1] = [equal, sibling];
            } else {
              const delta = Math.max(min, Math.min(position, max)) - at;
              const distance = Math.abs(delta);
              if (distance <= epsilon) return root;
              const step = delta > 0 ? 1 : -1;
              const grow = delta > 0 ? i : i + 1;
              let moved = 0;
              for (let j = grow + step; j >= 0 && j < parts.length; j += step) {
                const extent = length(j);
                const take = Math.min(distance - moved, extent - minima[j]);
                if (take <= epsilon) continue;
                next[j] = [(extent - take) / scale, parts[j][1]];
                moved += take;
                if (distance - moved <= epsilon) break;
              }
              if (!moved) return root;
              next[grow] = [(length(grow) + moved) / scale, parts[grow][1]];
            }
            return rebuild({ axis, parts: normalizeParts(next) });
          },
        });
      }
      place(child, { ...box, [axis]: start, [size]: at - start }, (next) => {
        const updated = parts.slice();
        updated[i] = [weight, next];
        return rebuild({ axis, parts: updated });
      });
    });
  }

  const min = minimum(root);
  place(
    root,
    {
      x: 0,
      y: 0,
      width: Math.max(width, min.width),
      height: Math.max(height, min.height),
    },
    (next) => next,
  );
  return { boxes, dividers };
}

export function neighbor(boxes: Box[], index: number, direction: string) {
  const source = boxes[index];
  if (!source || boxes.length < 2) return index;
  const horizontal = direction === "ArrowLeft" || direction === "ArrowRight";
  const forward = direction === "ArrowRight" || direction === "ArrowDown";
  const along = horizontal ? "x" : "y";
  const length = horizontal ? "width" : "height";
  const across = horizontal ? "y" : "x";
  const span = horizontal ? "height" : "width";
  const edge = source[along] + (forward ? source[length] : 0);
  const start = source[across],
    end = start + source[span];

  function touching(at: number) {
    let best = index;
    let overlap = 0,
      distance = Infinity;
    boxes.forEach((box, i) => {
      const near = box[along] + (forward ? 0 : box[length]);
      if (i === index || Math.abs(near - at) > epsilon) return;
      const low = box[across],
        high = low + box[span];
      const shared = Math.min(end, high) - Math.max(start, low);
      if (shared < epsilon) return;
      const delta = Math.abs(start + end - low - high);
      if (
        shared > overlap + epsilon ||
        (Math.abs(shared - overlap) < epsilon && delta <= distance + epsilon)
      ) {
        best = i;
        overlap = shared;
        distance = delta;
      }
    });
    return best;
  }

  const next = touching(edge);
  if (next !== index || !horizontal) return next;
  return touching(forward ? 0 : Math.max(...boxes.map((box) => box.x + box.width)));
}
