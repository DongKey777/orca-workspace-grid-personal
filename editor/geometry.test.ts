import { assert, test } from "orca/testing";
import { corner, geometry, minimum, neighbor } from "./geometry";
import { columns, type Tile } from "./tiling";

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

test("a nested strip places cells by slot and reports its two top corners", () => {
  assert.deepEqual(minimum(split), { width: 570, height: 370 });
  assert.deepEqual(geometry(split, 1200, 900).boxes, [
    { x: 0, y: 0, width: 480, height: 900 },
    { x: 480, y: 0, width: 360, height: 300 },
    { x: 840, y: 0, width: 360, height: 300 },
    { x: 480, y: 300, width: 720, height: 600 },
  ]);
  assert.equal(corner(split, "left"), 0);
  assert.equal(corner(split, "right"), 2);
  const moved: Tile = {
    axis: "y",
    parts: [
      [2, 1],
      [3, 0],
    ],
  };
  assert.equal(corner(moved, "left"), 1);
  assert.equal(corner(moved, "right"), 1);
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

test("moving a separator resizes only its adjacent pair, including a pane at its minimum", () => {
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
  assert.deepEqual(
    geometry(first.resize(800), 1090, 500).boxes.map((b) => Math.round(b.width)),
    [300, 190, 200, 400],
  );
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
