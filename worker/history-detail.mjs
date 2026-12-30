import { createHash } from "node:crypto";
import { chatScope } from "./session-scope.mjs";
import { sameTargetGeneration } from "./skill-refs.mjs";
import { splitFiles } from "./file-refs.mjs";
import { stripSentImagePromptMarkers } from "./image-markers.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const validId = (id) => typeof id === "string" && !!id && id.length <= 512 && !id.includes("\0");
const string = (value, length) => (typeof value === "string" ? value.slice(0, length) : "");
const state = (value) =>
  ["working", "idle", "completed", "failed", "stopped", "unverifiable"].includes(value)
    ? value
    : undefined;
function fail(code = "not_permitted") {
  throw Object.assign(Error(code), { code });
}

function childInfo(value) {
  if (!validId(value?.id)) return;
  // Orca rejects the entire panel reply if an optional property is explicitly undefined.
  const status = state(value.state);
  return {
    key: hash(value.id),
    label: string(value.label, 120),
    ...(status ? { state: status } : {}),
    ...(validId(value.groupId)
      ? { groupKey: hash(JSON.stringify([value.groupId, value.parentId])) }
      : {}),
    ...(typeof value.background === "boolean" ? { background: value.background } : {}),
    ...(value.model ? { model: string(value.model, 100) } : {}),
    ...(value.effort ? { effort: string(value.effort, 40) } : {}),
    ...(Number.isSafeInteger(value.startedAt) ? { startedAt: value.startedAt } : {}),
    ...(Number.isSafeInteger(value.earlierRunsMs) && value.earlierRunsMs > 0
      ? { earlierRunsMs: value.earlierRunsMs }
      : {}),
    ...(Number.isSafeInteger(value.settledAt) ? { settledAt: value.settledAt } : {}),
    ...(value.agentType ? { type: string(value.agentType, 80) } : {}),
    ...(Number.isSafeInteger(value.tokens) && value.tokens >= 0 ? { tokens: value.tokens } : {}),
    ...(value.lastMessage ? { result: string(value.lastMessage, 3000) } : {}),
  };
}
function announced(body) {
  if (body.kind !== "message" || !["assistant", "system"].includes(body.role)) return [];
  return body.blocks.flatMap((block) =>
    block.type === "subagent"
      ? [block]
      : block.type === "subagent-group" && Array.isArray(block.agents)
        ? block.agents.map((agent) => ({ ...agent, groupId: block.groupId ?? agent.groupId }))
        : [],
  );
}

// A host announcement includes fallback text for readers that cannot render its block.
export function isAgentNotice(body) {
  if (body.kind !== "message" || !["assistant", "system"].includes(body.role)) return false;
  const blocks = body.blocks.filter((block) => block.type !== "text");
  return blocks.length === 1 && announced(body).some((agent) => validId(agent?.id));
}

// Compact roster updates can omit the explicit group and parent on the announcement.
// Those two IDs belong together, independently of the newest status.
function rosterSources(page, items, removed) {
  const rows = new Map();
  const forget = new Set(removed);
  function add(entry, { itemId, sequence, revision }) {
    if (!validId(entry?.id) || forget.has(itemId)) return;
    let prior = rows.get(entry.id);
    let current = { itemId, sequence, revision, entry };
    if (prior && prior.itemId === itemId && prior.revision > revision)
      [current, prior] = [prior, current];
    if (!validId(current.entry.groupId) && validId(prior?.entry.groupId)) {
      const { groupId, parentId } = prior.entry;
      current = { ...current, entry: { ...current.entry, groupId, parentId } };
    }
    if (prior && current.itemId === prior.itemId && !state(current.entry.state) && state(prior.entry.state))
      current = { ...current, entry: { ...current.entry, state: prior.entry.state } };
    rows.delete(entry.id);
    rows.set(entry.id, current);
  }
  function notice(item) {
    if (item.agentId == null)
      for (const entry of announced(item.body)) add(entry, item);
  }
  // Equal journal revisions may still carry newer live state.
  const tail = page.currentTail;
  if (tail) {
    const current = new Set(tail.items.map((item) => item.itemId));
    for (const item of items) if (!current.has(item.itemId)) notice(item);
  }
  for (const row of (tail ?? page).subagentRoster ?? []) if (row) add(row.entry, row);
  for (const item of tail?.items ?? items) notice(item);
  return rows;
}

// Keep names for children whose announcement has just left the live window.
// A reset replaces the whole page, so these entries never cross conversations.
export function retainedRoster(page, evicted, removed) {
  return [...rosterSources(page, evicted, removed).values()].slice(-200);
}

export function rosterFor(page) {
  const map = new Map();
  for (const [id, { entry }] of rosterSources(page, page.items)) map.set(id, childInfo(entry));
  return map;
}

function toolInput(input) {
  const command = input?.command ?? input?.cmd;
  return typeof command === "string"
    ? command
    : typeof input === "string"
      ? input
      : input
        ? JSON.stringify(input)
        : "";
}

function complete(body) {
  if (body.kind === "message") {
    const images = body.blocks.filter((block) => block.type === "image-ref").length;
    const text = body.blocks
      .filter((block) => block.type === "text")
      .map((block) =>
        body.role === "user" && images
          ? stripSentImagePromptMarkers(block.text, images)
          : block.text,
      )
      .join("\n")
      .trim();
    const calls = embeddedTools(body);
    return {
      text: body.role === "user" ? splitFiles(text, images).text : text,
      ...(calls.length ? describeTools(calls) : {}),
    };
  }
  if (body.kind === "tool-call")
    return { detail: toolInput(body.input), output: body.output?.head ?? "" };
  if (body.kind === "diff") return { detail: body.path, output: body.patch?.head ?? "" };
  if (body.kind === "status") return { text: body.text };
  return {};
}

function historyTool(block) {
  return block.type === "tool-call" &&
    block.name !== "request_user_input_async" &&
    block.name !== "send_message_to_user_async";
}

function embeddedTools(body) {
  if (body.kind !== "message" || body.role !== "assistant") return [];
  const results = new Map(
    body.blocks
      .filter((block) => block.type === "tool-result" && block.callId)
      .map((block) => [block.callId, block]),
  );
  return body.blocks
    .filter(historyTool)
    .map((block) => {
      const result = block.callId && results.get(block.callId);
      return {
        name: string(block.name, 512),
        state: result?.isError
          ? "failed"
          : (block.endedAs ?? block.state ?? (result ? "completed" : undefined)),
        detail: toolInput(block.input),
        output: result?.output,
      };
    });
}
function describeTools(calls) {
  return {
    detail: calls.map((t) => (calls.length > 1 ? t.name + " " + t.detail : t.detail)).join("\n"),
    output: calls
      .map((t) => t.output)
      .filter(Boolean)
      .join("\n"),
  };
}

export function embeddedRows(item) {
  if (announced(item.body).length) return { kind: "subagent" };
  const calls = embeddedTools(item.body);
  if (!calls.length) return;
  return {
    kind: "tool",
    name: calls.length === 1 ? calls[0].name : "도구 " + calls.length + "개",
    ...describeTools(calls),
    ...(calls[0].state ? { state: calls[0].state } : {}),
  };
}

export function isAgentItem(item) {
  const body = item.body;
  if (
    !validId(item.agentId) ||
    !validId(item.itemId) ||
    !Number.isSafeInteger(item.sequence) ||
    !Number.isSafeInteger(item.revision) || item.revision <= 0 ||
    !body || body.turnLifecycle ||
    ["history-catch-up", "poisoned-session"].includes(body.presentation)
  ) return false;
  if (body.kind === "status") return !!body.text;
  if (body.kind === "tool-call") return !!(body.name || body.input || body.output?.head);
  if (body.kind === "diff") return !!(body.path || body.patch?.head);
  if (body.kind !== "message" || !Array.isArray(body.blocks)) return false;
  let call;
  for (const block of body.blocks) {
    if (block.type === "text" && typeof block.text === "string" && /\S/.test(block.text)) {
      // A user message can consist entirely of hidden attachment markers.
      if (body.role === "user" && /^\s*(?:\[Image #\d+\]|@)/.test(block.text))
        return !!complete(body).text;
      return true;
    }
    if (body.role !== "assistant" || !historyTool(block)) continue;
    if (block.input || call) return true;
    call = block;
  }
  return !!call?.callId && body.blocks.some(
    (block) => block.type === "tool-result" && block.callId === call.callId && block.output,
  );
}

export function agentHeader(item, roster) {
  const child = roster?.get(item.agentId);
  const key = child?.key ?? hash(item.agentId);
  return {
    kind: "subagent",
    recallable: false,
    agentKey: key,
    agentLabel: child?.label || "하위 에이전트 " + key.slice(0, 5),
    ...(child?.state ? { agentState: child.state } : {}),
    ...(child?.groupKey ? { agentGroupKey: child.groupKey } : {}),
  };
}

// Child rows stay read-only. Never inherit their blocking prompts, controls or hidden attachments.
export function agentRow(item, roster, header) {
  if (!isAgentItem(item)) return;
  const body = item.body;
  const { text, detail, output } = complete(body);
  if (!text && !detail && !output && !body.name) return;
  const entry = {
    ...(header ?? agentHeader(item, roster)),
    role: string(body.role, 24) || "system",
    state: string(body.state, 32),
    name: string(body.name, 200) || (body.kind === "diff" ? "Diff" : ""),
    text: string(text, 6000),
    detail: string(detail, 2500),
    output: string(output, 4000),
  };
  if (text?.length > 6000 || detail?.length > 2500 || output?.length > 4000) entry.shortened = true;
  return entry;
}

export function historyItem(entry, item, roster) {
  if (!entry) return;
  if (Number.isSafeInteger(item.revision) && item.revision > 0) entry.revision = item.revision;
  if (item.shortened || item.body.output?.truncated || item.body.patch?.truncated) {
    entry.shortened = true;
    entry.hostTruncated = true;
  }
  const children = (item.agentId == null ? announced(item.body) : [])
    .slice(0, 40)
    .map((raw) => roster?.get(raw?.id) ?? childInfo(raw))
    .filter(Boolean);
  if (children.length) entry.roster = children;
  if (entry.kind === "message" && entry.role === "assistant") {
    const calls = embeddedTools(item.body);
    if (calls.length) {
      entry.embeddedCalls = calls.slice(0, 12).map((call) => ({
        kind: "tool",
        name: call.name,
        ...(call.state ? { state: call.state } : {}),
        detail: string(call.detail, 6000),
        output: string(call.output, 12000),
      }));
      if (
        calls.length > 12 ||
        calls.some((call) => call.detail.length > 6000 || call.output?.length > 12000)
      )
        entry.shortened = true;
    }
  }
}

// Panel authorization is scoped to an already published item at its precise revision.
// Break a native item into chunks, keeping each reply below the frame's 1 MiB limit.
export function createHistoryDetails(call, targetFor) {
  const grants = new Map();
  const slot = (caller, id) => JSON.stringify([caller, id]);
  const transfers = new Map();
  function grant(caller, page, earlier = false, retained) {
    if (!caller) return;
    const key = slot(caller, page.id);
    const old = grants.get(key);
    if (earlier && old?.scope !== page.scope) return;
    grants.delete(key);
    if (!page.scope) return;
    const prior = old?.scope === page.scope ? old : null;
    const older = retained ? new Map() : (prior?.older ?? new Map());
    function keep(id, meta) {
      older.set(id, meta);
      if (older.size > 1024) older.delete(older.keys().next().value);
    }
    if (prior && retained?.size) {
      for (const [id, meta] of prior.items) if (retained.has(id)) keep(id, meta);
    }
    const items = new Map(earlier ? prior?.items : older);
    for (const entry of page.entries) {
      if (!validId(entry.itemId) || !Number.isSafeInteger(entry.revision) || entry.revision < 1)
        continue;
      if (!entry.shortened || !["tool", "message", "subagent"].includes(entry.kind)) continue;
      const meta = { revision: entry.revision, agentKey: entry.agentKey };
      items.set(entry.itemId, meta);
      if (earlier) keep(entry.itemId, meta);
    }
    grants.set(key, { scope: page.scope, items, older });
    if (grants.size > 64) grants.delete(grants.keys().next().value);
  }
  function grantAgents(caller, id, scope, items) {
    const grant = grants.get(slot(caller, id));
    if (grant && grant.scope === scope) grant.agents = items;
  }
  async function read(input, signal, caller) {
    if (
      !caller ||
      !call ||
      !input ||
      Object.keys(input).some(
        (k) => !["id", "scope", "itemId", "revision", "offset", "digest"].includes(k),
      )
    )
      fail("invalid_params");
    const { id, scope, itemId, revision, offset, digest } = input;
    if (
      !validId(id) ||
      !validId(itemId) ||
      typeof scope !== "string" ||
      !Number.isSafeInteger(revision) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      (offset === 0
        ? digest !== undefined
        : typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest))
    )
      fail("invalid_params");
    const key = slot(caller, id);
    const valid = () => {
      if (signal?.aborted) fail("cancelled");
      const grant = grants.get(key),
        meta = grant?.items.get(itemId) ?? grant?.agents?.get(itemId);
      if (grant?.scope !== scope || meta?.revision !== revision) fail();
      return meta;
    };
    const meta = valid();
    const name = JSON.stringify([key, scope, itemId, revision, meta.stamp]);
    let chunk = transfers.get(name);
    let item;
    if (!offset || meta.target) {
      const target = await targetFor(id, signal, true);
      if (!target || (meta.target && !sameTargetGeneration(meta.target, target))) fail();
      const { sessionId, runtimeId } = target;
      if (valid().stamp !== meta.stamp) fail();
      if (!offset) {
        const result = await call(runtimeId, "agentSession.item", { sessionId, itemId }, signal);
        item = result?.item;
        if (
          item?.itemId !== itemId ||
          item.revision !== revision ||
          (item.agentId == null ? undefined : hash(item.agentId)) !== meta.agentKey
        )
          fail("conflict");
      }
      const tail = await call(
        runtimeId,
        "agentSession.history",
        { sessionId, direction: "tail", limit: 1 },
        signal,
      );
      if (
        !tail?.ok ||
        tail.page?.sessionId !== sessionId ||
        chatScope(target, tail.page.epoch) !== scope
      )
        fail("conflict");
      if (meta.target && !sameTargetGeneration(target, await targetFor(id, signal, false))) fail();
      if (valid().stamp !== meta.stamp) fail();
    }
    if (!offset) {
      const data = JSON.stringify({
        ...complete(item.body),
        partial: !!(item.shortened || item.body.patch?.truncated || item.body.output?.truncated),
      });
      if (data.length > 4 * 1024 * 1024) fail("too_large");
      chunk = { data, digest: hash(data), until: Date.now() + 30_000 };
      if (data.length > 180000) {
        if (transfers.size >= 4) transfers.delete(transfers.keys().next().value);
        transfers.set(name, chunk);
        const timer = setTimeout(() => {
          if (transfers.get(name) === chunk) transfers.delete(name);
        }, 30_000);
        timer.unref?.();
      }
    }
    if (
      !chunk ||
      chunk.until < Date.now() ||
      offset >= chunk.data.length ||
      (offset && chunk.digest !== digest)
    )
      fail("conflict");
    const content = chunk.data.slice(offset, offset + 180000);
    if (offset + content.length === chunk.data.length) transfers.delete(name);
    return { offset, content, digest: chunk.digest, total: chunk.data.length };
  }
  return { grant, grantAgents, read };
}
