import { createHash } from "node:crypto";
import {
  composeNativeChatVisualPage,
  findNativeChatVisualImageRefs,
  isNativeChatVisualFileName,
  readNativeChatVisualImages,
} from "./file-policy.mjs";
import { chatScope } from "./native-chat.mjs";

const maxBytes = 512 * 1024;
const chunkLength = 120000;
const maxComposedLength = 24 * 1024 * 1024;
const transferIdleMs = 30000;
const imageLabels = {
  not_found: "이미지를 찾을 수 없어요",
  not_an_image: "이미지 형식을 확인해 주세요",
  too_large: "이미지가 너무 커요",
  unavailable: "이미지를 표시할 수 없어요",
};

function fail(code = "not_permitted") {
  throw Object.assign(Error(code), { code });
}

const hash = (html) => createHash("sha256").update(html).digest("hex").slice(0, 32);

function sourceDocument(result) {
  if (result?.ok !== true) fail(result?.error === "too_large" ? "too_large" : "unavailable");
  const { html, sizeBytes, revision } = result;
  if (typeof html !== "string" || !Number.isSafeInteger(sizeBytes)) fail("unavailable");
  if (sizeBytes > maxBytes || html.length > maxBytes) fail("too_large");
  if (html.includes("\0") || !html.isWellFormed()) fail("unavailable");
  const bytes = Buffer.byteLength(html);
  if (bytes > maxBytes) fail("too_large");
  const bom = sizeBytes === bytes + 3;
  if (!bom && bytes !== sizeBytes) fail("conflict");
  if (revision !== hash(bom ? "\uFEFF" + html : html)) fail("conflict");
  return { html, revision };
}

function chunk({ html, revision, isolated }, offset, expected) {
  if (expected && expected !== revision) fail("conflict");
  if ((offset && offset >= html.length) || /[\uDC00-\uDFFF]/.test(html[offset]))
    fail("invalid_params");
  let end = Math.min(offset + chunkLength, html.length);
  if (/[\uD800-\uDBFF]/.test(html[end - 1])) end--;
  return {
    offset,
    total: html.length,
    content: html.slice(offset, end),
    revision,
    ...(isolated ? { isolated: true } : {}),
  };
}

export function createVisuals(native, targetFor) {
  const grants = new Map();
  const transfers = new Map();
  let held = 0;

  function release(key) {
    const entry = transfers.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    held -= entry.html.length;
    transfers.delete(key);
  }

  function remember(key, page, through) {
    release(key);
    while (transfers.size >= 8 || held + page.html.length > 2 * maxComposedLength)
      release(transfers.keys().next().value);
    const timer = setTimeout(() => release(key), transferIdleMs);
    timer.unref?.();
    transfers.set(key, { ...page, through, timer, expires: Date.now() + transferIdleMs });
    held += page.html.length;
  }

  function grant(caller, page, target, earlier, retained) {
    if (typeof caller !== "string" || !caller) return;
    const slot = JSON.stringify([caller, page.id]);
    const old = grants.get(slot);
    if (!old && !page.entries.some((entry) => entry.visuals?.length)) return;
    const prior =
      old && old.scope === page.scope && old.generation === target?.generation ? old : null;
    if (earlier && old && !prior) return;
    grants.delete(slot);
    if (!target || !page.scope) return;
    const items = new Map();
    if (prior) {
      for (const [id, row] of prior.items)
        if (earlier || (retained?.has(id) ?? row.older)) items.set(id, row);
    }
    for (const entry of page.entries) {
      const id = entry.itemId;
      if (!id) continue;
      const older = earlier || items.get(id)?.older;
      items.delete(id);
      if (entry.kind !== "message" || entry.role !== "assistant" || !entry.visuals?.length)
        continue;
      const files = new Map();
      for (const { file } of entry.visuals) {
        const existing = prior?.items.get(id)?.files.get(file);
        files.set(file, existing ?? { generation: target.generation });
      }
      items.set(id, { older, files });
    }
    if (!items.size) return;
    while (items.size > 512) items.delete(items.keys().next().value);
    grants.set(slot, { scope: page.scope, generation: target.generation, items });
    if (grants.size > 64) grants.delete(grants.keys().next().value);
  }

  async function read({ id, scope, itemId, file, offset, revision }, signal, caller) {
    if (
      typeof scope !== "string" ||
      !/^[a-f0-9]{64}$/.test(scope) ||
      typeof itemId !== "string" ||
      !itemId ||
      itemId.length > 512 ||
      typeof file !== "string" ||
      !isNativeChatVisualFileName(file) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > maxComposedLength ||
      ((offset || revision !== undefined) &&
        (typeof revision !== "string" || !/^[a-f0-9]{32}$/.test(revision)))
    )
      fail("invalid_params");
    if (typeof caller !== "string" || !caller || !native) fail();
    const slot = JSON.stringify([caller, id]);
    function permission() {
      const grant = grants.get(slot);
      if (grant?.scope === scope) return grant.items.get(itemId)?.files.get(file);
    }
    const key = permission();
    if (!key) fail();
    const wanted = () => !signal?.aborted && permission() === key;
    function check() {
      if (!wanted()) fail(signal?.aborted ? "cancelled" : "not_permitted");
    }
    async function current(fresh = true) {
      const target = await targetFor(id, signal, fresh);
      check();
      if (!target || target.generation !== key.generation) fail("conflict");
      if (!fresh) return target;
      const { runtimeId, sessionId } = target;
      const head = await native(
        runtimeId,
        "agentSession.history",
        { sessionId, direction: "tail", limit: 1 },
        signal,
      );
      if (
        !head?.ok ||
        head.page?.sessionId !== sessionId ||
        !head.page.epoch ||
        chatScope(target, head.page.epoch) !== scope
      )
        fail("conflict");
      check();
      return target;
    }
    const transfer = offset && transfers.get(key);
    if (transfer) {
      const part = chunk(transfer, offset, revision);
      const end = offset + part.content.length;
      const last = end === part.total;
      await current(last);
      if (transfers.get(key) !== transfer || Date.now() >= transfer.expires) fail("conflict");
      if (last) release(key);
      else if (end > transfer.through) {
        transfer.through = end;
        transfer.expires = Date.now() + transferIdleMs;
        transfer.timer.refresh();
      }
      return part;
    }
    if (offset > maxBytes) fail("conflict");
    const { runtimeId, sessionId } = await current();
    const result = await native(runtimeId, "agentSession.readVisual", { sessionId, file }, signal);
    check();
    let page = sourceDocument(result);
    if (findNativeChatVisualImageRefs(page.html).length) {
      if (offset) fail("conflict");
      const images = await readNativeChatVisualImages({
        html: page.html,
        previous: () => undefined,
        wanted,
        async call(params) {
          await current(false);
          try {
            return await native(
              runtimeId,
              "agentSession.readVisualImage",
              { ...params, sessionId, sharedCopy: true },
              signal,
            );
          } catch (error) {
            check();
            return error?.code === "unavailable" ? "unreachable" : "unsupported";
          }
        },
      });
      check();
      if (images === "abandoned") fail("cancelled");
      const html = composeNativeChatVisualPage(page.html, images, imageLabels);
      if (html.length > maxComposedLength) fail("too_large");
      page = { html, revision: hash(html), isolated: true };
    }
    const part = chunk(page, offset, revision);
    await current();
    if (!offset) {
      if (page.isolated && part.content.length < part.total)
        remember(key, page, part.content.length);
      else release(key);
    }
    return part;
  }
  return { grant, read };
}
