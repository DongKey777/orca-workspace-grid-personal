import { createHash, createHmac, randomBytes } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { constants } from "node:fs";
import { access, lstat, open, realpath } from "node:fs/promises";
import { basename } from "node:path";
import { nativeChatAttachmentPreviewKind } from "./file-policy.mjs";
import { readRasterImageDimensions } from "./raster.mjs";
import { rasterMimeType } from "./raster-type.mjs";

export const maxBytes = 512 * 1024;
const revisionKey = randomBytes(32);
const privateParts = new Set([
  ".git",
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".config",
  ".agent-browser",
  ".agents",
  ".mcp.json",
  ".envrc",
  ".npmrc",
  ".netrc",
  ".pypirc",
  ".gitconfig",
  ".git-credentials",
  "auth.json",
  "orca-runtime.json",
  "agent-session-attachments",
]);

// A folder workspace can be the user's entire home. Keep personal stores out of the frame.
export function sensitive(path) {
  const name = path.normalize("NFKC").toLowerCase();
  if (
    /\/library\/(application support|keychains|containers|group containers|cookies|safari)\//.test(
      name,
    )
  )
    return true;
  return name
    .split("/")
    .some(
      (part) =>
        privateParts.has(part) ||
        /^\.(?:codex|claude|orca)(?:[._-]|$)/.test(part) ||
        /^(?:\.env|\.?secrets?|\.?credentials?|id_(?:rsa|dsa|ecdsa|ed25519))(?:[._-]|$)/.test(
          part,
        ) ||
        /(?:_history|\.(?:key|pem|pfx|p12|jks|keystore|keychain-db|kdbx|sqlite|db))$/.test(part),
    );
}

export async function privatePaths(paths, attachment = false) {
  if (attachment) return paths.some((path) => sensitive(basename(path)));
  if (paths.some(sensitive)) return true;
  const profile = process.env.ORCA_USER_DATA_PATH;
  if (!profile) return false;
  const owner = await realpath(profile);
  return paths.some((path) => path === owner || path.startsWith(owner + "/"));
}

export const containsPrivateKey = (text) => /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(text);

export function contents(data) {
  const text = isUtf8(data) ? data.toString("utf8") : null;
  if (text !== null && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) {
    if (containsPrivateKey(text)) return { kind: "unsupported", reason: "private" };
    if (!text.startsWith("%PDF-")) return { kind: "text", text: text.replace(/^\uFEFF/, "") };
  }
  const dimensions = readRasterImageDimensions(data);
  if (dimensions) {
    const { width, height } = dimensions;
    if (width > 32768 || height > 32768 || width * height > 32 * 1024 * 1024)
      return { kind: "unsupported", reason: "large" };
    const mime = rasterMimeType(data);
    if (mime) return { kind: "image", mime, content: data.toString("base64") };
  }
  return { kind: "unsupported", reason: "binary" };
}

export function sameFile(a, b) {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.nlink === b.nlink &&
    a.ctimeNs === b.ctimeNs
  );
}

async function withVerifiedFile(path, before, signal, read) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    async function verify() {
      signal?.throwIfAborted();
      if (
        !sameFile(before, await handle.stat({ bigint: true })) ||
        (await realpath(path)) !== path ||
        !sameFile(before, await lstat(path, { bigint: true }))
      )
        throw Error("file_changed");
    }
    await verify();
    const data = await read(handle);
    await verify();
    return data;
  } finally {
    await handle.close();
  }
}

export function readVerifiedBytes(path, before, signal, limit, offset = 0) {
  return withVerifiedFile(path, before, signal, async (handle) => {
    const data = Buffer.alloc(Math.min(limit, Number(before.size) - offset));
    for (let at = 0; at < data.length;) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(data, at, data.length - at, offset + at);
      if (!bytesRead) throw Error("file_changed");
      at += bytesRead;
    }
    return data;
  });
}

// 1.4.310 returns only bytes and EOF. Both versions use the same local file
// identity checks around the whole read, including when the preview is read-only.
async function readWorkspaceBytes(size, readChunk, signal) {
  const bytes = Buffer.alloc(size);
  const chunkBytes = 192 * 1024;
  let offset = 0;
  let first;
  for (;;) {
    signal?.throwIfAborted();
    const chunk = await readChunk(offset, chunkBytes);
    const { contentBase64, bytesRead, eof } = chunk;
    if (
      !Number.isSafeInteger(bytesRead) || bytesRead < 0 || bytesRead > chunkBytes ||
      offset + bytesRead > size || typeof eof !== "boolean" || (!bytesRead && !eof) ||
      typeof contentBase64 !== "string" || contentBase64.length !== 4 * Math.ceil(bytesRead / 3)
    )
      throw Error("invalid_chunk");
    first ??= chunk;
    if (
      (chunk.size !== undefined && chunk.size !== size) ||
      first.size !== chunk.size || first.mtime !== chunk.mtime || first.ctime !== chunk.ctime
    )
      throw Error("file_changed");
    const part = Buffer.from(contentBase64, "base64");
    if (part.length !== bytesRead || part.toString("base64") !== contentBase64)
      throw Error("invalid_chunk");
    bytes.set(part, offset);
    offset += bytesRead;
    if (eof) {
      if (offset !== size) throw Error("file_changed");
      return bytes;
    }
  }
}

export async function readSideFile(target, signal, grant, { attachment = false, readChunk } = {}) {
  const { path } = target;
  const label = attachment ? { path: basename(path), relative: basename(path) } : target;
  const unsupported = (reason) => ({ preview: { ...label, kind: "unsupported", reason } });
  if (await privatePaths([path], attachment)) return unsupported("private");
  const before = await lstat(path, { bigint: true });
  if (!before.isFile()) throw Object.assign(Error("file_missing"), { code: "ENOENT" });
  if (before.nlink !== 1n) return unsupported("private");
  if (before.size > maxBytes) return unsupported("large");
  const textPath =
    /\.svg$/i.test(path) || ["text", "csv"].includes(nativeChatAttachmentPreviewKind(path));
  const data =
    readChunk && textPath
      ? await withVerifiedFile(path, before, signal, () =>
          readWorkspaceBytes(Number(before.size), readChunk, signal),
        )
      : await readVerifiedBytes(path, before, signal, maxBytes);
  const preview = { ...label, ...contents(data) };
  if (preview.kind === "text" && !textPath)
    return unsupported("binary");
  if (
    preview.reason === "binary" &&
    /\.pdf$/i.test(path) &&
    data.subarray(0, 5).equals(Buffer.from("%PDF-"))
  )
    preview.pdf = true;
  let disk;
  if (
    !attachment &&
    grant &&
    preview.kind === "text" &&
    before.mode & 0o222n &&
    !/\r(?!\n)/.test(preview.text) &&
    !(preview.text.includes("\r") && /(?<!\r)\n/.test(preview.text)) &&
    (await access(path, constants.W_OK).then(
      () => true,
      () => false,
    ))
  ) {
    if ((await realpath(path)) !== path || !sameFile(before, await lstat(path, { bigint: true })))
      throw Error("file_changed");
    disk = data.toString("utf8");
    preview.contentHash = createHash("sha256")
      .update(preview.text.replace(/\r\n/g, "\n"))
      .digest("hex");
    // Never trust a path supplied with a save. Bind a worker-private token to
    // the exact file the requesting panel saw, including BOM and line endings.
    preview.revision = createHmac("sha256", revisionKey)
      .update(
        JSON.stringify([
          grant,
          path,
          before.dev.toString(),
          before.ino.toString(),
          before.ctimeNs.toString(),
        ]),
      )
      .update(data)
      .digest("hex");
  }
  // Escaped JSON, especially a run of quotes or tabs, can exceed the bridge budget.
  return Buffer.byteLength(JSON.stringify(preview)) < 850000
    ? { preview, disk }
    : unsupported("large");
}
