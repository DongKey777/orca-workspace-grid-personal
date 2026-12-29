import { assert, test } from "orca/testing";
import { createLive } from "./stream.mjs";
import { connectLocal } from "./stream-client.mjs";
import { encodePairingOffer } from "./stream-runtime.mjs";

const runtimeId = "test-runtime";
const port = 45123;
const link = encodePairingOffer({
  v: 2,
  scope: "runtime",
  endpoint: "ws://127.0.0.1:" + port,
  deviceToken: "synthetic",
  pairedDeviceId: "test-device",
  publicKeyB64: "A".repeat(43) + "=",
});
const success = (result) => ({ ok: true, _meta: { runtimeId }, result });
const status = success({
  runtimeId,
  capabilities: ["agent-session.structured.v1", "agent-session.live-text-viewer.v1"],
});
const refusal = (code) => ({ ok: false, error: { code }, _meta: { runtimeId } });

async function fixture(t, count = 2) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10_000 });
  const channels = [];
  const drops = [];
  const ids = Array.from({ length: count }, (_, i) => "session_" + i);
  const targets = new Map(ids.map((id) => [id, { runtimeId, sessionId: id, generation: 1 }]));
  const transport = {
    async send(_, method) {
      assert.equal(method, "status.get");
      return status;
    },
    async listen(_, method, { sessionId }, _timeout, callbacks) {
      assert.equal(method, "agentSession.subscribe");
      const channel = {
        ...callbacks,
        sessionId,
        closes: 0,
        close() {
          channel.closes++;
        },
        snapshot(text) {
          callbacks.onResponse(
            success({
              type: "snapshot",
              sessionId,
              activity: { text },
              page: { sessionId, epoch: "epoch", items: [] },
            }),
          );
        },
      };
      channels.push(channel);
      return channel;
    },
  };
  const live = createLive({}, undefined, {
    clock: Date.now,
    postClock: Date.now,
    connect: (_, id, drop) =>
      connectLocal(
        "grid-local-v1:" + link,
        {
          runtimeId: id,
          port,
          onDrop(reason) {
            drops.push(reason);
            drop(reason);
          },
        },
        transport,
      ),
  });
  t.after(() => live.dispose());
  live.reconcile(runtimeId, targets);
  live.show({ ids }, "panel");
  await live.configure({ action: "connect", code: link }, runtimeId);
  const watch = (i) => live.watch(ids[i], targets.get(ids[i]), "panel");
  ids.forEach((_, i) => watch(i));
  await Promise.resolve();
  assert.equal(channels.length, count);
  return { channels, drops, live, watch, ids, targets };
}

test("one established socket can reconnect without losing the other seven streams", async (t) => {
  const { channels, drops, watch } = await fixture(t, 8);
  channels.forEach((c, i) => c.snapshot("live " + i));
  const peers = channels.slice(1).map((_, i) => watch(i + 1));
  const failed = channels[0];
  let unsubscribed = false;
  failed.sendRequest = async () => {
    unsubscribed = true;
  };
  failed.onClose(1006, "");
  assert.deepEqual(drops, []);
  assert.equal(unsubscribed, false);
  assert.equal(watch(0), null);
  assert.equal(failed.closes, 1);
  peers.forEach((page, i) => {
    assert.equal(watch(i + 1), page);
    assert.equal(channels[i + 1].closes, 0);
  });
  channels[1].snapshot("still streaming");
  assert.equal(watch(1).activity.text, "still streaming");
  t.mock.timers.tick(749);
  assert.equal(channels.length, 8);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(channels.length, 9);
  assert.equal(channels[8].sessionId, failed.sessionId);
  failed.snapshot("late");
  assert.equal(watch(0), null);
  channels[8].snapshot("fresh");
  failed.onError({ code: "unauthorized" });
  assert.equal(watch(0).activity.text, "fresh");
  assert.deepEqual(drops, []);
});

test("error and close count once, losing the last socket rechecks the host", async (t) => {
  const { channels, drops, watch } = await fixture(t);
  channels.forEach((c) => c.snapshot("live"));
  channels[0].onError({ code: "remote_runtime_unavailable" });
  channels[0].onClose();
  assert.deepEqual(drops, []);
  assert.equal(watch(0), null);
  assert.equal(watch(1).activity.text, "live");
  channels[1].onClose(1006, "");
  assert.deepEqual(drops, ["unavailable"]);
  assert.deepEqual(
    channels.map((c) => c.closes),
    [1, 1],
  );
});

test("a denial on reconnect invalidates all panes and suppresses further retries", async (t) => {
  const { channels, drops, live, watch } = await fixture(t);
  channels.forEach((c) => c.snapshot("live"));
  channels[0].onClose(1006, "");
  t.mock.timers.tick(750);
  await Promise.resolve();
  channels[2].onError({ code: "unauthorized" });
  assert.deepEqual(drops, ["not_permitted"]);
  assert.equal(channels[1].closes, 1);
  t.mock.timers.tick(10_000);
  const state = await live.configure({ action: "status" }, runtimeId);
  assert.equal(state.connected, false);
  assert.equal(state.issue, "restore_failed");
  assert.equal(watch(1), undefined);
  assert.equal(channels.length, 3);
});

test("repeated losses release the socket slot and retain the other seven streams", async (t) => {
  const { channels, drops, live, ids, watch } = await fixture(t, 8);
  channels.forEach((c) => c.snapshot("initial"));
  for (let i = 0; i < 70; i++) {
    live.show({ ids }, "panel");
    t.mock.timers.tick(10_001);
    channels.at(-1).onClose(1006, "");
    t.mock.timers.tick(750);
    await Promise.resolve();
    assert.equal(channels.length, 9 + i);
    channels.at(-1).snapshot("retry " + i);
    assert.equal(watch(7).activity.text, "retry " + i);
    assert.equal(watch(0).activity.text, "initial");
  }
  assert.ok(channels.slice(0, 7).every((c) => !c.closes));
  assert.ok(channels.slice(7, -1).every((c) => c.closes === 1));
  assert.deepEqual(drops, []);
});

test("removing a target during recovery cancels its retry and rejects late frames", async (t) => {
  const { channels, drops, live, ids, targets, watch } = await fixture(t);
  channels.forEach((c) => c.snapshot("live"));
  channels[0].onClose(1006, "");
  targets.delete(ids[0]);
  live.reconcile(runtimeId, targets);
  t.mock.timers.tick(750);
  channels[0].snapshot("late");
  assert.equal(channels.length, 2);
  assert.equal(watch(1).activity.text, "live");
  assert.deepEqual(drops, []);
});

test("neither an unverified socket nor a cancelled peer can attest the client", async (t) => {
  const { channels, drops, live, ids } = await fixture(t, 3);
  channels[0].snapshot("active");
  channels[1].snapshot("retiring");
  live.show({ ids: [ids[0], ids[2]] }, "panel");
  channels[0].onClose(1006, "");
  assert.deepEqual(drops, ["unavailable"]);
});

test("an interrupted reconnect without a fresh snapshot rechecks the whole client", async (t) => {
  const { channels, drops } = await fixture(t);
  channels.forEach((c) => c.snapshot("active"));
  channels[0].onClose(1006, "");
  t.mock.timers.tick(750);
  await Promise.resolve();
  channels[2].onClose(1006, "");
  assert.deepEqual(drops, ["unavailable"]);
});

test("a host refusal scoped to one request and a validated end stay local", async (t) => {
  const { channels, drops, watch } = await fixture(t, 3);
  channels.forEach((c) => c.snapshot("active"));
  channels[0].onResponse(refusal("not_found"));
  channels[1].onResponse(success({ type: "end" }));
  assert.deepEqual(drops, []);
  assert.equal(watch(0), null);
  assert.equal(watch(1), null);
  assert.equal(watch(2).activity.text, "active");
});

const wrongSource = (response) => ({ ...response, _meta: { runtimeId: "other" } });
const otherSession = (type) => success({ type, sessionId: "other" });
for (const [name, interrupt, reason] of [
  ["revocation", (c) => c.onError({ code: "unauthorized" }), "not_permitted"],
  [
    "runtime denial",
    (c) => c.onResponse({ ok: false, error: { code: "runtime_access_denied" } }),
    "not_permitted",
  ],
  ["permission denial", (c) => c.onResponse(refusal("not_permitted")), "not_permitted"],
  ["unknown failure", (c) => c.onResponse(refusal("unexpected")), "unavailable"],
  ["other host refusal", (c) => c.onResponse(wrongSource(refusal("not_found"))), "conflict"],
  ["runtime mismatch", (c) => c.onResponse(wrongSource(success({}))), "conflict"],
  ["session mismatch", (c) => c.onResponse(otherSession("batch")), "conflict"],
  ["misdirected end", (c) => c.onResponse(otherSession("end")), "conflict"],
  ["malformed response", (c) => c.onError({ code: "invalid_runtime_response" }), "unavailable"],
  ["unclassified close", (c) => c.onClose(), "unavailable"],
  ["abnormal close with an unknown reason", (c) => c.onClose(1006, "unexpected"), "unavailable"],
  ["policy close", (c) => c.onClose(1008, "policy"), "unavailable"],
]) {
  test(name + " retires the whole client even with another live session", async (t) => {
    const { channels, drops } = await fixture(t);
    channels.forEach((c) => c.snapshot("live"));
    interrupt(channels[0]);
    assert.deepEqual(drops, [reason]);
    assert.deepEqual(
      channels.map((c) => c.closes),
      [1, 1],
    );
    t.mock.timers.tick(750);
    assert.equal(channels.length, 2);
  });
}

test("a denied status response rules out restoring the client", async () => {
  for (const code of ["not_permitted", "runtime_access_denied", "unauthorized"]) {
    const fake = { send: async () => refusal(code) };
    await assert.rejects(connectLocal("grid-local-v1:" + link, { runtimeId, port }, fake), {
      code: "not_permitted",
    });
  }
});

test("subscribe uses capabilities verified after the ticket exchange", async (t) => {
  let exchanged = false;
  const client = await connectLocal(
    link,
    { runtimeId, port },
    {
      async send(_, method) {
        if (method === "pairing.exchangeTicket") {
          exchanged = true;
          return success({});
        }
        assert.equal(method, "status.get");
        if (exchanged) return status;
        return success({
          runtimeId,
          capabilities: [
            ...status.result.capabilities,
            "agent-session.text-append.v1",
            "pairing.ticket-exchange.v1",
          ],
        });
      },
    },
  );
  t.after(() => client.close());
  assert.ok(exchanged);
  assert.deepEqual(client.appendRules, {});
});
