import { assert, test } from "orca/testing";
import { dragDelay, paneDrop, scrollStep } from "./pane-drag";

// Pane 1 has one tab, pane 2 four, with the first and the last one folded away.
const panes = [
  { slot: 0, x: 0, y: 0, width: 300, height: 536, header: 36, tabs: [{ at: 0, x: 7, width: 120 }] },
  {
    slot: 1,
    x: 300,
    y: 0,
    width: 400,
    height: 236,
    header: 36,
    tabs: [{ at: 0, x: 307, width: 200 }],
  },
  {
    slot: 2,
    x: 300,
    y: 236,
    width: 400,
    height: 300,
    header: 36,
    tabs: [
      { at: 1, x: 307, width: 100 },
      { at: 2, x: 409, width: 64 },
    ],
  },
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

test("a header takes tabs before or after the middle of each of its own", () => {
  const strip = { target: 1, zone: "strip" };
  assert.deepEqual(drop(301, 20), { ...strip, at: 0, mark: 306 });
  assert.deepEqual(drop(406, 20), { ...strip, at: 0, mark: 306 });
  assert.deepEqual(drop(407, 20), { ...strip, at: 1, mark: 508 });
  assert.deepEqual(drop(699, 20, true), { ...strip, at: 1, mark: 508 });
});

test("folded tabs stay outside the gaps on screen", () => {
  const strip = { target: 2, zone: "strip" };
  assert.deepEqual(drop(301, 240), { ...strip, at: 1, mark: 306 });
  assert.deepEqual(drop(357, 240), { ...strip, at: 2, mark: 408 });
  assert.deepEqual(drop(440, 240), { ...strip, at: 2, mark: 408 });
  assert.deepEqual(drop(441, 240), { ...strip, at: 3, mark: 474 });
  assert.deepEqual(drop(699, 240), { ...strip, at: 3, mark: 474 });
  // A narrow header has room for the shown tab alone.
  const narrow = { ...panes[1], width: 190, tabs: [{ at: 2, x: 330, width: 60 }] };
  const at = (x: number) => paneDrop([narrow], 0, { x, y: 5 });
  assert.deepEqual(at(359), { target: 1, zone: "strip", at: 2, mark: 329 });
  assert.deepEqual(at(489), { target: 1, zone: "strip", at: 3, mark: 391 });
});

test("the header of an empty pane has one place and no mark", () => {
  const empty = { ...panes[1], tabs: [] };
  assert.deepEqual(paneDrop([empty], 0, { x: 650, y: 5 }), { target: 1, zone: "strip", at: 0 });
});

test("its own strip takes one of several tabs but never the whole pane", () => {
  assert.equal(drop(20, 10), undefined);
  const own = (x: number, y: number, alt = false) => paneDrop(panes, 2, { x, y }, alt, true);
  assert.deepEqual(own(310, 240), { target: 2, zone: "strip", at: 1, mark: 306 });
  assert.deepEqual(own(690, 240), { target: 2, zone: "strip", at: 3, mark: 474 });
  assert.deepEqual(own(20, 10), { target: 0, zone: "strip", at: 0, mark: 6 });
});

test("one of several tabs splits its own pane, along the whole Grid only with ⌥", () => {
  const own = (x: number, y: number, alt = false) => paneDrop(panes, 2, { x, y }, alt, true);
  assert.equal(own(310, 289), undefined);
  assert.equal(own(500, 400), undefined);
  assert.deepEqual(own(310, 400), { target: 2, zone: "left" });
  assert.deepEqual(own(690, 400), { target: 2, zone: "right" });
  assert.deepEqual(own(500, 291), { target: 2, zone: "up" });
  assert.deepEqual(own(310, 530), { target: 2, zone: "down" });
  assert.deepEqual(own(690, 400, true), { target: 2, zone: "right", outer: true });
  assert.deepEqual(own(150, 250), { target: 0, zone: "center" });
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
