import { requestSlot } from "./requests";
import { checkImage, imageType } from "./attachment-image";
import type { Attachment } from "./attachments";

const chunkSize = 36 * 1024;
export function base64(chunk: ArrayBuffer) {
  const bytes = new Uint8Array(chunk);
  let data = "";
  for (let i = 0; i < bytes.length; i += 4096)
    data += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(data);
}

function release(id: string, token: string) {
  void orca.plugin.request("grid.upload", { id, action: "abort", token }).catch(() => {});
}

async function stage(id: string, file: File, check: () => Promise<void>) {
  const type = imageType(file);
  const image = type ? await checkImage(file, type) : undefined;
  await check();
  const { token } = await orca.plugin.request("grid.upload", {
    id,
    action: "start",
    size: file.size,
    name: image?.name ?? file.name,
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
    }
    await check();
    const done = await orca.plugin.request("grid.upload", { id, action: "commit", token });
    if (done.token !== token) throw Error("wrong upload");
    return token;
  } catch (error) {
    release(id, token);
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
) {
  const tickets: string[] = [];
  const parts: (number | string)[] = [];
  try {
    for (const item of files) {
      if (item.kind === "stored") {
        parts.push("file:" + item.index);
        continue;
      }
      if (item.kind === "existing") {
        parts.push(item.index);
        continue;
      }
      const { file } = item;
      const token = await stage(id, file, check);
      tickets.push(token);
      parts.push(token);
    }
    await check();
    return await submit(parts);
  } finally {
    for (const token of tickets) release(id, token);
  }
}
