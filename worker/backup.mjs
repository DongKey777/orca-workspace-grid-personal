import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownKey } from "./navigation.mjs";

const secret = "grid.backup.key.v1";
const maxBytes = 512 * 1024;
const chunkBytes = 30 * 1024;
const maxRecord = maxBytes + 2 * 8192 + 64;
const maxRecords = 64;
const names = /^(?:file|chat)-[0-9a-f]{64}\.bin$/;
const revision = /^[0-9a-f]{64}$/;
const nonce = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const id = () => randomBytes(32).toString("hex");

function fail(code = "unavailable") {
  throw Object.assign(new Error(code), { code });
}

function check(value) {
  if (!value) fail("invalid_params");
}

function validLabel(s) {
  return typeof s === "string" && Buffer.byteLength(JSON.stringify(s)) <= 8192;
}

function decodePart(content) {
  check(typeof content === "string" && content.length <= (chunkBytes * 4) / 3);
  const data = Buffer.from(content, "base64");
  check(data.toString("base64") === content);
  return data;
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

// The identity, metadata and user text all stay inside the authenticated envelope.
export function seal(key, name, identity, metadata, bytes) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(name));
  const head = cipher.update(JSON.stringify([identity, metadata ?? null]) + "\n");
  const payload = cipher.update(bytes);
  const end = cipher.final();
  return Buffer.concat([iv, cipher.getAuthTag(), head, payload, end]);
}

export function unseal(key, name, record) {
  const cipher = createDecipheriv("aes-256-gcm", key, record.subarray(0, 12));
  cipher.setAAD(Buffer.from(name));
  cipher.setAuthTag(record.subarray(12, 28));
  const raw = Buffer.concat([cipher.update(record.subarray(28)), cipher.final()]);
  const end = raw.indexOf(10);
  if (end < 0) fail();
  const [identity, metadata] = JSON.parse(raw.subarray(0, end).toString());
  return { identity, metadata, content: raw.subarray(end + 1) };
}

async function checkedDirectory(root) {
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o022) fail();
}

export async function directory(profile, root, leaf = "grid-backups-v1", { create = true } = {}) {
  if (!profile || !isAbsolute(profile) || !isAbsolute(root)) fail();
  await checkedDirectory(profile);
  let folder = await realpath(profile);
  for (const segment of ["plugins-data", ownKey(root, profile), leaf]) {
    folder = join(folder, segment);
    if (create) {
      try {
        await mkdir(folder, { mode: 0o700 });
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
    }
    await checkedDirectory(folder);
  }
  if ((await lstat(folder)).mode & 0o077) fail();
  return folder;
}

export function privateRecord(stat) {
  return stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() && !(stat.mode & 0o077);
}

export async function readRecord(file, limit = maxRecord) {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!privateRecord(stat) || stat.size > limit) fail();
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) fail();
    return bytes.subarray(0, offset);
  } catch (e) {
    if (e.code === "ENOENT" && !handle) return;
    throw e;
  } finally {
    await handle?.close();
  }
}

export async function replaceRecord(path, bytes, timestamp, commit = rename) {
  const tmp = path + "." + id();
  const handle = await open(tmp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      if (timestamp !== undefined) {
        const date = new Date(timestamp);
        await handle.utimes(date, date);
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    await commit(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

async function storage(orca, profile, root, create) {
  try {
    if (
      orca.grantedCapabilities?.includes("secrets:own") &&
      (await orca.host.call("secrets.protection")).status === "os-keyring"
    ) {
      let value = await orca.secrets.get(secret);
      if (value === null && !create) return;
      const folder = await directory(profile, root);
      if (value === null) {
        // Never silently rekey an existing vault if the key store is unavailable.
        if ((await readdir(folder)).some((name) => names.test(name))) fail();
        value = id();
        await orca.secrets.set(secret, value);
        if ((await orca.secrets.get(secret)) !== value) fail();
      }
      if (typeof value !== "string" || !revision.test(value)) fail();
      return { folder, key: Buffer.from(value, "hex") };
    }
  } catch {}
  // A locked keychain or untrusted folder must never cause a plaintext disk fallback.
  if (create) return { key: randomBytes(32), memory: new Map() };
}

// Keep each identity in arrival order across panels. A stalled save must not
// occupy a read slot, even when all eight panes are saving at once.
function backupQueue() {
  const waiting = new Set();
  const active = new Set();
  let writers = 0;
  function drain() {
    if (!waiting.size) return;
    const taken = new Set(active);
    for (const job of waiting) {
      if (taken.has(job.key)) continue;
      // Reserve order even if this job must wait for its class of slot.
      taken.add(job.key);
      if ((job.write ? writers : active.size - writers) >= 8) continue;
      waiting.delete(job);
      job.signal?.removeEventListener("abort", job.cancel);
      active.add(job.key);
      if (job.write) writers++;
      job.run()
        .finally(() => {
          active.delete(job.key);
          if (job.write) writers--;
          drain();
        })
        .then(job.resolve, job.reject);
    }
  }
  return (key, write, signal, run) => {
    // The frame caps each packet at 64 KiB. Bound the backlog across views
    // while allowing a read and a save for every possible record.
    if (waiting.size + active.size >= 2 * maxRecords) fail("rate_limited");
    return new Promise((resolve, reject) => {
      const cancel = () => {
        if (!waiting.delete(job)) return;
        reject(Object.assign(Error("cancelled"), { code: "cancelled" }));
        drain();
      };
      const job = { key, write, signal, run, resolve, reject, cancel };
      signal?.addEventListener("abort", cancel, { once: true });
      waiting.add(job);
      drain();
    });
  };
}

export function createBackup(
  orca,
  {
    profile = process.env.ORCA_USER_DATA_PATH,
    root = dirname(dirname(fileURLToPath(import.meta.url))),
  } = {},
) {
  let vault;
  const enqueue = backupQueue();
  // Only the committed directory is shared. Keep the count and rename in
  // one turn with lists and deletes. Never hold this lock across a file sync.
  let directoryTail = Promise.resolve();
  function catalog(run) {
    const result = directoryTail.then(run);
    directoryTail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  const incomplete = new Map();
  const missing = new Map();
  async function openVault(create) {
    const pending = (vault ??= storage(orca, profile, root, create));
    const result = await pending;
    if (result || !create) return result;
    // An earlier image lookup may have found no key. Only a draft can initialize it.
    if (vault === pending) vault = storage(orca, profile, root, true);
    return vault;
  }

  async function imageKey() {
    const store = await openVault(false);
    if (!store?.folder) return;
    return createHmac("sha256", store.key).update("grid.images.v1\0").update(store.folder).digest();
  }

  function emptyRevision(name) {
    if (!missing.has(name)) {
      if (missing.size >= 512) missing.delete(missing.keys().next().value);
      missing.set(name, id());
    }
    return missing.get(name);
  }

  // Frame requests are capped at 64 KiB, while a response can carry a whole file.
  function assemble(input, caller) {
    const { kind, identity, metadata, revision: base, nonce: token, size, offset, content } = input;
    check(
      typeof token === "string" &&
        nonce.test(token) &&
        Number.isSafeInteger(size) &&
        size >= 0 &&
        Number.isSafeInteger(offset) &&
        offset >= 0,
    );
    if (size > maxBytes) fail("too_large");
    const part = decodePart(content);
    check((part.length || !size) && offset + part.length <= size);
    const key = JSON.stringify([caller, token]);
    const signature = JSON.stringify([kind, identity, metadata, base, size]);
    let record = incomplete.get(key);
    if (!record) {
      if (offset !== 0) fail("conflict");
      if (part.length === size) {
        check(isUtf8(part));
        return part;
      }
      if (incomplete.size >= 16) fail("rate_limited");
      record = { signature, received: 0, data: Buffer.alloc(size) };
    }
    if (record.signature !== signature || record.received !== offset) fail("conflict");
    part.copy(record.data, offset);
    record.received += part.length;
    clearTimeout(record.timer);
    if (record.received === size) {
      incomplete.delete(key);
      check(isUtf8(record.data));
      return record.data;
    }
    record.timer = setTimeout(() => incomplete.delete(key), 60_000);
    record.timer.unref?.();
    incomplete.set(key, record);
    return record.received;
  }

  async function execute(input, caller, signal) {
    if (signal?.aborted) fail("cancelled");
    const { kind, identity, metadata, action } = input;
    let data = action === "write" ? assemble(input, caller) : undefined;
    if (typeof data === "number") return { received: data };
    const { key, folder, memory } = await openVault(true);
    const persistent = !!folder;
    if (persistent) {
      await checkedDirectory(folder);
      if ((await realpath(folder)) !== folder) fail();
    }
    if (signal?.aborted) fail("cancelled");
    const listNames = async () =>
      memory ? [...memory.keys()] : (await readdir(folder)).filter((name) => names.test(name));
    const load = async (name) => (memory ? memory.get(name) : readRecord(join(folder, name)));
    const keyOf = (label) =>
      kind +
      "-" +
      createHmac("sha256", key)
        .update(JSON.stringify([kind, label]))
        .digest("hex") +
      ".bin";
    if (action === "list") {
      return catalog(async () => {
        const identities = [];
        for (const name of (await listNames())
          .filter((name) => name.startsWith(kind + "-"))
          .slice(0, maxRecords)) {
          if (signal?.aborted) fail("cancelled");
          try {
            const record = await load(name);
            if (!record) continue;
            const id = unseal(key, name, record).identity;
            if (keyOf(id) === name) identities.push(id);
          } catch {}
        }
        if (signal?.aborted) fail("cancelled");
        return { identities, persistent };
      });
    }
    const name = keyOf(identity);
    const old = await load(name);
    if (signal?.aborted) fail("cancelled");
    const current = old ? digest(old) : emptyRevision(name);
    if (action === "read") {
      if (!old) return { persistent, revision: current };
      const record = unseal(key, name, old);
      if (record.identity !== identity) fail();
      return {
        persistent,
        revision: current,
        content: record.content.toString("base64"),
        ...(record.metadata !== null ? { metadata: record.metadata } : {}),
      };
    }
    if (current !== input.revision) fail("conflict");
    if (action === "clear") {
      return catalog(async () => {
        if (signal?.aborted) fail("cancelled");
        if (old) {
          if (memory) memory.delete(name);
          else await unlink(join(folder, name));
        }
        missing.delete(name);
        return { persistent, revision: emptyRevision(name) };
      });
    }
    if (action === "splice") {
      if (!old) fail("conflict");
      const { start, end } = input;
      const previous = unseal(key, name, old).content;
      check(
        Number.isSafeInteger(start) &&
          Number.isSafeInteger(end) &&
          start >= 0 &&
          start <= end &&
          end <= previous.length,
      );
      const part = decodePart(input.content);
      if (previous.length - (end - start) + part.length > maxBytes) fail("too_large");
      data = Buffer.concat([previous.subarray(0, start), part, previous.subarray(end)]);
      check(isUtf8(data));
    }
    const record = seal(key, name, identity, metadata, data);
    const commit = (tmp, path) =>
      catalog(async () => {
        if (!old && (await listNames()).length >= maxRecords) fail("too_large");
        if (signal?.aborted) fail("cancelled");
        if (memory) memory.set(name, record);
        else await rename(tmp, path);
      });
    if (memory) await commit();
    else await replaceRecord(join(folder, name), record, undefined, commit);
    missing.delete(name);
    return { persistent, revision: digest(record), received: data.length };
  }

  async function handle(input, { panel, signal }) {
    if (panel?.surface !== "editor" || panel.contributionId !== "workspace-grid" || !panel.id)
      fail("not_permitted");
    check(input && typeof input === "object" && !Array.isArray(input));
    if (signal?.aborted) fail("cancelled");
    const request = { ...input };
    const { kind, identity, metadata, action } = request;
    check(
      ["file", "chat"].includes(kind) &&
        ["read", "write", "splice", "clear", "list"].includes(action),
    );
    if (action !== "list") check(validLabel(identity) && identity.length > 0);
    const write = action !== "read" && action !== "list";
    if (write) check(typeof request.revision === "string" && revision.test(request.revision));
    check(metadata === undefined || validLabel(metadata));
    const key = action === "list" ? kind : kind + ":" + identity;
    const caller = panel.id;
    try {
      return await enqueue(key, write, signal, () => execute(request, caller, signal));
    } catch (error) {
      if (
        ["invalid_params", "too_large", "conflict", "cancelled", "rate_limited"].includes(
          error?.code,
        )
      )
        fail(error.code);
      fail();
    }
  }
  return {
    register() {
      orca.panels.handle("grid.backup", handle);
    },
    handle,
    imageKey,
  };
}
