import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  chmod,
  link,
  lstat,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  truncate,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackup } from "./backup.mjs";
import { createImageStore } from "./image-store.mjs";
import { imageService } from "./images.mjs";

const image = {
  type: "image/png",
  content:
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1XcAAAAASUVORK5CYII=",
};
const id = (n) => n.toString(16).padStart(64, "0");
const mib = 1024 * 1024;
const week = 7 * 24 * 60 * 60 * 1000;
const large = (size) => {
  const data = Buffer.alloc(size);
  data.write(image.content, "base64");
  return { type: image.type, content: data.toString("base64") };
};

async function fixture(t) {
  const profile = await realpath(await mkdtemp(join(tmpdir(), "grid-images-")));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const plugin = "test.workspace-grid";
  const folder = join(profile, "plugins-data", plugin, "grid-images-v1");
  const root = join(profile, "plugins", plugin, "a".repeat(64));
  const state = { key: randomBytes(32).toString("hex"), calls: [], now: Date.now(), enabled: true };
  const orca = {
    grantedCapabilities: ["secrets:own"],
    host: {
      async call(method) {
        state.calls.push(method);
        return { status: state.locked ? "unavailable" : "os-keyring" };
      },
    },
    secrets: {
      async get(name) {
        state.calls.push(name);
        return state.key;
      },
      async set() {
        state.calls.push("unexpected write");
      },
    },
  };
  function restart(options = {}) {
    const paths = { profile, root, ...options };
    return createImageStore(createBackup(orca, paths), {
      now: () => state.now,
      enabled: async () => state.enabled,
      ...paths,
    });
  }
  const files = async () => (await readdir(folder)).map((name) => join(folder, name));
  return { profile, root, state, restart, store: restart(), files, folder };
}

test("a previously viewed local image survives a runtime restart after its source disappears", async (t) => {
  const { restart } = await fixture(t);
  let calls = 0;
  async function read(runtimeId) {
    const target = { runtimeId, sessionId: "chat-session", worktreeId: "worktree" };
    const service = imageService(
      async () => {
        if (++calls > 1) throw Error("source gone");
        return { mimeType: image.type, content: image.content, isImage: true, isBinary: true };
      },
      async () => target,
      restart(),
    );
    const row = { itemId: "message", revision: 1 };
    const ref = service.bind(target, "chat", "epoch")({ path: "/tmp/viewed.png" }, row);
    service.grant("panel", { id: "chat", scope: "epoch", entries: [{ ...row, images: [ref] }] });
    return service.read({ key: ref.key, offset: 0 }, undefined, "panel");
  }
  const first = await read("before");
  const second = await read("after");
  assert.notEqual(first.key, second.key);
  assert.equal(second.content, image.content);
  assert.equal(calls, 1);
});

test("a new worker can recover only its own authenticated record with the same protected key", async (t) => {
  const { store, restart, state, folder, files, profile } = await fixture(t);
  await store.put(id(1), { ...image, digest: "private extra field", path: "/private/test.png" });
  assert.deepEqual(state.calls, ["secrets.protection", "grid.backup.key.v1"]);
  const [name] = await readdir(folder);
  assert.match(name, /^[a-f0-9]{64}\.bin$/);
  assert.ok(!name.includes(id(1)));
  const [file] = await files();
  assert.equal((await lstat(folder)).mode & 0o777, 0o700);
  assert.equal((await lstat(file)).mode & 0o777, 0o600);
  const bytes = await readFile(file);
  for (const value of [
    id(1),
    state.key,
    image.type,
    image.content,
    Buffer.from(image.content, "base64"),
    "private extra field",
    "/private/test.png",
  ])
    assert.equal(bytes.includes(value), false);
  assert.deepEqual(await restart().get(id(1)), image);
  assert.equal(await restart().get(id(2)), undefined);
  assert.equal(
    await restart({ root: join(profile, "plugins", "other.workspace-grid", id(1)) }).get(id(1)),
    undefined,
  );
  await store.put(id(1), image);
  assert.notDeepEqual(await readFile(file), bytes);
  state.key = randomBytes(32).toString("hex");
  assert.equal(await restart().get(id(1)), undefined);
  await store.remove(id(1));
  assert.deepEqual(await files(), []);
});

test("a missing, locked or malformed key never causes a write or a plaintext fallback", async (t) => {
  const { state, restart, folder } = await fixture(t);
  for (const [locked, key] of [
    [true, state.key],
    [false, null],
    [false, "bad-key"],
  ]) {
    state.locked = locked;
    state.key = key;
    const store = restart();
    await store.put(id(1), image);
    assert.equal(await store.get(id(1)), undefined);
    await assert.rejects(lstat(folder), { code: "ENOENT" });
  }
  assert.ok(!state.calls.includes("unexpected write"));
});

test("tampered, swapped and oversized records are misses and can be replaced", async (t) => {
  const { store, restart, files } = await fixture(t);
  await store.put(id(1), image);
  const [first] = await files();
  await store.put(id(2), image);
  const second = (await files()).find((file) => file !== first);
  const bytes = await readFile(first);
  await writeFile(second, bytes);
  bytes[12] ^= 1;
  await writeFile(first, bytes);
  assert.equal(await store.get(id(1)), undefined);
  assert.equal(await restart().get(id(2)), undefined);
  await store.put(id(1), image);
  await truncate(first, 64 * mib);
  assert.equal(await store.get(id(1)), undefined);
  assert.ok(!(await files()).includes(first));
  await store.put(id(1), image);
  assert.deepEqual(await restart().get(id(1)), image);
});

test("a replaced plugin folder cannot redirect a running worker to a different directory", async (t) => {
  const { profile, store, files } = await fixture(t);
  await store.put(id(1), image);
  const [file] = await files();
  const outside = join(profile, "outside");
  const parent = join(profile, "plugins-data");
  await rename(parent, outside);
  await symlink(outside, parent);
  assert.equal(await store.get(id(1)), undefined);
  await store.put(id(2), image);
  await store.clear();
  assert.deepEqual(await files(), [file]);
});

test("symlinks, hard links, and shared files and directories are never read, replaced or cleared", async (t) => {
  const { store, restart, folder, files, profile } = await fixture(t);
  await store.put(id(1), image);
  const [file] = await files();
  const outside = join(profile, "outside");
  await rename(file, outside);
  const original = await readFile(outside);
  for (const attach of [symlink, link]) {
    await attach(outside, file);
    assert.equal(await store.get(id(1)), undefined);
    await store.put(id(1), image);
    await store.remove(id(1));
    await restart().clear();
    assert.equal((await lstat(file)).isSymbolicLink(), attach === symlink);
    assert.deepEqual(await readFile(outside), original);
    await unlink(file);
  }
  await rename(outside, file);
  await chmod(file, 0o644);
  await store.put(id(1), image);
  assert.equal(await store.get(id(1)), undefined);
  await store.clear();
  assert.deepEqual(await readFile(file), original);
  await chmod(file, 0o600);
  await chmod(folder, 0o755);
  assert.equal(await store.get(id(1)), undefined);
  await store.clear();
  assert.deepEqual(await readFile(file), original);
  await chmod(folder, 0o700);
  await rename(folder, outside);
  await symlink(outside, folder);
  await store.put(id(2), image);
  assert.equal(await store.get(id(1)), undefined);
  await store.clear();
  assert.deepEqual(await readFile(file), original);
  assert.equal((await readdir(outside)).length, 1);
});

test("keyless cleanup only removes owned records and interrupted writes", async (t) => {
  const { store, state, folder, files, profile, restart } = await fixture(t);
  await store.prune();
  await store.clear();
  assert.deepEqual(await readdir(profile), []);
  await store.put(id(1), image);
  const [first] = await files();
  const other = join(folder, "keep");
  const drafts = join(folder, "..", "grid-backups-v1", "chat-" + id(1) + ".bin");
  await writeFile(other, "unrelated");
  await writeFile(drafts, "draft", { mode: 0o600 });
  await writeFile(first + "." + id(2), "partial", { mode: 0o600 });
  state.calls.length = 0;
  state.locked = true;
  state.enabled = false;
  await restart().prune();
  assert.deepEqual((await files()).sort(), [first, other].sort());
  await restart().clear();
  assert.deepEqual(await files(), [other]);
  assert.equal(await readFile(drafts, "utf8"), "draft");
  assert.deepEqual(state.calls, []);
});

test("opt-out denies reads and writes and clear wins against pending work", async (t) => {
  const { store, state, files, restart } = await fixture(t);
  await Promise.all([store.put(id(1), image), store.put(id(2), image), store.clear()]);
  assert.deepEqual(await files(), []);
  await store.put(id(1), image);
  state.enabled = false;
  assert.equal(await store.get(id(1)), undefined);
  await store.put(id(2), image);
  const unavailable = restart({
    enabled: async () => {
      throw Error("unavailable");
    },
  });
  await unavailable.put(id(3), image);
  assert.equal(await unavailable.get(id(1)), undefined);
  assert.equal((await files()).length, 1);
  await store.clear();
  assert.deepEqual(await files(), []);
});

test("a replacement store waits for in-flight writes before clearing the same profile", async (t) => {
  const { store, restart, files } = await fixture(t);
  await store.put(id(1), image);
  const unlocked = Promise.withResolvers();
  const first = restart({ enabled: () => unlocked.promise });
  const write = first.put(id(2), image);
  const cleanup = restart().clear();
  unlocked.resolve(true);
  await Promise.all([write, cleanup]);
  assert.deepEqual(await files(), []);
});

test("age is fixed at save time even across restarts, reads and touched timestamps", async (t) => {
  const { store, files, restart, state } = await fixture(t);
  await store.put(id(1), image);
  const [first] = await files();
  await store.put(id(2), image);
  state.now += week - 1;
  assert.deepEqual(await restart().get(id(1)), image);
  const date = new Date(++state.now);
  await utimes(first, date, date);
  await restart().prune();
  assert.deepEqual(await files(), [first]);
  assert.equal(await restart().get(id(1)), undefined);
  assert.deepEqual(await files(), []);
});

test("reject invalid keys, MIME, malformed base64 and oversized input before saving", async (t) => {
  const { store, files } = await fixture(t);
  await store.put(id(1), image);
  for (const bad of ["../file", "A".repeat(64), null, id(2).slice(1)]) {
    await store.put(bad, image);
    assert.equal(await store.get(bad), undefined);
  }
  await store.put(id(1), { ...image, type: "image/svg+xml" });
  await store.put(id(1), { ...image, content: "" });
  await store.put(id(1), { ...image, content: "AQ==" + "!" });
  await store.put(id(1), large(10 * mib + 1));
  assert.deepEqual(await store.get(id(1)), image);
  assert.equal((await files()).length, 1);
});

test("parallel writes evict the oldest images at 100 records and 32 MiB including encryption", async (t) => {
  const { store, files, restart, state } = await fixture(t);
  await store.put(id(0), image);
  state.now++;
  await Promise.all(Array.from({ length: 100 }, (_, i) => store.put(id(i + 1), image)));
  assert.equal((await files()).length, 100);
  assert.equal(await restart().get(id(0)), undefined);
  assert.deepEqual(await store.get(id(100)), image);
  await store.clear();
  const big = large(10 * mib);
  for (let i = 1; i <= 3; i++) {
    state.now++;
    await store.put(id(i), big);
  }
  assert.equal((await files()).length, 3);
  state.now++;
  await store.put(id(4), large(2 * mib));
  const sizes = await Promise.all((await files()).map(async (file) => (await lstat(file)).size));
  assert.ok(sizes.reduce((a, b) => a + b, 0) <= 32 * mib);
  assert.equal(await restart().get(id(1)), undefined);
  assert.deepEqual(await restart().get(id(2)), big);
});
