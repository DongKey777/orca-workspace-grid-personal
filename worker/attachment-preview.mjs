import { createHmac, randomBytes } from "node:crypto";
import { chatScope } from "./native-chat.mjs";
import { fileSystemAction, openFileBrowser, resolveChatFile } from "./file-open.mjs";
import { containsPrivateKey, readSideFile, sensitive } from "./side-file.mjs";
import { nativeChatAttachmentPreviewKind } from "./file-policy.mjs";
import { dirname, isAbsolute, join } from "node:path";
import { realpath } from "node:fs/promises";
import { formatFile, splitFiles } from "./file-refs.mjs";

// One Orca range fits the panel bridge even after JSON escaping.
const MAX_BYTES = 256 * 1024;
function fail(code = "not_permitted") {
  throw Object.assign(new Error(code), { code });
}

function decode({ size, bytesRead, contentBase64, eof } = {}) {
  if (size > MAX_BYTES) fail("too_large");
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    bytesRead !== size ||
    eof !== true ||
    typeof contentBase64 !== "string" ||
    contentBase64.length !== Math.ceil(size / 3) * 4
  )
    fail();
  const data = Buffer.from(contentBase64, "base64");
  if (data.length !== size || data.toString("base64") !== contentBase64) fail();
  const text = data.toString("utf8");
  if (
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text) ||
    !Buffer.from(text).equals(data) ||
    containsPrivateKey(text)
  )
    fail();
  return { text };
}

export function createPreviews(call, targetFor, launch, { gridWorkspace, cli, imageFile } = {}) {
  const secret = randomBytes(32);
  const refs = new Map();
  const grants = new Map();

  function bind(target, id, epoch) {
    const { runtimeId, sessionId, worktreeId } = target;
    const scope = chatScope(target, epoch);
    return (text, imageCount) => {
      const parsed = splitFiles(text, imageCount);
      const files = parsed.files.map(({ name, mention }) => {
        const kind = nativeChatAttachmentPreviewKind(name);
        const text = kind === "text" || kind === "csv";
        if (!runtimeId || !sessionId || !id || !epoch || sensitive(name)) return { name, key: "" };
        // splitFiles validated the complete, canonically quoted upload line.
        const path =
          mention[1] === "/" ? mention.slice(1) : mention.slice(2, -1).replaceAll('\\"', '"');
        const key = createHmac("sha256", secret)
          .update(JSON.stringify([scope, id, path]))
          .digest("hex");
        refs.delete(key);
        refs.set(key, { runtimeId, sessionId, worktreeId, id, epoch, scope, path, text });
        if (refs.size > 2048) refs.delete(refs.keys().next().value);
        return { name, key };
      });
      return { text: parsed.text, files };
    };
  }

  function grant(caller, page, earlier = false, retained) {
    if (!caller) return;
    const slot = JSON.stringify([caller, page.id]);
    const prior = grants.get(slot);
    const previous = prior?.scope === page.scope ? prior : undefined;
    if (earlier && !previous) return;
    const older = retained ? new Set() : (previous?.older ?? new Set());
    const rows = new Map(earlier ? previous.rows : undefined);
    if (previous && retained?.size) {
      for (const [id, files] of previous.rows) {
        if (!retained.has(id)) continue;
        rows.set(id, files);
        for (const key of files) older.add(key);
      }
    }
    const keys = new Set(earlier ? previous.keys : undefined);
    for (const entry of page.entries) {
      if (entry.role !== "user" || !entry.files?.length) continue;
      const files = [];
      for (const { key } of entry.files) {
        const ref = refs.get(key);
        if (ref && ref.id === page.id && ref.scope === page.scope) {
          keys.add(key);
          if (earlier) older.add(key);
          files.push(key);
        }
      }
      if (entry.itemId && files.length) rows.set(entry.itemId, files);
    }
    if (!earlier) {
      for (const card of page.queue?.cards ?? []) {
        for (const key of card.fileKeys ?? []) {
          const ref = refs.get(key);
          if (ref && ref.id === page.id && ref.scope === page.scope) keys.add(key);
        }
      }
    }
    for (const key of older) {
      if (refs.has(key)) keys.add(key);
      else older.delete(key);
    }
    grants.delete(slot);
    while (rows.size > 2048) rows.delete(rows.keys().next().value);
    if (page.scope) grants.set(slot, { scope: page.scope, keys, older, rows });
    if (grants.size > 64) grants.delete(grants.keys().next().value);
  }

  async function authorized(key, signal, caller) {
    if (typeof key !== "string") fail("invalid_params");
    const ref = key.startsWith("image:") ? imageFile?.(key.slice(6), caller) : refs.get(key);
    if (!caller || !call || !ref) fail();
    const { runtimeId, id, sessionId, worktreeId, epoch, path } = ref;
    function check() {
      if (signal?.aborted) fail("cancelled");
      if (ref.check) return ref.check();
      if (!grants.get(JSON.stringify([caller, id]))?.keys.has(key)) fail();
    }
    check();
    const target = await targetFor(id, signal);
    if (
      target?.runtimeId !== runtimeId ||
      target.sessionId !== sessionId ||
      target.worktreeId !== worktreeId
    )
      fail("conflict");
    if (ref.check && !path.includes("/agent-session-attachments/")) {
      const href = path.split("/").map(encodeURIComponent).join("/");
      const { file, direct } = await resolveChatFile(
        { id, scope: chatScope(target, epoch), href },
        signal,
        targetFor,
        call,
        cli,
        caller,
        undefined,
        check,
      );
      if (!direct) fail();
      check();
      return { path: file, check, workspaceImage: true };
    }
    if (ref.check && splitFiles(formatFile(path)).files.length !== 1) fail();
    const current = await call(
      runtimeId,
      "agentSession.history",
      { sessionId, direction: "tail", limit: 1 },
      signal,
    );
    if (!current?.ok || current.page?.sessionId !== sessionId || current.page.epoch !== epoch)
      fail("conflict");
    check();
    return { runtimeId, path, check, text: ref.text };
  }

  async function localCopy(path, check) {
    const profile = process.env.ORCA_USER_DATA_PATH;
    if (
      !profile ||
      !isAbsolute(profile) ||
      dirname(dirname(path)) !== join(profile, "agent-session-attachments")
    )
      fail();
    // Reject symlinks even within the upload store. Names may be decomposed on macOS.
    const file = await realpath(path).catch(() => fail());
    if (file.normalize() !== path.normalize()) fail();
    check();
    return { path: file, check, attachment: true };
  }

  async function storedFile(key, signal, caller) {
    const { path, check, workspaceImage } = await authorized(key, signal, caller);
    if (workspaceImage) return { path, check, attachment: false };
    return localCopy(path, check);
  }

  async function draftAction(input, signal, caller, resolve) {
    if (
      !input ||
      Object.keys(input).length !== 4 ||
      ["id", "scope", "token", "destination"].some((field) => typeof input[field] !== "string") ||
      !["system", "finder", "browser"].includes(input.destination)
    )
      fail("invalid_params");
    if (!caller || !call) fail();
    const { id, scope, token, destination } = input;
    const source = destination === "browser" ? await gridWorkspace?.() : undefined;
    const target = await targetFor(id, signal);
    const check = () => {
      if (signal?.aborted) fail("cancelled");
      return resolve(id, target, caller, [token])[0];
    };
    const { path } = check();
    const current = await call(
      target.runtimeId,
      "agentSession.history",
      { sessionId: target.sessionId, direction: "tail", limit: 1 },
      signal,
    );
    if (
      !current?.ok ||
      current.page?.sessionId !== target.sessionId ||
      !current.page.epoch ||
      chatScope(target, current.page.epoch) !== scope
    )
      fail("conflict");
    const copy = await localCopy(path, check);
    return openCopy(copy, destination, signal, source);
  }

  async function action(input, signal, caller) {
    if (
      !input ||
      Object.keys(input).length !== 2 ||
      !["info", "system", "finder", "side", "browser"].includes(input.destination)
    )
      fail("invalid_params");
    const { destination } = input;
    if (
      typeof input.key === "string" &&
      input.key.startsWith("image:") &&
      !["info", "system", "finder"].includes(destination)
    )
      fail();
    const source = destination === "browser" ? await gridWorkspace?.() : undefined;
    return openCopy(await storedFile(input.key, signal, caller), destination, signal, source);
  }

  async function openCopy({ path, check, attachment }, destination, signal, source) {
    if (destination === "side") {
      const { preview } = await readSideFile({ path }, signal, undefined, { attachment: true });
      check();
      return preview;
    }
    const result = await fileSystemAction(
      path,
      destination === "browser" ? "info" : destination,
      signal,
      launch,
      { attachment, check },
    );
    if (destination !== "browser") return result;
    if (!result.html) fail();
    check();
    return openFileBrowser(path, source, gridWorkspace, cli, signal);
  }

  async function read(input, signal, caller) {
    if (!input || Object.keys(input).length !== 1) fail("invalid_params");
    const { runtimeId, path, check, text } = await authorized(input.key, signal, caller);
    if (!text) fail();
    // Orca's attachment.read is image-only. The native text viewer uses this range RPC.
    const chunk = await call(
      runtimeId,
      "agentSessionAttachment.readTextChunk",
      { path, offset: 0, length: MAX_BYTES },
      signal,
    );
    check();
    return decode(chunk);
  }
  return { bind, grant, read, action, storedFile, draftAction };
}
