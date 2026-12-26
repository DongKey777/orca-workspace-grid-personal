import { assert, test } from "orca/testing";
import { createBudget } from "./requests";
import { fakeClock, settle } from "./test-grid";
import { followOrca, orderKey, readSessionOrder, sessionPreference } from "./session-preference";
import type { SessionOrder } from "./protocol";

const first: SessionOrder = {
  sortBy: "smart",
  groupBy: "none",
  projectOrderBy: "recent",
  workingFirst: true,
};
const second: SessionOrder = { ...first, sortBy: "name", workingFirst: false };

function storage() {
  const listeners = new Set<(change: { key: string }) => void>();
  let current: string | null = null;
  return {
    async get(key: string): Promise<string | null> {
      assert.equal(key, orderKey);
      return current;
    },
    async set(key: string, value: string) {
      assert.equal(key, orderKey);
      current = value;
      for (const listener of listeners) listener({ key });
    },
    onDidChange(listener: (change: { key: string }) => void) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
  };
}

test("only the four list preferences survive a round trip", () => {
  for (const raw of [
    null,
    42,
    "[]",
    "{",
    "null",
    "{}",
    '{"sortBy":"new-sort","workingFirst":"yes"}',
  ])
    assert.deepEqual(readSessionOrder(raw), followOrca);
  for (const sortBy of ["orca", "name", "smart", "recent", "repo", "manual"]) {
    const valid = { ...first, sortBy };
    assert.deepEqual(readSessionOrder(JSON.stringify({ ...valid, title: "private" })), valid);
  }
});

test("the two lists and another window follow changes, and reset follows Orca again", async () => {
  const host = storage();
  const updates: SessionOrder[] = [];
  const peer: SessionOrder[] = [];
  const fail = () => {
    throw Error("unexpected failure");
  };
  const left = sessionPreference(host, (value) => updates.push(value), fail);
  const right = sessionPreference(host, (value) => peer.push(value), fail);
  await settle();
  assert.equal(await host.get(orderKey), null);
  left.change(first);
  assert.deepEqual(updates, [first]);
  await settle();
  assert.deepEqual(peer, [first]);
  assert.deepEqual(updates, [first]);
  right.change(followOrca);
  await settle();
  assert.deepEqual(updates, [first, followOrca]);
  assert.deepEqual(peer, [first, followOrca]);
  right.dispose();
  left.change(second);
  await settle();
  assert.deepEqual(peer, [first, followOrca]);
  left.dispose();
  const reopened = sessionPreference(host, (order) => peer.push(order), fail);
  await settle();
  assert.deepEqual(peer.at(-1), second);
  reopened.dispose();
});

test("late loading and a refused write never undo the latest click", async () => {
  const host = storage();
  const clock = fakeClock();
  try {
    let release!: (value: string) => void;
    const get = host.get;
    host.get = () => {
      host.get = get;
      return new Promise<string>((resolve) => (release = resolve));
    };
    const set = host.set;
    host.set = async () => {
      host.set = set;
      throw { code: "rate_limited", retryAfterMs: 500 };
    };
    const updates: SessionOrder[] = [];
    let failures = 0;
    const pref = sessionPreference(
      host,
      (value) => updates.push(value),
      () => failures++,
      createBudget(),
    );
    await clock.advance(10);
    pref.change(first);
    await clock.advance(10);
    pref.change(second);
    release(JSON.stringify(followOrca));
    await clock.advance(2000);
    assert.deepEqual(updates, [first, second]);
    assert.deepEqual(readSessionOrder(await get(orderKey)), second);
    assert.equal(failures, 0);
    host.set = async () => {
      throw Error("not permitted");
    };
    pref.change(first);
    await clock.advance(20);
    assert.deepEqual(updates.at(-1), first);
    assert.equal(failures, 1);
    pref.dispose();
  } finally {
    clock.restore();
  }
});

test("reset during the initial read and a peer save during our acknowledgement both win", async () => {
  const host = storage();
  await host.set(orderKey, JSON.stringify(first));
  const updates: SessionOrder[] = [];
  const fail = () => {
    throw Error("unexpected failure");
  };
  const pref = sessionPreference(host, (value) => updates.push(value), fail);
  pref.change(followOrca);
  await settle();
  assert.deepEqual(updates, []);
  assert.deepEqual(readSessionOrder(await host.get(orderKey)), followOrca);
  const set = host.set;
  let release!: () => void;
  host.set = async (key, value) => {
    await set(key, value);
    await new Promise<void>((resolve) => (release = resolve));
  };
  pref.change(first);
  await settle();
  await set(orderKey, JSON.stringify(second));
  release();
  await settle();
  assert.deepEqual(updates, [first, second]);
  pref.dispose();
});
