import { historyBoundary } from "./older.mjs";
import { transcriptItems } from "./steer.mjs";
import { workerList } from "./worker-list.mjs";
import {
  agentRow,
  historyItem,
  rosterFor,
  embeddedRows,
  isAgentNotice,
} from "./history-detail.mjs";
import { questionReceipt } from "./questions.mjs";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { cardsFor, queueParams, fingerprint } from "./queue-model.mjs";
import { toolImages } from "./images.mjs";
import { stripSentImagePromptMarkers } from "./image-markers.mjs";
import { splitFiles, formatFile } from "./file-refs.mjs";
import { visualLines, withoutPendingVisual } from "./visual-lines.mjs";
import { readSkillRefs, resolveSkills, sameTargetGeneration } from "./skill-refs.mjs";
import { validAgentId } from "./catalog.mjs";
import { actionKey, chatScope, tail, withCurrentTarget } from "./session-scope.mjs";

export { chatScope, tail };

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function refuse(code = "conflict") {
  throw Object.assign(new Error(code), { code });
}

// CLI session ids survive /clear. The pane key identifies the conversation presently in the tab.
export function localTargets(data) {
  const map = new Map();
  if (typeof data.runtimeId !== "string" || !data.runtimeId) return map;
  for (const row of data.agents) {
    if (row?.kind !== "chat") continue;
    const id = row.orcaSessionId;
    const match = /^structured-agent-session-([a-zA-Z0-9_-]{8,128}):([0-9a-f-]{36})$/.exec(
      row.paneKey,
    );
    if (!match || row.hostId !== "local") {
      map.set(id, null);
      continue;
    }
    const sessionId = match[1];
    const h = createHash("sha256").update(sessionId).digest("hex");
    const leaf = [
      h.slice(0, 8),
      h.slice(8, 12),
      "4" + h.slice(13, 16),
      "a" + h.slice(17, 20),
      h.slice(20, 32),
    ].join("-");
    const prior = map.get(id);
    if (
      leaf !== match[2] ||
      (map.has(id) &&
        (prior?.sessionId !== sessionId ||
          prior.worktreeId !== row.worktreeId ||
          prior.agent !== row.agent))
    )
      map.set(id, null);
    else
      map.set(id, {
        runtimeId: data.runtimeId,
        sessionId,
        agent: row.agent,
        worktreeId: row.worktreeId,
      });
  }
  return map;
}

function filePath(path) {
  return (
    typeof path === "string" &&
    !!path.trim() &&
    path.length <= 4096 &&
    !/[\x00-\x1f\x7f]/.test(path) &&
    !/^\d+ files?$/.test(path)
  );
}

export function changedFiles(paths, patch) {
  const deleted = new Set();
  if (typeof patch === "string") {
    for (const match of patch.matchAll(/^--- (.+)\r?\n\+\+\+ \/dev\/null\s*$/gm)) {
      deleted.add(match[1].trim().replace(/^a\//, ""));
    }
    if (paths.length === 1 && /^deleted file mode /m.test(patch)) deleted.add(paths[0]);
  }
  return paths
    .filter(filePath)
    .slice(0, 100)
    .map((path) => ({ path, deleted: deleted.has(path) }));
}

function toolFile(body) {
  if (body.mcpIdentity || body.state !== "completed" || body.endedAs) return;
  const input = body.input;
  const file = input?.file_path ?? input?.filePath ?? input?.path ?? input?.absolute_path;
  if (!filePath(file)) return;
  if (/^(read|read_file|view_file)$/i.test(body.name)) return { file };
  if (
    /^(write|edit|str_replace|write_to_file|write_file|edit_file|replace_file_content|multiedit)$/i.test(
      body.name,
    )
  )
    return { changed: changedFiles([file]) };
}

function projectItem(item, prompts, imageRef, attachments, roster, streaming) {
  if (item.agentId != null) return agentRow(item, roster);
  const b = item.body;
  if (isAgentNotice(b)) return { kind: "subagent" };
  if (b.kind === "message") {
    if (!["user", "assistant", "system", "reasoning"].includes(b.role)) return;
    const images = b.blocks.filter((block) => block.type === "image-ref").map(imageRef);
    const raw = b.blocks
      .filter((block) => block.type === "text")
      .map((block) =>
        b.role === "user" && images.length
          ? stripSentImagePromptMarkers(block.text, images.length)
          : block.text,
      )
      .join("\n");
    const source =
      streaming && b.role === "assistant" && b.completedAt == null
        ? withoutPendingVisual(raw)
        : raw;
    const text = source.trim();
    if (text || images.length) {
      const body = b.role === "user" && attachments ? attachments(text, images.length) : { text };
      const visuals =
        b.role === "assistant" && item.itemId && !item.shortened && visualLines(source);
      return {
        kind: "message",
        role: b.role,
        text: body.text,
        images,
        ...(visuals ? { visuals } : {}),
        ...(body.files?.length ? { files: body.files } : {}),
      };
    }
    return embeddedRows(item);
  }
  if (b.kind === "diff") {
    const paths = Array.isArray(b.paths) && b.paths.length ? b.paths : [b.path];
    return {
      kind: "tool",
      name: "Diff",
      state: "completed",
      detail: b.path,
      output: b.patch?.head,
      changed: changedFiles(paths, b.patch?.head),
    };
  }
  if (b.kind === "tool-call") {
    const input = b.input;
    const command = input?.command ?? input?.cmd;
    const detail =
      typeof command === "string"
        ? command
        : typeof input === "string"
          ? input
          : input
            ? JSON.stringify(input)
            : "";
    return {
      kind: "tool",
      ...toolFile(b),
      images: toolImages(b).map(imageRef),
      name: b.name,
      state: b.endedAs ?? b.state,
      detail,
      output: b.output?.head,
    };
  }
  if (
    b.kind === "status" &&
    !b.turnLifecycle &&
    !["history-catch-up", "poisoned-session"].includes(b.presentation) &&
    typeof b.text === "string" &&
    b.text.trim()
  )
    return b.tone === "error"
      ? { kind: "error", text: b.text }
      : { kind: "message", role: "system", text: b.text };
  if (b.kind === "approval" || b.kind === "question") {
    const text =
      b.kind === "approval"
        ? b.title
        : b.questions?.map((q) => q.question).join("\n") || b.question;
    return {
      kind: b.kind,
      text,
      pending: b.resolution?.state === "pending" && prompts.has(item.itemId),
      receipt: questionReceipt(b),
    };
  }
}

function queueView(target, page, imageRef, attachments) {
  const cards = cardsFor(page.queuedMessages, target.sessionId, {
    queuePaused: !!page.queuePause,
    submissions: page.submissions,
    agentWorking: page.working,
    attachments,
  });
  if (!Number.isSafeInteger(page.fence) || page.fence < 1 || !page.epoch) refuse("unavailable");
  const key = actionKey(target, page);
  const messages = page.queuedMessages;
  const blocked =
    typeof page.working !== "boolean" ||
    !Array.isArray(page.actionablePromptIds) ||
    page.actionablePromptIds.length > 0;
  const origins = new Map(messages?.map((item) => [item.messageId, item]));
  for (const card of cards) {
    const origin = origins.get(card.id);
    if (
      card.editable &&
      !card.targetAgent &&
      validAgentId(origin.targetAgent) &&
      origin.targetAgent !== target.agent
    )
      card.editAgent = origin.targetAgent;
    if (card.images && imageRef)
      card.imageRefs = origin.body.blocks
        .filter((b) => b.type === "image-ref")
        .map((block) => imageRef(block, { itemId: origin.messageId }));
    if (
      card.editable &&
      !blocked &&
      (!origin.targetAgent || origin.targetAgent === target.agent) &&
      (!page.working || target.agent === "codex")
    )
      card.sendable = true;
  }
  const head = messages?.[0];
  if (
    page.queuePause &&
    page.working === false &&
    !blocked &&
    cards.length &&
    cards.length === messages.length &&
    cards.every((card) => card.removable)
  )
    cards[0].pauseKey = hash([
      key,
      page.queuePause.reason,
      cards.map((card) => [card.id, card.fingerprint]),
    ]);
  if (
    cards.length >= 2 &&
    cards.length === messages.length &&
    typeof head?.batchRevision === "string" &&
    head.batchRevision
  ) {
    cards[0].batchKey = head.batchRevision;
    cards[0].batchReady =
      page.working === false &&
      !blocked &&
      !head.batchBlock &&
      cards.every((card) => card.sendable && !origins.get(card.id).paused);
  }
  return { key, cards, ...(page.queuePause ? { pause: page.queuePause.reason } : {}) };
}

const currentTurnKey = (target, page) => {
  const turn = page.latestTurn?.turn;
  return (
    turn?.state === "running" &&
    turn.turnId &&
    page.working &&
    page.fence > 0 &&
    hash([actionKey(target, page), turn.turnId])
  );
};
export async function stopTurn(call, target, key, signal) {
  if (!target || !key || !call) refuse();
  const page = await tail(call, target, 1, signal);
  if (currentTurnKey(target, page) !== key) refuse();
  const method = "agentSession.cancel",
    fields = { turnId: page.latestTurn.turn.turnId };
  const envelope = {
    sessionId: target.sessionId,
    clientOperationId: Date.now() + "-" + randomUUID().replaceAll("-", ""),
    expectedRuntimeFence: page.fence,
    payloadFingerprint: fingerprint(method, target.sessionId, fields),
  };
  const result = await withCurrentTarget(target, signal, () =>
    call(target.runtimeId, method, { envelope, ...fields }, signal),
  );
  if (!result?.ok || !result.value?.cancelled || result.value.turnId !== fields.turnId) refuse();
  return { stopped: true };
}
// The first live snapshot can arrive during the native history read. Only
// promote that exact view. A cursor alone cannot identify uncheckpointed text.
function sameInitialHistory(page, live) {
  const cursor = page.liveCursor ?? page.window?.nextCursor;
  if (
    page.sessionId !== live.sessionId || page.epoch !== live.epoch ||
    !page.epoch || page.fence !== live.fence || page.fence <= 0 ||
    !cursor || cursor.epoch !== page.epoch || !Number.isSafeInteger(cursor.sequence) ||
    cursor.sequence < 0 || !isDeepStrictEqual(cursor, live.liveCursor ?? live.window?.nextCursor)
  ) return false;
  for (const field of [
    "working", "latestTurn", "queuedMessages", "queuePause", "actionablePromptIds",
    "asyncQuestionsSkippedThrough", "submissions", "hasOlder", "hasNewer", "items",
  ]) if (!isDeepStrictEqual(page[field], live[field])) return false;
  return true;
}

// A stop can advance the host fence after the last streamed batch. Refresh the
// write context separately, leaving the uncheckpointed transcript intact.
export function liveContext(call) {
  const cache = new Map();
  function query({ runtimeId, sessionId }, key, at, initial) {
    const observed = cache.get(sessionId)?.observed;
    if (!cache.has(sessionId) && cache.size >= 24) cache.delete(cache.keys().next().value);
    const entry = { key, at, observed };
    cache.set(sessionId, entry);
    const read = initial ? Promise.resolve(initial) : tail(call, { runtimeId, sessionId }, 1);
    entry.pending = read
      .then((page) => {
        const { epoch, fence, working, queuePause, latestTurn } = page;
        entry.observed = { epoch, fence };
        entry.completedAt = Date.now();
        return { epoch, fence, working, paused: !!queuePause, turn: latestTurn?.turn?.turnId };
      })
      .catch(() => null);
    return entry;
  }
  // Keep only scalar identities and the tail check. The live page may contain the entire transcript.
  function approval({ runtimeId, sessionId }, slot, expected, ttl) {
    const fenceCurrent = () => {
      const age = Date.now() - slot.at;
      return cache.get(sessionId) === slot && age >= 0 && age <= ttl;
    };
    const superseded = () => {
      const latest = cache.get(sessionId)?.observed;
      return latest && (latest.epoch !== expected.epoch || latest.fence !== expected.fence);
    };
    const renewFence = (within) => {
      const now = Date.now();
      if (cache.get(sessionId) !== slot || now < slot.at || now - slot.at + within <= ttl) return;
      const fresh = query({ runtimeId, sessionId }, slot.key, now);
      void fresh.pending.then((next) => {
        if (
          next?.epoch === expected.epoch &&
          next.fence === expected.fence &&
          next.working === true &&
          !next.paused &&
          next.turn === expected.turn
        ) slot = fresh;
      });
    };
    return { fenceCurrent, superseded, renewFence };
  }
  return async (target, live, generation, initial) => {
    const key = hash([
      generation,
      target.runtimeId,
      target.sessionId,
      live.epoch,
      live.fence,
      live.working,
      live.latestTurn?.turn?.turnId,
      live.queuePause?.reason,
    ]);
    const ttl = live.queuePause ? 320 : 2500;
    const old = cache.get(target.sessionId);
    const now = Date.now();
    if (initial) {
      if (old && (
        old.key !== key || old.observed?.epoch !== live.epoch || old.observed?.fence !== live.fence ||
        !(old.completedAt >= old.at && old.completedAt < initial.at)
      )) return null;
      if (now < initial.at || now - initial.at > ttl || !sameInitialHistory(initial.page, live))
        return null;
    }
    const checked = !old || key !== old.key || now < old.at || now - old.at > ttl
      ? query(target, key, initial?.at ?? now, initial?.page)
      : old;
    const current = await checked.pending;
    if (!current || current.epoch !== live.epoch || !Number.isSafeInteger(current.fence))
      return null;
    const proof = approval(target, checked, current, ttl);
    if (
      live.working !== true || current.working !== true ||
      live.queuePause || current.paused || current.turn !== live.latestTurn?.turn?.turnId
    ) proof.renewFence = undefined;
    return { ...live, fence: current.fence, ...proof };
  };
}
export function readSuggestion(page) {
  const value = page?.promptSuggestion;
  if (
    !value ||
    typeof value.id !== "string" ||
    !value.id ||
    value.id.length > 512 ||
    typeof value.text !== "string" ||
    page.working !== false ||
    page.latestTurn?.turn?.state === "running" ||
    page.actionablePromptIds?.length ||
    page.queuedMessages?.length ||
    page.queuePause
  )
    return;
  const text = value.text.trim();
  if (!text || text.length > 1000 || text.includes("\0") || text === "NO_PREDICTION") return;
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      JSON.parse(text);
      return;
    } catch {}
  }
  return { id: hash([page.sessionId, page.epoch, value.id]), text };
}
// The transcript can include a restored prefix. Only the latest host page
// authorizes questions, queued messages, suggestions and turn actions.
export async function nativeHistory(target, id, page, { images, previews, questions, feeds, live = false }) {
  const current = page.currentTail ?? page;
  const scope = chatScope(target, current.epoch);
  const imageRef = images.bind(target, id, page.epoch);
  const attachments = previews?.bind(target, id, page.epoch);
  const prompts = new Set(current.actionablePromptIds);
  const turns = new Map();
  const settled = new Map();
  function owner(itemId) {
    if (typeof itemId !== "string" || !itemId) return null;
    if (!turns.has(itemId)) turns.set(itemId, hash([target.sessionId, page.epoch, itemId]));
    return turns.get(itemId);
  }
  for (const item of page.items) {
    const turn = item.body;
    if (
      item.agentId != null ||
      !item.itemId ||
      turn?.kind !== "turn" ||
      turn.state === "running" ||
      !Number.isFinite(turn.startedAt) ||
      !Number.isFinite(turn.completedAt) ||
      turn.completedAt < turn.startedAt
    )
      continue;
    const outcome =
      turn.outcome === "failure"
        ? "failed"
        : turn.outcome === "cancellation" || turn.outcome === "superseded"
          ? "stopped"
          : "done";
    settled.set(owner(item.itemId), {
      seconds: Math.floor((turn.completedAt - turn.startedAt) / 1000),
      outcome,
    });
  }
  const roster = rosterFor(page);
  const turnFor = (item) =>
    item.turnScope && (item.turnScope.kind === "turn" ? owner(item.turnScope.turnItemId) : null);
  const items = transcriptItems(current === page ? page : { ...current, items: page.items });
  const agentFeeds = feeds?.project(items, roster, scope, target, turnFor);
  const entries = items
    .map((item) => {
      const deferred = feeds && item.agentId != null;
      const feed = deferred && agentFeeds?.get(item.itemId);
      if (deferred && !feed) return;
      const entry = feed ? {
        ...feed.header, agentFeed: feed.token, revision: item.revision,
      } : projectItem(
        item,
        prompts,
        (block) => imageRef(block, item),
        attachments,
        roster,
        current.working && item.itemId === current.items.at(-1)?.itemId,
      );
      if (entry && !feed) {
        historyItem(entry, item, roster);
        if (item.steering) {
          entry.steering = true;
          entry.recallable = false;
        }
        if (item.body.from || item.body.asker || item.body.automationRun) entry.recallable = false;
      }
      if (entry && item.itemId) entry.itemId = item.itemId;
      if (entry && item.turnScope) entry.turn = turnFor(item);
      if (entry?.turn && settled.has(entry.turn)) {
        entry.settled = settled.get(entry.turn);
        settled.delete(entry.turn);
      }
      if (entry && entry.kind === "message" && Number.isFinite(item.observedAt))
        entry.timestamp = item.observedAt;
      if (entry && Number.isSafeInteger(item.sequence)) entry.sequence = item.sequence;
      return entry;
    })
    .filter(Boolean);
  const turn = current.latestTurn?.turn;
  const working = current.working === true;
  const activity = current.activity;
  const currentActivity = activity?.text &&
    (!activity.turnId || !turn?.turnId || activity.turnId === turn.turnId);
  const failed = turn?.outcome === "failure" && turn.state !== "running";
  const question = await questions?.view(target, current);
  const promptSuggestion = !question && live && readSuggestion(current);
  const activeTurn = turn?.state === "running" ? owner(current.latestTurn.itemId) : undefined;
  const last = entries.at(-1);
  const command = last?.kind === "tool" && last.state === "running" && last.name === "shell";
  let queue;
  try {
    queue = queueView(target, current, images.bind(target, id, current.epoch, true), attachments);
    if (Buffer.byteLength(JSON.stringify(queue)) > 420000) queue = undefined;
  } catch {
    /* Partial history can still show the conversation. */
  }
  return {
    kind: "chat",
    orcaSessionId: id,
    scope,
    ...(page.epoch
      ? { draftKey: hash(["draft-v1", target.sessionId, target.worktreeId, page.epoch]) }
      : {}),
    epoch: page.epoch,
    fence: current.fence,
    firstSequence: page.contiguousStart ?? historyBoundary(page),
    live,
    ...(promptSuggestion ? { promptSuggestion } : {}),
    ...(question ? { question } : {}),
    ...(activeTurn ? { activeTurn } : {}),
    turnKey: currentTurnKey(target, current),
    entries,
    ...(agentFeeds ? { agentFeeds } : {}),
    workers: workerList(current, current === page ? roster : rosterFor(current)),
    limited: page.hasOlder,
    state: prompts.size ? "waiting" : working ? "working" : failed ? "failed" : "done",
    ...(working && turn?.state === "running" && Number.isFinite(turn.startedAt)
      ? { startedAt: turn.startedAt }
      : {}),
    ...(working && currentActivity
      ? { activity: String(activity.text).slice(0, 256) }
      : working && command
        ? { activity: "Running a command" }
        : {}),
    ...(queue ? { queue } : {}),
  };
}

const editAgent = (card, target) => card.editAgent ?? card.targetAgent ?? target.agent;

// Leases belong to a single open editor, session and message. Keep no message text here.
export function queueActions(call, targetFor, resolveFiles) {
  const leases = new Map();
  const active = new Set();
  return async (input, signal, caller) => {
    const { id, action, messageId, editId, key, fingerprint } = input;
    let text = input.text;
    if (
      typeof caller !== "string" ||
      !caller ||
      (action !== "update" && Object.hasOwn(input, "skillRefs")) ||
      typeof editId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(editId) ||
      typeof messageId !== "string" ||
      !messageId ||
      messageId.length > 512 ||
      !/^[0-9a-f]{64}$/.test(key) ||
      !/^[0-9a-f]{64}$/.test(fingerprint) ||
      ![
        "acquire",
        "renew",
        "release",
        "update",
        "delete",
        "send",
        "sendAll",
        "move",
        "resume",
      ].includes(action)
    )
      refuse("invalid_params");
    const lock = hash([caller, id, messageId, editId]);
    const actionLock = action === "send" || action === "sendAll" ? "send:" + id : lock;
    const current = leases.get(lock);
    const now = Date.now();
    for (const [k, v] of leases) if (v.expires <= now) leases.delete(k);
    if (action === "release" && !current) return {};
    if (active.has(actionLock)) refuse();
    active.add(actionLock);
    try {
      if (
        ["release", "renew", "update"].includes(action) &&
        (!current || current.key !== key || current.fingerprint !== fingerprint)
      )
        refuse();
      if (action === "acquire" && (current || leases.size >= 64)) refuse();
      const target = action === "release" ? current.target : await targetFor(id, signal);
      if (!target || !call || signal?.aborted) refuse("unavailable");
      let card = { id: messageId };
      let runtimeFence;
      let batch;
      let images, skills;
      if (action !== "release") {
        if (
          current &&
          (current.expires <= Date.now() || !sameTargetGeneration(current.target, target))
        )
          refuse();
        const page = await tail(call, target, 1, signal);
        const view = queueView(target, page);
        if (key !== view.key) refuse();
        card = view.cards.find((c) => c.id === messageId);
        if (!card || card.fingerprint !== fingerprint) refuse();
        if (current && current.agent !== editAgent(card, target)) refuse();
        if (
          action === "resume" &&
          (card !== view.cards[0] || !card.pauseKey || card.pauseKey !== input.batchKey)
        )
          refuse();
        if (action === "move") {
          const anchor = view.cards.find((c) => c.id === input.move?.anchorId);
          if (
            !card.removable ||
            !anchor?.removable ||
            anchor.fingerprint !== input.move.anchorFingerprint
          )
            refuse();
        }
        if (action === "update") {
          const message = page.queuedMessages.find((m) => m.messageId === messageId);
          const original = message.body;
          if (!card.editable) refuse("not_permitted");
          if (typeof text !== "string" || text.includes("\0")) refuse("invalid_params");
          const refs = readSkillRefs(input.skillRefs);
          if (refs.length || original.skills?.length || text.startsWith("/")) {
            skills = await resolveSkills(call, target, signal, {
              epoch: page.epoch,
              agent: message.targetAgent ?? target.agent,
              text,
              refs,
              original,
            });
            const latest = queueView(target, await tail(call, target, 1, signal));
            const checked = latest.cards.find((c) => c.id === messageId);
            if (
              latest.key !== key ||
              !checked?.editable ||
              checked.fingerprint !== fingerprint ||
              editAgent(checked, target) !== current.agent ||
              !sameTargetGeneration(target, await targetFor(id, signal))
            )
              refuse();
          }
          const raw = original.blocks
            .filter((b) => b.type === "text")
            .map((b) => b.text)
            .join("\n");
          const files = splitFiles(
            card.images ? stripSentImagePromptMarkers(raw, card.images).trimEnd() : raw,
            card.images,
          ).files;
          let mentions = files.map((f) => f.mention);
          if (input.attachments !== undefined) {
            const parts = input.attachments;
            if (!Array.isArray(parts) || parts.length > 64 || new Set(parts).size !== parts.length)
              refuse("invalid_params");
            const kept = original.blocks.filter((b) => b.type === "image-ref");
            const uploaded = resolveFiles(
              id,
              target,
              caller,
              parts.filter((p) => typeof p === "string" && !p.startsWith("file:")),
            );
            let i = 0;
            images = [];
            mentions = [];
            for (const p of parts) {
              if (Number.isSafeInteger(p) && p >= 0 && p < kept.length) {
                images.push(kept[p]);
                continue;
              }
              if (typeof p !== "string") refuse("invalid_params");
              if (p.startsWith("file:")) {
                const f = files[Number(p.slice(5))];
                if (!f || !/^file:(0|[1-9][0-9]*)$/.test(p)) refuse("invalid_params");
                mentions.push(f.mention);
              } else {
                const file = uploaded[i++];
                if (file.image) images.push({ type: "image-ref", path: file.path });
                else mentions.push(formatFile(file.path));
              }
            }
            if (images.length > 20) refuse("too_large");
            if (images.length === kept.length && images.every((item, k) => item === kept[k]))
              images = undefined;
          }
          if (mentions.length)
            text = [text.trimEnd(), mentions.join(" ")].filter(Boolean).join("\n");
        }
        if (action === "sendAll") {
          if (
            !card.batchReady ||
            !card.batchKey ||
            card.batchKey !== input.batchKey ||
            card !== view.cards[0]
          )
            refuse();
          batch = { revision: card.batchKey, messageIds: view.cards.map((c) => c.id) };
        }
        runtimeFence = page.fence;
      }
      if (signal?.aborted) refuse("cancelled");
      const { method, params } = queueParams({
        action,
        sessionId: target.sessionId,
        card,
        editId,
        text,
        runtimeFence,
        batch,
        move: input.move,
        images,
        skills,
      });
      const dispatch = () => {
        if (action === "update" && current.expires <= Date.now()) refuse();
        return call(target.runtimeId, method, params, signal);
      };
      const result = action === "release" ? await dispatch() : await withCurrentTarget(target, signal, dispatch);
      if (action === "release") {
        leases.delete(lock);
        return {};
      }
      if (action === "acquire" || action === "renew") {
        if (
          result.status !== "held" ||
          result.fingerprint !== fingerprint ||
          !Number.isFinite(result.remainingMs) ||
          result.remainingMs < 500
        )
          refuse();
        leases.set(lock, {
          target,
          agent: editAgent(card, target),
          key,
          fingerprint,
          expires: Date.now() + result.remainingMs,
        });
        return { leaseMs: result.remainingMs };
      }
      if (result.ok !== true) refuse();
      if (action === "resume") {
        if (result.value?.resumed !== true) refuse();
        return {};
      }
      if (action === "send" || action === "sendAll") {
        if (typeof result.value?.clientMessageId !== "string") refuse();
        return {};
      }
      if (result.value?.messageId !== messageId) refuse();
      if (action === "move") {
        if (!["moved", "unchanged"].includes(result.value.status)) refuse();
        return {};
      }
      if (
        action === "delete"
          ? result.value.deleted !== true
          : !["updated", "unchanged"].includes(result.value.status)
      )
        refuse();
      return {};
    } finally {
      active.delete(actionLock);
    }
  };
}
