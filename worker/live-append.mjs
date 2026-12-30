import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { trimRetainedItems } from "./file-policy.mjs";
import { touchesVisual } from "./visual-lines.mjs";

const retainedOwnItems = 200;
const retainedItems = 400;
const liveTrimSlack = 25;

// Journal updates and the shell transition check must agree on the exact
// sequence boundary at which old entries leave a long-running session.
export function retainLiveItems(rows) {
  return rows.length <= retainedOwnItems + liveTrimSlack
    ? rows
    : trimRetainedItems(rows, retainedOwnItems, retainedItems, liveTrimSlack);
}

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

export function sameCursorBatch(page, event) {
  if (event.type !== "batch" || !page?.liveRevision || event.sessionId !== page.sessionId)
    return;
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
    !isDeepStrictEqual(cursor, page.liveCursor ?? page.window?.nextCursor)
  )
    return;
  let change = "unchanged";
  for (const key of Object.keys(event)) {
    if (key === "type" || key === "sessionId" || key === "batch") continue;
    if (key === "hostNow" && Number.isFinite(event.hostNow)) continue;
    if (!frameFields.has(key)) return;
    if (isDeepStrictEqual(page[key], event[key])) continue;
    if (key !== "activity") return;
    change = "activity";
  }
  return change;
}

// Reply and shell deltas must match native-chat.projectItem. Any action, file or
// change in the projected row beyond the permitted fields needs a fresh read.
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

const shellFields = new Set([
  "kind",
  "name",
  "state",
  "output",
  "input",
  "callId",
  "startedAt",
  "durationMs",
  "exitCode",
]);
const shellRow = new Set([
  "itemId",
  "sessionId",
  "sequence",
  "sequenceIndex",
  "revision",
  "turnScope",
  "observedAt",
  "body",
  "agentId",
  "shortened",
]);
const validId = (id) =>
  typeof id === "string" && !!id.trim() && id.length <= 512 && !id.includes("\0");
const nonnegative = (n) => Number.isSafeInteger(n) && n >= 0;

export function matchesOutput(head, output) {
  return (
    typeof head === "string" &&
    output.byteLength === Buffer.byteLength(head) &&
    output.digest === createHash("sha256").update(head).digest("hex")
  );
}

// The decoder restores the full head before this comparison. A bounded payload's
// length and digest describe the original bytes, so both must match the uncut head.
function outputShape(output, allowEmpty = false) {
  const head = output?.head;
  if (
    typeof head !== "string" ||
    (!head && !allowEmpty) ||
    head.length > 12000 ||
    head.includes("\0")
  )
    return;
  const fields = Object.keys(output).length;
  if (fields === 1) return "head";
  if (output.truncated !== false) return;
  if (fields === 2) return "plain";
  if (fields === 4 && matchesOutput(head, output)) return "bounded";
}

function plainCommand(input) {
  if (input === undefined) return true;
  const command = typeof input === "string" ? input : (input?.command ?? input?.cmd);
  if (typeof command !== "string" || command.length > 6000 || command.includes("\0")) return false;
  return (
    typeof input === "string" ||
    Object.keys(input).every(
      (key) =>
        (key === "cwd" && input[key] === null) ||
        (["cmd", "command", "cwd", "workdir"].includes(key) && typeof input[key] === "string"),
    )
  );
}

function shellScope(scope, latestTurn) {
  if (scope === undefined) return true;
  if (scope?.kind === "thread") return Object.keys(scope).length === 1;
  return (
    scope?.kind === "turn" &&
    validId(scope.turnItemId) &&
    Object.keys(scope).length === 2 &&
    (!latestTurn?.itemId || latestTurn.itemId === scope.turnItemId)
  );
}

function stepShell(item, page, state) {
  const body = item?.body;
  return (
    body?.kind === "tool-call" &&
    body.name === "shell" &&
    body.state === state &&
    item.agentId == null &&
    (item.shortened === undefined || item.shortened === false) &&
    (item.sessionId === undefined || item.sessionId === page.sessionId) &&
    validId(item.itemId) &&
    item.itemId.trim() === item.itemId &&
    !/[\x00-\x1f\x7f]/.test(item.itemId) &&
    item.itemId !== page.latestTurn.itemId &&
    item.turnScope?.kind === "turn" &&
    shellScope(item.turnScope, page.latestTurn) &&
    nonnegative(item.sequence) &&
    (item.sequenceIndex === undefined || item.sequenceIndex === 0) &&
    nonnegative(item.revision) &&
    item.revision > 0 &&
    (item.observedAt === undefined || nonnegative(item.observedAt)) &&
    Object.keys(item).every((key) => shellRow.has(key)) &&
    Object.keys(body).every((key) => shellFields.has(key)) &&
    (body.callId === undefined || validId(body.callId)) &&
    (body.startedAt === undefined || nonnegative(body.startedAt)) &&
    (body.durationMs === undefined || (Number.isFinite(body.durationMs) && body.durationMs >= 0)) &&
    (body.exitCode === undefined || (state === "completed" && Number.isSafeInteger(body.exitCode))) &&
    plainCommand(body.input) &&
    !(body.input?.command !== undefined && body.input?.cmd !== undefined) &&
    (body.output === undefined || !!outputShape(body.output, true))
  );
}

const journalFields = new Set([
  "liveRevision", "liveCursor", "items", "hasOlder", "hostNow", "submissions", "subagentRoster",
]);

// A shell call can remove a matching task from the dock even when the host
// sends the same monitoring metadata. Let a normal read project those frames.
function sameStepContext(before, after, event) {
  if (
    before.working !== true ||
    !nonnegative(before.fence) ||
    before.fence === 0 ||
    !validId(before.latestTurn?.itemId) ||
    before.latestTurn.agentId != null ||
    before.latestTurn.turn?.state !== "running" ||
    before.latestTurn.turn.agentId != null ||
    !validId(before.latestTurn.turn.turnId) ||
    before.backgroundTasks?.state === "monitoring" ||
    before.queuePause ||
    before.promptSuggestion != null ||
    after.promptSuggestion != null ||
    !empty(before.actionablePromptIds) ||
    (before.queuedMessages != null && !empty(before.queuedMessages)) ||
    before.direction === "before" ||
    before.hasNewer ||
    after.hostNow !== (event.hostNow ?? before.hostNow) ||
    (before.submissions !== undefined && !Array.isArray(before.submissions)) ||
    !Array.isArray(after.submissions) ||
    !isDeepStrictEqual(before.submissions ?? [], after.submissions ?? []) ||
    !isDeepStrictEqual(before.subagentRoster ?? [], after.subagentRoster ?? [])
  )
    return false;
  for (const key of Object.keys(event)) {
    if (key === "type" || key === "sessionId" || key === "batch") continue;
    if (key === "hostNow" && Number.isFinite(event.hostNow)) continue;
    if (!frameFields.has(key) || !isDeepStrictEqual(event[key], before[key]))
      return false;
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    // mergeEvent normalizes an absent suggestion to null on a running turn.
    // Other fields, particularly queuedMessages, distinguish these values.
    if (journalFields.has(key) || key === "promptSuggestion") continue;
    if (frameFields.has(key)) {
      if (!isDeepStrictEqual(before[key], after[key])) return false;
    } else if (before[key] !== after[key]) return false;
  }
  return true;
}

// nativeHistory places a finished turn's duration on its first projected
// entry. Losing either the turn or that entry can change the surviving rows.
function safeJournalCut(journal, retained, submissions) {
  const dropped = new Set();
  for (let i = 0; i < journal.length - retained.length; i++) {
    const row = journal[i];
    if (row.body?.kind === "turn") dropped.add(row.itemId);
    if (row.turnScope?.kind === "turn") dropped.add(row.turnScope.turnItemId);
  }
  const settled = new Set();
  for (const row of journal)
    if (row.body?.kind === "turn" && row.body.state !== "running" && dropped.has(row.itemId))
      settled.add(row.itemId);
  // Hidden bookkeeping rows don't count towards the 100 displayed entries.
  // Require a lower bound of 100 independently visible primary rows so the
  // journal cut cannot remove more entries than a normal window shift would.
  let visible = 0;
  for (const { agentId, body, turnScope } of retained) {
    if (settled.has(turnScope?.turnItemId)) return false;
    if (agentId != null) continue;
    if (body?.kind === "tool-call" || body?.kind === "diff") visible++;
    else if (body?.kind === "message" && body.blocks?.length === 1) {
      // Steering can suppress submitted user messages. Other plain text stays
      // visible because the streaming tail in this transition is a shell.
      const block = body.blocks[0];
      if (
        (["assistant", "reasoning", "system"].includes(body.role) ||
          (body.role === "user" && !submissions?.length)) &&
        block?.type === "text" && typeof block.text === "string" &&
        /\S/.test(block.text.slice(0, 64))
      )
        visible++;
    }
  }
  return visible >= 100;
}

// Compare the exact object references left by mergeEvent, including the
// retained journal's head cut. No copying or serialization of old row bodies.
function linkedShellRows(before, after, rows, ids) {
  const journal = before.items.slice(0, -1);
  for (const item of journal) {
    if (!item || (typeof item.itemId === "string" && ids.has(item.itemId.slice(0, 512))))
      return false;
  }
  journal.push(...rows);
  const expected = retainLiveItems(journal);
  const evicted = expected.length < journal.length;
  return (
    !!after.hasOlder === (!!before.hasOlder || evicted) &&
    expected.length === after.items.length &&
    expected.every((item, i) => item === after.items[i]) &&
    (!evicted || safeJournalCut(journal, expected, before.submissions))
  );
}

function shellBatch(before, after, event) {
  const batch = event?.batch;
  const items = batch?.items;
  if (
    event?.type !== "batch" || !Array.isArray(items) || !items.length || items.length > 33 ||
    !empty(batch.removedItemIds) || !empty(batch.submissions) ||
    Object.keys(batch).length !== 4 ||
    !Array.isArray(before?.items) || !Array.isArray(after?.items) ||
    !validId(before.liveRevision) || !validId(after.liveRevision) ||
    before.liveRevision === after.liveRevision ||
    !validId(before.sessionId) || event.sessionId !== before.sessionId ||
    after.sessionId !== before.sessionId ||
    !validId(before.epoch) || after.epoch !== before.epoch ||
    before.liveCursor?.epoch !== before.epoch || batch.cursor?.epoch !== before.epoch ||
    Object.keys(before.liveCursor).length !== 2 || Object.keys(batch.cursor).length !== 2 ||
    after.liveCursor !== batch.cursor ||
    !sameStepContext(before, after, event)
  )
    return;
  return items;
}

// The host may split a completion and the following start across two
// consecutive batches. A completion alone still wakes a normal reader.
export function shellCompletion(before, after, event) {
  if (event?.batch?.items?.length !== 1 || event.batch.items[0]?.body?.state !== "completed")
    return;
  const closed = shellBatch(before, after, event)?.[0];
  if (!closed) return;
  const prior = before.items.at(-1);
  if (
    !stepShell(prior, before, "running") || !stepShell(closed, before, "completed") ||
    prior.itemId !== closed.itemId || prior.sequence !== before.liveCursor.sequence ||
    prior.sequence !== closed.sequence || after.liveCursor.sequence !== closed.sequence ||
    before.hasOlder !== after.hasOlder || before.items.length !== after.items.length ||
    after.items.at(-1) !== closed ||
    before.items.some((row, i) => i < before.items.length - 1 && after.items[i] !== row)
  )
    return;
  return { prior, closed, from: before.liveRevision, to: after.liveRevision };
}

// Pass only the same public fields as nativeHistory and grid.project. The
// caller supplies the approved, projected turn key and checks page limits.
export function shellStep(before, after, event, completion) {
  if (!completion && !(event?.batch?.items?.length >= 2)) return;
  let items = shellBatch(before, after, event);
  if (!items) return;
  if (completion) {
    if (
      completion.to !== before.liveRevision || completion.closed !== before.items.at(-1) ||
      items.length > 32
    )
      return;
    items = [completion.closed, ...items];
    before = {
      ...before,
      liveRevision: completion.from,
      items: before.items.with(-1, completion.prior),
    };
  }

  const prior = before.items.at(-1);
  const closed = items[0];
  if (
    !stepShell(prior, before, "running") ||
    prior.sequence !== before.liveCursor.sequence ||
    before.items.at(-2)?.sequence >= prior.sequence ||
    after.liveCursor.sequence !== prior.sequence + (items.length - 1) ||
    closed?.itemId !== prior.itemId || closed.revision <= prior.revision ||
    closed.body?.callId !== prior.body.callId ||
    closed.body?.startedAt !== prior.body.startedAt ||
    (prior.body.output?.head && !closed.body?.output?.head) ||
    !isDeepStrictEqual(closed.body?.input, prior.body.input)
  )
    return;

  const ids = new Set();
  const calls = new Set();
  const rows = [];
  for (const [i, item] of items.entries()) {
    const state = i === items.length - 1 ? "running" : "completed";
    if (!stepShell(item, before, state) || item.sequence !== prior.sequence + i || ids.has(item.itemId))
      return;
    ids.add(item.itemId);
    const { itemId, sequence, revision, body } = item;
    if (body.callId) {
      if (calls.has(body.callId)) return;
      calls.add(body.callId);
    }
    const detail = typeof body.input === "string" ? body.input : body.input?.command ?? body.input?.cmd;
    rows.push({
      kind: "tool", name: "shell", state, itemId, sequence, revision,
      ...(detail ? { detail } : {}),
      ...(body.output?.head ? { output: body.output.head } : {}),
    });
  }
  if (!linkedShellRows(before, after, items, ids)) return;
  return {
    from: before.liveRevision, to: after.liveRevision,
    turnItemId: before.latestTurn.itemId, revision: prior.revision, rows,
  };
}

function toolAppend(before, after, event, prior, item) {
  const { body, revision, itemId, turnScope } = item;
  const cursor = event.batch.cursor;
  if (
    before.working !== true ||
    before.sessionId !== event.sessionId ||
    !validId(before.epoch) ||
    !validId(before.liveRevision) ||
    !validId(after.liveRevision) ||
    before.liveRevision === after.liveRevision ||
    cursor?.epoch !== before.epoch ||
    !nonnegative(cursor.sequence) ||
    Object.keys(cursor).length !== 2 ||
    Object.keys(event.batch).length !== 4 ||
    Object.keys(event).some(
      (key) =>
        !["type", "batch", "sessionId"].includes(key) &&
        !(key === "hostNow" && Number.isFinite(event.hostNow)) &&
        !frameFields.has(key),
    )
  )
    return;
  if (
    !validId(itemId) ||
    item.agentId != null ||
    (item.shortened !== undefined && item.shortened !== false) ||
    (item.sessionId !== undefined && item.sessionId !== event.sessionId) ||
    !nonnegative(item.sequence) ||
    (item.sequenceIndex !== undefined && !nonnegative(item.sequenceIndex)) ||
    !Number.isSafeInteger(prior?.revision) ||
    prior.revision < 1 ||
    !Number.isSafeInteger(revision) ||
    revision < prior.revision ||
    body.name !== "shell" ||
    body.state !== "running" ||
    !plainCommand(body.input) ||
    (body.callId !== undefined && !validId(body.callId)) ||
    (body.startedAt !== undefined && !nonnegative(body.startedAt)) ||
    (item.observedAt !== undefined && !nonnegative(item.observedAt)) ||
    (body.durationMs !== undefined && (!Number.isFinite(body.durationMs) || body.durationMs < 0)) ||
    (body.exitCode !== undefined && !Number.isSafeInteger(body.exitCode)) ||
    !shellScope(turnScope, before.latestTurn) ||
    Object.keys(item).some((key) => !shellRow.has(key)) ||
    Object.keys(body).some((key) => !shellFields.has(key))
  )
    return;
  const shape = outputShape(body.output);
  if (!shape || shape !== outputShape(prior.body?.output)) return;
  const prev = prior.body.output.head;
  const text = body.output.head;
  if (
    text.length <= prev.length ||
    !text.startsWith(prev) ||
    before.items.some((row, i) =>
      row === prior
        ? after.items[i] !== item
        : row !== after.items[i] ||
          (typeof row.itemId === "string" && row.itemId.slice(0, 512) === itemId),
    ) ||
    !isDeepStrictEqual({ ...prior, revision, body: { ...prior.body, output: body.output } }, item)
  )
    return;
  return {
    from: before.liveRevision,
    to: after.liveRevision,
    itemId,
    role: "tool-output",
    fromRevision: prior.revision,
    revision,
    offset: prev.length,
    text: text.slice(prev.length),
  };
}

export function activityAppend(before, after) {
  const { activity, latestTurn } = after;
  if (
    after.working !== true || !nonnegative(after.fence) || after.fence === 0 ||
    after.hasNewer || after.direction === "before" || after.queuePause ||
    !empty(after.actionablePromptIds) ||
    (after.queuedMessages != null && !empty(after.queuedMessages)) ||
    !validId(latestTurn?.itemId) || latestTurn.agentId != null ||
    latestTurn.turn?.state !== "running" || latestTurn.turn.agentId != null ||
    !validId(latestTurn.turn.turnId) || latestTurn.turn.turnId !== activity?.turnId ||
    before.activity?.retry || Object.keys(activity).length !== 2 ||
    typeof activity.text !== "string" ||
    (before.items !== after.items &&
      (before.items.length !== after.items.length ||
        before.items.some((row, i) => row !== after.items[i]))) ||
    !isDeepStrictEqual(before.submissions ?? [], after.submissions ?? [])
  )
    return;
  const text = activity.text.slice(0, 256);
  if (!text.trim() || text.includes("\0")) return;
  return { role: "activity", from: before.liveRevision, to: after.liveRevision, text };
}

export function replyAppend(before, after, event) {
  const batch = event.batch;
  if (
    !before?.liveRevision ||
    !after?.liveRevision ||
    event.type !== "batch" ||
    !before.working ||
    !batch ||
    !Array.isArray(batch.items) ||
    batch.items.length !== 1 ||
    !batch.items[0] ||
    !empty(batch.removedItemIds) ||
    !empty(batch.submissions) ||
    before.items.length !== after.items.length ||
    before.epoch !== after.epoch ||
    before.sessionId !== after.sessionId
  )
    return;
  for (const field of frameFields) if (!isDeepStrictEqual(before[field], after[field])) return;
  const item = batch.items[0];
  const prior = before.items.find((row) => row.itemId === item.itemId);
  if (item.body?.kind === "tool-call") return toolAppend(before, after, event, prior, item);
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
  if (!base) return;
  return {
    from: before.liveRevision,
    to: after.liveRevision,
    itemId: item.itemId,
    role: item.body.role,
    offset: base.length,
    text: next.trim().slice(base.length),
  };
}

export function joinAppend(first, next) {
  if (first?.role === "activity" && next?.role === "activity" && first.to === next.from)
    return { ...next, from: first.from };
  if (
    first &&
    next &&
    first.to === next.from &&
    first.itemId === next.itemId &&
    first.role === next.role &&
    (first.role !== "tool-output" || first.revision === next.fromRevision) &&
    first.offset + first.text.length === next.offset
  )
    return {
      ...first,
      to: next.to,
      text: first.text + next.text,
      ...(next.role === "tool-output" ? { revision: next.revision } : {}),
    };
}
