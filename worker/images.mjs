import { createHash, createHmac, randomBytes } from "node:crypto";
import { basename, isAbsolute } from "node:path";
import { readRasterImageDimensions } from "./raster.mjs";
import { matchesRasterType, rasterMimeType } from "./raster-type.mjs";

const PART = 512 * 1024;
const MAX_REFS = 2048;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_DATA = Math.ceil(MAX_BYTES / 3) * 4;
const types = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);
const mime = (value) =>
  typeof value === "string" ? value.toLowerCase().replace(/^image\/jpg$/, "image/jpeg") : undefined;
function fail(code = "unavailable", message = code) {
  throw Object.assign(new Error(message), { code });
}

// Keep actionable status codes without forwarding native paths or OS messages.
function hostError(error) {
  const code = error?.code;
  if (
    [
      "not_permitted",
      "unavailable",
      "too_large",
      "timeout",
      "rate_limited",
      "conflict",
      "cancelled",
    ].includes(code)
  )
    fail(code);
  fail("action_failed", "image_unavailable");
}

// Only host-typed image references participate. Never treat prose, shell
// commands or arbitrary Markdown links as requests for files.
export function toolImages(body) {
  if (body.state !== "completed") return [];
  const sources = new Set();
  for (const value of Array.isArray(body.outputImagePaths) ? body.outputImagePaths : [])
    if (typeof value === "string" && isAbsolute(value)) sources.add(value);
  if (!body.mcpIdentity && /^(read|read_file|view_file|view_image)$/i.test(body.name)) {
    const args = body.input;
    const path = args?.file_path ?? args?.filePath ?? args?.path ?? args?.absolute_path;
    if (
      typeof path === "string" &&
      isAbsolute(path) &&
      /\.(png|jpe?g|gif|webp|bmp)$/i.test(path) &&
      !args.command &&
      !args.cmd
    )
      sources.add(path);
  }
  return Array.from(sources, (path) => ({ path }));
}

function raster(content, declared, { fromHost = false } = {}) {
  if (
    !types.has(declared) ||
    typeof content !== "string" ||
    !content ||
    content.length > MAX_DATA ||
    content.length % 4 !== 0
  )
    fail();
  const data = Buffer.from(content, "base64");
  // Orca can label a JPEG as image/png when the file has a .png extension.
  const type = rasterMimeType(data);
  if (
    !matchesRasterType(type, declared, fromHost) ||
    data.length > MAX_BYTES ||
    data.toString("base64") !== content
  )
    fail();
  const dimensions = readRasterImageDimensions(data);
  if (
    !dimensions ||
    dimensions.width > 32768 ||
    dimensions.height > 32768 ||
    dimensions.width * dimensions.height > 32 * 1024 * 1024
  )
    fail("too_large");
  return { type, content, digest: createHash("sha256").update(data).digest("hex") };
}

function localPath(path) {
  return path && isAbsolute(path) && !path.includes("\0") && !path.startsWith("//");
}

// Unlike a panel key, this identifies a single persisted history revision across restarts.
function historyId(target, id, epoch, item, path) {
  const host = target.hostId ?? "local";
  const identity = [host, target.sessionId, target.worktreeId, id, epoch, item?.itemId];
  if (
    host !== "local" ||
    !localPath(path) ||
    identity.some((value) => typeof value !== "string" || !value) ||
    !Number.isSafeInteger(item?.revision) ||
    item.revision < 1
  )
    return;
  return createHash("sha256")
    .update(JSON.stringify(["chat-image-v1", ...identity, item.revision, path]))
    .digest("hex");
}

async function readPreview(call, source, fresh) {
  const { target, path, url } = source;
  if (url && !(fresh && localPath(path))) {
    const m = /^data:(image\/(?:png|jpeg|jpg|gif|webp|bmp));base64,/i.exec(url);
    if (m) {
      try {
        return raster(url.slice(m[0].length).replace(/\s/g, ""), mime(m[1]));
      } catch (error) {
        if (!path) throw error;
      }
    } else if (!path) fail("not_permitted");
  }
  if (!localPath(path) || !target.worktreeId) fail("not_permitted");
  const attachment = path.split("/").includes("agent-session-attachments");
  let preview;
  try {
    preview = attachment
      ? await call(target.runtimeId, "agentSessionAttachment.read", { path })
      : await call(target.runtimeId, "files.readChatImage", {
          worktree: "id:" + target.worktreeId,
          path,
        });
  } catch (error) {
    hostError(error);
  }
  if (preview?.isImage !== true || preview.isBinary !== true) fail("not_permitted");
  return raster(preview.content, mime(preview.mimeType), { fromHost: true });
}

// Keep this budget independent of the number of open panes and active transfers.
function recentImages() {
  const recent = new Map();
  let bytes = 0;
  function remove(key) {
    const prior = recent.get(key);
    if (!prior) return;
    bytes -= prior.content.length;
    recent.delete(key);
  }
  function put(key, image) {
    remove(key);
    recent.set(key, image);
    bytes += image.content.length;
    while (recent.size > 100 || bytes > 32 * 1024 * 1024) remove(recent.keys().next().value);
  }
  function get(key) {
    const image = recent.get(key);
    if (image) put(key, image);
    return image;
  }
  return { get, put, remove };
}

// Match the editor's prepend and overlap logic. When the tail advances, an
// expanded transcript still displays the prefix that just left the tail.
function grantWindow(previous, page, earlier, refs, retained) {
  let rows = page.entries.map((row) => ({
    id: row.itemId,
    keys: row.images?.map((image) => image.key),
  }));
  let expanded = earlier;
  if (earlier) {
    const ids = new Set(previous?.rows.map((row) => row.id));
    rows = [...rows.filter((row) => row.id && !ids.has(row.id)), ...(previous?.rows ?? [])];
  } else if (retained) {
    if (previous && retained.size) {
      rows = [...previous.rows.filter((row) => retained.has(row.id)), ...rows];
      expanded = true;
    }
  } else if (previous?.expanded && rows[0]?.id) {
    const overlap = previous.rows.findIndex((row) => row.id === rows[0].id);
    if (overlap >= 0) {
      rows = [...previous.rows.slice(0, overlap), ...rows];
      expanded = true;
    }
  }
  const queue = earlier
    ? (previous?.queue ?? [])
    : (page.queue?.cards ?? []).flatMap((card) => card.imageRefs?.map((ref) => ref.key) ?? []);
  // Keep the recent overlap anchors and older rows with a live image reference.
  // Plain history must not evict the page the user just scrolled to.
  if (rows.length > MAX_REFS * 2) {
    const tail = rows.length - MAX_REFS;
    rows = rows.filter((row, index) => index >= tail || row.keys?.some((key) => refs.has(key)));
  }
  const keys = new Set(queue);
  for (const row of rows) for (const key of row.keys ?? []) keys.add(key);
  return { rows, keys, queue, expanded, scope: page.scope };
}

export function imageService(call, targetFor, store) {
  const secret = randomBytes(32);
  const refs = new Map();
  const grants = new Map();
  const flights = new Map();
  const transfers = new Map();
  let recent = recentImages();
  let refBytes = 0;
  function bind(target, id, epoch, transient = false) {
    return (block, item) => {
      const path =
        typeof block.path === "string" && block.path.length <= 8192 ? block.path : undefined;
      const url =
        typeof block.url === "string" &&
        /^data:image\//i.test(block.url) &&
        block.url.length <= MAX_DATA
          ? block.url
          : undefined;
      const key = createHmac("sha256", secret)
        .update(
          JSON.stringify([
            target.runtimeId,
            id,
            target.sessionId,
            target.worktreeId,
            epoch,
            item?.itemId,
            item?.revision,
            path,
            url,
          ]),
        )
        .digest("hex");
      const size = (path?.length ?? 0) + (url?.length ?? 0);
      const existing = refs.get(key);
      if (existing) {
        refs.delete(key);
        refBytes -= existing.size;
      }
      const fileName =
        path && !url && isAbsolute(path) && /\.(png|jpe?g|gif|webp|bmp)$/i.test(path)
          ? basename(path)
          : undefined;
      refs.set(key, {
        target,
        id,
        path,
        url,
        epoch,
        fileName,
        size,
        cacheable: !!(path && item?.itemId),
        cacheId: store && !transient && !url ? historyId(target, id, epoch, item, path) : undefined,
      });
      refBytes += size;
      while (refs.size > MAX_REFS || refBytes > 16 * 1024 * 1024) {
        const oldest = refs.keys().next().value;
        refBytes -= refs.get(oldest).size;
        refs.delete(oldest);
        recent.remove(oldest);
        clearTimeout(transfers.get(oldest)?.timer);
        transfers.delete(oldest);
      }
      const alt =
        typeof block.alt === "string" && block.alt.trim()
          ? block.alt
          : path
            ? basename(path)
            : "이미지";
      return { key, alt: alt.slice(0, 180), ...(fileName ? { fileName } : {}) };
    };
  }

  // Each editor may load only references returned by its own latest history pages.
  function grant(caller, page, earlier = false, retained) {
    if (!caller) return;
    const slot = JSON.stringify([caller, page.id]);
    const previous = grants.get(slot);
    if (earlier && previous && previous.scope !== page.scope) return;
    const same = previous?.scope === page.scope ? previous : undefined;
    const next = grantWindow(same, page, earlier, refs, retained);
    grants.delete(slot);
    if (next.keys.size || next.expanded || page.older || next.rows.length) grants.set(slot, next);
    while (grants.size > 64) grants.delete(grants.keys().next().value);
  }
  async function restore(cacheId) {
    let saved;
    try {
      saved = await store.get(cacheId);
      if (!saved) return;
      const image = raster(saved.content, saved.type);
      if (saved.digest === undefined || saved.digest === image.digest) return image;
    } catch {
      if (!saved) return;
    }
    try {
      await store.remove(cacheId);
    } catch {
      // The host can still supply a valid replacement.
    }
  }

  function granted(slot, key, scope) {
    const page = grants.get(slot);
    return page?.keys.has(key) && page.scope === scope;
  }

  async function verifyTarget(key, source, signal) {
    let current;
    try {
      current = await targetFor(source.id, signal);
    } catch (error) {
      if (signal?.aborted) fail("cancelled");
      hostError(error);
    }
    if (
      !refs.has(key) ||
      !current ||
      current.runtimeId !== source.target.runtimeId ||
      current.sessionId !== source.target.sessionId ||
      current.worktreeId !== source.target.worktreeId ||
      current.generation !== source.target.generation ||
      current.hostId !== source.target.hostId
    )
      fail("conflict", "image_reference_expired");
  }

  // A tile may disappear while the host is returning a temporary file. Finish
  // this authorized read once and check each caller separately before delivery.
  function fetchImage(key, source, fresh, slot, scope) {
    const prior = flights.get(key);
    if (prior?.cache === recent && (!fresh || prior.fresh)) {
      prior.slots.set(slot, scope);
      return prior.promise;
    }
    if (!prior && flights.size >= 6) fail("rate_limited");
    const task = { fresh, cache: recent, slots: new Map([[slot, scope]]) };
    flights.set(key, task);
    async function verify() {
      await verifyTarget(key, source);
      if (task.cache !== recent) fail("cancelled");
      for (const [slot, scope] of task.slots) if (granted(slot, key, scope)) return;
      fail("cancelled", "image_reference_expired");
    }
    async function run() {
      // Order a manual replacement after an older lookup of this same key.
      if (prior) {
        await prior.promise.catch(() => {});
        await verify();
      }
      const { cacheId } = source;
      let image;
      if (cacheId && !fresh) {
        image = await restore(cacheId);
        await verify();
      }
      if (!image) {
        image = await readPreview(call, source, fresh);
        await verify();
        if (cacheId) {
          try {
            await store.put(cacheId, { type: image.type, content: image.content });
          } catch {
            // A full or unavailable store must not break the active preview.
          }
          await verify();
        }
      }
      if (source.cacheable) task.cache.put(key, image);
      return image;
    }
    task.promise = run().finally(() => {
      if (flights.get(key) === task) flights.delete(key);
    });
    return task.promise;
  }

  async function read(input, signal, caller) {
    const { key, offset, digest, fresh = false } = input;
    if (
      typeof key !== "string" ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset % PART !== 0 ||
      offset >= MAX_DATA ||
      (offset && typeof digest !== "string") ||
      typeof fresh !== "boolean" ||
      (fresh && offset !== 0)
    )
      fail("invalid_params");
    const source = refs.get(key);
    if (!caller || !call) fail("not_permitted");
    if (!source) fail("not_permitted", "image_reference_expired");
    const slot = JSON.stringify([caller, source.id]);
    const grant = grants.get(slot);
    if (!grant?.keys.has(key)) fail("not_permitted", "image_reference_expired");
    const cache = recent;
    function verify() {
      if (signal?.aborted || cache !== recent) fail("cancelled");
      if (!granted(slot, key, grant.scope)) fail("cancelled", "image_reference_expired");
      if (!refs.has(key)) fail("conflict", "image_reference_expired");
    }
    if (signal?.aborted) fail("cancelled");
    await verifyTarget(key, source, signal);
    verify();
    let image;
    if (offset) {
      image = transfers.get(key)?.image ?? recent.get(key);
      if (!image || image.digest !== digest || offset >= image.content.length) fail("conflict");
    } else {
      if (!fresh && !flights.has(key)) image = recent.get(key);
      if (!image) {
        try {
          image = await fetchImage(key, source, fresh, slot, grant.scope);
        } finally {
          verify();
        }
      }
    }
    // Pin all six admitted multi-part reads until completion, even if the
    // recent-image budget is exhausted by other panels.
    clearTimeout(transfers.get(key)?.timer);
    transfers.delete(key);
    if (offset + PART < image.content.length) {
      if (transfers.size >= 6) {
        const oldest = transfers.keys().next().value;
        clearTimeout(transfers.get(oldest).timer);
        transfers.delete(oldest);
      }
      const timer = setTimeout(() => transfers.delete(key), 60000);
      timer.unref?.();
      transfers.set(key, { image, timer });
    }
    return {
      key,
      offset,
      digest: image.digest,
      type: image.type,
      total: image.content.length,
      content: image.content.slice(offset, offset + PART),
    };
  }
  function file(key, caller) {
    const ref = refs.get(key);
    if (!ref?.fileName || !caller || !ref.epoch) fail("not_permitted");
    const slot = JSON.stringify([caller, ref.id]);
    function check() {
      if (!grants.get(slot)?.keys.has(key) || !refs.has(key)) fail("not_permitted");
    }
    check();
    return { ...ref.target, path: ref.path, id: ref.id, epoch: ref.epoch, check };
  }
  function clear() {
    // Existing pins can serve only digest-bound continuations until timeout.
    recent = recentImages();
  }
  return { bind, grant, read, file, clear };
}
