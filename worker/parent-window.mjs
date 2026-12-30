import { isDeepStrictEqual } from "node:util";
import { isAgentNotice } from "./history-detail.mjs";
import { MAX_PANES } from "./limits.mjs";
import { historyBoundary, historyOwner, readBefore, retainedBytes } from "./older.mjs";

const MAX_ITEMS = 4096;
const MAX_BYTES = 8 * 1024 * 1024;
const ROOT_BYTES = 1024 * 1024;
const MAX_PAGES = 32;
const PAGE_SIZE = 200;
const READ_MS = 800;
const RETRY_MS = 2000;
const STORED_TTL_MS = 15000;
const journal = Symbol("parent history");
let generation = 0;

export function historyGeneration(page) {
  return page?.[journal]?.generation;
}

function release(slot) {
  if (!slot) return;
  slot.pending?.controller.abort();
  slot.items = undefined;
}

export function retireParentHistory(page) {
  const source = page?.[journal];
  if (!source) return;
  source.retired = true;
  release(source.slot);
  source.removed = undefined;
}

function cancelled() {
  throw Object.assign(new Error("cancelled"), { code: "cancelled" });
}

// Live batches can upsert a single old row before the original snapshot. A
// compact roster identifies sources outside the snapshot on older hosts.
function firstContinuous(page) {
  const oldest = page.window?.oldest;
  let start = page[journal]?.start ?? 0;
  if (oldest?.epoch === page.epoch && Number.isSafeInteger(oldest.sequence))
    start = Math.max(start, oldest.sequence);
  else if (page.subagentRoster?.length) {
    const prompt = page.latestTurn?.turn?.userItemId;
    const visible = new Set(page.items.map((row) => row.itemId));
    if (!visible.has(prompt) || page.subagentRoster.some((row) => !visible.has(row.itemId))) {
      for (const row of page.subagentRoster)
        if (Number.isSafeInteger(row?.sequence)) start = Math.max(start, row.sequence + 1);
    }
  }
  const at = page.items.findIndex((item) => item.sequence >= start);
  return Math.max(at, 0);
}

// This marker follows a single live subscription through liveContext's page
// copies. Snapshots replace the lineage even when the native epoch is reused.
export function trackParentHistory(prior, page, batch) {
  if (!batch) {
    retireParentHistory(prior);
    page[journal] = { version: 0, generation: String(++generation) };
    return;
  }
  if (!prior.hasOlder && !page.hasOlder) return;
  const state = page[journal] ??= { version: 0, generation: String(++generation) };
  const first = Math.max(state.start ?? 0, prior.items[0]?.sequence ?? 0);
  if (!batch.removedItemIds.length &&
    !batch.items.some((row) => row.sequence < first || state.removed?.has(row.itemId))) return;
  state.start = first;
  state.version++;
  // Corrections already live either in page.items or in the bounded prefix
  // after a trim. Only deletions need a separate record during a cold fill.
  const removed = state.removed ??= new Set();
  for (const id of batch.removedItemIds) removed.add(id);
  for (const row of batch.items) removed.delete(row.itemId);
  if (removed.size && state.slot?.items)
    state.slot.items = state.slot.items.filter((row) => !removed.has(row.itemId));
  while (removed.size > MAX_ITEMS) removed.delete(removed.values().next().value);
}

// A trim can remove an edit made between two reads, including a same-revision
// edit in this very batch. Take the actual evictions, not the previous frame.
export function retainParentRows(page, evicted, first) {
  const slot = page[journal]?.slot;
  if (!slot?.items || !first) return;
  const before = slot.items.filter((row) => row.sequence < first.sequence);
  const updated = overlay(before, new Map(evicted.map((row) => [row.itemId, row])));
  const { prefix, contiguousStart } = fit(updated, slot.contiguousStart, first);
  slot.items = prefix.concat(first);
  slot.contiguousStart = contiguousStart;
  slot.completed = ++slot.issued;
}

// Child rows have their own turns. Only a root turn or its original user
// message can prove that we have reached the start of the parent turn.
function needsEarlier(page, items, limit) {
  const agents = new Set();
  let own = 0, user, turn, announced;
  let turnId = page.latestTurn?.itemId;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.agentId != null) {
      agents.add(item.agentId);
      continue;
    }
    const { body, turnScope } = item;
    if (turnScope?.kind === "turn") turnId ??= turnScope.turnItemId;
    if (body.kind === "turn") {
      if (!turnId || turnId === item.itemId) turn = body;
    } else if (isAgentNotice(body)) announced = true;
    else if (!body.turnLifecycle && ++own >= limit) return false;
    if (body.kind === "message" && body.role === "user") user = item.itemId;
  }
  if (!agents.size && !announced) return false;
  const prompt = page.latestTurn?.turn?.userItemId ?? turn?.userItemId;
  const started = prompt
    ? items.some((row) => row.agentId == null && row.itemId === prompt)
    : turnId ? turn : user;
  if (!started) return true;
  return page.subagentRoster?.some(
    (row) => row.sequence < items[0].sequence && agents.has(row.entry?.id),
  );
}

function validRows(items) {
  const seen = new Set();
  for (const { itemId, body } of items) {
    if (typeof itemId !== "string" || !itemId || seen.has(itemId) || typeof body?.kind !== "string")
      return false;
    if (body.kind === "message" && (!Array.isArray(body.blocks) || !body.blocks.every(Boolean)))
      return false;
    seen.add(itemId);
  }
  return true;
}

function overlay(rows, updates) {
  if (!updates.size) return rows;
  const byId = new Map(rows.map((row) => [row.itemId, row]));
  for (const [id, row] of updates) {
    if ((byId.get(id)?.revision ?? 0) <= row.revision) byId.set(id, row);
  }
  return [...byId.values()].sort(
    (a, b) => a.sequence - b.sequence || (a.sequenceIndex ?? 0) - (b.sequenceIndex ?? 0),
  );
}

// Stored reads have no stream of removals or corrections. Refresh an edited
// parent reply promptly, then bound rechecks during continuous text updates.
function changedStoredTail(slot, page) {
  if (!slot.items || slot.generation || page.superseded) return false;
  if (Date.now() >= slot.expires) return true;
  if (Date.now() < slot.recheck) return false;
  const last = page.items.findLast((item) => item.agentId == null);
  const prior = slot.items.findLast((item) => item.agentId == null);
  if (!last || last.itemId !== prior?.itemId || isDeepStrictEqual(last, prior)) return false;
  slot.recheck = Date.now() + RETRY_MS;
  return true;
}

// Account only newly cached prefix rows. The live tail is already bounded
// by the host. A cut must leave whole sequences for the exclusive cursor.
const sizes = new WeakMap();
function startWithin(items, count, bytes, floor = 0) {
  let start = items.length;
  while (start && items.length - start < count) {
    const row = items[start - 1];
    if (row.sequence < floor) break;
    if (!sizes.has(row)) sizes.set(row, retainedBytes(row));
    bytes -= sizes.get(row);
    if (bytes < 0) break;
    start--;
  }
  if (start) {
    while (start < items.length && items[start - 1].sequence === items[start].sequence) start++;
  }
  return start;
}

// Beyond the feed budget, keep a separate sparse set of root rows. Paging
// still starts at the oldest *continuous* row, so no child steps are skipped.
function fit(prefix, floor, first) {
  const start = startWithin(prefix, MAX_ITEMS, MAX_BYTES, floor);
  if (!start) return { prefix, contiguousStart: floor };
  const roots = prefix.slice(0, start).filter((row) => row.agentId == null);
  return {
    prefix: roots.slice(startWithin(roots, 200, ROOT_BYTES)).concat(prefix.slice(start)),
    contiguousStart: prefix[start]?.sequence ?? first.sequence,
  };
}

function queueReads(call) {
  let active = 0;
  const waiting = [];
  return async (...args) => {
    if (active >= 2) await new Promise((resolve) => waiting.push(resolve));
    active++;
    try {
      return await readBefore(call, ...args);
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

// One cancelled reader must not cancel the history request of a second pane.
async function preceding(slot, load, target, cursor, signal, remaining) {
  let request = slot.pending;
  if (!request || request.sequence !== cursor.sequence) {
    const controller = new AbortController();
    const deadline = AbortSignal.any([controller.signal, AbortSignal.timeout(remaining)]);
    request = {
      controller, deadline, readers: 0, sequence: cursor.sequence,
      promise: load(target, cursor, PAGE_SIZE, deadline).catch(() => null),
    };
    slot.pending = request;
  }
  request.readers++;
  const stop = Promise.withResolvers();
  const abort = () => stop.resolve(null);
  signal?.addEventListener("abort", abort, { once: true });
  request.deadline.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([request.promise, stop.promise]);
  } finally {
    signal?.removeEventListener("abort", abort);
    request.deadline.removeEventListener("abort", abort);
    if (!--request.readers) {
      if (slot.pending === request) slot.pending = undefined;
      if (signal?.aborted) request.controller.abort();
    }
  }
}

export function createParentWindow(call) {
  const windows = new Map();
  const load = queueReads(call);
  return async function read(target, page, limit, signal) {
    if (signal?.aborted) cancelled();
    if (
      !call || !page || (!page.hasOlder && !page[journal]) || page.hasNewer || page.direction === "before" ||
      page.sessionId !== target?.sessionId || !page.epoch ||
      !page.items?.some((item) => item.agentId != null || item.body?.blocks?.some(
        (block) => block.type === "subagent" || block.type === "subagent-group",
      ))
    ) return page;
    const source = page[journal];
    const version = source?.version;
    const at = firstContinuous(page);
    const first = page.items[at];
    const tail = at ? page.items.slice(at) : page.items;
    if (!at && page.hasOlder && !needsEarlier(page, tail, limit)) return page;
    const owner = historyOwner(target);
    if (!owner || !Number.isSafeInteger(first.sequence) || first.sequence < 1 || source?.retired)
      return page;
    const key = target.sessionId;
    let slot = windows.get(key);
    if (slot?.owner !== owner || slot.epoch !== page.epoch || slot.generation !== source?.generation) {
      release(slot);
      slot = { owner, epoch: page.epoch, generation: source?.generation, issued: 0, completed: 0 };
      if (source) source.slot = slot;
    }
    windows.delete(key);
    windows.set(key, slot);
    if (windows.size > MAX_PANES) {
      const oldest = windows.keys().next().value;
      release(windows.get(oldest));
      windows.delete(oldest);
    }
    if (!page.hasOlder) {
      Object.assign(slot, { items: [first], more: false, cursor: first.sequence, count: 0 });
      return page;
    }
    const superseded = () =>
      !!(page.superseded?.() || source?.retired || source?.version !== version);

    // Replace the entire overlap with the newest tail. A matching item
    // verifies continuity; a journal cursor alone cannot identify a row.
    const overlap = slot.items?.findIndex((row) =>
      row.sequence === first.sequence && row.itemId === first.itemId);
    const prior = overlap >= 0 && first.sequence >= (slot.contiguousStart ?? 0) &&
      !changedStoredTail(slot, page);
    if (!prior) slot.expires = Date.now() + STORED_TTL_MS;
    let prefix = prior ? slot.items.slice(0, overlap) : [];
    while (prefix.at(-1)?.sequence === first.sequence) prefix.pop();
    let more = prior ? slot.more : true;
    let cursor = prior ? slot.cursor : first.sequence;
    let count = prior ? slot.count : 0;
    let floor = prior ? slot.contiguousStart : undefined;
    const ticket = ++slot.issued;
    const until = Date.now() + READ_MS;
    while (
      more && cursor > 0 && count < MAX_PAGES && !(slot.retryAt > Date.now()) &&
      needsEarlier(page, prefix.concat(tail), limit)
    ) {
      const remaining = until - Date.now();
      if (remaining <= 0) break;
      const boundary = { epoch: page.epoch, sequence: cursor };
      const older = await preceding(slot, load, target, boundary, signal, remaining);
      if (signal?.aborted) cancelled();
      if (windows.get(key) !== slot || superseded()) return { ...page, superseded };
      const next = older && historyBoundary(older);
      if (!older || !validRows(older.items) || !Number.isSafeInteger(next) || next < 0 || next >= cursor) {
        slot.retryAt = Date.now() + RETRY_MS;
        break;
      }
      count++;
      ({ prefix, contiguousStart: floor } = fit(older.items.concat(prefix), floor, first));
      more = older.hasOlder === true;
      cursor = next;
    }
    if (at) {
      prefix = overlay(prefix, new Map(page.items.slice(0, at).map((row) => [row.itemId, row])));
      if (prefix[0]?.sequence < cursor) floor = Math.max(cursor, floor ?? 0);
    }
    const current = new Set(tail.map((row) => row.itemId));
    prefix = prefix.filter((row) => !current.has(row.itemId) && !source?.removed?.has(row.itemId));
    const bounded = fit(prefix, floor, first);
    const items = bounded.prefix.concat(tail);
    const { contiguousStart } = bounded;
    if (slot.completed < ticket) {
      // The live stream supplies exact evictions. Stored pages need their
      // previous tail to cover rows between successive overlapping reads.
      const cached = source ? bounded.prefix.concat(first) : items;
      Object.assign(slot, { items: cached, more, cursor, count, contiguousStart, completed: ticket });
    }
    if (!bounded.prefix.length && !at) return page;
    return {
      ...page, currentTail: page, items, superseded, hasOlder: more || !!contiguousStart,
      ...(contiguousStart ? { contiguousStart } : {}),
    };
  };
}
