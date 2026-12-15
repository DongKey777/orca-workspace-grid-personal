import { test } from "node:test";
import assert from "node:assert/strict";
import { imageRetention } from "./image-retention.mjs";

const caller = { panel: { surface: "editor", contributionId: "workspace-grid", id: "frame" } };

test("turning off remembered previews clears only previews and survives worker restart", async () => {
  const values = new Map([["draft", "still here"]]);
  let cleared = 0;
  const storage = {
    get: (key) => values.get(key) ?? null,
    set: (key, value) => values.set(key, value),
  };
  const start = () => imageRetention(storage, () => cleared++);
  const first = start();
  assert.equal(await first.enabled(), true);
  await first.request({ enabled: false }, caller);
  assert.equal(cleared, 1);
  assert.equal(await first.enabled(), false);
  const second = start();
  assert.deepEqual(await second.request({}, caller), { enabled: false });
  await second.request({ enabled: true }, caller);
  assert.equal(await second.enabled(), true);
  assert.equal(values.get("draft"), "still here");
});

test("bad requests and failed preference writes do not discard previews", async () => {
  let cleared = 0;
  const settings = imageRetention(
    {
      get: () => null,
      set: async () => {
        throw Error("locked");
      },
    },
    () => cleared++,
  );
  for (const input of [null, [], { enabled: 1 }, { enabled: false, id: "other" }]) {
    await assert.rejects(settings.request(input, caller), { code: "invalid_params" });
  }
  await assert.rejects(settings.request({ enabled: false }, {}), { code: "not_permitted" });
  await assert.rejects(settings.request({ enabled: false }, caller));
  assert.equal(await settings.enabled(), true);
  assert.equal(cleared, 0);
});

test("a quick off/on sequence finishes discarding old previews before resuming writes", async () => {
  const events = [];
  const settings = imageRetention(
    {
      get: () => null,
      set: (_, enabled) => events.push(enabled),
    },
    async () => {
      assert.equal(await settings.enabled(), false);
      await new Promise((done) => setImmediate(done));
      events.push("cleared");
    },
  );
  await Promise.all([false, true].map((enabled) => settings.request({ enabled }, caller)));
  assert.deepEqual(events, [false, "cleared", true]);
});
