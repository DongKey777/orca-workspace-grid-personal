import { assert, test } from "orca/testing";
import type { PluginRequests } from "orca";
import { backupFor } from "./backup";
import { backUpChat, flushChat, restoreChat } from "./chat-recovery";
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

type Save = PluginRequests["grid.backup"]["input"];
type Vault = {
  revision: string;
  value?: string;
  metadata?: string;
  beforeSave?: () => void;
  afterSave?: () => void | Promise<void>;
  failNextRead?: boolean;
  failClear?: boolean;
};

let startedAt = 20_000;
async function storage(run: (vault: Vault, clock: ReturnType<typeof fakeClock>) => Promise<void>) {
  const clock = fakeClock();
  await clock.advance(startedAt);
  startedAt += 60_000;
  const original = Object.getOwnPropertyDescriptor(globalThis, "orca");
  const vault: Vault = { revision: "initial" };
  let parts = "";
  async function request(name: string, input: Save) {
    assert.equal(name, "grid.backup");
    if (input.action === "read") {
      if (vault.failNextRead) {
        vault.failNextRead = false;
        throw { code: "unavailable" };
      }
      return {
        revision: vault.revision,
        content: vault.value === undefined ? undefined : btoa(vault.value),
        metadata: vault.metadata,
        persistent: true,
      };
    }
    if (input.action === "list") throw Error("unexpected list");
    vault.beforeSave?.();
    if (input.revision !== vault.revision) throw { code: "conflict" };
    if (input.action === "clear") {
      if (vault.failClear) throw { code: "unavailable" };
      vault.value = vault.metadata = undefined;
    } else {
      const slice = atob(input.content);
      if (input.action === "splice") {
        vault.value = vault.value!.slice(0, input.start) + slice + vault.value!.slice(input.end);
      } else {
        if (!input.offset) parts = "";
        assert.equal(input.offset, parts.length);
        parts += slice;
        if (parts.length < input.size) return { received: parts.length };
        vault.value = parts;
      }
      vault.metadata = input.metadata;
    }
    vault.revision += ".";
    const after = vault.afterSave;
    vault.afterSave = undefined;
    if (after) await after();
    return { revision: vault.revision, received: vault.value?.length, persistent: true };
  }
  Object.defineProperty(globalThis, "orca", { configurable: true, value: { plugin: { request } } });
  try {
    await run(vault, clock);
  } finally {
    clock.restore();
    if (original) Object.defineProperty(globalThis, "orca", original);
    else Reflect.deleteProperty(globalThis, "orca");
  }
}

function lostReply(): never {
  throw { code: "timeout" };
}

test("a lost save acknowledgment keeps the newest edit queued behind the saved one", () =>
  storage(async (vault) => {
    const file = backupFor("file", "test");
    await file.read();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vault.afterSave = async () => {
      await gate;
      lostReply();
    };
    const first = file.write("first", "source");
    await settle();
    assert.equal(vault.value, "first");
    const latest = file.write("second", "source");
    const flush = file.flush();
    release();
    await Promise.all([first, latest, flush]);
    assert.equal((await backupFor("file", "test").read()), "second");
    assert.equal(file.metadata, "source");
    assert.equal(file.persistent, true);
  }));

test("a lost splice or clear can be confirmed, a failed clear cannot", () =>
  storage(async (vault) => {
    const file = backupFor("file", "test");
    await file.read();
    const long = "x".repeat(32_000);
    await file.write(long, "source");
    vault.afterSave = lostReply;
    await Promise.all([file.write(long + "!", "edited"), file.flush()]);
    assert.equal(vault.value, long + "!");
    assert.equal(vault.metadata, "edited");
    vault.failClear = true;
    await assert.rejects(file.write(undefined), /unavailable/);
    assert.equal(vault.value, long + "!");
    vault.failClear = false;
    vault.afterSave = lostReply;
    await file.write(undefined);
    assert.equal(vault.value, undefined);
    await Promise.all([file.write("reopened", "new"), file.flush()]);
    assert.equal(vault.value, "reopened");
  }));

test("a later save can verify the prior write if its first verification read failed", () =>
  storage(async (vault) => {
    const box = backupFor("chat", "test");
    await box.read();
    vault.afterSave = () => {
      vault.failNextRead = true;
      lostReply();
    };
    await assert.rejects(box.write("saved"), /unavailable/);
    await Promise.all([box.write("latest"), box.flush()]);
    assert.equal(vault.value, "latest");
  }));

test("matching text with different metadata cannot validate an ambiguous save", () =>
  storage(async (vault) => {
    const file = backupFor("file", "test");
    await file.read();
    vault.afterSave = () => {
      vault.metadata = "other";
      vault.revision += ".";
      lostReply();
    };
    await assert.rejects(file.write("same", "here"));
    await assert.rejects(Promise.all([file.write("replacement", "here"), file.flush()]), /conflict/);
    assert.equal(vault.value, "same");
    assert.equal(vault.metadata, "other");
  }));

test("a real revision conflict is final even when another view wrote identical bytes", () =>
  storage(async (vault) => {
    const a = backupFor("chat", "test");
    const b = backupFor("chat", "test");
    await Promise.all([a.read(), b.read()]);
    await a.write("same");
    await assert.rejects(b.write("same"), /conflict/);
    await assert.rejects(b.write(undefined), /conflict/);
    assert.equal(vault.value, "same");
  }));

test("a fresh chat saves the pending send before the next eight history reads", () =>
  storage(async (vault, clock) => {
    const draft = { text: "", files: [] };
    await restoreChat(draft, "test");
    for (let i = 0; i < 23; i++) await frameBudget.requestSlot();
    const order: number[] = [];
    const readers = Array.from({ length: 8 }, (_, i) =>
      frameBudget.requestSlot().then(() => order.push(i)),
    );
    await settle();
    draft.text = "first key";
    backUpChat(draft, () => {});
    await settle();
    draft.text += "!";
    backUpChat(draft, () => {}, "test-nonce");
    const ready = flushChat(draft, true).then(() => order.push(-1));
    await clock.advance(2000);
    await Promise.all([ready, ...readers]);
    assert.deepEqual(JSON.parse(vault.value!), {
      text: "first key!",
      uncertain: true,
      pendingSend: "test-nonce",
    });
    assert.deepEqual(order, [-1, 0, 1, 2, 3, 4, 5, 6, 7]);
  }));

test("a new chat edit survives the restart of a worker that held an empty revision", () =>
  storage(async (vault) => {
    const box = backupFor("chat", "test");
    await box.read();
    vault.revision = "restarted";
    await box.write("new edit");
    assert.equal(vault.value, "new edit");
    await box.write(undefined);
    vault.revision = "restarted after clear";
    await Promise.all([box.write("after clear"), box.flush()]);
    assert.equal(vault.value, "after clear");
  }));

test("a changed revision permits at most one retry and only while both chat slots are empty", () =>
  storage(async (vault) => {
    const box = backupFor("chat", "test");
    await box.read();
    let changed = 0;
    vault.beforeSave = () => {
      if (++changed <= 2) vault.revision += ".";
    };
    await assert.rejects(box.write("new edit"), /conflict/);
    assert.equal(vault.value, undefined);
    const file = backupFor("file", "test");
    await file.read();
    vault.revision += ".";
    await assert.rejects(file.write("new file", "source"), /conflict/);
    assert.equal(vault.value, undefined);
  }));

test("a cleared chat cannot be resurrected by stale edits or by a lost acknowledgment", () =>
  storage(async (vault) => {
    const old = backupFor("chat", "test");
    vault.value = "formerly present";
    await old.read();
    vault.value = undefined;
    vault.revision += ".";
    await assert.rejects(Promise.all([old.write("late"), old.flush()]), /conflict/);
    const box = backupFor("chat", "test");
    await box.read();
    vault.afterSave = () => {
      vault.value = undefined;
      vault.revision += ".";
      lostReply();
    };
    await assert.rejects(box.write("uncertain"), /conflict/);
    assert.equal(vault.value, undefined);
  }));

test("a blocked autosave keeps one trailing edit through repeated timer expirations", () =>
  storage(async (vault, clock) => {
    const box = backupFor("chat", "test");
    await box.read();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vault.afterSave = async () => {
      await gate;
      lostReply();
    };
    const writes = [box.write("first")];
    await settle();
    for (let i = 1; i <= 100; i++) {
      writes.push(box.write("edit " + i));
      await clock.advance(200);
    }
    assert.equal(vault.value, "first");
    release();
    for (let i = 0; i < 100; i++) await clock.advance(200);
    assert.equal(vault.value, "edit 100");
    assert.equal(vault.revision, "initial..");
    await Promise.all(writes);
  }));

test("continuous chat edits share a bounded autosave and a pause stores the trailing edit", () =>
  storage(async (vault, clock) => {
    const box = backupFor("chat", "test");
    await box.read();
    await box.write("first");
    assert.equal(vault.value, "first");
    const pending: Promise<void>[] = [];
    // Four edits at 100ms intervals keep the composer busy past its usual 180ms timer.
    for (let i = 1; i <= 4; i++) {
      pending.push(box.write("edit " + i));
      if (i < 4) await clock.advance(100);
    }
    assert.equal(vault.value, "first");
    await clock.advance(60);
    assert.equal(vault.value, "edit 4");
    assert.equal(vault.revision, "initial..");
    await Promise.all(pending);
    const last = box.write("paused");
    await clock.advance(180);
    await last;
    assert.equal(vault.value, "paused");
  }));

test("continued typing cannot postpone a blur, delivery marker or clear", () =>
  storage(async (vault, clock) => {
    const box = backupFor("chat", "test");
    await box.read();
    await box.write("first");
    for (const action of ["blur", "send", "clear"]) {
      const a = box.write("start-" + action);
      await clock.advance(100);
      const b = box.write("end-" + action);
      const forced = action === "blur" ? box.flush() :
        action === "send" ? box.write("pending", undefined, true) : box.write(undefined);
      await Promise.all([a, b, forced]);
      assert.equal(vault.value, action === "blur" ? "end-blur" :
        action === "send" ? "pending" : undefined);
    }
    await clock.advance(1000);
    assert.equal(vault.value, undefined);
    assert.equal(vault.revision, "initial....");
  }));

test("the final input event for an already saved composition does not start an autosave", () =>
  storage(async (vault, clock) => {
    const box = backupFor("chat", "test");
    await box.read();
    await box.write("unchanged");
    await settle();
    let ready = false;
    const same = box.write("unchanged").then(() => { ready = true; });
    await settle();
    assert.equal(ready, true);
    await same;
    await clock.advance(90);
    const newText = box.write("next");
    await clock.advance(180);
    await newText;
    assert.equal(vault.revision, "initial..");
    assert.equal(vault.value, "next");
  }));

test("a saturated read queue admits a typing burst before later reads", () =>
  storage(async (vault, clock) => {
    vault.value = "before";
    const box = backupFor("chat", "test");
    await box.read();
    for (let i = 0; i < 23; i++) await frameBudget.requestSlot();
    const readers = Array.from({ length: 4 }, () => frameBudget.requestSlot());
    const order: string[] = [];
    vault.beforeSave = () => { order.push("save"); };
    const a = box.write("start");
    await clock.advance(120);
    const b = box.write("end");
    await clock.advance(95);
    const later = frameBudget.requestSlot().then(() => order.push("read"));
    await clock.advance(1500);
    await Promise.all([...readers, a, b, later]);
    assert.equal(vault.value, "end");
    assert.deepEqual(order, ["save", "read"]);
  }));

test("consecutive document edits retain the original autosave interval", () =>
  storage(async (vault, clock) => {
    const box = backupFor("file", "test");
    await box.read();
    await box.write("first");
    const a = box.write("middle");
    await clock.advance(100);
    const b = box.write("end");
    await clock.advance(80);
    assert.equal(vault.value, "end");
    await Promise.all([a, b]);
  }));

test("flush, delivery intent and clear keep their ordering across a blocked autosave", () =>
  storage(async (vault, clock) => {
    const box = backupFor("chat", "test");
    await box.read();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const saved: (string | undefined)[] = [];
    const record = () => {
      saved.push(vault.value);
      vault.afterSave = record;
    };
    vault.afterSave = async () => {
      record();
      await gate;
    };
    const writes = [box.write("first")];
    await settle();
    writes.push(box.write("skipped"));
    await clock.advance(200);
    writes.push(box.write("explicit"), box.flush());
    writes.push(box.write("intent-nonce", undefined, true));
    writes.push(box.write(undefined), box.write("next"));
    await clock.advance(200);
    assert.deepEqual(saved, ["first"]);
    release();
    await clock.advance(500);
    await Promise.all(writes);
    assert.deepEqual(saved, ["first", "explicit", "intent-nonce", undefined, "next"]);
  }));

test("an unsuccessful write releases the latest autosave without overwriting a peer", async () => {
  for (const peer of [false, true]) {
    await storage(async (vault, clock) => {
      const box = backupFor("chat", "test");
      await box.read();
      let release!: () => void;
      vault.afterSave = async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        vault.revision = peer ? "another" : "initial";
        vault.value = peer ? "other window" : undefined;
        lostReply();
      };
      const first = assert.rejects(box.write("first"), peer ? /conflict/ : /unavailable/);
      await settle();
      const second = box.write("second");
      await clock.advance(250);
      const latest = box.write("latest");
      const checked = peer
        ? Promise.all([second, latest].map((p) => assert.rejects(p, /conflict/)))
        : Promise.all([second, latest]);
      release();
      await clock.advance(500);
      await Promise.all([first, checked]);
      assert.equal(vault.value, peer ? "other window" : "latest");
      assert.equal(vault.revision, peer ? "another" : "initial.");
    });
  }
});

test("an autosave waiting for a slot takes the latest text, and a send takes over its reservation", async () => {
  for (const send of [true, false]) {
    await storage(async (vault, clock) => {
      vault.value = "first";
      const box = backupFor("chat", "test");
      await box.read();
      for (let i = 0; i < 23; i++) await frameBudget.requestSlot();
      const readers = Array.from({ length: 8 }, () => frameBudget.requestSlot());
      const saves = [box.write("second")];
      await clock.advance(210);
      saves.push(box.write("third"));
      if (send) saves.push(box.write("intent", undefined, true));
      await settle();
      assert.equal(vault.value, send ? "intent" : "first");
      await clock.advance(2_000);
      await Promise.all([...readers, ...saves]);
      assert.equal(vault.value, send ? "intent" : "third");
      assert.equal(vault.revision, "initial.");
    });
  }
});

test("a peer edit during autosave admission still conflicts and keeps its original value", () =>
  storage(async (vault, clock) => {
    vault.value = "first";
    const box = backupFor("chat", "test");
    await box.read();
    for (let i = 0; i < 23; i++) await frameBudget.requestSlot();
    const readers = Array.from({ length: 8 }, () => frameBudget.requestSlot());
    const save = assert.rejects(box.write("second"), /conflict/);
    await clock.advance(210);
    vault.revision = "different";
    vault.value = "other window";
    await clock.advance(2_000);
    await Promise.all([...readers, save]);
    assert.equal(vault.value, "other window");
  }));

test("a deferred replacement or an unchanged autosave cannot spend a stale reservation", async () => {
  for (const size of [0, 64, 32000]) {
    await storage(async (vault, clock) => {
      vault.value = "existing";
      const box = backupFor("chat", "test");
      await box.read();
      for (let i = 0; i < 23; i++) await frameBudget.requestSlot();
      const start = performance.now();
      const readers = Array.from({ length: 8 }, () => frameBudget.requestSlot());
      const writes: number[] = [];
      vault.beforeSave = () => { writes.push(performance.now() - start); };
      const older = box.write("waiting");
      await clock.advance(210);
      const expected = size ? "z".repeat(size) : "existing";
      const newer = box.write(size ? async () => expected : expected);
      await clock.advance(1500);
      await Promise.all([older, newer, ...readers]);
      assert.equal(vault.value, expected);
      assert.deepEqual(writes, size === 0 ? [] : size === 64 ? [1072] : [1206, 1340]);
      assert.equal(vault.revision, size ? "initial." : "initial");
    });
  }
});
