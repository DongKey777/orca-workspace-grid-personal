export type Axis = "x" | "y";
export type Tile = number | Group;
export type Part = [weight: number, tile: Tile];
export type Group = { axis: Axis; parts: Part[] };
export type Drop = {
  target: number;
  zone: "left" | "right" | "up" | "down" | "center";
  outer?: boolean;
};

export const MAX_PANES = 8;

function validWeight(weight: unknown): weight is number {
  return typeof weight === "number" && weight >= Number.EPSILON && weight <= 1 / Number.EPSILON;
}

function isList(value: unknown): value is unknown[] {
  return (
    Array.isArray(value) && value.length <= MAX_PANES && Object.keys(value).length === value.length
  );
}

function isGroupRecord(node: unknown): node is { axis: unknown; parts: unknown } {
  if (!node || typeof node !== "object" || Array.isArray(node)) return false;
  const keys = Object.keys(node);
  return keys.length === 2 && keys.includes("axis") && keys.includes("parts");
}

export function readTile(value: unknown, count: number): Tile | undefined {
  if (!Number.isInteger(count) || count < 1 || count > MAX_PANES) return;
  let slot = 0;
  function read(node: unknown, parent?: Axis, depth = 0): Tile | undefined {
    if (typeof node === "number") return Object.is(node, slot) && slot < count ? slot++ : undefined;
    if (depth >= count - 1 || !isGroupRecord(node)) return;
    const { axis, parts } = node;
    if (
      (axis !== "x" && axis !== "y") ||
      axis === parent ||
      !isList(parts) ||
      parts.length < 2 ||
      parts.length > count
    )
      return;
    const children: Part[] = [];
    for (const part of parts) {
      if (!isList(part) || part.length !== 2 || !validWeight(part[0])) return;
      const child = read(part[1], axis, depth + 1);
      if (child === undefined) return;
      children.push([part[0], child]);
    }
    return { axis, parts: children };
  }
  const tile = read(value);
  return slot === count ? tile : undefined;
}

export function columns(n: number, weights?: readonly number[]): Tile {
  if (!Number.isInteger(n) || n <= 1) return 0;
  const widths = weights?.length === n && weights.every(validWeight) ? weights : undefined;
  return {
    axis: "x",
    parts: Array.from({ length: Math.min(n, MAX_PANES) }, (_, i) => [widths?.[i] ?? 1, i]),
  };
}

export function flat(tile: Tile): boolean {
  return (
    typeof tile === "number" ||
    (tile.axis === "x" && tile.parts.every(([, child]) => typeof child === "number"))
  );
}

export function leaves(tile: Tile): number[] {
  return typeof tile === "number" ? [tile] : tile.parts.flatMap(([, child]) => leaves(child));
}

export function equalize(tile: Tile): Tile {
  if (typeof tile === "number") return tile;
  return { axis: tile.axis, parts: tile.parts.map(([, child]) => [1, equalize(child)]) };
}

function total(parts: Part[]): number {
  return parts.reduce((sum, [weight]) => sum + weight, 0);
}

export function normalizeParts(parts: Part[]): Part[] {
  if (parts.every(([w]) => validWeight(w))) return parts;
  const sum = total(parts);
  return parts.map(([w, child]) => [Math.max(Number.EPSILON, w / sum), child]);
}

function group(axis: Axis, parts: Part[]): Tile {
  if (parts.length === 1) return parts[0][1];
  const children = parts.flatMap<Part>((part) => {
    const [weight, tile] = part;
    if (typeof tile === "number" || tile.axis !== axis) return [part];
    const scale = weight / total(tile.parts);
    return tile.parts.map<Part>(([w, child]) => [scale * w, child]);
  });
  return { axis, parts: normalizeParts(children) };
}

function rewrite(tile: Tile, edit: (tile: Tile) => Tile): Tile {
  const next = edit(tile);
  if (next !== tile || typeof tile === "number") return next;
  return group(
    tile.axis,
    tile.parts.map(([w, child]) => [w, rewrite(child, edit)]),
  );
}

export function renumber(tile: Tile): Tile {
  let slot = 0;
  return rewrite(tile, (node) => (typeof node === "number" ? slot++ : node));
}

function parent(tile: Tile, id: number): Group | undefined {
  if (typeof tile === "number") return;
  for (const [, child] of tile.parts) {
    if (child === id) return tile;
    const found = parent(child, id);
    if (found) return found;
  }
}

function sameWeight(left: number, right: number) {
  return Math.abs(left - right) <= right * 1e-12;
}

function uniform(parts: Part[]): boolean {
  return parts.every(([w]) => sameWeight(w, parts[0][0]));
}

export function successor(root: Tile, from: number): number | undefined {
  const strip = parent(root, from);
  if (!strip) return;
  const index = strip.parts.findIndex(([, child]) => child === from);
  let tile = strip.parts[index ? index - 1 : 1][1];
  while (typeof tile !== "number") {
    const last = index > 0 && tile.axis === strip.axis;
    tile = tile.parts[last ? tile.parts.length - 1 : 0][1];
  }
  return tile;
}

export function removeTile(root: Tile, from: number): Tile | null {
  if (root === from) return null;
  const strip = parent(root, from);
  if (!strip) return root;
  const parts = strip.parts.slice();
  const index = parts.findIndex(([, child]) => child === from);
  const [[removed]] = parts.splice(index, 1);
  const appendedColumn =
    strip === root &&
    strip.axis === "x" &&
    index === parts.length &&
    sameWeight(removed, total(parts) / parts.length);
  if (!appendedColumn && !uniform(strip.parts)) {
    const recipient = Math.max(0, index - 1);
    const [weight, child] = parts[recipient];
    parts[recipient] = [weight + removed, child];
  }
  return rewrite(root, (node) => (node === strip ? group(strip.axis, parts) : node));
}

function outerTile(root: Tile, id: number, axis: Axis, after: boolean): Tile {
  const parts: Part[] = typeof root !== "number" && root.axis === axis ? root.parts : [[1, root]];
  const added: Part = [total(parts) / parts.length, id];
  return group(axis, after ? [...parts, added] : [added, ...parts]);
}

export function appendTile(root: Tile, id: number): Tile {
  const ids = leaves(root);
  if (ids.length >= MAX_PANES || ids.includes(id)) return root;
  return outerTile(root, id, "x", true);
}

function beside(
  root: Tile,
  id: number,
  target: number,
  axis: Axis,
  after: boolean,
  keepEqual: boolean,
): Tile {
  const strip = keepEqual ? parent(root, target) : undefined;
  if (strip?.axis === axis && uniform(strip.parts)) {
    const parts = strip.parts.slice();
    const index = parts.findIndex(([, child]) => child === target);
    parts.splice(index + Number(after), 0, [parts[index][0], id]);
    return rewrite(root, (node) => (node === strip ? { axis, parts } : node));
  }
  const pair: Group = {
    axis,
    parts: [
      [1, after ? target : id],
      [1, after ? id : target],
    ],
  };
  return rewrite(root, (node) => (node === target ? pair : node));
}

export function insertTile(root: Tile, id: number, { target, zone, outer }: Drop): Tile {
  const ids = leaves(root);
  if (zone === "center" || ids.length >= MAX_PANES || ids.includes(id) || !ids.includes(target))
    return root;
  const axis = zone === "left" || zone === "right" ? "x" : "y";
  const after = zone === "right" || zone === "down";
  return outer ? outerTile(root, id, axis, after) : beside(root, id, target, axis, after, true);
}

export function moveTile(root: Tile, from: number, { target, zone, outer }: Drop): Tile {
  const source = parent(root, from);
  const destination = parent(root, target);
  if (!source || !destination || (from === target && (!outer || zone === "center"))) return root;
  if (zone === "center") {
    return rewrite(root, (node) => (node === from ? target : node === target ? from : node));
  }
  const axis = zone === "left" || zone === "right" ? "x" : "y";
  const after = zone === "right" || zone === "down";
  if (source.axis === axis && source === (outer ? root : destination)) {
    const order = source.parts.map(([, child]) => child);
    const index = order.indexOf(from);
    order.splice(index, 1);
    const at = outer ? (after ? order.length : 0) : order.indexOf(target) + Number(after);
    if (index === at) return root;
    order.splice(at, 0, from);
    const parts = source.parts.map<Part>(([weight], i) => [weight, order[i]]);
    return rewrite(root, (node) => (node === source ? { axis, parts } : node));
  }
  const rest = removeTile(root, from);
  if (rest === null) return root;
  if (outer) return outerTile(rest, from, axis, after);
  return beside(rest, from, target, axis, after, source === destination);
}
