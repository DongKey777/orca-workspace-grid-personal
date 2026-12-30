import { assert, test } from "orca/testing";
import { subscribeReleases } from "./release-channel.mjs";

const channel = "personal-grid-releases";
const success = "pusher_internal:subscription_succeeded";
const change = "release.changed";

function fixture(options, dependencies) {
  const sockets = [], states = [], revisions = [];
  const timers = new Map();

  class Socket {
    sent = [];
    closed = false;
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    send(raw) {
      this.sent.push(JSON.parse(raw));
    }
    close() {
      this.closed = true;
      this.onclose?.({ code: 1000 });
    }
    emit(event, data, name = channel) {
      this.onmessage({ data: JSON.stringify({ event, data, channel: name }) });
    }
    establish() {
      this.emit("pusher:connection_established", '{"activity_timeout":45,"socket_id":"1.2"}');
    }
    subscribe() {
      this.establish();
      this.emit(success, "{}");
    }
  }

  const dispose = subscribeReleases(
    {
      key: "fake-public-key",
      cluster: "ap3",
      onChange: (revision) => revisions.push(revision),
      onState: (state) => states.push(state),
      ...options,
    },
    {
      WebSocket: Socket,
      random: () => 0.5,
      setTimeout(fn, ms) {
        timers.set(fn, ms);
        return fn;
      },
      clearTimeout: (fn) => timers.delete(fn),
      ...dependencies,
    },
  );
  function advance() {
    assert.equal(timers.size, 1);
    const [[fn, ms]] = timers;
    timers.delete(fn);
    fn();
    return ms;
  }
  return { sockets, states, revisions, timers, advance, dispose };
}

test("subscribes once to the fixed public channel and waits for its acknowledgement", () => {
  const f = fixture();
  const [peer] = f.sockets;
  assert.equal(peer.url, "wss://ws-ap3.pusher.com/app/fake-public-key?protocol=7&client=personal-grid&version=1.0.0");
  peer.emit(success, {});
  assert.deepEqual(peer.sent, []);
  peer.establish();
  peer.establish();
  assert.deepEqual(peer.sent, [{ event: "pusher:subscribe", data: { channel } }]);
  peer.emit(success, {}, "other");
  peer.emit(change, { revision: "refresh-1" });
  assert.deepEqual(f.states, []);
  assert.deepEqual(f.revisions, []);
  peer.emit(success, "{}");
  peer.emit(success, "{}");
  peer.emit(change, '{"revision":"refresh-1"}');
  peer.emit(change, { revision: "withdraw-42" });
  peer.emit(change, { revision: "withdraw-42" });
  assert.deepEqual(f.states, [true]);
  assert.deepEqual(f.revisions, ["refresh-1", "withdraw-42", "withdraw-42"]);
  f.dispose();
});

test("drops malformed frames, unrelated events, extra fields and invalid release IDs", () => {
  const f = fixture();
  const [peer] = f.sockets;
  peer.subscribe();
  for (const data of [null, Buffer.from("null"), "null", "{", "[]", "1"])
    peer.onmessage({ data });
  peer.emit(change, { revision: "refresh-1" }, "other");
  peer.emit("client-event", { revision: "refresh-2" });
  peer.emit(change, { revision: "refresh-3", url: "unused" });
  peer.emit(change, " ".repeat(4096) + '{"revision":"refresh-4"}');
  for (const revision of [1, ["refresh-1"], null, "refresh-0", "refresh-01", "withdraw--1",
    "notify-1", "refresh-1\n", "refresh-9007199254740992", "withdraw-12345678901234567"])
    peer.emit(change, { revision });
  for (const data of ["invalid", "null", {}, [], null]) peer.emit(change, data);
  peer.emit(change, { revision: "refresh-5" });
  assert.deepEqual(f.revisions, ["refresh-5"]);
  f.dispose();
});

test("responds to server pings, negotiates inactivity and reconnects after a missing pong", () => {
  const f = fixture();
  const [peer] = f.sockets;
  peer.subscribe();
  peer.emit("pusher:ping", {});
  assert.deepEqual(peer.sent.at(-1), { event: "pusher:pong", data: {} });
  assert.equal(f.advance(), 45_000);
  assert.deepEqual(peer.sent.at(-1), { event: "pusher:ping", data: {} });
  peer.emit("pusher:pong", "{}");
  assert.equal(f.advance(), 45_000);
  assert.deepEqual(f.states, [true]);
  assert.equal(f.advance(), 20_000);
  assert.equal(peer.closed, true);
  assert.deepEqual(f.states, [true, false]);
  f.advance();
  f.sockets[1].subscribe();
  assert.deepEqual(f.states, [true, false, true]);
  f.dispose();
});

test("a stalled handshake or subscription times out even with incoming pings", () => {
  const f = fixture();
  const [first] = f.sockets;
  assert.equal(f.advance(), 20_000);
  assert.equal(first.closed, true);
  const delay = f.advance();
  assert.ok(delay > 2_000 && delay < 4_000);
  const second = f.sockets[1];
  second.establish();
  second.emit("pusher:ping", {});
  assert.equal(f.advance(), 20_000);
  assert.equal(second.closed, true);
  assert.ok(f.advance() > delay);
  assert.deepEqual(f.states, [false, false]);
  f.dispose();
});

test("repeated errors and late callbacks cannot replace a newer connection or revive disposal", () => {
  const f = fixture();
  const [first] = f.sockets;
  first.subscribe();
  first.onerror();
  first.onclose({ code: 1006 });
  f.advance();
  const second = f.sockets[1];
  second.subscribe();
  first.emit(change, { revision: "refresh-1" });
  first.onerror();
  second.emit(change, { revision: "refresh-2" });
  f.dispose();
  f.dispose();
  second.emit(change, { revision: "refresh-3" });
  second.onclose({ code: 1006 });
  assert.deepEqual(f.revisions, ["refresh-2"]);
  assert.deepEqual(f.states, [true, false, true]);
  assert.equal(second.closed, true);
  assert.equal(f.timers.size, 0);
});

test("quota and disabled apps leave GitHub fallback running without redialing", () => {
  for (const code of [4003, 4004]) {
    const f = fixture();
    const [peer] = f.sockets;
    if (code === 4004) peer.emit("pusher:error", '{"code":4004}');
    peer.onclose({ code });
    assert.deepEqual(f.states, [false]);
    assert.equal(f.timers.size, 0);
    assert.equal(f.sockets.length, 1);
    f.dispose();
  }
});

test("a failed constructor or send can be cancelled during backoff", () => {
  class Offline {
    constructor() { throw Error("offline"); }
  }
  for (const f of [fixture({}, { WebSocket: Offline }), fixture()]) {
    const [peer] = f.sockets;
    if (peer) {
      peer.send = () => { throw Error("closed"); };
      peer.establish();
    }
    assert.deepEqual(f.states, [false]);
    assert.equal(f.timers.size, 1);
    f.dispose();
    assert.equal(f.timers.size, 0);
  }
});

test("invalid or unavailable configuration never opens a socket or schedules retries", () => {
  for (const config of [
    { key: "" }, { key: "a/b" }, { key: ["abc"] }, { key: "key?query" }, { key: "가" },
    { cluster: "ap3.host" }, { cluster: "eu/" }, { cluster: null }, { cluster: "x".repeat(17) },
  ]) {
    const f = fixture(config);
    assert.equal(f.sockets.length, 0);
    assert.equal(f.timers.size, 0);
    f.dispose();
  }
  const f = fixture({}, { WebSocket: null });
  assert.deepEqual(f.states, [false]);
  assert.equal(f.timers.size, 0);
});

test("malformed error codes still signal a failed connection and retry", () => {
  const f = fixture();
  f.sockets[0].emit("pusher:error", { code: { toString: 1 } });
  assert.deepEqual(f.states, [false]);
  assert.ok(f.advance() > 0);
  f.sockets[1].establish();
  f.sockets[1].emit("pusher:subscription_error", {});
  assert.deepEqual(f.states, [false, false]);
  f.dispose();
});

test("a requested fresh connection is immediate once; repeated failures are bounded", () => {
  const f = fixture();
  f.sockets[0].onclose({ code: 4201 });
  assert.equal(f.advance(), 0);
  f.sockets[1].onclose({ code: 4201 });
  assert.ok(f.advance() >= 1000);
  const [queued] = f.timers.keys();
  f.dispose();
  queued();
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.states, [false, false]);
});

test("an invalid activity timeout cannot initiate a subscription", () => {
  const f = fixture();
  f.sockets[0].emit("pusher:connection_established", { activity_timeout: -1 });
  assert.deepEqual(f.sockets[0].sent, []);
  assert.deepEqual(f.states, [false]);
  f.dispose();
});
