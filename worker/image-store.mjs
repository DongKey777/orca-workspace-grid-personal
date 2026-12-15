import { createHmac } from "node:crypto";
import { lstat, opendir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { directory, privateRecord, readRecord, replaceRecord, seal, unseal } from "./backup.mjs";

const maxImages = 100;
const maxTotal = 32 * 1024 * 1024;
const maxImage = 10 * 1024 * 1024;
const maxRecord = maxImage + 64;
const week = 7 * 24 * 60 * 60 * 1000;
const types = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);
const owned = /^[0-9a-f]{64}\.bin(\.[0-9a-f]{64})?$/;
const queues = new Map();

function decode(type, content) {
  if (
    !types.has(type) ||
    typeof content !== "string" ||
    content.length > 4 * Math.ceil(maxImage / 3)
  )
    return;
  const bytes = Buffer.from(content, "base64");
  if (bytes.length && bytes.length <= maxImage && bytes.toString("base64") === content)
    return bytes;
}

function expired(time, now) {
  return !Number.isSafeInteger(time) || time > now || now - time >= week;
}

async function inspect(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function discard(folder, entries, name) {
  const path = join(folder, name);
  const stat = await inspect(path);
  if (stat && privateRecord(stat)) await unlink(path);
  entries.delete(name);
}

async function trim(folder, entries, now, reserve = 0) {
  let size = reserve;
  for (const [name, entry] of entries) {
    if (expired(entry.time, now)) await discard(folder, entries, name);
    else size += entry.size;
  }
  const count = maxImages - (reserve ? 1 : 0);
  if (size <= maxTotal && entries.size <= count) return;
  for (const [name, entry] of [...entries].sort((a, b) => a[1].time - b[1].time)) {
    await discard(folder, entries, name);
    size -= entry.size;
    if (size <= maxTotal && entries.size <= count) break;
  }
}

async function scan(folder, now, clear) {
  const entries = new Map();
  for await (const file of await opendir(folder)) {
    const match = owned.exec(file.name);
    if (!match || !file.isFile()) continue;
    const path = join(folder, file.name);
    const stat = await inspect(path);
    if (!stat || !privateRecord(stat)) continue;
    const time = Math.round(stat.mtimeMs);
    if (clear || match[1] || expired(time, now) || stat.size > maxRecord) {
      await unlink(path);
    } else {
      entries.set(file.name, { time, size: stat.size });
      if (entries.size > maxImages) await trim(folder, entries, now);
    }
  }
  return entries;
}

export function createImageStore(
  backup,
  {
    profile = process.env.ORCA_USER_DATA_PATH,
    root = dirname(dirname(fileURLToPath(import.meta.url))),
    now = Date.now,
    enabled = () => true,
  } = {},
) {
  let entries, changed;
  async function access(action, id, image) {
    const cleanup = action === "prune" || action === "clear";
    const write = action === "put";
    const type = image?.type;
    let name, key, data;
    if (!cleanup) {
      if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || (await enabled()) !== true)
        return;
      if (write) {
        data = decode(type, image?.content);
        if (!data) return;
      }
      const secret = await backup.imageKey();
      if (!Buffer.isBuffer(secret) || secret.length !== 32) return;
      name = createHmac("sha256", secret).update("name\0").update(id).digest("hex") + ".bin";
      key = createHmac("sha256", secret).update("data\0").update(id).digest();
    }
    const folder = await directory(profile, root, "grid-images-v1", { create: write });
    const time = now();
    // Track only sizes and ages. A directory change or explicit cleanup refreshes the index.
    const stamp = (await lstat(folder, { bigint: true })).ctimeNs;
    if (cleanup || !entries || changed !== stamp) {
      entries = await scan(folder, time, action === "clear");
      changed = stamp;
    }
    if (write) {
      const path = join(folder, name);
      const current = await inspect(path);
      if (current && !privateRecord(current)) return;
      const record = seal(key, name, type, time, data);
      let reserve = record.length;
      if (current?.size > maxRecord) await discard(folder, entries, name);
      else reserve += current?.size ?? 0;
      entries.delete(name);
      await trim(folder, entries, time, reserve);
      await replaceRecord(path, record, time);
      entries.set(name, { time, size: record.length });
      changed = (await lstat(folder, { bigint: true })).ctimeNs;
      return;
    }
    await trim(folder, entries, time);
    if (cleanup) return;
    if (action === "remove") return discard(folder, entries, name);
    if (!entries.has(name)) return;
    const path = join(folder, name);
    const current = await inspect(path);
    if (!current || !privateRecord(current)) return;
    if (current.size > maxRecord || expired(Math.round(current.mtimeMs), time))
      return discard(folder, entries, name);
    const bytes = await readRecord(path, maxRecord);
    if (!bytes) return;
    try {
      const { identity: type, metadata: saved, content } = unseal(key, name, bytes);
      if (types.has(type) && !expired(saved, time) && content.length && content.length <= maxImage)
        return { type, content: content.toString("base64") };
    } catch {}
    await discard(folder, entries, name);
  }

  function enqueue(...args) {
    const tail = queues.get(profile) ?? Promise.resolve();
    const result = tail
      .then(() => access(...args))
      .catch(() => {
        entries = undefined;
      });
    const next = result.then(() => {
      if (queues.get(profile) === next) queues.delete(profile);
    });
    queues.set(profile, next);
    return result;
  }

  return {
    get: (id) => enqueue("get", id),
    put: (id, image) => enqueue("put", id, image),
    remove: (id) => enqueue("remove", id),
    clear: () => enqueue("clear"),
    prune: () => enqueue("prune"),
  };
}
