import { isDeepStrictEqual } from "node:util";
import { touchesVisual } from "./visual-lines.mjs";

const frameFields = new Set([
  "fence",
  "working",
  "activity",
  "backgroundTasks",
  "latestTurn",
  "queuedMessages",
  "queuePause",
  "promptSuggestion",
  "actionablePromptIds",
  "asyncQuestionsSkippedThrough",
]);
const empty = (rows) => Array.isArray(rows) && rows.length === 0;

export function unchangedBatch(page, event) {
  if (event.type !== "batch" || !page?.liveRevision || event.sessionId !== page.sessionId)
    return false;
  const batch = event.batch;
  const cursor = batch?.cursor;
  if (
    !empty(batch?.items) ||
    !empty(batch.removedItemIds) ||
    !empty(batch.submissions) ||
    Object.keys(batch).length !== 4 ||
    !cursor ||
    typeof cursor.epoch !== "string" ||
    !cursor.epoch ||
    cursor.epoch !== page.epoch ||
    !Number.isSafeInteger(cursor.sequence) ||
    cursor.sequence < 0 ||
    Object.keys(cursor).length !== 2 ||
    !isDeepStrictEqual(cursor, page.liveCursor)
  )
    return false;
  for (const key of Object.keys(event)) {
    if (key === "type" || key === "sessionId" || key === "batch") continue;
    if (key === "hostNow" && Number.isFinite(event.hostNow)) continue;
    if (!frameFields.has(key) || !isDeepStrictEqual(page[key], event[key])) return false;
  }
  return true;
}

// Match native-chat.projectItem. Everything except a single growing plain reply
// needs the regular projection (including fresh grants for actions and files).
function plain(row) {
  const body = row?.body;
  if (
    !row?.itemId ||
    row.agentId != null ||
    row.shortened ||
    body?.kind !== "message" ||
    !["assistant", "reasoning"].includes(body.role) ||
    body.completedAt != null ||
    body.blocks?.length !== 1 ||
    body.blocks[0].type !== "text"
  )
    return;
  const text = body.blocks[0].text;
  if (typeof text === "string" && text.length <= 100000) return text;
}

export function replyAppend(before, after, event) {
  const batch = event.batch;
  if (
    !before?.liveRevision ||
    !after?.liveRevision ||
    event.type !== "batch" ||
    !before.working ||
    !batch ||
    batch.items.length !== 1 ||
    batch.removedItemIds.length ||
    batch.submissions.length ||
    before.items.length !== after.items.length ||
    before.epoch !== after.epoch ||
    before.sessionId !== after.sessionId
  )
    return;
  for (const field of frameFields) if (!isDeepStrictEqual(before[field], after[field])) return;
  const item = batch.items[0];
  const prior = before.items.find((row) => row.itemId === item.itemId);
  const prev = plain(prior);
  const next = plain(item);
  if (
    !prev ||
    !next ||
    !next.startsWith(prev) ||
    (item.body.role === "assistant" && touchesVisual(prev, next)) ||
    !after.items.includes(item) ||
    !isDeepStrictEqual({ ...prior, body: { ...prior.body, blocks: item.body.blocks } }, item)
  )
    return;
  const base = prev.trim();
  const text = next.trim();
  if (!base || !text.startsWith(base)) return;
  return {
    from: before.liveRevision,
    to: after.liveRevision,
    itemId: item.itemId,
    role: item.body.role,
    offset: base.length,
    text: text.slice(base.length),
  };
}

export function joinAppend(first, next) {
  if (
    first &&
    next &&
    first.to === next.from &&
    first.itemId === next.itemId &&
    first.role === next.role &&
    first.offset + first.text.length === next.offset
  )
    return { ...first, to: next.to, text: first.text + next.text };
}
