import { assert, test } from "orca/testing";
import {
  appendTile,
  columns,
  equalize,
  flat,
  insertTile,
  leaves,
  moveTile,
  readTile,
  removeTile,
  renumber,
  successor,
  type Axis,
  type Group,
  type Part,
  type Tile,
} from "./tiling";

const x = (...parts: Part[]): Group => ({ axis: "x", parts });
const y = (...parts: Part[]): Group => ({ axis: "y", parts });
const edges = ["left", "right", "up", "down"] as const;
const zones = [...edges, "center"] as const;

test("one through eight chats start in a single row and survive saving", () => {
  for (let count = 1; count <= 8; count++) {
    const row = columns(count);
    assert(flat(row));
    assert.deepEqual(
      leaves(row),
      Array.from({ length: count }, (_, i) => i),
    );
    assert.deepEqual(readTile(JSON.parse(JSON.stringify(row)), count), row);
    if (count < 8) assert.deepEqual(appendTile(row, count), columns(count + 1));
    else assert.equal(appendTile(row, count), row);
    assert.equal(appendTile(row, 0), row);
  }
  assert.equal(columns(1), 0);
  assert(!flat(y([1, 0], [1, 1])));
  assert(!flat(x([1, 0], [1, y([1, 1], [1, 2])])));
});

test("adjacent and self drops do nothing, reordering keeps the dividers in place", () => {
  const row = columns(3, [2, 3, 5]);
  assert.equal(moveTile(row, 0, { target: 1, zone: "left" }), row);
  assert.equal(moveTile(row, 2, { target: 1, zone: "right" }), row);
  assert.equal(moveTile(row, 2, { target: 9, zone: "right" }), row);
  assert.equal(moveTile(row, 9, { target: 2, zone: "center" }), row);
  for (const zone of zones) assert.equal(moveTile(row, 1, { target: 1, zone }), row);
  const next = moveTile(row, 2, { target: 0, zone: "left" });
  assert.deepEqual(next, x([2, 2], [3, 0], [5, 1]));
  assert.deepEqual(renumber(next), row);
  const nested = x([4, y([3, 0], [7, 1])], [6, 2]);
  assert.deepEqual(
    moveTile(nested, 0, { target: 1, zone: "down" }),
    x([4, y([3, 1], [7, 0])], [6, 2]),
  );
  assert.deepEqual(
    moveTile(nested, 0, { target: 2, zone: "center" }),
    x([4, y([3, 2], [7, 1])], [6, 0]),
  );
});

test("stacking then separating two equal columns restores the original widths", () => {
  const row = columns(6);
  const stacked = moveTile(row, 3, { target: 2, zone: "down" });
  assert.deepEqual(stacked, x([1, 0], [1, 1], [1, y([1, 2], [1, 3])], [1, 4], [1, 5]));
  assert.deepEqual(moveTile(stacked, 3, { target: 2, zone: "right" }), row);
  assert.deepEqual(moveTile(stacked, 2, { target: 3, zone: "left" }), row);
});

test("moving into another strip splits just the destination, including after a collapse", () => {
  const initial = x([6, y([2, 0], [1, x([1, 1], [2, 2])])], [8, 3], [4, 4]);
  assert.deepEqual(
    moveTile(initial, 0, { target: 3, zone: "right" }),
    x([2, 1], [4, 2], [4, 3], [4, 0], [4, 4]),
  );
  assert.deepEqual(
    moveTile(initial, 2, { target: 4, zone: "up" }),
    x([6, y([2, 0], [1, 1])], [8, 3], [4, y([1, 2], [1, 4])]),
  );
  const even = x([2, 0], [2, 1], [2, y([1, 2], [1, 3])]);
  assert.deepEqual(
    moveTile(even, 3, { target: 0, zone: "right" }),
    x([1, 0], [1, 3], [2, 1], [2, 2]),
  );
  assert.deepEqual(equalize(initial), x([1, y([1, 0], [1, x([1, 1], [1, 2])])], [1, 3], [1, 4]));
});

test("own edges move a pane across the board and outer reorders preserve dividers", () => {
  const row = columns(3, [2, 3, 5]);
  const bottom = moveTile(row, 1, { target: 1, zone: "down", outer: true });
  assert.deepEqual(bottom, y([1, x([5, 0], [5, 2])], [1, 1]));
  assert.deepEqual(
    moveTile(bottom, 1, { target: 0, zone: "up", outer: true }),
    y([1, 1], [1, x([5, 0], [5, 2])]),
  );
  assert.deepEqual(
    moveTile(row, 1, { target: 1, zone: "right", outer: true }),
    x([2, 0], [3, 2], [5, 1]),
  );
  assert.equal(moveTile(row, 0, { target: 2, zone: "left", outer: true }), row);
  assert.deepEqual(appendTile(bottom, 3), x([1, bottom], [1, 3]));
  assert.deepEqual(appendTile(columns(2, [2, 8]), 2), x([2, 0], [8, 1], [5, 2]));
});

test("closing preserves equal strips, fills a resized gap locally and focuses a touching pane", () => {
  assert.equal(removeTile(0, 0), null);
  assert.equal(successor(0, 0), undefined);
  assert.deepEqual(removeTile(columns(4), 1), x([1, 0], [1, 2], [1, 3]));
  const custom = columns(4, [1, 2, 3, 4]);
  assert.equal(removeTile(custom, 9), custom);
  assert.equal(successor(custom, 0), 1);
  assert.equal(successor(custom, 2), 1);
  assert.deepEqual(removeTile(custom, 0), x([3, 1], [3, 2], [4, 3]));
  assert.deepEqual(removeTile(custom, 2), x([1, 0], [5, 1], [4, 3]));
  const column = y([2, x([1, 1], [1, 2])], [3, 3]);
  const nested = x([3, 0], [4, column], [5, 4]);
  assert.equal(successor(nested, 0), 1);
  assert.equal(successor(nested, 4), 2);
  assert.deepEqual(removeTile(nested, 3), x([3, 0], [2, 1], [2, 2], [5, 4]));
});

test("decoding requires exactly the saved canonical slots and finite positive weights", () => {
  const row = x([12.75, 0], [87.25, 1]);
  assert.deepEqual(readTile(row, 2), row);
  for (const count of [0, 1, 1.5, 3, 7, NaN, Infinity])
    assert.equal(readTile(row, count), undefined);
  for (const bad of [null, true, "2", NaN, Infinity, -1, 0, Number.MIN_VALUE, 1e-250, 1e300]) {
    const parts = [
      [bad, 0],
      [1, 1],
    ];
    assert.equal(readTile({ axis: "x", parts }, 2), undefined);
  }
  for (const bad of [
    null,
    undefined,
    [],
    {},
    0,
    "0",
    { ...row, extra: 0 },
    Object.create(row),
    { ...row, axis: "z" },
    x(),
    x([1, 0]),
    x([1, 0], [2, 0]),
    x([1, 1], [1, 0]),
    x([1, 0], [2, 2]),
    x([1, -0], [1, 1]),
    { axis: "x", parts: [null, [1, 1]] },
    { axis: "x", parts: [[1, 0, 1], row.parts[1]] },
    { axis: "x", parts: [Object.assign([1, 0], { extra: 0 }), row.parts[1]] },
    { axis: "x", parts: Array(2) },
  ])
    assert.equal(readTile(bad, 2), undefined);
  assert.equal(readTile(x([1, row], [1, 2]), 3), undefined);
  const cycle = x([1, 0], [1, 1]);
  cycle.parts[0][1] = y([1, cycle], [1, 2]);
  assert.equal(readTile(cycle, 6), undefined);
  const nine = x(...Array.from({ length: 9 }, (_, i): Part => [1, i]));
  assert.equal(readTile(nine, 9), undefined);
});

function* layouts(count: number, axis: Axis, first = 0): Generator<Tile> {
  if (count === 1) {
    yield first;
    return;
  }
  function* partitions(left: number, slot: number): Generator<Part[]> {
    if (!left) yield [];
    for (let n = 1; n <= left && n < count; n++) {
      for (const child of layouts(n, axis === "x" ? "y" : "x", slot)) {
        for (const rest of partitions(left - n, slot + n)) yield [[slot + 1, child], ...rest];
      }
    }
  }
  for (const parts of partitions(count, first)) yield { axis, parts };
}

test("every split tree up to six panes keeps all other panes in order on each drop and close", () => {
  let checked = 0;
  for (let count = 1; count <= 6; count++) {
    const boards = count === 1 ? [0] : [...layouts(count, "x"), ...layouts(count, "y")];
    for (const root of boards) {
      checked++;
      const original = JSON.stringify(root);
      const slots = leaves(root);
      assert.deepEqual(readTile(JSON.parse(original), count), root);
      for (const from of slots) {
        const remaining = slots.filter((id) => id !== from);
        const closed = removeTile(root, from);
        assert.deepEqual(closed === null ? [] : leaves(closed), remaining);
        if (closed !== null) {
          assert(readTile(renumber(closed), count - 1) !== undefined);
          assert(remaining.some((id) => id === successor(root, from)));
          assert.deepEqual(leaves(appendTile(closed, from)), [...remaining, from]);
        }
        for (const zone of edges) {
          const drop = { target: from, outer: true, zone };
          const next = moveTile(root, from, drop);
          if (typeof next === "number") {
            assert.equal(count, 1);
            continue;
          }
          assert.equal(next.axis, zone === "left" || zone === "right" ? "x" : "y");
          const before = zone === "left" || zone === "up";
          assert.equal(next.parts[before ? 0 : next.parts.length - 1][1], from);
          assert.deepEqual(leaves(next), before ? [from, ...remaining] : [...remaining, from]);
          assert.equal(moveTile(next, from, drop), next);
        }
        for (const target of slots) {
          for (const zone of zones) {
            const next = moveTile(root, from, { target, zone });
            if (from === target) {
              assert.equal(next, root);
              continue;
            }
            assert(readTile(renumber(next), count) !== undefined);
            if (zone === "center") {
              assert.deepEqual(
                leaves(next),
                slots.map((id) => (id === target ? from : id === from ? target : id)),
              );
              assert.deepEqual(renumber(next), root);
            } else {
              const expected = remaining.slice();
              const after = zone === "right" || zone === "down";
              expected.splice(expected.indexOf(target) + Number(after), 0, from);
              assert.deepEqual(leaves(next), expected);
              assert.equal(moveTile(next, from, { target, zone }), next);
            }
          }
        }
      }
      assert.equal(JSON.stringify(root), original);
    }
  }
  assert.equal(checked, 515);
});

test("inserting beside any pane keeps the others in order and leaves uneven strips in place", () => {
  assert.deepEqual(insertTile(0, 1, { target: 0, zone: "down" }), y([1, 0], [1, 1]));
  assert.deepEqual(
    insertTile(columns(3), 3, { target: 0, zone: "right" }),
    x([1, 0], [1, 3], [1, 1], [1, 2]),
  );
  assert.deepEqual(
    insertTile(columns(3, [4, 1, 1]), 3, { target: 0, zone: "left" }),
    x([2, 3], [2, 0], [1, 1], [1, 2]),
  );
  const row = columns(2);
  assert.equal(insertTile(row, 2, { target: 0, zone: "center" }), row);
  assert.equal(insertTile(row, 1, { target: 0, zone: "left" }), row);
  assert.equal(insertTile(row, 2, { target: 5, zone: "left" }), row);
  const full = columns(8);
  assert.equal(insertTile(full, 8, { target: 0, zone: "left" }), full);
  for (let count = 1; count <= 5; count++) {
    const boards = count === 1 ? [0] : [...layouts(count, "x"), ...layouts(count, "y")];
    for (const root of boards) {
      const original = JSON.stringify(root);
      const slots = leaves(root);
      for (const target of slots)
        for (const zone of edges)
          for (const outer of [false, true]) {
            const next = insertTile(root, count, { target, zone, outer });
            const after = zone === "right" || zone === "down";
            const expected = slots.slice();
            const index = outer ? (after ? count : 0) : target + Number(after);
            expected.splice(index, 0, count);
            assert.deepEqual(leaves(next), expected);
            assert(readTile(renumber(next), count + 1) !== undefined);
          }
      assert.equal(JSON.stringify(root), original);
    }
  }
});

test("repeatedly halving the same strip leaves remote width ratios intact and saveable", () => {
  let root = columns(5, [6, 1, 5, 3, 4]);
  for (let i = 0; i < 200; i++) {
    root = moveTile(root, 3, { target: 0, zone: "up" });
    root = moveTile(root, 3, { target: 1, zone: "left" });
    assert(readTile(renumber(root), 5) !== undefined);
    assert(typeof root !== "number" && flat(root));
    assert(Math.abs(root.parts[3][0] / root.parts[4][0] - 2) < 1e-12);
  }
});

for (const count of [6, 7, 8]) {
  test(`mixed edits and restores preserve all ${count} slot identities`, () => {
    let seed = 3947;
    function random(n: number) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    }
    const ids = Array.from({ length: count }, (_, i) => i);
    let root = columns(count, [1, 4, 3, 7, 10, 2, 6, 5].slice(0, count));
    for (let i = 0; i < 2000; i++) {
      const from = random(count);
      const target = random(count);
      const zone = zones[random(zones.length)];
      root = moveTile(root, from, { target, zone, outer: random(5) === 0 });
      if (random(7) === 0) {
        const rest = removeTile(root, target);
        assert(rest !== null);
        root = appendTile(rest, target);
      }
      assert.deepEqual(leaves(root).sort(), ids);
      const saved = renumber(root);
      const restored = readTile(JSON.parse(JSON.stringify(saved)), count);
      assert.deepEqual(restored, saved);
      root = restored;
    }
  });
}
