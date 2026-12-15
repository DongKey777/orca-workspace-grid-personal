import { assert, test } from "orca/testing";
import { dragDelay, paneDrop, scrollStep } from "./pane-drag";

const panes = [
  { slot: 0, x: 0, y: 0, width: 300, height: 536, header: 36 },
  { slot: 1, x: 300, y: 0, width: 400, height: 236, header: 36 },
  { slot: 2, x: 300, y: 236, width: 400, height: 300, header: 36 },
];
const drop = (x: number, y: number, alt = false) => paneDrop(panes, 0, { x, y }, alt);

test("a click tolerates 12px of drift and one early move waits for a second sample or 50ms", () => {
  const down = { clientX: 10, clientY: 10, timeStamp: 200 };
  const fast = { clientX: 20, clientY: 20, timeStamp: 215 };
  assert.equal(dragDelay(down, { ...down, clientX: 22 }, false), undefined);
  assert.equal(dragDelay(down, fast, false), 35);
  assert.equal(dragDelay(down, fast, true), 0);
  assert.equal(dragDelay(down, down, true), undefined);
  assert.equal(dragDelay(down, { ...fast, timeStamp: 250 }, false), 0);
});

test("the target header inserts before or after its midpoint, the title's own strip is inert", () => {
  assert.equal(drop(20, 10), undefined);
  assert.deepEqual(drop(499, 20), { target: 1, zone: "left" });
  assert.deepEqual(drop(500, 20), { target: 1, zone: "right" });
  assert.deepEqual(drop(500, 260), { target: 2, zone: "right" });
});

test("body bands span the footer, favor the sides at corners and leave the center for swapping", () => {
  assert.deepEqual(drop(379, 36), { target: 1, zone: "left" });
  assert.deepEqual(drop(621, 235), { target: 1, zone: "right" });
  assert.deepEqual(drop(500, 75), { target: 1, zone: "up" });
  assert.deepEqual(drop(500, 76), { target: 1, zone: "center" });
  assert.deepEqual(drop(500, 196), { target: 1, zone: "center" });
  assert.deepEqual(drop(500, 197), { target: 1, zone: "down" });
  assert.deepEqual(drop(500, 535), { target: 2, zone: "down" });
});

test("pulling a chat out of its own body places it at the board edge after the click drift band", () => {
  assert.equal(drop(20, 53), undefined);
  assert.equal(drop(150, 250), undefined);
  assert.deepEqual(drop(150, 54), { target: 0, zone: "up", outer: true });
  assert.deepEqual(drop(150, 530), { target: 0, zone: "down", outer: true });
  assert.deepEqual(drop(20, 530), { target: 0, zone: "down", outer: true });
  assert.deepEqual(drop(2, 250), { target: 0, zone: "left", outer: true });
  assert.deepEqual(drop(298, 250), { target: 0, zone: "right", outer: true });
  assert.deepEqual(drop(500, 535, true), { target: 2, zone: "down", outer: true });
  assert.deepEqual(drop(500, 400, true), { target: 2, zone: "center" });
});

test("a pointer in the divider gap reaches the closest pane but a missed target cancels", () => {
  const separated = [panes[0], { ...panes[1], x: 308 }];
  const at = (x: number) => paneDrop(separated, 2, { x, y: 150 });
  assert.deepEqual(at(302), { target: 0, zone: "right" });
  assert.deepEqual(at(305), { target: 1, zone: "left" });
  assert.deepEqual(at(714), { target: 1, zone: "right" });
  assert.equal(at(715), undefined);
  assert.equal(paneDrop([], 0, { x: 0, y: 0 }), undefined);
});

test("edge scrolling accelerates toward either edge and stops outside or in the middle", () => {
  assert.equal(scrollStep(300, 600), 0);
  assert.equal(scrollStep(-1, 600), 0);
  assert.equal(scrollStep(601, 600), 0);
  assert.ok(scrollStep(1, 600) < scrollStep(18, 600));
  assert.ok(scrollStep(18, 600) < 0);
  assert.ok(scrollStep(599, 600) > scrollStep(582, 600));
  assert.ok(scrollStep(582, 600) > 0);
  assert.equal(scrollStep(18, 600), -scrollStep(582, 600));
});
