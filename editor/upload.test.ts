import { assert, test } from "orca/testing";
import type { PluginRequests } from "orca";
import { fakeClock, settle } from "./test-grid";
import { withUploads } from "./upload";

function file(name: string) {
  return { kind: "new", file: new File([], name) } as const;
}

test("simultaneous starts and commits share the read budget and preserve file order", async () => {
  const clock = fakeClock();
  const times: number[] = [];
  const tokens = new Map<string, string[]>();
  const releases: string[] = [];
  let cancel = false;
  const request = async (name: string, input: PluginRequests["grid.upload"]["input"]) => {
    assert.equal(name, "grid.upload");
    times.push(performance.now());
    const chain = tokens.get(input.id) ?? [];
    if (input.action === "start") {
      assert.equal(input.previous, chain.at(-1));
      if (input.id.startsWith("send")) assert.equal(input.delivery?.nonce, input.id);
      const token = input.id + "-" + input.name;
      chain.push(token);
      tokens.set(input.id, chain);
      if (input.name === "stop") cancel = true;
      return { token };
    }
    if (input.action === "abort") releases.push(input.token);
    else assert.equal(input.action, "commit");
    return { token: input.token };
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "orca");
  Object.defineProperty(globalThis, "orca", { configurable: true, value: { plugin: { request } } });
  try {
    // Empty files exercise start/commit bursts without any throttled append.
    const files = Array.from({ length: 12 }, (_, i) => file("part" + i));
    const tasks = Array.from({ length: 8 }, (_, i) => {
      const id = "send" + i;
      return withUploads(
        id,
        files,
        async (parts) => parts,
        async () => {},
        { nonce: id, key: "k" },
      );
    });
    // Settle the initial burst before advancing virtual time.
    for (let i = 0; i < 12; i++) await settle();
    for (let tick = 0; tick < 300; tick++) await clock.advance(100);
    const submitted = await Promise.all(tasks);
    for (const [index, parts] of submitted.entries())
      assert.deepEqual(
        parts,
        files.map((item) => "send" + index + "-" + item.file.name),
      );
    assert.equal(times.length, 8 * 12 * 2);
    const peak = Math.max(
      ...times.map((end) => times.filter((at) => at > end - 10_000 && at <= end).length),
    );
    assert.ok(peak <= 92, "calls in ten seconds: " + peak);
    assert.deepEqual(releases, []);

    const staged = await withUploads(
      "queue",
      [file("a"), { kind: "stored", index: 4, name: "kept" }, file("b")],
      async (parts) => parts,
      async () => {},
    );
    assert.deepEqual(staged, ["queue-a", "file:4", "queue-b"]);
    await assert.rejects(
      withUploads(
        "cancel",
        [file("one"), file("stop")],
        async () => {
          throw Error("unexpected submit");
        },
        async () => {
          if (cancel) throw Error("cancelled");
        },
      ),
      /cancelled/,
    );
    await settle();
    assert.deepEqual(releases, ["queue-b", "cancel-one"]);
  } finally {
    clock.restore();
    if (original) Object.defineProperty(globalThis, "orca", original);
    else Reflect.deleteProperty(globalThis, "orca");
  }
});

test("waiting sends reserve no partial files, let stored parts through and unwind a nested wait", async () => {
  const clock = fakeClock();
  const original = Object.getOwnPropertyDescriptor(globalThis, "orca");
  const started = new Map<string, number>();
  const aborted: string[] = [];
  const ready: string[] = [];
  let closeFirst!: () => void, finishAbort!: () => void, closeOthers!: () => void;
  const first = new Promise<void>((done) => (closeFirst = done));
  const abort = new Promise<void>((done) => (finishAbort = done));
  const others = new Promise<void>((done) => (closeOthers = done));
  const request = async (method: string, input: PluginRequests["grid.upload"]["input"]) => {
    assert.equal(method, "grid.upload");
    if (input.action === "start") {
      started.set(input.id, (started.get(input.id) ?? 0) + 1);
      return { token: input.id + input.name };
    }
    if (input.action === "abort") {
      aborted.push(input.id);
      if (input.id === "one") await abort;
    } else assert.equal(input.action, "commit");
    return { token: input.token };
  };
  Object.defineProperty(globalThis, "orca", { configurable: true, value: { plugin: { request } } });
  const files = Array.from({ length: 64 }, (_, i) => file("file" + i));
  const check = async () => {};
  const advance = async (ms: number) => {
    for (let i = 0; i < ms; i += 100) await clock.advance(100);
  };
  try {
    // The budget is shared with the other test in this module.
    await clock.advance(1_000_000);
    const holders = ["one", "two", "three"].map((id) =>
      withUploads(
        id,
        files,
        async () => {
          if (id === "one") {
            // A submit callback waiting on more than the remaining capacity must not deadlock.
            await assert.rejects(withUploads("nested", files, check, check), /rate_limited/);
            ready.push(id);
            await first;
          } else {
            ready.push(id);
            await others;
          }
        },
        check,
      ),
    );
    let current = true;
    const stale = () =>
      withUploads("old", files, check, async () => {
        if (!current) throw Error("owner changed");
      });
    const cancelled = assert.rejects(stale(), /owner changed/);
    current = false;
    const kept = await withUploads(
      "stored",
      [{ kind: "stored", index: 3, name: "keep" }],
      async (parts) => parts,
      check,
    );
    assert.deepEqual(kept, ["file:3"]);
    await advance(6_000);
    await cancelled;
    assert.equal(started.has("old"), false);
    await advance(120_000);
    assert.deepEqual(ready.sort(), ["one", "three", "two"]);
    assert.equal(started.has("nested"), false);

    current = true;
    const removed = assert.rejects(stale(), /owner changed/);
    const following = withUploads("next", files, async (parts) => parts, check);
    closeFirst();
    await advance(1_000);
    assert.deepEqual(aborted, ["one"]);
    assert.equal(started.has("next"), false);
    current = false;
    finishAbort();
    await advance(30_000);
    await removed;
    assert.equal(started.has("old"), false);
    assert.equal((await following).length, 64);
    closeOthers();
    await advance(3_000);
    await Promise.all(holders);
    assert.deepEqual(aborted.sort(), ["next", "one", "three", "two"]);
    assert.deepEqual([...started.values()], [64, 64, 64, 64]);
  } finally {
    clock.restore();
    if (original) Object.defineProperty(globalThis, "orca", original);
    else Reflect.deleteProperty(globalThis, "orca");
  }
});
