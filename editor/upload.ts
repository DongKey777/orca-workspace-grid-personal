import { requestSlot } from "./requests";
import { checkImage, imageType } from "./attachment-image";
import type { Attachment } from "./attachments";

const chunkSize = 36 * 1024;
type Delivery = { nonce: string; key: string };

// Reserve a whole submission, never just its next file. Otherwise eight
// 33-file sends can each hold 32 tickets and leave no room for any to finish.
// The worker still owns the 256-ticket limit across previews and other frames.
const ticketBudget = 224;
const waiting = new Set<() => void>();
let reserved = 0;
let lastProgress = 0;

function releaseSpace(count: number) {
  reserved -= count;
  waiting.values().next().value?.();
}

async function reserveSpace(count: number, check: () => Promise<void>) {
  if (count > ticketBudget) throw Object.assign(Error("too_large"), { code: "too_large" });
  if (!waiting.size && reserved + count <= ticketBudget) {
    reserved += count;
    return;
  }
  const busy = () => Object.assign(Error("rate_limited"), { code: "rate_limited" });
  if (waiting.size >= 16) throw busy();
  const started = performance.now();
  let resume: () => void;
  const wake = () => resume();
  waiting.add(wake);
  try {
    do {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5000);
        resume = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      // This also renews an edit lease or withdraws a stale queued owner.
      await check();
      const time = performance.now();
      if (time - Math.max(started, lastProgress) >= 60_000 || time - started >= 45 * 60_000)
        throw busy();
    } while (waiting.values().next().value !== wake || reserved + count > ticketBudget);
    reserved += count;
  } finally {
    waiting.delete(wake);
    waiting.values().next().value?.();
  }
}

export function base64(chunk: ArrayBuffer) {
  const bytes = new Uint8Array(chunk);
  let data = "";
  for (let i = 0; i < bytes.length; i += 4096)
    data += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(data);
}

function release(id: string, token: string) {
  return requestSlot()
    .then(() => orca.plugin.request("grid.upload", { id, action: "abort", token }))
    .catch(() => {});
}

async function stage(
  id: string,
  file: File,
  check: () => Promise<void>,
  previous?: string,
  delivery?: Delivery,
) {
  const type = imageType(file);
  const image = type ? await checkImage(file, type) : undefined;
  await requestSlot();
  await check();
  const { token } = await orca.plugin.request("grid.upload", {
    id,
    action: "start",
    size: file.size,
    name: image?.name ?? file.name,
    ...(previous ? { previous } : {}),
    ...(delivery ? { delivery } : {}),
  });
  if (!token) throw Error("upload unavailable");
  try {
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      await check();
      const chunk = await file.slice(offset, offset + chunkSize).arrayBuffer();
      await requestSlot();
      await check();
      const reply = await orca.plugin.request("grid.upload", {
        id,
        action: "append",
        token,
        offset,
        content: base64(chunk),
      });
      if (reply.received !== offset + chunk.byteLength) throw Error("upload incomplete");
      if (waiting.size) lastProgress = performance.now();
    }
    await requestSlot();
    await check();
    const done = await orca.plugin.request("grid.upload", { id, action: "commit", token });
    if (done.token !== token) throw Error("wrong upload");
    if (waiting.size) lastProgress = performance.now();
    return token;
  } catch (error) {
    // A later file is already covered by the caller's previous ticket.
    if (!previous) await release(id, token);
    throw error;
  }
}

const draftOpenLifetime = 4 * 60_000;
const draftOpenCopies = new WeakMap<
  File,
  { id: string; scope: string; token: string; expires: number }
>();
export async function openDraftCopy(
  { id, scope, draft }: { id: string; scope: string; draft: File },
  destination: "system" | "finder" | "browser",
  check: () => Promise<void>,
) {
  await check();
  let saved = draftOpenCopies.get(draft);
  if (!saved || saved.id !== id || saved.scope !== scope || saved.expires <= Date.now()) {
    const token = await stage(id, draft, check);
    saved = { id, scope, token, expires: Date.now() + draftOpenLifetime };
    draftOpenCopies.set(draft, saved);
  }
  await check();
  try {
    return await orca.plugin.request("grid.draftAction", {
      id,
      scope,
      token: saved.token,
      destination,
    });
  } catch (error) {
    if (
      draftOpenCopies.get(draft) === saved &&
      ["not_permitted", "conflict"].includes((error as { code: string })?.code)
    )
      draftOpenCopies.delete(draft);
    throw error;
  }
}

export async function withUploads<T>(
  id: string,
  files: Attachment[],
  submit: (parts: (number | string)[]) => Promise<T>,
  check: () => Promise<void>,
  delivery?: Delivery,
) {
  let previous: string | undefined;
  const parts: (number | string)[] = [];
  const selected = files.slice();
  const count = selected.reduce((sum, item) => sum + Number(item.kind === "new"), 0);
  if (count) await reserveSpace(count, check);
  try {
    if (count) await check();
    for (const item of selected) {
      if (item.kind === "stored") {
        parts.push("file:" + item.index);
        continue;
      }
      if (item.kind === "existing") {
        parts.push(item.index);
        continue;
      }
      const { file } = item;
      previous = await stage(id, file, check, previous, delivery);
      parts.push(previous);
    }
    await check();
    const result = await submit(parts);
    // A successful grid.sendFiles consumes the whole group before dispatch.
    if (delivery) previous = undefined;
    return result;
  } finally {
    if (previous) void release(id, previous).finally(() => releaseSpace(count));
    else if (count) releaseSpace(count);
  }
}
