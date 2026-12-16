import { createHash, createHmac, randomBytes } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { constants } from "node:fs";
import { access, lstat, open, realpath } from "node:fs/promises";
import { basename } from "node:path";
import { nativeChatAttachmentPreviewKind } from "./file-policy.mjs";
import { readRasterImageDimensions } from "./raster.mjs";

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
  return inProfile(paths);
}

async function inProfile(paths) {
  const profile = process.env.ORCA_USER_DATA_PATH;
  if (!profile) return false;
  const owner = await realpath(profile);
  return paths.some((path) => path === owner || path.startsWith(owner + "/"));
}

// Only documents in a user directory under .git, never Git's own stores.
// Check every other sensitive component and the original profile boundary.
const gitStores = new Set([
  "branches",
  "hooks",
  "info",
  "logs",
  "lost-found",
  "modules",
  "objects",
  "refs",
  "rebase-apply",
  "rebase-merge",
  "reftable",
  "remotes",
  "rr-cache",
  "sequencer",
  "svn",
  "worktrees",
  "lfs",
  "annex",
  "filter-repo",
  "fsmonitor--daemon",
]);

export async function isGitDocumentPath(path) {
  if (!/\.md$/i.test(path) || !path.includes("/.git/")) return false;
  const [, tail] = path.split("/.git/");
  const parts = tail.normalize("NFKC").toLowerCase().split("/");
  if (parts.length < 2 || parts.some((part) => part.startsWith(".")) || gitStores.has(parts[0]))
    return false;
  return !sensitive(path.replace("/.git/", "/")) && !(await inProfile([path]));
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
    const mime = {
      0x89: "image/png",
      0xff: "image/jpeg",
      0x47: "image/gif",
      0x52: "image/webp",
      0x42: "image/bmp",
      0x00: "image/x-icon",
    }[data[0]];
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

export async function readVerifiedBytes(path, before, signal, limit, offset = 0) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    async function verify() {
      signal?.throwIfAborted();
      const opened = await handle.stat({ bigint: true });
      if (
        !sameFile(before, opened) ||
        (await realpath(path)) !== path ||
        !sameFile(before, await lstat(path, { bigint: true }))
      )
        throw Error("file_changed");
    }
    await verify();
    const data = Buffer.alloc(Math.min(limit, Number(before.size) - offset));
    for (let at = 0; at < data.length;) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(data, at, data.length - at, offset + at);
      if (!bytesRead) throw Error("file_changed");
      at += bytesRead;
    }
    await verify();
    return data;
  } finally {
    await handle.close();
  }
}

export async function readSideFile(target, signal, grant, { attachment = false } = {}) {
  const { path } = target;
  const label = attachment ? { path: basename(path), relative: basename(path) } : target;
  const unsupported = (reason) => ({ preview: { ...label, kind: "unsupported", reason } });
  if (await privatePaths([path], attachment)) return unsupported("private");
  const before = await lstat(path, { bigint: true });
  if (!before.isFile()) throw Object.assign(Error("file_missing"), { code: "ENOENT" });
  if (before.nlink !== 1n) return unsupported("private");
  if (before.size > maxBytes) return unsupported("large");
  const data = await readVerifiedBytes(path, before, signal, maxBytes);
  const preview = { ...label, ...contents(data) };
  if (
    preview.kind === "text" &&
    !/\.svg$/i.test(path) &&
    !["text", "csv"].includes(nativeChatAttachmentPreviewKind(path))
  )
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
