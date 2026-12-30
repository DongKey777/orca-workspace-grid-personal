import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { setImmediate as turn } from "node:timers/promises";
import { createGrid } from "./grid.mjs";
import { chatScope } from "./session-scope.mjs";

async function fixture(t, count = 3) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_700_000_000_000 });
  const agents = Array.from({ length: count }, (_, i) => {
    const id = "session_" + i;
    const d = createHash("sha256").update(id).digest("hex");
    const leaf = [
      d.slice(0, 8),
      d.slice(8, 12),
      "4" + d.slice(13, 16),
      "a" + d.slice(17, 20),
      d.slice(20, 32),
    ].join("-");
    return {
      kind: "chat",
      hostId: "local",
      orcaSessionId: id,
      agent: "codex",
      worktreeId: "repo::" + i,
      paneKey: "structured-agent-session-" + id + ":" + leaf,
    };
  });
  const held = new Map();
  const calls = [];
  const f = { agents, calls, held, models: [], denied: new Set(), epoch: "ep" };
  const grid = createGrid(
    async () => {
      await f.listing;
      return { runtimeId: "machine", agents };
    },
    async (_, method, { sessionId, limit }) => {
      calls.push([sessionId, method]);
      if (method === "agentSession.history") {
        assert.equal(limit, 1);
        return { ok: true, page: { sessionId, fence: 1, epoch: f.epoch } };
      }
      assert.equal(method, "agentSession.options");
      await held.get(sessionId);
      if (f.denied.has(sessionId)) throw Object.assign(Error(), { code: "not_permitted" });
      return { current: { model: sessionId }, models: f.models, accountId: "private" };
    },
  );
  const { sessions } = await grid.list();
  const address = (id) => chatScope({
    runtimeId: "machine", sessionId: id, worktreeId: agents.find(a => a.orcaSessionId === id).worktreeId,
  }, f.epoch);
  const items = sessions.map(({ id, ownerToken }) => ({ id, ownerToken, scope: address(id) }));
  assert.equal(items.length, count);
  return { grid, f, items, address };
}

test("initial settings share individual reads and omit unconfirmed or refused chats", async (t) => {
  const { grid, f, items } = await fixture(t, 8);
  const denied = items[6].id;
  f.denied.add(denied);
  items[7].ownerToken = randomUUID();
  const { items: results, refused } = await grid.initialOptions({ items });
  assert.deepEqual(refused, [denied]);
  assert.deepEqual(results.map(({ id, ownerToken, scope }) => ({ id, ownerToken, scope })), items.slice(0, 6));
  for (const { id, settings, scope } of results) {
    assert.equal(settings.model, id);
    assert.deepEqual(settings, await grid.options({ id, scope, action: "get" }, undefined, "panel"));
  }
  assert.doesNotMatch(JSON.stringify(results), /private/);
  assert.equal(f.calls.length, 14);
  assert(!f.calls.some(([id]) => id === items[7].id));
});

test("a single fallback cannot use a replacement chat or its newer settings", async (t) => {
  const { grid, f, items } = await fixture(t);
  const before = items[0];
  const slow = Promise.withResolvers();
  f.held.set(before.id, slow.promise);
  const pending = grid.options({ ...before, action: "get" });
  await turn();
  f.agents[0].worktreeId += "-other";
  const { sessions } = await grid.list({ fresh: true });
  slow.resolve();
  await assert.rejects(pending, { code: "conflict" });
  const ownerToken = sessions[0].ownerToken;
  assert.notEqual(ownerToken, before.ownerToken);
  const settings = await grid.options({ id: before.id, action: "get", ownerToken });
  const count = f.calls.length;
  for (const action of [
    { action: "get" },
    { action: "catalog" },
    { action: "set", version: settings.version, key: "model", value: before.id },
  ]) await assert.rejects(grid.options({ ...before, ...action }), { code: "conflict" });
  assert.equal(f.calls.length, count);
});

test("the batch rejects invalid, duplicate and oversized inputs before making calls", async (t) => {
  const { grid, f, items } = await fixture(t, 9);
  const [a, b] = items;
  for (const input of [
    null, {}, { items }, { items: [] }, { items: [a] }, { items: [a, a] },
    { items: [a, null] }, { items: [a, { id: b.id }] },
    { items: [a, { ...b, id: "term_session" }] },
    { items: [a, { ...b, action: "set" }] }, { items: [a, b], extra: 1 },
  ]) await assert.rejects(grid.initialOptions(input), { code: "invalid_params" });
  assert.deepEqual(f.calls, []);
});

test("a slow neighbor waits separately without starting another native lookup", async (t) => {
  const { grid, f, items } = await fixture(t);
  const [a, b, c] = items;
  const both = Promise.withResolvers();
  const delayed = Promise.withResolvers();
  f.held.set(a.id, both.promise);
  f.held.set(b.id, both.promise);
  f.held.set(c.id, delayed.promise);
  const result = grid.initialOptions({ items });
  await turn();
  t.mock.timers.tick(300);
  both.resolve();
  await turn();
  t.mock.timers.tick(60);
  assert.deepEqual((await result).items.map((v) => v.id), [a.id, b.id]);
  const single = grid.options({ ...c, action: "get" });
  await turn();
  delayed.resolve();
  assert.equal((await single).model, c.id);
  assert.equal(f.calls.length, 6);
});

test("a cancelled batch cannot cancel an independent reader of the same model", async (t) => {
  const { grid, f, items } = await fixture(t);
  const controller = new AbortController();
  const slow = Promise.withResolvers();
  for (const { id } of items) f.held.set(id, slow.promise);
  const batch = grid.initialOptions({ items }, controller.signal);
  const single = grid.options({ ...items[0], action: "get" });
  await turn();
  controller.abort();
  await assert.rejects(batch, { code: "cancelled" });
  slow.resolve();
  assert.equal((await single).model, items[0].id);
  assert.equal(f.calls.length, 6);
});

test("ownership is rechecked after fast and slow initial results", async (t) => {
  const { grid, f, items } = await fixture(t);
  const slow = Promise.withResolvers();
  f.held.set(items[1].id, slow.promise);
  const result = grid.initialOptions({ items });
  await turn();
  for (const { id } of items.slice(0, 2))
    f.agents.find((a) => a.orcaSessionId === id).worktreeId += "-rebound";
  await grid.list({ fresh: true });
  slow.resolve();
  assert.deepEqual((await result).items.map((row) => row.id), [items[2].id]);
});

test("initial results cannot cross an in-flight inventory refresh", async (t) => {
  const { grid, f, items } = await fixture(t);
  const slow = Promise.withResolvers();
  f.held.set(items[0].id, slow.promise);
  const result = grid.initialOptions({ items });
  await turn();
  const next = Promise.withResolvers();
  f.listing = next.promise;
  const listing = grid.list({ fresh: true });
  slow.resolve();
  assert.deepEqual((await result).items, []);
  next.resolve();
  await listing;
});

test("the batch caps encoded bytes and a single request can reuse the overflow", async (t) => {
  const { grid, f, items } = await fixture(t, 2);
  f.models = Array.from({ length: 460 }, (_, i) => ({ id: "m" + i, label: "한".repeat(400) }));
  const result = await grid.initialOptions({ items });
  assert.equal(result.items.length, 1);
  assert(Buffer.byteLength(JSON.stringify(result)) <= 800000);
  const missing = items.find((row) => row.id !== result.items[0].id);
  const single = await grid.options({ ...missing, action: "get" });
  assert.equal(single.models.length, 460);
  assert.equal(f.calls.length, 4);
});

test("a cached setting cannot expire while waiting for the other panes", async (t) => {
  const { grid, f, items } = await fixture(t, 2);
  const [first, second] = items;
  await grid.options({ ...first, action: "get" });
  t.mock.timers.tick(2999);
  const slow = Promise.withResolvers();
  f.held.set(second.id, slow.promise);
  const result = grid.initialOptions({ items });
  await turn();
  t.mock.timers.tick(2);
  slow.resolve();
  assert.deepEqual((await result).items.map((item) => item.id), [second.id]);
});

test("an aborted or stale initial list spends no native model calls", async (t) => {
  const { grid, f, items } = await fixture(t);
  await assert.rejects(grid.initialOptions({ items }, AbortSignal.abort()), { code: "cancelled" });
  t.mock.timers.tick(6001);
  assert.deepEqual(await grid.initialOptions({ items }), { items: [] });
  assert.deepEqual(f.calls, []);
});


test("one tab cannot share a model, a pending read or a write across epochs", async (t) => {
  const { grid, f, items, address } = await fixture(t);
  const [old, other] = items;
  const slow = Promise.withResolvers();
  f.held.set(old.id, slow.promise);
  const pending = grid.options({ ...old, action: "get" });
  await turn();
  f.held.delete(old.id);
  f.epoch = "new";
  const current = { ...old, scope: address(old.id) };
  const fresh = await grid.options({ ...current, action: "get" });
  slow.resolve();
  const previous = await pending;
  assert.notEqual(previous.version, fresh.version);
  for (const request of [
    { action: "catalog" },
    { action: "set", key: "model", value: old.id, version: fresh.version },
  ]) await assert.rejects(grid.options({ ...old, ...request }), { code: "conflict" });
  const mismatched = { ...other, scope: address(other.id) };
  f.epoch = "different";
  const result = await grid.initialOptions({ items: [mismatched, items[2]] });
  assert.deepEqual(result.items, []);
  assert(!f.calls.some(([, name]) => name === "agentSession.setOption"));
});

test("an initial read denied in transit does not double its native calls on fallback", async (t) => {
  const { grid, f, items, address } = await fixture(t, 2);
  const slow = Promise.withResolvers();
  const [a, b] = items;
  f.denied.add(b.id);
  f.held.set(b.id, slow.promise);
  const first = grid.initialOptions({ items });
  await turn();
  t.mock.timers.tick(40);
  assert.deepEqual((await first).items.map(row => row.id), [a.id]);
  slow.resolve();
  await turn();
  await assert.rejects(grid.options({ ...b, action: "get" }), { code: "not_permitted" });
  assert.equal(f.calls.length, 4);
  f.denied.clear();
  f.epoch = "other";
  assert.equal((await grid.options({ ...b, scope: address(b.id), action: "get" })).model, b.id);
  assert.equal(f.calls.length, 6);
});
