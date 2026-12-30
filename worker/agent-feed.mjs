import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { agentHeader, agentRow, historyItem, isAgentItem } from "./history-detail.mjs";
import { MAX_PANES } from "./limits.mjs";
import { readBefore, retainedBytes } from "./older.mjs";
import { chatScope } from "./session-scope.mjs";
import { sameTargetGeneration } from "./skill-refs.mjs";

const slot = (caller, id) => JSON.stringify([caller, id]);
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const maxEarlierRows = 4096;
const maxEarlierBytes = 24 * 1024 * 1024;
const maxReferences = 3 * maxEarlierRows;
const historyLimit = 50;
const maxBytes = 240000;

function fail(code = "not_permitted") {
  throw Object.assign(Error(code), { code });
}

function feedToken(feed) {
  return hash([feed.scope, feed.generation, feed.header.agentKey, feed.rows.map((row) => row.stamp)]);
}

function fingerprint({ itemId, agentId, sequence, revision, turnScope, shortened, body }) {
  return hash([itemId, agentId, sequence, revision, turnScope, !!shortened, body]);
}

// A marker is the final child row of a range. If Grid cuts an earlier sequence,
// that sequence and its child rows are only available via the older cursor.
export function trimAgentFeeds(source, entries, clipped, start = entries[0]?.sequence) {
  if (!clipped && start <= entries[0]?.sequence) return source;
  const kept = new Map();
  for (const [index, entry] of entries.entries()) {
    if (!entry.agentFeed) continue;
    let feed = source.get(entry.itemId);
    if (feed.rows[0].item.sequence < start) {
      const rows = feed.rows.filter(({ item }) => item.sequence >= start);
      feed = { ...feed, rows };
      feed.token = feedToken(feed);
      entries[index] = { ...entry, agentFeed: feed.token };
    }
    kept.set(entry.itemId, feed);
  }
  return kept;
}

export function createAgentFeeds(native, targetFor, details) {
  const grants = new Map();
  const versions = new Map();
  const requests = new Map();
  let stamp = 0;

  // A live replacement may reuse both sequence and revision. Compare only
  // replacements, without rendering, cloning or serializing child bodies.
  function project(items, roster, scope, target, turnFor) {
    const feeds = new Map();
    const owner = slot(scope, target.generation);
    let known = versions.get(owner);
    if (known) {
      versions.delete(owner);
      versions.set(owner, known);
    }
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (item.agentId == null) continue;
      const prior = known?.get(item.itemId)?.deref();
      if (prior?.item !== item && !isAgentItem(item)) continue;
      if (!known) {
        known = new Map();
        versions.set(owner, known);
        if (versions.size > MAX_PANES * 2) versions.delete(versions.keys().next().value);
      }
      let feed = feeds.get(item.agentId);
      if (!feed) {
        feed = { header: agentHeader(item, roster), scope, generation: target.generation, rows: [] };
        feeds.set(item.agentId, feed);
      }
      let row = prior;
      if (prior?.item !== item) {
        const same = prior && (prior.digest
          ? prior.digest === fingerprint(item)
          : prior.item.revision === item.revision && isDeepStrictEqual(prior.item, item));
        // Members of the same historical page can share a read if its raw rows are evicted.
        const end = Math.min(index - index % historyLimit + historyLimit, items.length) - 1;
        const before = (items[end].sequence ?? item.sequence) + 1;
        row = { item, turn: turnFor(item), stamp: same ? prior.stamp : ++stamp, before };
        known.delete(item.itemId);
        known.set(item.itemId, new WeakRef(row));
        if (known.size > maxReferences) known.delete(known.keys().next().value);
      }
      feed.rows.push(row);
    }
    if (!feeds.size) return;
    const markers = new Map();
    for (const feed of feeds.values()) {
      feed.token = feedToken(feed);
      markers.set(feed.rows.at(-1).item.itemId, feed);
    }
    return markers;
  }

  // Hash only when dropping raw data. A later history read can contain
  // different text even at the same journal revision.
  function references(feed) {
    const known = versions.get(slot(feed.scope, feed.generation));
    const rows = feed.rows.map(({ item, stamp, turn, before }) => {
      const ref = { item: { itemId: item.itemId }, digest: fingerprint(item), stamp, turn, before };
      if (known?.get(item.itemId)?.deref()?.stamp === stamp)
        known.set(item.itemId, new WeakRef(ref));
      return ref;
    });
    return { ...feed, rows, unloaded: true };
  }

  function release(key) {
    const grant = grants.get(key);
    if (!grant) return;
    grant.timer = undefined;
    for (const [token, entry] of grant.feeds)
      if (!entry.feed.unloaded)
        grant.feeds.set(token, { ...entry, feed: references(entry.feed) });
  }

  function revoke(key) {
    const grant = grants.get(key);
    if (!grant) return;
    clearTimeout(grant.timer);
    grant.disclosed.clear();
    grants.delete(key);
  }

  function grant(caller, page, target, earlier, retained, source) {
    if (!caller) return;
    const key = slot(caller, page.id);
    const old = grants.get(key);
    const prior = old && old.scope === page.scope && sameTargetGeneration(old.target, target)
      ? old : null;
    if (earlier && old && !prior) return;
    if (!target || !page.scope || (!prior && !source)) return revoke(key);
    const feeds = new Map();
    if (prior) {
      for (const [token, entry] of prior.feeds) {
        if (source?.has(entry.id)) continue;
        if (earlier || (retained?.has(entry.id) ?? entry.earlier))
          feeds.set(token, earlier ? entry : { ...entry, earlier: true });
      }
    }
    if (source) {
      for (const entry of page.entries) {
        const feed = source.get(entry.itemId);
        if (!feed || entry.agentFeed !== feed.token || entry.agentKey !== feed.header.agentKey ||
          feed.scope !== page.scope || feed.generation !== target.generation) continue;
        feeds.set(feed.token, { id: entry.itemId, feed, earlier });
      }
    }
    // Manual browsing has its own allowance, even when the live window is full.
    let count = 0, bytes = 0;
    for (const [token, entry] of [...feeds].reverse()) {
      if (!entry.earlier) continue;
      const { feed } = entry;
      count += feed.rows.length;
      if (count > maxReferences) feeds.delete(token);
      else if (!feed.unloaded) {
        bytes += feed.bytes ??= retainedBytes(feed.rows);
        if (count > maxEarlierRows || bytes > maxEarlierBytes)
          feeds.set(token, { ...entry, feed: references(feed) });
      }
    }
    if (!feeds.size) return revoke(key);
    const disclosed = new Map();
    if (prior?.disclosed.size) {
      for (const { feed } of feeds.values()) {
        for (const row of feed.rows) {
          const meta = prior.disclosed.get(row.item.itemId);
          if (meta?.stamp === row.stamp) disclosed.set(row.item.itemId, meta);
        }
      }
    }
    const timer = old?.timer?.refresh() ?? setTimeout(release, 120_000, key);
    timer.unref?.();
    grants.delete(key);
    grants.set(key, { target: prior?.target ?? { ...target }, scope: page.scope, feeds, disclosed, timer });
    details.grantAgents(caller, page.id, page.scope, disclosed);
    if (grants.size > MAX_PANES * 2) revoke(grants.keys().next().value);
  }

  // Search opens several agents at once. Share only in-flight history reads,
  // never a previous proof or another panel's grant.
  async function shared(key, load, signal) {
    if (!requests.has(key))
      requests.set(key, Promise.resolve(load()).finally(() => requests.delete(key)));
    const pending = requests.get(key);
    if (!signal) return pending;
    const stop = Promise.withResolvers();
    const cancel = () => stop.resolve(null);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      return await Promise.race([pending, stop.promise]);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  async function read(input, signal, caller) {
    const { id, token, scope, offset } = input ?? {};
    if (
      typeof id !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(id) ||
      typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) ||
      typeof scope !== "string" || !/^[a-f0-9]{64}$/.test(scope) ||
      !Number.isSafeInteger(offset) || offset < 0 ||
      Object.keys(input).some((name) => !["id", "token", "scope", "offset"].includes(name))
    ) fail("invalid_params");
    if (!caller || !native) fail();
    const key = slot(caller, id);
    function current() {
      if (signal?.aborted) fail("cancelled");
      const grant = grants.get(key);
      if (grant?.scope !== scope || !grant.feeds.has(token)) fail();
      return grant;
    }
    const original = current();
    const { feed } = original.feeds.get(token);
    if (offset >= feed.rows.length) fail("invalid_params");
    const target = await targetFor(id, signal, true);
    current();
    if (!sameTargetGeneration(original.target, target)) fail("conflict");
    const { runtimeId, sessionId } = target;
    const owner = slot(scope, target.generation);
    const head = await shared(owner, () => native(runtimeId, "agentSession.history", {
      sessionId, direction: "tail", limit: 1,
    }), signal);
    current();
    if (
      !head?.ok || head.page?.sessionId !== sessionId || !head.page.epoch ||
      chatScope(target, head.page.epoch) !== scope
    ) fail("conflict");
    let restored;
    const before = feed.rows[offset].before;
    if (feed.unloaded) {
      const cursor = { epoch: head.page.epoch, sequence: before };
      const page = await shared(slot(owner, before), () =>
        readBefore(native, target, cursor, historyLimit), signal);
      current();
      restored = new Map(page.items.map((item) => [item.itemId, item]));
    }
    const latest = await targetFor(id, signal, false);
    const grant = current();
    if (!sameTargetGeneration(target, latest)) fail("conflict");
    grant.timer?.refresh();
    const entries = [];
    const disclosed = [];
    let size = 64;
    let index = offset;
    for (; index < feed.rows.length; index++) {
      const row = feed.rows[index];
      if (restored && row.before !== before) break;
      const { stamp, turn } = row;
      let item = row.item;
      if (restored) {
        const found = restored.get(item.itemId);
        if (!found || fingerprint(found) !== row.digest) fail("conflict");
        item = found;
      }
      const entry = agentRow(item, null, feed.header);
      if (!entry) continue;
      historyItem(entry, item);
      entry.itemId = item.itemId;
      entry.sequence = item.sequence;
      if (turn !== undefined) entry.turn = turn;
      size += Buffer.byteLength(JSON.stringify(entry)) + 1;
      if (size > maxBytes) break;
      entries.push(entry);
      if (entry.shortened) {
        disclosed.push([item.itemId, {
          revision: item.revision, agentKey: entry.agentKey, stamp, target: grant.target,
        }]);
      }
    }
    for (const [id, meta] of disclosed) grant.disclosed.set(id, meta);
    return { entries, ...(index < feed.rows.length ? { next: index } : {}) };
  }
  return { project, grant, read };
}
