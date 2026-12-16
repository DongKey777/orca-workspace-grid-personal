"use strict";

const assert = require("node:assert/strict");

async function resizeWhileTyping(page, cdp, count, firstBatch) {
  const steps = 36;
  const target = count === 8 ? 3 : 0;
  const host = page.locator('.pane[data-slot="' + target + '"]');
  await page.setViewportSize({ width: count >= 6 ? 2240 : 1762, height: 940 });
  await page.evaluate(async () => {
    for (const pane of document.querySelectorAll(".grid .pane")) {
      pane.querySelector(".find-trigger").click();
      pane
        .querySelector(".find-dock input")
        .dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      const stream = pane.querySelector(".transcript");
      stream.scrollTop = stream.scrollHeight;
    }
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const input = host.locator(".compose textarea");
  await input.focus();
  await input.evaluate((n) => n.setSelectionRange(n.value.length, n.value.length));
  const initial = await input.inputValue();
  const divider = page.locator('[data-grid-divider="' + (target + 1) + '"]');
  const box = await divider.boundingBox();
  const start = (await host.boundingBox()).width;
  const point = (type, delta) =>
    cdp.send("Input.dispatchMouseEvent", {
      type,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount: 1,
      x: box.x + box.width / 2 + delta,
      y: box.y + box.height * 0.42,
    });
  await host.evaluate((node, batch) => {
    const t = (window.bench.resize = { frames: [], applied: [], moves: 0, long: [], batch });
    const lifetime = new AbortController();
    const placement = new ResizeObserver(() => {
      if (t.last !== undefined) t.applied.push(performance.now() - t.last);
    });
    placement.observe(node);
    const tasks = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) t.long.push(e.duration);
    });
    tasks.observe({ entryTypes: ["longtask"] });
    document.addEventListener(
      "pointermove",
      (e) => {
        if (!e.isTrusted || !e.buttons) return;
        t.last = performance.now();
        if (++t.moves % 6 === 0) window.bench.step(++t.batch);
      },
      { capture: true, signal: lifetime.signal },
    );
    let previous, frame;
    const measure = (time) => {
      if (previous !== undefined && t.moves) t.frames.push(time - previous);
      previous = time;
      frame = requestAnimationFrame(measure);
    };
    frame = requestAnimationFrame(measure);
    t.stop = () => {
      cancelAnimationFrame(frame);
      lifetime.abort();
      placement.disconnect();
      tasks.disconnect();
      delete t.stop;
    };
  }, firstBatch);
  await point("mousePressed", 0);
  await page.waitForFunction(() => document.querySelector(".grid.resizing"));
  const extent = count >= 6 ? 44 : 110;
  const started = performance.now();
  for (let i = 1; i <= steps; i++) {
    await point("mouseMoved", Math.round(extent * Math.sin((i * 2 * Math.PI) / steps)));
    if (i === 9 || i === 27) await page.keyboard.type("grid");
  }
  await point("mouseReleased", 16);
  const elapsed = performance.now() - started;
  const data = await page.evaluate(async () => {
    const t = window.bench.resize;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    t.stop();
    return t;
  });
  assert.equal(data.moves, steps);
  assert(data.applied.length > 0);
  assert(Math.abs((await host.boundingBox()).width - start - 16) < 1.1);
  assert.equal(await input.inputValue(), initial + "gridgrid");
  const state = await page.evaluate(() => {
    return Array.from(document.querySelectorAll(".grid .pane"), (pane) => {
      const view = pane.querySelector(".transcript");
      const text = pane.querySelector('[data-message-id$="-last"] .prose').textContent;
      return {
        updates: [...text.matchAll(/· update (\d+)/g)].map((m) => Number(m[1])),
        full: !!pane.querySelector('[data-message-id$="-0-0"]'),
        gap: view.scrollHeight - view.clientHeight - view.scrollTop,
      };
    });
  });
  assert.equal(state.length, count);
  assert.equal(data.batch, firstBatch + steps / 6);
  for (const view of state) {
    assert(view.full);
    assert.deepEqual(
      view.updates,
      Array.from({ length: data.batch }, (_, i) => i + 1),
    );
    assert(Math.abs(view.gap) < 5, "scroll gap " + view.gap);
  }
  return { ...data, elapsed };
}
module.exports = { resizeWhileTyping };
