import { assert, test } from "orca/testing";
import { geometry, minimum, neighbor, pullColumn } from "./geometry";
import { columns, readTile, type Tile } from "./tiling";

const split: Tile = {
  axis: "x",
  parts: [
    [2, 0],
    [
      3,
      {
        axis: "y",
        parts: [
          [
            1,
            {
              axis: "x",
              parts: [
                [1, 1],
                [1, 2],
              ],
            },
          ],
          [2, 3],
        ],
      },
    ],
  ],
};

test("a nested strip places cells by slot", () => {
  assert.deepEqual(minimum(split), { width: 570, height: 370 });
  assert.deepEqual(geometry(split, 1200, 900).boxes, [
    { x: 0, y: 0, width: 480, height: 900 },
    { x: 480, y: 0, width: 360, height: 300 },
    { x: 840, y: 0, width: 360, height: 300 },
    { x: 480, y: 300, width: 720, height: 600 },
  ]);
  const moved: Tile = {
    axis: "y",
    parts: [
      [2, 1],
      [3, 0],
    ],
  };
  assert.equal(geometry(moved, 960, 500).boxes[1].y, 0);
});

test("narrow viewports fit recursive minima without overwriting saved proportions", () => {
  const custom = columns(4, [1, 2, 3, 4]);
  const widths = (w: number) => geometry(custom, w, 500).boxes.map((box) => box.width);
  assert.deepEqual(widths(2000), [200, 400, 600, 800]);
  assert.deepEqual(widths(20), [190, 190, 190, 190]);
  assert.deepEqual(widths(1090), [190, 200, 300, 400]);
  assert.deepEqual(widths(2000), [200, 400, 600, 800]);
  assert.deepEqual(geometry(split, 10, 10).boxes, [
    { x: 0, y: 0, width: 190, height: 370 },
    { x: 190, y: 0, width: 190, height: 185 },
    { x: 380, y: 0, width: 190, height: 185 },
    { x: 190, y: 185, width: 380, height: 185 },
  ]);
});

test("pulling the outer edge takes the requested width from the right first", () => {
  const row = columns(3, [300, 400, 500]);
  for (const [distance, expected] of [
    [60, [300, 400, 310, 190]],
    [240, [300, 400, 260, 240]],
    [370, [300, 340, 190, 370]],
    [900, [190, 190, 190, 630]],
  ] as const) {
    const pulled = pullColumn(row, 1200, distance)!;
    const { boxes } = geometry(pulled.tree, 1200, 700);
    assert.deepEqual(
      boxes.map((box) => Math.round(box.width)),
      expected,
    );
    assert.equal(pulled.width, expected[3]);
    assert.deepEqual(readTile(pulled.tree, 4), pulled.tree);
  }
  assert.deepEqual(row, columns(3, [300, 400, 500]));
});

test("an outer column spans all rows and respects the widest row in a stack", () => {
  const pulled = pullColumn(split, 1200, 400)!;
  assert.deepEqual(geometry(pulled.tree, 1200, 900).boxes, [
    { x: 0, y: 0, width: 420, height: 900 },
    { x: 420, y: 0, width: 190, height: 300 },
    { x: 610, y: 0, width: 190, height: 300 },
    { x: 420, y: 300, width: 380, height: 600 },
    { x: 800, y: 0, width: pulled.width, height: 900 },
  ]);
  const stack: Tile = {
    axis: "y",
    parts: [
      [1, 0],
      [2, 1],
    ],
  };
  for (const source of [0, stack]) {
    const next = pullColumn(source, 800, 250)!;
    assert.deepEqual(geometry(next.tree, 800, 900).boxes.at(-1), {
      x: 550,
      y: 0,
      width: 250,
      height: 900,
    });
  }
});

test("overflow preserves previous proportions and the eighth column is the last", () => {
  const row = columns(3, [1, 2, 3]);
  for (const width of [320, 650, 760]) {
    const next = pullColumn(row, width, 300)!;
    assert.equal(next.width, 190);
    const widths = (w: number) => geometry(next.tree, w, 600).boxes.map((box) => box.width);
    assert.deepEqual(widths(width), [190, 190, 190, 190]);
    assert.deepEqual(widths(1600), [200, 400, 600, 400]);
  }
  const eight = pullColumn(columns(7), 1200, 280)!;
  assert.deepEqual(readTile(eight.tree, 8), eight.tree);
  assert.equal(pullColumn(eight.tree, 2400, 270), undefined);
});

test("a divider shrinks each neighbor to its minimum before moving on", () => {
  const original = columns(4, [1, 3, 2, 4]);
  const view = geometry(original, 1090, 500);
  assert.deepEqual(
    view.boxes.map((b) => b.width),
    [190, 300, 200, 400],
  );
  const first = view.dividers[0];
  assert.equal(first.resize(0), original);
  const resized = first.resize(220);
  assert.deepEqual(
    geometry(resized, 1090, 500).boxes.map((b) => Math.round(b.width)),
    [220, 270, 200, 400],
  );
  for (const [left, expected] of [
    [300, [300, 190, 200, 400]],
    [305, [305, 190, 195, 400]],
    [340, [340, 190, 190, 370]],
    [800, [520, 190, 190, 190]],
  ] as const) {
    assert.deepEqual(
      geometry(first.resize(left), 1090, 500).boxes.map((b) => Math.round(b.width)),
      expected,
    );
  }
  assert.deepEqual(original, columns(4, [1, 3, 2, 4]));
});

test("dragging past three minimum panes uses space at the far end in either direction", () => {
  for (const reverse of [false, true]) {
    const order = (items: number[]) => (reverse ? items.reverse() : items);
    const row = columns(5, order([190, 190, 190, 190, 696]));
    const handle = geometry(row, 1456, 650).dividers[reverse ? 3 : 0];
    assert.equal(handle.max - handle.min, 506);
    for (const delta of [120, 400, 36, 0, -30, 520]) {
      const next = handle.resize(handle.at + (reverse ? -delta : delta));
      const used = Math.max(0, Math.min(delta, 506));
      if (!used) assert.equal(next, row);
      assert.deepEqual(
        geometry(next, 1456, 650).boxes.map((box) => Math.round(box.width)),
        order([190 + used, 190, 190, 190, 696 - used]),
      );
    }
  }
});

test("a divider can borrow height up and down without resizing the column next to it", () => {
  const tree: Tile = {
    axis: "x",
    parts: [
      [1, 0],
      [
        1,
        {
          axis: "y",
          parts: [
            [250, 1],
            [185, 2],
            [185, 3],
            [380, 4],
          ],
        },
      ],
    ],
  };
  const initial = geometry(tree, 800, 1000);
  const middle = initial.dividers.filter((d) => d.axis === "y")[1];
  for (const [delta, expected] of [
    [-100, [185, 185, 250, 380]],
    [120, [250, 305, 185, 260]],
    [300, [250, 380, 185, 185]],
  ] as const) {
    const next = geometry(middle.resize(middle.at + delta), 800, 1000);
    assert.deepEqual(next.boxes[0], initial.boxes[0]);
    assert.deepEqual(
      next.boxes.slice(1).map((b) => Math.round(b.height)),
      expected,
    );
  }
});

test("a stacked neighbor stops at the minimum width of its widest row", () => {
  const stack: Tile = {
    axis: "y",
    parts: [
      [1, 1],
      [
        2,
        {
          axis: "x",
          parts: [
            [1, 2],
            [1, 3],
          ],
        },
      ],
    ],
  };
  const tree: Tile = {
    axis: "x",
    parts: [
      [190, 0],
      [400, stack],
      [510, 4],
    ],
  };
  const initial = geometry(tree, 1100, 600);
  const next = geometry(initial.dividers[0].resize(300), 1100, 600);
  assert.deepEqual(
    next.boxes.map((b) => b.width),
    [300, 380, 190, 190, 420],
  );
  assert.deepEqual(
    next.boxes.map((b) => b.height),
    initial.boxes.map((b) => b.height),
  );
  assert.deepEqual(
    next.boxes.map((b) => b.x),
    [0, 300, 300, 490, 680],
  );
  const inner = next.dividers.find((d) => d.axis === "x" && d.cross === 200)!;
  assert.equal(inner.max, inner.min);
  assert.deepEqual(geometry(inner.resize(800), 1100, 600).boxes, next.boxes);
});

test("minimum panes keep their saved weights when a divider passes them", () => {
  const row = columns(4, [1, 2, 1, 5]);
  const view = geometry(row, 1000, 500);
  const moved = view.dividers[0].resize(240);
  assert.ok(typeof row !== "number" && typeof moved !== "number");
  assert.deepEqual(moved.parts.slice(1, 3), row.parts.slice(1, 3));
  assert.deepEqual(
    geometry(moved, 1000, 500).boxes.map((b) => b.width),
    [240, 190, 190, 380],
  );
  const reset = view.dividers[1].resize("equal");
  assert.deepEqual(geometry(reset, 1000, 500).boxes, view.boxes);
  const wide = geometry(reset, 3600, 500).boxes;
  assert.equal(wide[1].width, wide[2].width);
  const allFixed = geometry(row, 750, 500);
  for (const divider of allFixed.dividers) {
    assert.equal(divider.min, divider.max);
    assert.equal(divider.resize(-100), row);
    assert.equal(divider.resize(10000), row);
  }
});

test("a nested resize leaves the outer column and sibling ratios intact", () => {
  const view = geometry(split, 1200, 900);
  const row = view.dividers.find((d) => d.axis === "y")!;
  assert.equal(row.min, 185);
  assert.equal(row.max, 715);
  const tall = row.resize(800);
  const result = geometry(tall, 1200, 900);
  assert.deepEqual(result.boxes[0], view.boxes[0]);
  assert.equal(result.boxes[3].height, 185);
  assert.equal(result.boxes[1].width, 360);
  const inner = result.dividers.find((d) => d.axis === "x" && d.start === 480)!;
  const unequal = geometry(inner.resize(1000), 1200, 900);
  assert.equal(unequal.boxes[1].width, 520);
  assert.equal(unequal.boxes[2].width, 200);
  assert.deepEqual(unequal.boxes[3], result.boxes[3]);
});

test("focus follows overlapping edges, wraps horizontally and stops at vertical edges", () => {
  const { boxes } = geometry(split, 1200, 900);
  assert.equal(neighbor(boxes, 0, "ArrowRight"), 3);
  assert.equal(neighbor(boxes, 0, "ArrowLeft"), 3);
  assert.equal(neighbor(boxes, 1, "ArrowRight"), 2);
  assert.equal(neighbor(boxes, 2, "ArrowRight"), 0);
  assert.equal(neighbor(boxes, 2, "ArrowDown"), 3);
  assert.equal(neighbor(boxes, 3, "ArrowDown"), 3);
  assert.equal(neighbor(boxes, 0, "ArrowUp"), 0);
  assert.equal(neighbor(geometry(0, 300, 400).boxes, 0, "ArrowRight"), 0);
  const uneven: Tile = {
    axis: "y",
    parts: [
      [1, columns(3)],
      [
        1,
        {
          axis: "x",
          parts: [
            [1, 3],
            [1, 4],
          ],
        },
      ],
    ],
  };
  const rows = geometry(uneven, 1200, 600).boxes;
  assert.equal(neighbor(rows, 1, "ArrowDown"), 4);
  assert.equal(neighbor(rows, 3, "ArrowUp"), 0);
  assert.equal(neighbor(rows, 3, "ArrowLeft"), 4);
});

test("equalization survives a viewport too small to display equal columns", () => {
  const narrow = geometry(split, 600, 900);
  const even = narrow.dividers[0].resize("equal");
  assert.deepEqual(geometry(even, 600, 900).boxes, narrow.boxes);
  assert.equal(geometry(even, 1200, 900).boxes[0].width, 600);
  const constrained = columns(4, [1, 3, 2, 4]);
  const pair = geometry(constrained, 760, 500).dividers[0].resize("equal");
  assert.deepEqual(
    geometry(pair, 2000, 500).boxes.map((b) => b.width),
    [400, 400, 400, 800],
  );
});
