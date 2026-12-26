import { assert, test } from "orca/testing";
import type { PluginRequests } from "orca";
import { backupFor } from "./backup";
import { frameBudget } from "./requests";
import { fakeClock, settle } from "./test-grid";

test("a large draft waits once for key traffic and accounts for every fragment", async () => {
  const clock = fakeClock();
  const original = Object.getOwnPropertyDescriptor(globalThis, "orca");
  const writes: number[] = [];
  let bytes = "";
  async function request(name: string, input: PluginRequests["grid.backup"]["input"]) {
    assert.equal(name, "grid.backup");
    if (input.action === "read") return { revision: "initial" };
    if (input.action !== "write") throw Error(input.action);
    assert.equal(input.offset, bytes.length);
    bytes += atob(input.content);
    writes.push(performance.now());
    return { received: bytes.length, revision: "saved" };
  }
  Object.defineProperty(globalThis, "orca", { configurable: true, value: { plugin: { request } } });
  try {
    const draft = backupFor("chat", "example");
    await draft.read();
    frameBudget.spend(97);
    frameBudget.key();
    frameBudget.key();

    const paste = "가".repeat(39_999) + "끝";
    const saving = draft.write(paste);
    await clock.advance(1000);
    await settle();
    await clock.advance(4000);
    await saving;
    assert.equal(new TextDecoder().decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0))), paste);
    assert.deepEqual(writes, [1000, 1000, 1000, 1000]);

    const next = frameBudget.requestSlot().then(() => performance.now());
    await clock.advance(5000);
    assert.equal(await next, 10_000);
  } finally {
    clock.restore();
    if (original) Object.defineProperty(globalThis, "orca", original);
    else Reflect.deleteProperty(globalThis, "orca");
  }
});
