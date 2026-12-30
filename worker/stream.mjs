import { retainedRoster } from "./history-detail.mjs";
import {
  historyGeneration, trackParentHistory, retainParentRows, retireParentHistory,
} from "./parent-window.mjs";
import { randomUUID } from "node:crypto";
import {
  replyAppend, joinAppend, sameCursorBatch, activityAppend, matchesOutput, retainLiveItems,
  shellStep, shellCompletion,
} from "./live-append.mjs";
import { shellWindow, mergeRun, projectRun, advanceRun } from "./shell-run.mjs";
import { connectLocal } from "./stream-client.mjs";
import { createAgentSessionTextAppendReader } from "./stream-text.mjs";
import { localEndpoint } from "./local.mjs";
import { pairDesktop } from "./auto-pair.mjs";
import { createWelcome } from "./welcome.mjs";
import { MAX_PANES } from "./limits.mjs";

const secretKey = "local-chat-v1";
const rememberKey = "grid.live.remember";
const gatherMs = 12;
const postIntervalMs = 56;
const refreshIntervalMs = 134;
// Once a busy pane has batched several commands, give its neighbours
// room for a frame before shipping another batch.
const busyRunIntervalMs = 83;
const verifyAfterMs = 500;
const failure = (code) => Object.assign(new Error(code), { code });

const currentRevision = (prior, item) => (prior?.revision ?? -1) <= item.revision;

function appendRoom(ids, runs = false, checks) {
  const envelope = runs ? { ids, appends: [], runs: [] } : { ids, appends: [] };
  if (checks?.length) envelope.checks = checks;
  return 240 * 1024 - Buffer.byteLength(JSON.stringify(envelope));
}

function retainedRows(page, batch) {
  const byId = new Map();
  for (const row of page.items) byId.set(row.itemId, row);
  for (const id of batch.removedItemIds) byId.delete(id);
  return byId;
}

// The append reader updates its base before the journal checks row revisions.
function admittedEvent(page, wire) {
  if (!page || wire.type !== "batch" || !wire.batch.items.length) return wire;
  const { items, removedItemIds } = wire.batch;
  // Distinct rows cannot take their append base or revision from each other.
  const pair = items.length === 2 && Array.isArray(removedItemIds) &&
    typeof items[0].itemId === "string" && typeof items[1].itemId === "string" &&
    items[0].itemId !== items[1].itemId;
  const byId = items.length > 1 && !pair ? retainedRows(page, wire.batch) : null;
  let accepted;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let prior;
    if (byId) prior = byId.get(item.itemId);
    else if (!removedItemIds.includes(item.itemId))
      prior = page.items.findLast((row) => row.itemId === item.itemId);
    if (!prior && "textAppend" in item) return null;
    if (currentRevision(prior, item)) {
      accepted?.push(item);
      byId?.set(item.itemId, item);
    } else accepted ??= items.slice(0, i);
  }
  return accepted ? { ...wire, batch: { ...wire.batch, items: accepted } } : wire;
}

// Only an untruncated output with the original length and digest is verifiable.
// A damaged suffix must retire this reader before any full read can reuse it.
function intactAppends(packet, event) {
  if (packet.type !== "batch") return true;
  return event.batch.items.every(({ body }, i) => {
    if (body.kind !== "tool-call" || !packet.batch.items[i].textAppend) return true;
    const output = body.output;
    return (
      output?.truncated !== false ||
      output.byteLength === undefined ||
      output.digest === undefined ||
      matchesOutput(output.head, output)
    );
  });
}

// A common batch replaces the final row in place and adds one new ID.
// Only normalized pages have already deduplicated and ordered the prefix.
function advanceTail(items, changes) {
  if (changes.length !== 2) return;
  const prior = items.at(-1);
  const [closed, next] = changes;
  if (
    !prior || typeof closed.itemId !== "string" || closed.itemId !== prior.itemId ||
    closed.sequence !== prior.sequence || closed.sequenceIndex !== prior.sequenceIndex ||
    !Number.isSafeInteger(next.sequence) || next.sequence !== prior.sequence + 1 ||
    typeof next.itemId !== "string" ||
    !currentRevision(prior, closed) || !currentRevision(undefined, next)
  )
    return;
  let sequence = -1;
  for (const row of items) {
    if (!Number.isSafeInteger(row.sequence) || row.sequence <= sequence || row.itemId === next.itemId)
      return;
    sequence = row.sequence;
  }
  const rows = items.slice(0, -1);
  rows.push(closed, next);
  return rows;
}

function orderedRows(page, batch) {
  const byId = retainedRows(page, batch);
  for (const item of batch.items)
    if (currentRevision(byId.get(item.itemId), item)) byId.set(item.itemId, item);
  return [...byId.values()].sort(
    (a, b) => a.sequence - b.sequence || (a.sequenceIndex ?? 0) - (b.sequenceIndex ?? 0),
  );
}

function updateJournal(page, batch, normalized) {
  let rows;
  if (normalized && batch.removedItemIds.length === 0 && batch.submissions.length === 0) {
    if (batch.items.length === 0) return { ...page, liveCursor: batch.cursor };
    if (batch.items.length === 1) {
      const item = batch.items[0];
      const index = page.items.findLastIndex((row) => row.itemId === item.itemId);
      const prior = page.items[index];
      if (prior && prior.sequence === item.sequence && prior.sequenceIndex === item.sequenceIndex) {
        const items = currentRevision(prior, item) ? page.items.with(index, item) : page.items;
        return { ...page, items, liveCursor: batch.cursor };
      }
    }
    rows = advanceTail(page.items, batch.items);
  }
  rows ??= orderedRows(page, batch);
  const items = retainLiveItems(rows);
  const evicted = rows.length - items.length;
  const dropped = evicted ? rows.slice(0, evicted) : [];
  if (evicted) retainParentRows(page, dropped, items[0]);
  const subs = new Map((page.submissions ?? []).map((s) => [s.clientMessageId, s]));
  for (const s of batch.submissions) subs.set(s.clientMessageId, s);
  return {
    ...page,
    items,
    ...(evicted || batch.removedItemIds.length
      ? { subagentRoster: retainedRoster(page, dropped, batch.removedItemIds) }
      : {}),
    hasOlder: page.hasOlder || evicted > 0,
    submissions: [...subs.values()].slice(-200),
    liveCursor: batch.cursor,
  };
}

// A live edit can use the current journal revision and sequence. Transport order
// decides between those frames; a different epoch needs a whole new snapshot.
export function mergeEvent(page, event, normalized = false) {
  const prior = page;
  if (event.type === "snapshot" || event.type === "reset") {
    if (!event.page || event.page.sessionId !== event.sessionId || !Array.isArray(event.page.items))
      return null;
    page = { ...event.page, activity: null };
  } else if (event.type === "batch") {
    const batch = event.batch;
    if (
      !page ||
      event.sessionId !== page.sessionId ||
      batch.cursor.epoch !== page.epoch ||
      (page.liveCursor && batch.cursor.sequence < page.liveCursor.sequence)
    )
      return null;
    page = updateJournal(page, batch, normalized);
  } else return null;
  trackParentHistory(prior, page, event.type === "batch" ? event.batch : undefined);
  for (const key of [
    "activity",
    "backgroundTasks",
    "queuedMessages",
    "queuePause",
    "fence",
    "working",
    "actionablePromptIds",
    "asyncQuestionsSkippedThrough",
    "latestTurn",
    "hostNow",
  ])
    if (event[key] !== undefined) page[key] = event[key];
  // Suggestions are ephemeral. A batch at the current cursor may contain only
  // this field. Omission keeps the last value, explicit null retracts it.
  const sameSession = prior && prior.sessionId === page.sessionId && prior.epoch === page.epoch;
  const turnChanged = prior?.latestTurn?.itemId !== page.latestTurn?.itemId;
  if (turnChanged && event.type === "batch" && event.activity === undefined) page.activity = null;
  const next =
    event.type === "batch" && event.promptSuggestion !== undefined
      ? event.promptSuggestion
      : sameSession && !turnChanged
        ? prior.promptSuggestion
        : null;
  page.promptSuggestion = page.working || page.latestTurn?.turn?.state === "running" ? null : next;
  return page;
}

function connectDesktop(code, runtimeId, onDrop) {
  return connectLocal(code, { runtimeId, port: localEndpoint(runtimeId), onDrop });
}

const permanent = (reason) =>
  ["not_permitted", "unauthorized", "invalid_params", "conflict"].includes(reason);

// Match Orca's structured-agent-session-reconnect scheduler. Short-lived
// reconnects count as another failure even if they sent an initial snapshot.
function createRetry(clock, setTimer, clearTimer, again) {
  let timer,
    deliveringSince,
    until = 0,
    delay = 750;
  function pause() {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }
  function reset() {
    pause();
    deliveringSince = undefined;
    delay = 750;
    until = 0;
  }
  function fail(reason, active = true) {
    pause();
    if (deliveringSince !== undefined && clock() - deliveringSince >= 10000) delay = 750;
    deliveringSince = undefined;
    if (permanent(reason)) {
      until = Infinity;
      return;
    }
    const wait = delay;
    until = clock() + wait;
    delay = Math.min(wait * 2, 30000);
    if (!active) return;
    const handle = setTimer(() => {
      if (timer !== handle) return;
      timer = undefined;
      until = 0;
      again();
    }, wait);
    timer = handle;
    timer.unref?.();
  }
  return {
    fail,
    pause,
    reset,
    get rejected() {
      return until === Infinity;
    },
    get pending() {
      return until > 0 && until !== Infinity;
    },
    begin() {
      if (clock() < until) return false;
      pause();
      until = 0;
      return true;
    },
    delivered() {
      deliveringSince ??= clock();
    },
    resume() {
      if (!until || until === Infinity) return;
      reset();
      again();
    },
  };
}

export function createLive(
  orca,
  pair = pairDesktop,
  {
    connect = connectDesktop,
    clock = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    postClock = () => performance.now(),
    setPostTimer = setTimeout,
    clearPostTimer = clearTimeout,
  } = {},
) {
  const visible = new Map(),
    subscriptions = new Map(),
    dirty = new Map();
  const openingNotices = new WeakMap();
  const maySave = orca.grantedCapabilities?.includes("secrets:own") === true;
  let client,
    runtime,
    credential,
    ready,
    offline = false,
    disposed = false,
    inventory,
    generation = 0,
    saved = false;
  function isShown(id) {
    for (const v of visible.values())
      if (v.until > clock() && (id === undefined || v.ids.has(id))) return true;
    return false;
  }
  const hostRetry = createRetry(clock, setTimer, clearTimer, () => {
    if (!disposed && !offline && runtime && isShown()) void ensure(runtime);
  });
  function openingReader(id, panel, ticket, target) {
    const lease = visible.get(panel);
    return (
      ticket?.sole && !ticket.revision && !offline && visible.size === 1 &&
      lease?.confirmed.get(id) === ticket && lease.until > clock() &&
      inventory?.runtimeId === runtime && inventory?.current?.() &&
      sameTarget(inventory.targets.get(id), target)
    );
  }
  // Only the latest read started under the same visible lease may grant output.
  // Reserve it before any inventory or native request can suspend the read.
  function beginRead(id, panel) {
    const lease = visible.get(panel);
    const shown = lease?.ids.has(id) && lease.until > clock();
    const ticket = {
      kind: "pending",
      revision: lease?.confirmed.get(id)?.revision,
      sole: shown && visible.size === 1,
      snapshot() {
        const pending = dirty.get(id);
        const sub = subscriptions.get(id);
        if (
          !ticket.finished && pending?.opening?.ticket === ticket && pending.opening.until > postClock() &&
          pending.revision && pending.revision === sub?.page?.liveRevision &&
          openingReader(id, panel, ticket, sub)
        ) return sub.page;
      },
      finish() {
        if (ticket.finished) return;
        ticket.finished = true;
        const pending = dirty.get(id);
        if (pending?.opening?.ticket === ticket && pending.revision) {
          ticket.releaseAt = Math.min(pending.opening.until, postClock() + gatherMs);
          schedule(ticket.releaseAt);
        }
      },
      current(frame, edge, live) {
        const now = visible.get(panel);
        if (shown && (!now?.ids.has(id) || now.until <= clock())) return false;
        if (shown ? now.confirmed.get(id) !== ticket : now?.confirmed.has(id)) return false;
        const page = subscriptions.get(id)?.page;
        if (frame && page && historyGeneration(frame) !== historyGeneration(page)) return false;
        if (!live) {
          // Native history can be newer than a stalled stream, but a snapshot
          // received while history was in flight may already replace its owner.
          if (!page || (frame?.epoch === page.epoch && frame?.fence === page.fence)) return true;
          return page.epoch === edge?.epoch && page.fence === edge?.fence;
        }
        return (
          !offline && page && page.epoch === frame.epoch &&
          (page.fence === frame.fence || page.fence === edge.fence)
        );
      },
    };
    if (shown) {
      if (dirty.get(id)?.opening) schedule(postClock() + gatherMs);
      lease.confirmed.set(id, ticket);
    }
    return ticket;
  }
  function confirm(id, panel, frame, ticket, projection) {
    const lease = visible.get(panel);
    const sub = subscriptions.get(id);
    const pending = dirty.get(id);
    const catchUp =
      visible.size === 1 &&
      pending?.base?.page === frame &&
      pending?.base?.owner === lease?.confirmed &&
      pending?.revision === sub?.page?.liveRevision;
    if (
      disposed ||
      offline ||
      !lease?.ids.has(id) ||
      lease.until <= clock() ||
      !frame?.liveRevision ||
      (ticket !== undefined && ticket !== lease.confirmed.get(id)) ||
      !sub?.page ||
      (sub.page !== frame && !catchUp) ||
      (inventory &&
        (inventory.runtimeId !== runtime || !sameTarget(inventory.targets.get(id), sub)))
    )
      return;
    const prior = lease.confirmed.get(id);
    const proof = { kind: "links", revision: frame.liveRevision };
    if (!ticket) {
      proof.kind = "frame";
    } else if (ticket.sole && visible.size === 1 && projection?.room > 0 && projection.current?.()) {
      proof.kind = "projection";
      proof.current = projection.current;
      proof.renew = projection.renew;
      proof.room = projection.room;
      proof.rows = new Map();
      if (lease.shellRuns) proof.window = shellWindow(frame, projection);
      if (lease.activities && projection.renew && projection.view) {
        const { ownerToken, scope, activeTurn } = projection.view;
        if (ownerToken && scope && activeTurn) proof.activity = { ownerToken, scope, activeTurn };
      }
      for (const row of projection.entries) {
        if (!row.itemId || row.shortened || row.settled || row.agentKey) continue;
        if (row.kind === "tool" && row.name === "shell" && row.state === "running" &&
            row.output && row.revision)
          proof.rows.set(row.itemId, {
            role: "tool-output", revision: row.revision, offset: row.output.length,
          });
        else if (row.kind === "message" && row.text &&
                 (row.role === "assistant" || row.role === "reasoning"))
          proof.rows.set(row.itemId, { role: row.role, offset: row.text.length });
      }
    }
    lease.confirmed.set(id, proof);
    if (ticket?.sole && lease.openings && sub.page === frame) {
      const notice = openingNotices.get(frame);
      if (notice?.panel === panel) ticket.openingToken = notice.token;
    }
    if (prior?.revision === frame.liveRevision) return;
    if (catchUp) schedule(postClock() + gatherMs);
    else if (visible.size === 1 && pending?.revision === frame.liveRevision) {
      dirty.delete(id);
      if (!dirty.size && !lease.verify) cancelPost();
    }
  }
  let availableAt = -Infinity;
  let pendingPost;
  function cancelPost() {
    if (!pendingPost) return;
    const { handle } = pendingPost;
    pendingPost = undefined;
    clearPostTimer(handle);
  }
  function schedule(at) {
    const due = Math.max(availableAt, at);
    if (disposed || (pendingPost && pendingPost.due <= due)) return;
    cancelPost();
    const pending = { due };
    pendingPost = pending;
    pending.handle = setPostTimer(
      () => {
        if (pendingPost !== pending) return;
        pendingPost = undefined;
        const now = postClock();
        if (now < due) return schedule(due);
        publish(now);
      },
      Math.max(1, Math.ceil(due - postClock())),
    );
    pending.handle?.unref?.();
  }
  function renewalWindow() {
    // A neighbouring pane can advance a run, but not the global post limit.
    const wait = Math.floor(availableAt - postClock());
    return Math.max(gatherMs, Math.min(postIntervalMs, wait));
  }
  function wake(id, append, revision, before, batch) {
    if (disposed) return;
    const previous = dirty.get(id);
    const lease = visible.size === 1 ? visible.values().next().value : undefined;
    const proof = lease?.confirmed.get(id);
    if (append?.role === "activity" && !proof?.activity) append = undefined;
    const patch = previous ? joinAppend(previous.patch, append) : append;
    const sub = subscriptions.get(id);
    let run, completion;
    if (
      lease?.shellRuns && proof?.window && lease.ids.has(id) &&
      !offline && lease.until > clock() && sub?.page && before &&
      (previous ? previous.runProof === proof || previous.patch : proof.revision === before.liveRevision)
    ) {
      const held = previous?.completion;
      const step = batch && !append && shellStep(before, sub.page, batch, held);
      if (!held && batch && !append && !step) {
        completion = shellCompletion(before, sub.page, batch);
        if (completion) completion.pending = previous;
      }
      run = mergeRun(held ? held.pending : previous, step, append);
      if (run && run.from !== proof.revision) run = undefined;
      if ((run || completion) && !previous && inventory?.current?.()) proof.renew(renewalWindow());
    }
    // A repeat read carries the previous revision but has no grant yet. Keep
    // its exact base so confirm() can catch up if that read wins the race.
    const confirmed = patch && proof?.kind !== "pending" && proof?.revision === patch.from;
    // Recheck within the existing wait for delivery. A slow or failed
    // check still publishes the ID alone, and grid.read shares the pending tail.
    if (
      confirmed && !previous && proof.renew && !offline && lease.until > clock() &&
      inventory?.current?.() && matchesProjection(proof, patch)
    ) proof.renew(renewalWindow());
    let base;
    if (patch && !confirmed && lease?.ids.has(id))
      base = previous ? previous.base : { page: before, owner: lease.confirmed };
    // Joining more text does not give a displaced suffix another retry.
    let opening = sub?.opening;
    if (opening && revision) {
      sub.opening = undefined;
      if (opening.ticket.finished || batch?.type !== "snapshot") opening = undefined;
    }
    dirty.set(id, {
      patch, run, completion, runProof: run || completion ? proof : undefined,
      revision, base, opening, deferred: previous?.deferred,
    });
    const after = (run ? sub.runAfter : confirmed ? undefined : sub?.readAfter) ?? -Infinity;
    schedule(Math.max(postClock() + gatherMs, after));
  }
  function granted(proof, patch, bytes) {
    if (proof?.kind === "frame") return patch.role === "assistant" || patch.role === "reasoning";
    if (proof?.kind !== "projection") return false;
    return bytes <= proof.room && matchesProjection(proof, patch) && proof.current();
  }
  function matchesProjection(proof, patch) {
    if (patch.role === "activity") return !!proof.activity;
    const row = proof.rows.get(patch.itemId);
    return (
      row?.role === patch.role &&
      row.offset === patch.offset &&
      (patch.role !== "tool-output" || row.revision === patch.fromRevision)
    );
  }
  let nextFirst;
  function deliveryOrder() {
    if (nextFirst === undefined) return [...dirty];
    const ordered = [...dirty];
    const start = ordered.findIndex(([id]) => id === nextFirst);
    nextFirst = undefined;
    if (start > 0) ordered.push(...ordered.splice(0, start));
    const retry = [], fresh = [];
    for (const entry of ordered) (entry[1].deferred ? retry : fresh).push(entry);
    return retry.concat(fresh);
  }
  function publish(now) {
    const [panel, lease] = visible.size === 1 ? visible.entries().next().value : [];
    const allowText =
      !offline && lease && lease.until > clock() && orca.panels?.post &&
      (!inventory?.current || inventory.current());
    const ids = [];
    const appends = [];
    const prepared = [];
    const checks = [];
    const refresh = [];
    // Rapid tab replacement can leave IDs for many retired subscriptions.
    // Even 1,024 maximum-length IDs fit with room left for current updates.
    const batch = deliveryOrder();
    if (batch.length > 1024) batch.length = 1024;
    let next = batch.length < dirty.size ? now : Infinity;
    // A post has no acknowledgement. Check just the revision after the
    // last patch. A full read supersedes this proof and cancels the check.
    if (lease?.verify) {
      for (const [id, proof] of lease.confirmed) {
        const at = proof.verifyAt;
        if (at === undefined) continue;
        if (at > now && !dirty.has(id)) {
          next = Math.min(next, at);
          continue;
        }
        delete proof.verifyAt;
        if (dirty.has(id)) continue;
        const revision = subscriptions.get(id)?.page?.liveRevision;
        if (revision && revision === proof.revision) checks.push({ id, revision });
        // A final ID-only invalidation was never followed by a read.
        else if (revision) ids.push(id);
      }
    }
    // Once one run is due, pack other ready commands in the same post.
    // Otherwise two staggered deadlines can cost each pane two post intervals.
    const runDue = batch.some(
      ([id, change]) => change.run && !(subscriptions.get(id)?.runAfter > now),
    );
    const packedIds = ids.concat(batch.map(([id]) => id));
    for (const check of checks) packedIds.push(check.id);
    let room = appendRoom(packedIds, batch.some(([, change]) => change.run), checks);
    for (const [id, update] of batch) {
      const sub = subscriptions.get(id);
      const opening = update.opening;
      const releaseAt = opening?.ticket.releaseAt ?? opening?.until;
      if (releaseAt > now && openingReader(id, panel, opening.ticket, sub)) {
        next = Math.min(next, releaseAt);
        continue;
      }
      const { patch } = update;
      const proof = lease?.confirmed.get(id);
      if (
        allowText && lease.shellRuns && lease.ids.has(id) && update.run && proof?.window &&
        proof === update.runProof && proof.revision === update.run.from &&
        sub?.page?.liveRevision === update.run.to &&
        proof.current()
      ) {
        if (!runDue && sub.runAfter > now) {
          next = Math.min(next, sub.runAfter);
          continue;
        }
        const part = projectRun(id, proof, update.run, sub.page);
        if (part) {
          const bytes = part.bytes + (prepared.length ? 1 : 0);
          if (bytes < room) {
            room -= bytes;
            prepared.push({ ...part, proof });
            ids.push(id);
            dirty.delete(id);
            continue;
          }
          if (part.bytes < appendRoom([id], true)) {
            nextFirst ??= id;
            if (!update.deferred) {
              update.deferred = true;
              next = now;
              continue;
            }
          }
        }
      }
      if (
        allowText &&
        patch &&
        lease.ids.has(id) &&
        lease.confirmed.get(id)?.revision === patch.from &&
        sub?.page?.liveRevision === patch.to
      ) {
        const candidate = patch.role === "activity"
          ? { id, ...patch, ...proof.activity }
          : { id, ...patch };
        const single = Buffer.byteLength(JSON.stringify(candidate));
        const bytes = single + (appends.length ? 1 : 0);
        // Even if the stream is newer, the target row must be in the granted page.
        // The wire patch bounds the growth of its projected JSON entry.
        if (bytes < room && granted(proof, patch, bytes)) {
          room -= bytes;
          appends.push({ patch: candidate, bytes, proof });
          ids.push(id);
          dirty.delete(id);
          continue;
        }
        // Only a valid suffix displaced by another pane may wait one post.
        // Recheck its grant and size on delivery. On a second miss, send the
        // ID as usual and start the next burst with the first displaced pane.
        if (
          (appends.length || prepared.length) && bytes >= room && single < appendRoom([id]) &&
          granted(proof, patch, single)
        ) {
          nextFirst ??= id;
          if (!update.deferred) {
            update.deferred = true;
            next = now; // schedule() enforces the gap from the actual post.
            continue;
          }
        }
      }
      if (sub?.readAfter > now) {
        update.completion = undefined;
        if (
          update.deferred || !allowText || !lease.ids.has(id) ||
          update.base?.owner !== lease.confirmed
        ) {
          update.patch = undefined;
          update.run = update.runProof = undefined;
          update.base = undefined;
        }
        next = Math.min(next, sub.readAfter);
        continue;
      }
      if (sub) refresh.push({ id, sub, retry: update.retry, opening, revision: update.revision });
      ids.push(id);
      dirty.delete(id);
    }
    if (ids.length || checks.length) {
      const postedAt = postClock();
      availableAt = postedAt + postIntervalMs;
      // A large UTF-8 batch can cross a lease or fence deadline while packing.
      const current = (id, to, proof) =>
        lease.confirmed.get(id) === proof &&
        subscriptions.get(id)?.page?.liveRevision === to &&
        (proof.kind === "frame" || proof.current());
      const mayDeliver =
        allowText && visible.size === 1 && visible.get(panel) === lease &&
        lease.until > clock() && !offline && (!inventory?.current || inventory.current());
      const suffixes = mayDeliver
        ? appends.filter(({ patch, proof }) => current(patch.id, patch.to, proof))
        : [];
      const runs = mayDeliver
        ? prepared.filter(({ run, proof }) => current(run.id, run.to, proof))
        : [];
      const confirmed = mayDeliver
        ? checks.filter(({ id, revision }) => {
            const proof = lease.confirmed.get(id);
            return proof?.revision === revision && current(id, revision, proof);
          })
        : [];
      function arrangeCheck(proof) {
        if (!lease?.verify || proof?.kind !== "projection") return;
        proof.verifyAt = postedAt + verifyAfterMs;
        next = Math.min(next, proof.verifyAt);
      }
      const openings = [];
      for (const { id, sub, retry, opening, revision } of refresh) {
        sub.readAfter = postedAt + refreshIntervalMs;
        if (!retry) arrangeCheck(lease?.confirmed.get(id));
        if (
          mayDeliver && lease.openings && opening && revision && sub.page?.liveRevision === revision &&
          openingReader(id, panel, opening.ticket, sub)
        ) {
          const token = randomUUID();
          const bytes = Buffer.byteLength(JSON.stringify({ id, token })) +
            (openings.length ? 1 : ',"openings":[]'.length);
          if (bytes <= room) {
            room -= bytes;
            openings.push({ id, token });
            openingNotices.set(sub.page, { panel, token });
          }
        }
      }
      function post(data, route) {
        try {
          if (route) orca.panels.post("grid.changed", data, route);
          else orca.panels?.post("grid.changed", data);
          return true;
        } catch {
          // A rejected post must not commit a revision. Retry only an ID
          // and at most once. The regular poll remains the last fallback.
          for (const [id, update] of batch) {
            if (update.retry || dirty.has(id) || !subscriptions.has(id) || disposed) continue;
            dirty.set(id, { retry: true });
            next = Math.min(next, availableAt);
          }
          return false;
        }
      }
      if (suffixes.length || runs.length || confirmed.length || openings.length) {
        const data = { ids };
        if (confirmed.length) {
          for (const check of confirmed) ids.push(check.id);
          data.checks = confirmed;
        }
        if (suffixes.length) data.appends = suffixes.map(({ patch }) => patch);
        if (runs.length) data.runs = runs.map(({ run }) => run);
        if (openings.length) data.openings = openings;
        if (!post(data, { panel })) {
          if (next < Infinity) schedule(next);
          return;
        }
        for (const part of runs) {
          const { id, from, rows } = part.run;
          const proof = lease.confirmed.get(id);
          if (proof !== part.proof || proof.revision !== from || !proof.window) continue;
          advanceRun(proof, part);
          arrangeCheck(proof);
          const sub = subscriptions.get(id);
          if (sub) sub.runAfter = rows.length > 2 ? postedAt + busyRunIntervalMs : undefined;
        }
        for (const { patch, proof, bytes } of suffixes) {
          if (proof !== lease.confirmed.get(patch.id) || proof.revision !== patch.from) continue;
          if (proof.rows) proof.room -= bytes;
          proof.revision = patch.to;
          arrangeCheck(proof);
          const row = proof.rows?.get(patch.itemId);
          if (row) {
            row.offset += patch.text.length;
            if (patch.role === "tool-output") row.revision = patch.revision;
            if (proof.window?.ids.at(-1) === patch.itemId) proof.window.revision = row.revision;
          }
        }
      } else if (ids.length) post({ ids });
    }
    if (next < Infinity) schedule(next);
  }
  function stop(id) {
    if (nextFirst === id) nextFirst = undefined;
    const sub = subscriptions.get(id);
    if (!sub) return;
    subscriptions.delete(id);
    retireParentHistory(sub.page);
    sub.retry.pause();
    sub.dispose?.();
    wake(id);
  }
  function shutdown() {
    generation++;
    hostRetry.pause();
    for (const id of subscriptions.keys()) stop(id);
    client?.close();
    client = undefined;
    ready = undefined;
  }
  function prune() {
    const now = clock();
    for (const [panel, v] of visible) if (v.until <= now) visible.delete(panel);
    for (const id of subscriptions.keys()) if (!isShown(id)) stop(id);
    if (!visible.size) {
      hostRetry.pause();
      if (ready && !client && !configuring && !attempt) shutdown();
    }
  }
  const cleanup = setInterval(prune, 5000);
  cleanup.unref?.();
  function invalidateAppends() {
    // Two panels may still finish their own reads, but neither may redirect
    // a pending suffix to the last remaining panel.
    for (const lease of visible.values())
      for (const [id, proof] of lease.confirmed) {
        if (proof.kind === "pending") {
          proof.sole = false;
          if (dirty.get(id)?.opening) schedule(postClock() + gatherMs);
        } else lease.confirmed.set(id, { kind: "links", revision: proof.revision });
      }
  }
  function show({ ids, shellRuns, activities, openings, verify }, panel) {
    if (
      !panel ||
      !Array.isArray(ids) ||
      ids.length > MAX_PANES ||
      !ids.every((id) => typeof id === "string" && /^[\w-]{8,128}$/.test(id))
    )
      throw failure("invalid_params");
    if (disposed) throw failure("cancelled");
    // Expire old leases before renewing, including after the Mac wakes.
    prune();
    const wasShown = isShown();
    if (ids.length) {
      const confirmed = visible.get(panel)?.confirmed ?? new Map();
      for (const id of confirmed.keys()) if (!ids.includes(id)) confirmed.delete(id);
      for (const proof of confirmed.values()) {
        if (shellRuns !== true) delete proof.window;
        if (activities !== true) delete proof.activity;
        if (verify !== true) delete proof.verifyAt;
      }
      visible.set(panel, {
        ids: new Set(ids), until: clock() + 30000, confirmed,
        shellRuns: shellRuns === true, activities: activities === true,
        openings: openings === true, verify: verify === true,
      });
    } else visible.delete(panel);
    prune();
    if (visible.size > 1) invalidateAppends();
    if (!wasShown && ids.length && !offline) hostRetry.resume();
    return {};
  }
  async function secureStorage() {
    if (!maySave) return false;
    try {
      return (await orca.host.call("secrets.protection")).status === "os-keyring";
    } catch {
      return false;
    }
  }
  async function remembered() {
    return (await orca.storage?.get(rememberKey)) === true;
  }
  async function configured() {
    // A missing or unreadable secret must still expose Disconnect and block new grants.
    return !!(client || credential || saved || (await remembered().catch(() => true)));
  }
  function restoreFailure(code) {
    hostRetry.fail(code, !disposed && !offline && isShown());
    if (hostRetry.rejected) for (const v of visible.values()) for (const id of v.ids) wake(id);
  }
  async function forget() {
    const removed = await Promise.allSettled([
      orca.storage?.delete(rememberKey),
      maySave && orca.secrets.delete(secretKey),
    ]);
    if (removed.some((result) => result.status === "rejected")) throw failure("unavailable");
    saved = false;
  }
  async function start(runtimeId, manual, remember) {
    const seq = generation;
    if (!manual && credential === undefined && maySave) {
      if (!(await remembered())) {
        if (seq === generation) credential = null;
        return;
      }
      if (seq !== generation) return;
      if (!(await secureStorage())) throw failure("unavailable");
      if (seq !== generation) return;
      const stored = await orca.secrets.get(secretKey);
      if (seq !== generation) return;
      credential =
        typeof stored === "string" && stored.startsWith("grid-local-v1:") ? stored : null;
      saved = !!credential;
    }
    const code = manual || credential;
    if (!code) return;
    const result = await connect(code, runtimeId, (reason) => {
      if (seq !== generation) return;
      shutdown();
      restoreFailure(reason);
    });
    if (seq !== generation) {
      result.close();
      return;
    }
    client = result;
    credential = client.credential;
    if (manual && maySave) {
      try {
        const persist = remember && (await secureStorage());
        if (generation !== seq) return;
        if (persist) {
          await orca.secrets.set(secretKey, credential);
          if (generation !== seq) return;
          await orca.storage.set(rememberKey, true);
          saved = true;
        } else if (!remember && (saved || (await remembered())) && generation === seq)
          await forget();
        else saved = false;
      } catch {
        saved = false;
      }
    }
    for (const [panel, v] of visible) {
      for (const id of v.ids) {
        const ticket = v.confirmed.get(id);
        const intent = ticket?.restore;
        if (manual || intent?.generation !== seq || !openingReader(id, panel, ticket, intent.target)) {
          wake(id);
          continue;
        }
        delete ticket.restore;
        watch(id, intent.target, panel, ticket);
        const sub = subscriptions.get(id);
        if (sub?.page || dirty.has(id)) continue;
        wake(id);
      }
    }
  }
  function ensure(runtimeId, code, remember = false) {
    if (disposed) throw failure("cancelled");
    if (!runtimeId) throw failure("unavailable");
    if (inventory && inventory.runtimeId !== runtimeId) throw failure("conflict");
    if (runtimeId !== runtime || code) {
      shutdown();
      runtime = runtimeId;
      if (code || !hostRetry.rejected) hostRetry.reset();
    }
    if (
      !client &&
      !ready &&
      (credential || code || (maySave && credential === undefined)) &&
      hostRetry.begin()
    ) {
      const seq = ++generation;
      ready = start(runtimeId, code, remember)
        .catch((e) => {
          // Pairing tickets are single-use. Only retry a verified runtime credential.
          if (generation === seq && !code) restoreFailure(e?.code);
          if (code)
            throw failure(
              ["invalid_params", "conflict", "not_permitted"].includes(e?.code)
                ? e.code
                : "unavailable",
            );
        })
        .finally(() => {
          if (generation === seq) ready = undefined;
        });
    }
    return ready;
  }
  const sameTarget = (a, b) =>
    !!a && !!b && a.sessionId === b.sessionId && a.worktreeId === b.worktreeId &&
    a.agent === b.agent && a.generation === b.generation;
  function watch(id, target, caller, ticket) {
    const lease = visible.get(caller);
    if (
      disposed ||
      !target?.runtimeId ||
      !target.sessionId ||
      !lease?.ids.has(id) ||
      lease.until <= clock()
    )
      return;
    if (
      inventory &&
      (inventory.runtimeId !== target.runtimeId || !sameTarget(inventory.targets.get(id), target))
    )
      return;
    const prior = subscriptions.get(id);
    if (prior && runtime === target.runtimeId && sameTarget(prior, target)) {
      const pending = dirty.get(id);
      if (
        pending?.opening?.ticket.finished && pending.revision &&
        pending.revision === prior.page?.liveRevision && openingReader(id, caller, ticket, target)
      ) pending.opening.ticket = ticket;
      return prior.page;
    }
    stop(id);
    if (offline) return;
    void ensure(target.runtimeId);
    const first = openingReader(id, caller, ticket, target);
    if (!client) {
      if (first && ready) ticket.restore = { generation, target: { ...target } };
      return;
    }
    if (subscriptions.size >= 24) return;
    const owner = client;
    const sub = {
      sessionId: target.sessionId,
      worktreeId: target.worktreeId,
      agent: target.agent,
      generation: target.generation,
      page: null,
      opening: first ? { ticket, until: postClock() + refreshIntervalMs } : undefined,
      stream: 0,
      retry: createRetry(clock, setTimer, clearTimer, subscribe),
    };
    const current = () => !disposed && subscriptions.get(id) === sub && client === owner;
    function subscribe() {
      if (!current() || !isShown(id) || offline || !sub.retry.begin()) return;
      const stream = ++sub.stream;
      const decode = createAgentSessionTextAppendReader(owner.appendRules ?? {});
      let normalized = false;
      function lost(reason) {
        if (!current() || sub.stream !== stream) return;
        sub.stream++;
        sub.dispose?.();
        sub.dispose = undefined;
        retireParentHistory(sub.page);
        sub.page = null;
        sub.opening = undefined;
        sub.retry.fail(reason, !offline && isShown(id));
        wake(id);
      }
      try {
        const dispose = owner.subscribe(target.sessionId, (wire) => {
          if (!current() || sub.stream !== stream) return;
          try {
            const packet = admittedEvent(sub.page, wire);
            const event = packet && decode(packet);
            if (!event || event.sessionId !== target.sessionId || !intactAppends(packet, event))
              return lost();
            const change = sameCursorBatch(sub.page, wire);
            const unchanged = change === "unchanged";
            const next = unchanged ? sub.page : mergeEvent(sub.page, event, normalized);
            if (!next) return lost();
            hostRetry.delivered();
            sub.retry.delivered();
            if (unchanged) {
              if (event.hostNow !== undefined) next.hostNow = event.hostNow;
              return;
            }
            normalized = event.type === "batch";
            next.liveRevision = randomUUID();
            const prior = sub.page;
            let append;
            if (packet === wire)
              append = change === "activity"
                ? activityAppend(prior, next)
                : replyAppend(prior, next, event);
            sub.page = next;
            wake(id, append, next.liveRevision, prior, packet === wire ? event : undefined);
          } catch {
            lost();
          }
        });
        if (current() && sub.stream === stream) sub.dispose = dispose;
        else dispose?.();
      } catch (error) {
        lost(error?.code);
      }
    }
    subscriptions.set(id, sub);
    subscribe();
    return sub.page;
  }
  function reconcile(runtimeId, targets, current) {
    if (disposed) return;
    if (attempt && runtimeId !== attempt.runtimeId) attempt.controller.abort();
    inventory = { runtimeId, targets, current };
    const back = offline;
    offline = false;
    if (runtime && runtimeId !== runtime) {
      shutdown();
      runtime = runtimeId;
      if (!hostRetry.rejected) hostRetry.reset();
      if (runtime && isShown()) void ensure(runtime);
    }
    for (const [id, sub] of subscriptions) {
      if (!sameTarget(targets.get(id), sub)) stop(id);
      else if (back) sub.retry.resume();
    }
    if (back && isShown()) hostRetry.resume();
  }
  function hostUnavailable() {
    if (disposed) return;
    offline = true;
    invalidateAppends();
    hostRetry.pause();
    for (const sub of subscriptions.values()) sub.retry.pause();
  }
  let configuring = false,
    attempt,
    issue;
  const welcome = createWelcome(orca.storage, {
    isBusy: () => !!(configuring || attempt || client || credential || saved),
    remembered,
    secureStorage,
  });
  async function beginPairing(runtimeId, remember) {
    if (!runtimeId || process.platform !== "darwin") throw failure("not_available");
    if (attempt) return;
    await ensure(runtimeId);
    if (await configured()) {
      issue = "already_linked";
      return;
    }
    if (disposed || runtime !== runtimeId) throw failure("cancelled");
    issue = undefined;
    const controller = new AbortController();
    attempt = { runtimeId, controller };
    void pair(runtimeId, controller.signal, async (link) => {
      if (controller.signal.aborted || runtime !== runtimeId || credential || client || saved)
        throw failure("conflict");
      await ensure(runtimeId, link, remember);
      if (!client) throw failure("unavailable");
    })
      .catch((error) => {
        issue = error.code;
      })
      .finally(() => {
        attempt = undefined;
      });
  }
  async function configure(input, runtimeId) {
    if (disposed) throw failure("cancelled");
    if (configuring) throw failure("conflict");
    configuring = true;
    try {
      return await change(input, runtimeId);
    } finally {
      configuring = false;
    }
  }
  async function change(input, runtimeId) {
    if (attempt && !["auto", "status"].includes(input?.action)) throw failure("busy");
    if (input?.action === "auto") {
      if (input.code !== undefined || typeof input.remember !== "boolean")
        throw failure("invalid_params");
      await beginPairing(runtimeId, input.remember);
    } else if (input?.action === "disconnect") {
      issue = undefined;
      shutdown();
      hostRetry.reset();
      credential = null;
      await forget();
      await welcome.finish().catch(() => {});
    } else if (input?.action === "connect") {
      if (
        typeof input.code !== "string" ||
        !input.code.startsWith("orca://pair?") ||
        input.code.length > 32768
      )
        throw failure("invalid_params");
      issue = undefined;
      await ensure(runtimeId, input.code, input.remember === true);
      if (!client) throw failure("unavailable");
    } else if (input?.action !== "status") throw failure("invalid_params");
    else if (!attempt && !client && runtimeId) await ensure(runtimeId);
    const canSave = await secureStorage();
    const hasConnection = await configured();
    const problem =
      hasConnection && !client
        ? hostRetry.pending && isShown()
          ? "reconnecting"
          : "restore_failed"
        : issue;
    return {
      connected: !!client,
      saved,
      canSave,
      configured: hasConnection,
      auto: process.platform === "darwin" && !hasConnection,
      ...(attempt ? { issue: "pending" } : !client && problem ? { issue: problem } : {}),
    };
  }
  return {
    show,
    welcome: welcome.request,
    watch,
    beginRead,
    confirm,
    confirmedFrame(id, target, panel) {
      const lease = visible.get(panel);
      const sub = subscriptions.get(id);
      if (
        !disposed &&
        !offline &&
        sub?.page?.liveRevision &&
        runtime === target.runtimeId &&
        sameTarget(sub, target) &&
        lease?.until > clock() &&
        lease.ids.has(id) &&
        lease.confirmed.get(id)?.revision === sub.page.liveRevision
      )
        return sub.page;
    },
    reconcile,
    offline: hostUnavailable,
    configure,
    dispose: () => {
      disposed = true;
      visible.clear();
      dirty.clear();
      inventory = undefined;
      attempt?.controller.abort();
      clearInterval(cleanup);
      shutdown();
      cancelPost();
      credential = null;
    },
  };
}
