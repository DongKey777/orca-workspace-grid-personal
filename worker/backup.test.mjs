import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  open,
  realpath,
  readdir,
  readFile,
  writeFile,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createBackup } from "./backup.mjs";

const location = { kind: "file", identity: "example-project/한글 메모.md" };
const context = { panel: { id: "one", surface: "editor", contributionId: "workspace-grid" } };
const read = { ...location, action: "read" };
const clear = (revision) => ({ ...location, action: "clear", revision });
const write = (revision, text, extras = {}) => ({
  ...location,
  action: "write",
  nonce: randomUUID(),
  revision,
  size: Buffer.byteLength(text),
  offset: 0,
  content: Buffer.from(text).toString("base64"),
  ...extras,
});
const body = (r) =>
  r.content === undefined ? undefined : Buffer.from(r.content, "base64").toString();

async function onSync(t, dir, run, times = 1) {
  const file = await open(join(dir, "probe"), "wx");
  const prototype = Object.getPrototypeOf(file);
  await file.close();
  const sync = prototype.sync;
  t.mock.method(
    prototype,
    "sync",
    async function () {
      await run();
      return sync.call(this);
    },
    { times },
  );
}

async function withPausedWrite(t, { dir, send }, test) {
  const { revision } = await send(read);
  const start = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const controller = new AbortController();
  await onSync(t, dir, () => {
    start.resolve();
    return resume.promise;
  });
  const save = send(write(revision, "first"), { ...context, signal: controller.signal });
  let timedOut = false;
  const watchdog = setTimeout(() => {
    timedOut = true;
    resume.resolve();
  }, 2000);
  try {
    assert(await Promise.race([start.promise.then(() => true), save.then(() => false)]));
    await test({ revision, save, controller, resume: resume.resolve });
  } finally {
    clearTimeout(watchdog);
    resume.resolve();
    await save.catch(() => {});
  }
  assert(!timedOut, "a pending sync blocked an unrelated request");
}

async function fixture(fn, protectedByOS = true) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "grid-recovery-")));
  const key = "example.workspace-grid";
  const folder = join(dir, "plugins-data", key, "grid-backups-v1");
  const secure = new Map();
  const orca = {
    grantedCapabilities: ["secrets:own", "storage:own"],
    host: {
      async call(method) {
        assert.equal(method, "secrets.protection");
        return { status: protectedByOS ? "os-keyring" : "unavailable" };
      },
    },
    secrets: {
      async get(name) {
        return secure.get(name) ?? null;
      },
      async set(name, value) {
        secure.set(name, value);
      },
    },
  };
  function worker(namespace = key) {
    const root = join(dir, "plugins", namespace, "a".repeat(64));
    let handle;
    const backup = createBackup(
      {
        ...orca,
        panels: {
          handle(name, fn) {
            assert.equal(name, "grid.backup");
            handle = fn;
          },
        },
      },
      { profile: dir, root },
    );
    backup.register();
    return Object.assign((input, who = context) => handle(input, who), {
      imageKey: backup.imageKey,
    });
  }
  try {
    await fn({ dir, folder, secure, worker, send: worker() });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("image access never creates a secret and shares the protected vault with draft requests", () =>
  fixture(async ({ send, worker, secure }) => {
    assert.equal(await send.imageKey(), undefined);
    assert.equal(secure.size, 0);
    const [draft] = await Promise.all([send(read), send.imageKey()]);
    assert.equal(draft.persistent, true);
    assert.deepEqual([...secure.keys()], ["grid.backup.key.v1"]);
    const key = await send.imageKey();
    assert.equal(key.length, 32);
    assert.notEqual(key.toString("hex"), secure.get("grid.backup.key.v1"));
    assert.deepEqual(await worker().imageKey(), key);
    assert.notDeepEqual(await worker("different.workspace-grid").imageKey(), key);
    key.fill(0);
    assert.notDeepEqual(await send.imageKey(), key);
    assert.deepEqual(await send(read), draft);
  }));

test("an unprotected vault has no image key before or after in-memory draft use", () =>
  fixture(async ({ send, dir, secure }) => {
    assert.equal(await send.imageKey(), undefined);
    assert.equal((await send(read)).persistent, false);
    assert.equal(await send.imageKey(), undefined);
    assert.equal(secure.size, 0);
    assert.deepEqual(await readdir(dir), []);
  }, false));

test("only authenticated ciphertext survives a new worker, covering names, metadata and body", () =>
  fixture(async ({ send, folder, secure, worker }) => {
    const { persistent, revision } = await send(read);
    assert.equal(persistent, true);
    const metadata = JSON.stringify({ base: "a private sample fingerprint" });
    const value = "# 검토 중인 문서\n아직 저장하지 않았습니다.\n";
    await send(write(revision, value, { metadata }));
    const names = await readdir(folder);
    assert.equal(names.length, 1);
    assert.match(names[0], /^file-[a-f0-9]{64}\.bin$/);
    const path = join(folder, names[0]);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    const bytes = await readFile(path);
    for (const raw of [metadata, location.identity, value, ...secure.values()])
      assert.equal(bytes.includes(raw), false);
    const reopened = worker();
    const draft = await reopened(read);
    assert.equal(body(draft), value);
    assert.equal(draft.metadata, metadata);
    assert.deepEqual((await reopened({ kind: "file", action: "list" })).identities, [
      location.identity,
    ]);
    assert.equal(body(await reopened({ ...read, kind: "chat" })), undefined);
    assert.equal(body(await worker("different.workspace-grid")(read)), undefined);
    await reopened(clear(draft.revision));
    assert.deepEqual(await readdir(folder), []);
    assert.equal(body(await worker()(read)), undefined);
  }));

test("concurrent views cannot overwrite or delete a newer draft and clear invalidates old views", () =>
  fixture(async ({ send }) => {
    const other = { panel: { ...context.panel, id: "other" } };
    const { revision } = await send(read);
    assert.equal((await send(read, other)).revision, revision);
    const [a, b] = await Promise.allSettled([
      send(write(revision, "first")),
      send(write(revision, "second"), other),
    ]);
    assert.equal(a.status, "fulfilled");
    assert.equal(b.reason.code, "conflict");
    await assert.rejects(send(clear(revision), other), { code: "conflict" });
    assert.equal(body(await send(read)), "first");
    await send(clear(a.value.revision));
    await assert.rejects(send(write(a.value.revision, "late")), { code: "conflict" });
    await assert.rejects(send(write(revision, "older")), { code: "conflict" });
    assert.equal(body(await send(read)), undefined);
  }));

test("strict ordered chunks bind bytes to the caller and expose only completed UTF-8 drafts", () =>
  fixture(async ({ send, worker }) => {
    const { revision } = await send(read);
    const bytes = Buffer.from("한".repeat(174762) + "!!");
    const nonce = randomUUID();
    for (let offset = 0; offset < bytes.length; offset += 30001) {
      const piece = bytes.subarray(offset, offset + 30001);
      const packet = write(revision, "", {
        nonce,
        size: bytes.length,
        offset,
        content: piece.toString("base64"),
      });
      if (offset === 30001) {
        await assert.rejects(send(packet, { panel: { ...context.panel, id: "other" } }), {
          code: "conflict",
        });
        await assert.rejects(send({ ...packet, identity: "other" }), { code: "conflict" });
        assert.equal(body(await send(read)), undefined);
      }
      assert.equal((await send(packet)).received, offset + piece.length);
    }
    const restored = await worker()(read);
    assert.equal(body(restored), bytes.toString());
    await send(write(restored.revision, ""));
    assert.equal(body(await send(read)), "");
  }));

test("locked keyring keeps drafts only in bounded worker memory", () =>
  fixture(async ({ dir, send, worker, secure }) => {
    const r = await send(read);
    assert.equal(r.persistent, false);
    await send(write(r.revision, "memory only"));
    assert.equal(body(await send(read)), "memory only");
    assert.equal(body(await worker()(read)), undefined);
    assert.equal(secure.size, 0);
    assert.deepEqual(await readdir(dir), []);
  }, false));

test("tampering with a draft cannot expose contents or invalidate unrelated backups", () =>
  fixture(async ({ folder, send }) => {
    const rev = (await send(read)).revision;
    await send(write(rev, "sensitive"));
    const [entry] = await readdir(folder);
    const path = join(folder, entry);
    const data = await readFile(path);
    data[17] ^= 1;
    await writeFile(path, data);
    await assert.rejects(send(read), { code: "unavailable", message: "unavailable" });
    await assert.rejects(send(write(rev, "stale")), { code: "conflict" });
    assert.deepEqual((await send({ action: "list", kind: "file" })).identities, []);
    assert.deepEqual(await readFile(path), data);
  }));

test("refuse unsafe paths and malformed requests without writing to a target", () =>
  fixture(async ({ dir, send }) => {
    const target = join(dir, "outside");
    await mkdir(target);
    await symlink(target, join(dir, "plugins-data"));
    const { persistent, revision } = await send(read);
    assert.equal(persistent, false);
    await send(write(revision, "private"));
    await assert.rejects(send(read, { panel: { ...context.panel, surface: "panel" } }), {
      code: "not_permitted",
    });
    await assert.rejects(send({ ...read, identity: "" }), { code: "invalid_params" });
    await assert.rejects(send({ ...read, kind: "other" }), { code: "invalid_params" });
    await assert.rejects(send(write(revision, "", { size: 524289 })), { code: "too_large" });
    await assert.rejects(send(write(revision, "1", { content: "/w==" })), {
      code: "invalid_params",
    });
    await assert.rejects(send(write(revision, "1", { content: "!" })), { code: "invalid_params" });
    await assert.rejects(send(read, { ...context, signal: AbortSignal.abort() }), {
      code: "cancelled",
    });
    assert.deepEqual(await readdir(target), []);
  }));

test("a one-byte edit can cross a Korean code point but cannot corrupt UTF-8 or replay", () =>
  fixture(async ({ send }) => {
    const { revision } = await send(write((await send(read)).revision, "한글"));
    const delta = {
      ...location,
      action: "splice",
      revision,
      start: 2,
      end: 3,
      content: Buffer.from("핝").subarray(2).toString("base64"),
    };
    await assert.rejects(send({ ...delta, content: "/w==" }), { code: "invalid_params" });
    await assert.rejects(send({ ...delta, start: -1 }), { code: "invalid_params" });
    assert.equal(body(await send(read)), "한글");
    await send(delta);
    assert.equal(body(await send(read)), "핝글");
    await assert.rejects(send(delta), { code: "conflict" });
  }));

test("a blocked file sync preserves local order while chat saves and lists continue", (t) =>
  fixture(async (f) => {
    const { send } = f;
    await withPausedWrite(t, f, async ({ revision, save, resume }) => {
      let sameDone = false;
      const same = send(read).then((r) => {
        sameDone = true;
        return r;
      });
      const chat = { ...read, kind: "chat" };
      const other = await send(chat);
      const stored = await send(write(other.revision, "second", { kind: "chat" }));
      assert.deepEqual((await send({ kind: "file", action: "list" })).identities, []);
      assert.deepEqual((await send({ kind: "chat", action: "list" })).identities, [
        location.identity,
      ]);
      assert.equal(body(await send(chat)), "second");
      await send({ ...clear(stored.revision), kind: "chat" });
      assert.equal(body(await send(chat)), undefined);
      assert.equal(sameDone, false);
      resume();
      assert.equal((await same).revision, (await save).revision);
      await assert.rejects(send(write(revision, "stale")), { code: "conflict" });
      assert.equal(body(await send(read)), "first");
    });
  }));

test("queued cancellation is immediate and cancelled writes do not replace a draft", (t) =>
  fixture(async (f) => {
    const { send, folder } = f;
    await withPausedWrite(t, f, async ({ revision, save, controller, resume }) => {
      const next = new AbortController();
      const wait = send(write(revision, "second"), { ...context, signal: next.signal });
      next.abort();
      await assert.rejects(wait, { code: "cancelled" });
      controller.abort();
      resume();
      await assert.rejects(save, { code: "cancelled" });
      assert.deepEqual(await readdir(folder), []);
      assert.equal((await send(read)).revision, revision);
    });
  }));

test("a failed sync retains the previous bytes and releases both the file and catalog", (t) =>
  fixture(async ({ send, dir, folder }) => {
    const { revision } = await send(write((await send(read)).revision, "old"));
    await onSync(t, dir, () => {
      throw Object.assign(Error("full"), { code: "ENOSPC" });
    });
    await assert.rejects(send(write(revision, "not stored")), { code: "unavailable" });
    assert.equal((await readdir(folder)).length, 1);
    const restored = await send(read);
    assert.equal(restored.revision, revision);
    assert.equal(body(restored), "old");
    await send(write(revision, "new"));
    assert.equal(body(await send(read)), "new");
  }));

test("full chunk staging still accepts a complete write without disturbing any partial save", () =>
  fixture(async ({ send }) => {
    const list = [];
    for (let i = 0; i < 16; i++) {
      const identity = "scope-" + i;
      const draft = await send({ ...read, identity });
      const first = write(draft.revision, "a", { identity, size: 2 });
      assert.deepEqual(await send(first), { received: 1 });
      list.push(first);
    }
    const { revision } = await send(read);
    await assert.rejects(send(write(revision, "a", { size: 2 })), { code: "rate_limited" });
    await assert.rejects(send(write(revision, "a", { nonce: list[0].nonce })), {
      code: "conflict",
    });
    await send(write(revision, "짧은 초안"));
    assert.equal(body(await send(read)), "짧은 초안");
    for (const first of list) {
      const last = { ...first, offset: 1, content: Buffer.from("b").toString("base64") };
      assert.equal((await send(last)).received, 2);
      assert.equal(body(await send({ ...read, identity: first.identity })), "ab");
    }
  }, false));

for (const persistent of [true, false]) {
  test(`concurrent file and chat creations share the last slot (persistent=${persistent})`, () =>
    fixture(async ({ send, folder }) => {
      const save = async (identity, kind = "file") => {
        const draft = await send({ ...read, identity, kind });
        return send(write(draft.revision, "value", { identity, kind }));
      };
      await Promise.all(Array.from({ length: 63 }, (_, i) => save("record-" + i)));
      const both = await Promise.allSettled([save("last"), save("last", "chat")]);
      assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(both.find((r) => r.status === "rejected").reason.code, "too_large");
      if (persistent) assert.equal((await readdir(folder)).length, 64);
      const file = { ...read, identity: "record-0" };
      const first = await send(file);
      const updated = await send(write(first.revision, "changed", { identity: file.identity }));
      await send({ ...clear(updated.revision), identity: file.identity });
      await save("released", "chat");
      const lists = await Promise.all(["chat", "file"].map((kind) => send({ kind, action: "list" })));
      assert.equal(lists.flatMap((list) => list.identities).length, 64);
    }, persistent));
}

test("eight blocked saves leave room for reads without reordering a queued save", (t) =>
  fixture(async ({ dir, send, secure, worker }) => {
    const writes = t.mock.method(secure, "set");
    const items = Array.from({ length: 9 }, (_, i) => ({ ...read, identity: "slot-" + i }));
    const [, ...empty] = await Promise.all([send.imageKey(), ...items.map((item) => send(item))]);
    assert.equal(writes.mock.callCount(), 1);
    assert(empty.every((v) => v.persistent));
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let count = 0;
    await onSync(t, dir, () => {
      if (++count === 8) started.resolve();
      return resume.promise;
    }, 8);
    let timedOut = false;
    const watchdog = setTimeout(() => {
      timedOut = true;
      resume.resolve();
    }, 5000);
    const save = (i) => send(write(empty[i].revision, String(i), { identity: items[i].identity }));
    const jobs = Array.from({ length: 8 }, (_, i) => save(i));
    try {
      await Promise.race([started.promise, Promise.all(jobs)]);
      const ninth = save(8);
      jobs.push(ninth);
      let observed;
      const readNinth = send(items[8]).then((v) => (observed = body(v)));
      jobs.push(readNinth);
      assert.equal(body(await send({ ...read, kind: "chat" })), undefined);
      assert.equal(observed, undefined);
      assert.equal(count, 8);
      assert(!timedOut, "unrelated read waited for the paused syncs");
      resume.resolve();
      await Promise.all(jobs);
      assert.equal(observed, "8");
      const reopened = worker();
      const restored = await Promise.all(items.map((item) => reopened(item)));
      assert.deepEqual(restored.map(body), items.map((_, i) => String(i)));
    } finally {
      clearTimeout(watchdog);
      resume.resolve();
      await Promise.allSettled(jobs);
    }
  }));

test("cancelled waits return capacity before the blocked writer finishes", (t) =>
  fixture(async (f) => {
    const { send } = f;
    await withPausedWrite(t, f, async ({ resume, save }) => {
      const cancel = new AbortController();
      const queued = send(read, { ...context, signal: cancel.signal });
      const others = Array.from({ length: 126 }, () => send(read));
      await assert.rejects(send(read), { code: "rate_limited" });
      cancel.abort();
      await assert.rejects(queued, { code: "cancelled" });
      assert.equal(body(await send({ ...read, identity: "available" })), undefined);
      resume();
      const { revision } = await save;
      const replies = await Promise.all(others);
      assert(replies.every((r) => r.revision === revision));
    });
  }));

test("clearing an empty draft invalidates a partially uploaded first write", () =>
  fixture(async ({ send }) => {
    const { revision } = await send(read);
    const first = write(revision, "x", { size: 2 });
    assert.deepEqual(await send(first), { received: 1 });
    const cleared = await send(clear(revision));
    assert.notEqual(cleared.revision, revision);
    await assert.rejects(send({ ...first, offset: 1 }), { code: "conflict" });
    assert.deepEqual(await send(read), cleared);
  }));
