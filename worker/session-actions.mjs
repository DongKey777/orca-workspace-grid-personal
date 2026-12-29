import { actionKey, withCurrentTarget } from "./session-scope.mjs";
import { createHash, randomUUID } from "node:crypto";
import { fingerprint } from "./queue-model.mjs";

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const session = /^[A-Za-z0-9_-]{8,128}$/;
function fail(code) {
  throw Object.assign(new Error(code), { code });
}

// Same address as Orca's chat-pane-address.ts; a reopened tab id may differ.
function paneKey(id) {
  const h = createHash("sha256").update(id).digest("hex");
  const leaf = [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
  return "structured-agent-session-" + id + ":" + leaf;
}

const emptyKey = "grid.emptyChats.v1";
const maxEmpty = 64;
const stamp = (id, agent) => digest([id, agent]);
const workspaceKey = (target) =>
  digest([target.worktreeId, target.worktreeInstanceId ?? target.runtimeId]);

export function chatSelector({ worktreeId, identityKey }) {
  return identityKey ? "identity:" + identityKey : "id:" + worktreeId;
}

export function createSessionActions(native, targetFor, storage, creationTargets) {
  let created = new Map();
  let loaded = false;
  let loading;
  let failures = 0;
  let retryAt = 0;
  let saved = "[]";
  let writing = Promise.resolve();

  function record(target, updatedAt, id) {
    const { runtimeId, worktreeId, workspace, repo, repoId } = target;
    return {
      runtimeId,
      worktreeId,
      selector: chatSelector(target),
      scope: workspaceKey(target),
      labels: { workspace, repo, repoId },
      updatedAt,
      id,
      paneKey: id && paneKey(id),
      seen: !id,
    };
  }

  function persist() {
    if (!loaded) return;
    const rows = Array.from(created, ([key, entry]) => [entry.scope, key, entry.updatedAt]);
    const snapshot = JSON.stringify(rows);
    if (snapshot === saved) return;
    saved = snapshot;
    writing = writing.then(() => storage.set(emptyKey, rows)).catch(() => {
      saved = "";
    });
    return writing;
  }

  async function restore(runtimeId) {
    const rows = await storage.get(emptyKey);
    const hash = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
    if (
      !Array.isArray(rows) ||
      !rows.length ||
      rows.length > maxEmpty ||
      rows.some(
        (r) =>
          !Array.isArray(r) ||
          r.length !== 3 ||
          !hash(r[0]) ||
          !hash(r[1]) ||
          !Number.isSafeInteger(r[2]) ||
          r[2] < 0,
      )
    )
      return;
    const targets = await creationTargets(runtimeId, AbortSignal.timeout(4000));
    const byScope = new Map();
    for (const target of targets) {
      if (target.runtimeId !== runtimeId) continue;
      // A session-menu create only knew its worktree and the runtime it ran in.
      const fallback = workspaceKey({ runtimeId, worktreeId: target.worktreeId });
      for (const key of new Set([workspaceKey(target), fallback]))
        byScope.set(key, byScope.has(key) ? null : target);
    }
    const prior = new Map();
    for (const [scope, key, updatedAt] of rows) {
      const target = byScope.get(scope);
      if (target) prior.set(key, record(target, updatedAt));
    }
    saved = JSON.stringify(rows);
    created = new Map([...prior, ...created].slice(-maxEmpty));
  }

  async function load(runtimeId) {
    if (loaded || loading || !storage || !creationTargets || !runtimeId || Date.now() < retryAt) return;
    loading = restore(runtimeId)
      .then(() => {
        loaded = true;
      })
      .catch(() => {
        if (++failures > 1) retryAt = Date.now() + 15_000;
      })
      .finally(() => {
        loading = undefined;
      });
    let timer;
    try {
      const deadline = new Promise((resolve) => {
        timer = setTimeout(resolve, 250);
      });
      await Promise.race([loading, deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  // agent list is a status feed. Empty chats may have no status until the first
  // turn, so bridge a confirmed creation only while Orca still lists its tab.
  async function overlay(data) {
    if (!Array.isArray(data?.agents)) return data;
    await load(data.runtimeId);
    if (!created.size) {
      await persist();
      return data;
    }
    const groups = new Map();
    const listed = new Set();
    const addressed = new Set();
    const sources = new Map();
    for (const { worktreeId } of created.values()) sources.set(worktreeId, undefined);
    for (const agent of data.agents) {
      if (agent?.orcaSessionId) {
        listed.add(agent.orcaSessionId);
        addressed.add(agent.paneKey);
      }
      if (agent?.hostId !== "local") continue;
      const id = agent.worktreeId;
      if (sources.has(id) && !sources.get(id)) sources.set(id, agent);
    }
    for (const [key, entry] of created) {
      if (
        entry.runtimeId !== data.runtimeId ||
        (entry.id && (listed.has(entry.id) || addressed.has(entry.paneKey)))
      ) {
        created.delete(key);
        continue;
      }
      if (!groups.has(entry.selector)) groups.set(entry.selector, []);
      groups.get(entry.selector).push([key, entry]);
    }
    // A failed tab check must not stand in for a confirmed close. A null result
    // marks incomplete discovery without carrying any previous chat or grant.
    const checked = new Map();
    const queue = groups.entries();
    const signal = AbortSignal.timeout(5000);
    async function readTabs() {
      for (const [worktree, records] of queue) {
        const worktreeId = records[0][1].worktreeId;
        let response;
        try {
          if (!signal.aborted)
            response = await native(data.runtimeId, "session.tabs.list", { worktree }, signal);
        } catch (error) {
          if (error?.code === "not_permitted" || error?.code === "conflict") continue;
        }
        if (response?.worktree && response.worktree !== worktreeId) continue;
        if (signal.aborted || !response?.worktree || !Array.isArray(response.tabs)) {
          for (const [, entry] of records) checked.set(entry, null);
          continue;
        }
        const source = sources.get(worktreeId);
        // Only a restored record lacks its native UUID. Until it is resolved
        // we must match hashes. Later polls need to hash just the known tabs.
        const wanted = new Set(records.map(([, entry]) => entry.id));
        const restoring = wanted.has(undefined);
        const tabs = new Map();
        const counts = new Map();
        for (const tab of response.tabs) {
          if (tab?.type !== "agent-session" || typeof tab.sessionId !== "string") continue;
          if (!restoring && !wanted.has(tab.sessionId)) continue;
          counts.set(tab.sessionId, (counts.get(tab.sessionId) ?? 0) + 1);
          if (session.test(tab.sessionId) && typeof tab.agent === "string")
            tabs.set(stamp(tab.sessionId, tab.agent), tab);
        }
        for (const [key, entry] of records) {
          if (created.get(key) !== entry) continue;
          const tab = tabs.get(key);
          if (!tab || counts.get(tab.sessionId) !== 1) {
            if (response.agentSessionsUnverifiable) {
              if (!entry.id || !counts.has(entry.id)) checked.set(entry, null);
            } else if (entry.seen || Date.now() - entry.updatedAt > 30000) created.delete(key);
            continue;
          }
          const id = tab.sessionId;
          entry.id = id;
          entry.paneKey ??= paneKey(id);
          if (listed.has(id) || addressed.has(entry.paneKey)) {
            created.delete(key);
            continue;
          }
          entry.seen = true;
          if (source)
            entry.labels = {
              workspace: source.workspace || entry.labels.workspace,
              repo: source.repo || entry.labels.repo,
              projectId: source.projectId ?? entry.labels.projectId,
              repoId: source.repoId ?? entry.labels.repoId,
            };
          checked.set(entry, {
            ...entry.labels,
            kind: "chat",
            hostId: "local",
            worktreeId,
            agent: tab.agent,
            orcaSessionId: id,
            paneKey: entry.paneKey,
            title: tab.title || tab.agent + " Chat",
            state: tab.chatStatus?.state || "idle",
            updatedAt: tab.chatStatus?.updatedAt ?? entry.updatedAt,
          });
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, groups.size) }, readTabs));
    await persist();
    // Concurrent reads may finish out of order, or after a tab has been retired.
    const extra = [];
    let incomplete = false;
    for (const entry of created.values()) {
      const chat = checked.get(entry);
      if (chat === null) incomplete = true;
      if (chat) extra.push(chat);
    }
    if (!incomplete && !extra.length) return data;
    return {
      ...data,
      ...(incomplete ? { truncated: true } : {}),
      agents: extra.length ? [...data.agents, ...extra] : data.agents,
    };
  }

  const grants = new Map();
  const busy = new Set();

  async function inspect(id, signal, ownerToken) {
    const target = await targetFor(id, signal, true);
    if (
      !native ||
      !target?.runtimeId ||
      !session.test(target.sessionId ?? "") ||
      typeof target.worktreeId !== "string" ||
      !target.worktreeId ||
      !/^[a-zA-Z0-9_.-]{1,80}$/.test(target.agent ?? "")
    )
      fail("not_permitted");
    // The first fresh listing can already be a different chat under the same row id.
    if (target.ownerToken !== ownerToken) fail("conflict");
    const { sessionId, runtimeId, worktreeId, agent } = target;
    const result = await native(
      runtimeId,
      "agentSession.history",
      { sessionId, direction: "tail", limit: 1 },
      signal,
    );
    const page = result?.page;
    if (
      !result?.ok ||
      page?.sessionId !== sessionId ||
      !page.epoch ||
      !Number.isSafeInteger(page.fence) ||
      page.fence < 1
    )
      fail("conflict");
    const key = actionKey(target, page);
    return { target, key, stamp: digest([key, id, worktreeId, agent]) };
  }

  async function sessionAction(input, signal, caller) {
    const { action, id, token, name, ownerToken } = input ?? {};
    if (!caller || typeof caller !== "string") fail("not_permitted");
    if (
      !["info", "create", "rename"].includes(action) ||
      typeof id !== "string" ||
      !session.test(id) ||
      id.startsWith("term_") ||
      (ownerToken !== undefined && typeof ownerToken !== "string") ||
      Object.keys(input).some(
        (k) =>
          ![
            "action",
            "id",
            ...(action === "info" ? ["ownerToken"] : ["token"]),
            ...(action === "rename" ? ["name"] : []),
          ].includes(k),
      )
    )
      fail("invalid_params");
    if (signal?.aborted) fail("cancelled");
    if (action === "info") {
      const { target, key, stamp } = await inspect(id, signal, ownerToken);
      const token = randomUUID();
      if (grants.size >= 64) grants.delete(grants.keys().next().value);
      grants.set(token, { caller, id, stamp, ownerToken, expires: Date.now() + 5 * 60_000 });
      return { token, key, agent: target.agent };
    }
    if (
      action === "rename" &&
      (typeof name !== "string" ||
        !name.trim() ||
        name.trim() !== name ||
        name.length > 128 ||
        /[\x00-\x1f\x7f]/.test(name))
    )
      fail("invalid_params");
    const grant = grants.get(token);
    if (!grant || grant.caller !== caller || grant.id !== id || grant.expires <= Date.now())
      fail("conflict");
    if (busy.has(id)) fail("conflict");
    // One explicit menu action, one mutation. A lost reply must never create two chats.
    grants.delete(token);
    busy.add(id);
    try {
      const { target, stamp } = await inspect(id, signal, grant.ownerToken);
      if (stamp !== grant.stamp) fail("conflict");
      if (signal?.aborted) fail("cancelled");
      const { runtimeId, agent } = target;
      const commit = (dispatch) => withCurrentTarget(target, signal, () => {
        if (grant.expires <= Date.now()) fail("conflict");
        return dispatch();
      });
      if (action === "rename") {
        const result = await commit(() =>
          native(runtimeId, "agentSession.rename", { sessionId: target.sessionId, name }, signal),
        );
        if (result?.applied !== true || result.name !== name) fail("action_failed");
        return { renamed: true };
      }

      // Structured-only creation avoids a terminal fallback and carries no prompt,
      // inherited grant, shell command or account choice from the editor frame.
      const fields = { worktree: chatSelector(target), agent };
      const support = await native(runtimeId, "agentSession.createSupport", fields, signal);
      if (support?.supported !== true) fail("not_permitted");
      if (signal?.aborted) fail("cancelled");
      return await commit(() => createChat(target, agent, signal));
    } finally {
      busy.delete(id);
    }
  }

  async function createChat(target, agent, signal) {
    const { runtimeId, worktreeId } = target;
    const fields = { worktree: chatSelector(target), agent };
    const sessionId = randomUUID();
    let lost;
    const result = await native(
      runtimeId,
      "agentSession.create",
      {
        ...fields,
        envelope: {
          sessionId,
          expectedRuntimeFence: null,
          clientOperationId: Date.now() + "-" + randomUUID().replaceAll("-", ""),
          payloadFingerprint: fingerprint("agentSession.create", sessionId, fields),
        },
      },
      signal,
    ).catch((error) => {
      lost = error;
    });
    if (!lost && (!result?.ok || result.value?.sessionId !== sessionId)) fail("action_failed");
    await load(runtimeId);
    if (created.size >= maxEmpty) created.delete(created.keys().next().value);
    created.set(stamp(sessionId, agent), record(target, Date.now(), sessionId));
    await persist();
    if (lost) {
      if (signal?.aborted) throw lost;
      const view = await native(
        runtimeId,
        "session.tabs.list",
        { worktree: fields.worktree },
        AbortSignal.timeout(1500),
      ).catch(() => null);
      const matches = view?.worktree === worktreeId && Array.isArray(view.tabs)
        ? view.tabs.filter((tab) => tab?.type === "agent-session" && tab.sessionId === sessionId)
        : [];
      if (matches.length !== 1 || matches[0].agent !== agent) throw lost;
    }
    return { created: sessionId };
  }

  return Object.assign(sessionAction, { overlay, createChat });
}
