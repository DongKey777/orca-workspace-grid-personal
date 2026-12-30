import { createHmac, randomBytes } from "node:crypto";

const SESSION = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_TOKENS = 1024;
const PAGE_LIMIT = 50;
const WINDOW_EDGE = 2048;

function refuse(code) {
  throw Object.assign(new Error(code), { code });
}

// Estimate retained history without making a second copy of large outputs.
export function retainedBytes(value, depth = 0) {
  if (typeof value === "string") return 2 * value.length;
  if (!value || typeof value !== "object") return 8;
  if (depth > 64) return Infinity;
  let bytes = 32;
  for (const key of Object.keys(value))
    bytes += 16 + key.length * 2 + retainedBytes(value[key], depth + 1);
  return bytes;
}

export function historyOwner(target) {
  if (!target?.runtimeId || !target.sessionId) return null;
  return JSON.stringify([
    target.runtimeId,
    target.sessionId,
    target.worktreeId,
    target.agent,
    target.generation,
  ]);
}

export async function readBefore(call, target, cursor, limit, signal) {
  if (signal?.aborted) refuse("cancelled");
  const result = await call(
    target.runtimeId,
    "agentSession.history",
    { sessionId: target.sessionId, direction: "before", cursor, limit },
    signal,
  );
  if (signal?.aborted) refuse("cancelled");
  const page = result?.page;
  if (
    !result?.ok ||
    result.reset ||
    page?.sessionId !== target.sessionId ||
    page.epoch !== cursor.epoch ||
    page.direction !== "before" ||
    !Array.isArray(page.items) ||
    page.items.some(
      (item, i) =>
        !Number.isSafeInteger(item?.sequence) ||
        item.sequence < 0 ||
        item.sequence >= cursor.sequence ||
        (i > 0 && item.sequence < page.items[i - 1].sequence),
    )
  )
    refuse("conflict");
  return page;
}

export function historyBoundary(page) {
  // Live batches can retire the first row without updating the snapshot's window.
  const first = page.items?.[0];
  if (first) return first.sequence;
  const cursor = page.window?.oldest ?? page.window?.nextCursor;
  return cursor?.epoch === page.epoch ? cursor.sequence : undefined;
}

export function createOlder(call, targetFor) {
  const secret = randomBytes(32);
  const tokens = new Map();
  const windows = new Map();

  function publish(caller, target, page, { earlier, retainHistory, historyGeneration }) {
    if (!caller) return;
    const key = JSON.stringify([caller, page.id]);
    let current = windows.get(key);
    if (
      !page.scope || current?.scope !== page.scope || current.generation !== target?.generation ||
      (!earlier && current.historyGeneration !== historyGeneration)
    ) current = undefined;
    const ids = page.entries.map((row) => row.itemId);
    let retained;
    if (earlier) {
      if (current !== earlier) refuse("conflict");
      const visible = new Set(current.ids);
      current.ids = [...ids.filter((id) => id && !visible.has(id)), ...current.ids];
      current.browsing = true;
    } else {
      const browsing = retainHistory ?? current?.browsing;
      const overlap = browsing && current && ids[0] ? current.ids.indexOf(ids[0]) : -1;
      retained = new Set(overlap > 0 ? current.ids.slice(0, overlap) : []);
      if (retained.size) for (const id of ids) retained.delete(id);
      windows.delete(key);
      if (!page.scope || !target) return retained;
      if (overlap < 0) current = { scope: page.scope, generation: target.generation, historyGeneration };
      current.ids = retained.size ? [...retained, ...ids] : ids;
      current.browsing = overlap >= 0;
      windows.set(key, current);
    }
    if (current.ids.length > 2 * WINDOW_EDGE)
      current.ids = [...current.ids.slice(0, WINDOW_EDGE), ...current.ids.slice(-WINDOW_EDGE)];
    if (windows.size > 64) windows.delete(windows.keys().next().value);
    return retained;
  }

  function register(id, target, page, caller, historyGeneration) {
    const scope = historyOwner(target);
    if (!caller || !scope || !page?.epoch || page.sessionId !== target.sessionId) return;
    historyGeneration ??= windows.get(JSON.stringify([caller, id]))?.historyGeneration;
    for (const [key, prior] of tokens) {
      if (prior.id !== id) continue;
      if (
        prior.scope !== scope || prior.cursor.epoch !== page.epoch ||
        (prior.caller === caller && prior.historyGeneration !== historyGeneration)
      ) tokens.delete(key);
    }
    if (page.hasOlder !== true) return;
    const sequence = historyBoundary(page);
    if (!Number.isSafeInteger(sequence) || sequence < 1) return;
    const cursor = { epoch: page.epoch, sequence };
    const token = createHmac("sha256", secret)
      .update(JSON.stringify([caller, id, scope, cursor, historyGeneration]))
      .digest("hex");
    tokens.delete(token);
    tokens.set(token, { caller, id, scope, cursor, historyGeneration });
    if (tokens.size > MAX_TOKENS) tokens.delete(tokens.keys().next().value);
    return token;
  }

  async function read(input, signal, caller) {
    const { id, token } = input ?? {};
    if (
      typeof id !== "string" ||
      !SESSION.test(id) ||
      id.startsWith("term_") ||
      typeof token !== "string" ||
      !/^[0-9a-f]{64}$/.test(token) ||
      Object.keys(input).some((k) => k !== "id" && k !== "token")
    )
      refuse("invalid_params");
    const entry = tokens.get(token);
    if (!caller || !entry || entry.id !== id || entry.caller !== caller) refuse("not_permitted");
    if (signal?.aborted) refuse("cancelled");
    const target = await targetFor(id, signal, false);
    if (signal?.aborted) refuse("cancelled");
    if (historyOwner(target) !== entry.scope || !tokens.has(token)) refuse("conflict");
    const window = windows.get(JSON.stringify([caller, id]));
    if (window && window.generation === target.generation) window.browsing = true;
    const page = await readBefore(call, target, entry.cursor, PAGE_LIMIT, signal);
    const current = await targetFor(id, signal, false);
    if (signal?.aborted) refuse("cancelled");
    if (historyOwner(current) !== entry.scope || !tokens.has(token)) refuse("conflict");
    const next = historyBoundary(page);
    const more = next < entry.cursor.sequence && register(id, target, page, caller, entry.historyGeneration);
    return { page, target, window, ...(more ? { token: more } : {}) };
  }

  return { register, read, publish };
}
