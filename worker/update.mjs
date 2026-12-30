import { readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownKey } from "./navigation.mjs";
import { runLocalOrca } from "./cli.mjs";
import { isSameGitRepository, compareAppVersions } from "./native-version.mjs";
import { checkRelease, gridUrl, maxRetry, stableTag } from "./release-check.mjs";

const minute = 60_000;
const cacheKey = "grid.update.release.v1";
const realtimeKey = "grid.update.realtime.v1";
const attemptKey = "grid.update.attempt.v1";
const dismissedKey = "grid.update.dismissed.v1";
const installWindow = 11 * minute;
const refresh = { failed: true, refresh: true };

function newerVersion(cache, current) {
  const latest = cache?.release?.version;
  return latest && compareAppVersions(latest, current) > 0 ? latest : undefined;
}

function validRelease(release, now) {
  return Number.isSafeInteger(release?.id) && release.id > 0 && stableTag(release.version) &&
    Number.isSafeInteger(release.checkedAt) && release.checkedAt > 0 && release.checkedAt <= now;
}

export function createUpdates(
  storage,
  {
    profile = process.env.ORCA_USER_DATA_PATH,
    root = dirname(dirname(fileURLToPath(import.meta.url))),
    cli = runLocalOrca,
    fetch = globalThis.fetch,
    now = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    channel,
    subscribe,
    onOffer = () => {},
    onChange = () => {},
  } = {},
) {
  const key = profile && isAbsolute(profile) && ownKey(root, profile);
  const build = basename(root);
  const life = new AbortController();
  const supported = channel && typeof subscribe === "function";
  let checking, installing, starting, listener, active, offered, shown;
  let settings = Promise.resolve();

  // The CLI inventory omits the Git ref. Never update a branch, a commit pin or another build.
  async function installed(requireRunningBuild = true) {
    if (key !== "dongkey777.workspace-grid") return;
    try {
      const lock = JSON.parse(await readFile(join(profile, "plugins", "plugins.lock.json"), "utf8"));
      const entry = lock.plugins?.[key];
      if (lock.version !== 1 || !entry || (requireRunningBuild && entry.contentHash !== build)) return;
      const source = entry.source;
      if (source?.kind !== "git" || typeof source.url !== "string" ||
        !isSameGitRepository(source.url, gridUrl) || !stableTag(source.ref)) return;
      if (stableTag(entry.version) && source.ref.replace(/^v/i, "") === entry.version.replace(/^v/i, ""))
        return entry.version;
    } catch {
      return;
    }
  }

  async function attemptStatus(from, knownVersion) {
    const version = knownVersion ?? await installed(false);
    if (!version) return retire();
    const attempt = await storage.get(attemptKey);
    if (!attempt || !stableTag(attempt.current) || (from && attempt.current !== from)) return {};
    if (compareAppVersions(version, attempt.current) > 0) return { updated: true };
    if (version !== attempt.current || (attempt.build && attempt.build !== build)) return {};
    if (!Number.isSafeInteger(attempt.until) || attempt.until <= now() || attempt.until > now() + installWindow) return {};
    const latest = stableTag(attempt.latest) ? attempt.latest : undefined;
    if (attempt.approval) return { approval: true, latest };
    return { pendingUntil: attempt.until, latest };
  }

  async function status(from) {
    const saved = await attemptStatus(from);
    if (!installing || saved.pendingUntil || saved.updated || saved.approval) return saved;
    return { pendingUntil: installing.until, latest: installing.version };
  }

  function show(latest) {
    if (life.signal.aborted || latest === shown) return;
    shown = latest;
    onOffer(latest);
  }

  async function present(latest) {
    offered = latest;
    const dismissed = latest && await storage.get(dismissedKey);
    if (offered === latest) show(latest && latest !== dismissed ? latest : null);
  }

  function cancelCheck() {
    checking?.controller.abort();
    checking = undefined;
  }

  function disconnect() {
    cancelCheck();
    const session = active;
    active = undefined;
    if (!session) return;
    clearTimer(session.timer);
    session.close?.();
  }

  function retire() {
    disconnect();
    listener?.dispose();
    listener = undefined;
    offered = undefined;
    if (shown) show(null);
    return {};
  }

  function schedule(at) {
    const session = active;
    if (!session) return;
    clearTimer(session.timer);
    session.timer = setTimer(() => {
      if (active === session) return background();
    }, Math.max(0, at - now()));
    session.timer?.unref?.();
  }

  function connect() {
    if (active || life.signal.aborted) return;
    cancelCheck();
    const session = active = {
      catchUp: true,
      mode: "connecting",
      seen: new Set(),
      hintAt: Infinity,
      nextHintAt: 0,
    };
    try {
      session.close = subscribe({
        key: channel.key,
        cluster: channel.cluster,
        onChange(revision) {
          if (session !== active || session.seen.has(revision)) return;
          const [action, id] = revision.split("-");
          session.seen.delete((action === "refresh" ? "withdraw-" : "refresh-") + id);
          if (session.seen.size >= 32) session.seen.delete(session.seen.values().next().value);
          session.seen.add(revision);
          session.revision = revision;
          if (session.hintAt === Infinity) {
            session.hintAt = Math.max(now(), session.nextHintAt);
            void background();
          }
        },
        onState(connected) {
          const mode = connected ? "connected" : "fallback";
          if (session !== active || session.mode === mode) return;
          if (connected && session.mode === "fallback") session.catchUp = true;
          session.mode = mode;
          onChange();
          void background();
        },
      });
    } catch {
      session.mode = "fallback";
    }
  }

  async function initialize() {
    const current = await installed();
    if (!current || life.signal.aborted) return;
    const enabled = supported && await storage.get(realtimeKey) === true;
    const cache = await savedCache();
    if ((await installed()) !== current || life.signal.aborted) return;
    listener = storage.onDidChange?.(({ key }) => {
      if (key !== dismissedKey || life.signal.aborted) return;
      onChange();
      void present(offered).catch(() => {});
    });
    await present(newerVersion(cache, current));
    if (enabled && (await installed()) === current) connect();
  }

  function prepare() {
    return starting ??= initialize().catch((error) => {
      retire();
      starting = undefined;
      throw error;
    });
  }

  async function toggle(enabled) {
    if (!supported || life.signal.aborted) return false;
    const current = await installed();
    if (!current) {
      retire();
      return false;
    }
    if (enabled && active) return true;
    if (!enabled) disconnect();
    await storage.set(realtimeKey, enabled);
    if ((await installed()) !== current || life.signal.aborted) return false;
    if (enabled) connect();
    onChange();
    return true;
  }

  function deadline(cache) {
    if (cache.failures || cache.waiting) return cache.retryAt;
    const period = active?.mode === "connected" ? 30 : 5;
    return Math.max(cache.retryAt, cache.release.checkedAt + period * minute);
  }

  async function savedCache() {
    const cache = await storage.get(cacheKey);
    if (!cache || !stableTag(cache.current) || typeof cache.build !== "string" ||
      !/^[a-f0-9]{64}$/i.test(cache.build) || !Number.isSafeInteger(cache.retryAt) ||
      cache.retryAt < 0 || cache.retryAt > now() + maxRetry) return;
    if (cache.failures && (!Number.isInteger(cache.failures) || cache.failures < 1 || cache.failures > 6)) return;
    if (cache.release ? !validRelease(cache.release, now()) : !cache.failures) return;
    return cache;
  }

  async function verify(current, cache, version, signal = life.signal) {
    if ((await installed()) !== current || signal.aborted) return;
    const result = await checkRelease({ fetch, now, signal }, version);
    if ((await installed()) !== current || signal.aborted) return;
    const next = { current, build, retryAt: result.retryAt };
    if (result.failed) {
      if (cache?.release) next.release = cache.release;
      next.failures = Math.min(6, (cache?.failures ?? 0) + 1);
      const delay = Math.min(30, 2 ** (next.failures - 1)) * minute;
      next.retryAt = Math.max(next.retryAt, now() + delay);
    } else {
      next.release = result.release;
      if (result.waiting) {
        next.waiting = true;
        next.retryAt = Math.max(next.retryAt, now() + minute);
      }
    }
    await storage.set(cacheKey, next);
    return next;
  }

  async function check(signal) {
    const session = active;
    const current = await installed();
    if (signal?.aborted || life.signal.aborted) return {};
    if (!current) return retire();
    const result = {};
    if (supported) result.realtime = session?.mode ?? "off";
    const attempt = installing ? { pendingUntil: installing.until } : await attemptStatus(undefined, current);
    if (signal?.aborted) return {};
    if (attempt.pendingUntil) {
      schedule(attempt.pendingUntil);
      return { ...result, pendingUntil: attempt.pendingUntil };
    }
    let cache = await savedCache();
    if (signal?.aborted || life.signal.aborted) return {};
    const hinted = session && session.hintAt <= now();
    const catchUp = session?.catchUp && cache?.release?.checkedAt <= now() - minute;
    if (session) session.catchUp = false;
    const due = !cache || deadline(cache) <= now() || ((hinted || catchUp) && cache.retryAt <= now());
    if (signal && due) {
      const revision = hinted && session.revision;
      if (hinted) {
        session.hintAt = Infinity;
        session.nextHintAt = now() + minute;
        session.revision = undefined;
      }
      cache = await verify(current, cache, undefined, signal);
      if (signal.aborted) return {};
      if (!cache) return retire();
      // GitHub's latest endpoint can briefly lag the publication event.
      if (revision && !cache.failures && (revision.startsWith("refresh-")
        ? revision !== "refresh-" + cache.release.id
        : revision === "withdraw-" + cache.release.id))
        session.hintAt = Math.min(session.hintAt, session.nextHintAt);
    } else if (!cache) {
      return { ...result, until: now() };
    } else if (cache.current !== current || cache.build !== build) {
      cache = { ...cache, current, build };
      await storage.set(cacheKey, cache);
    }
    if (life.signal.aborted || signal?.aborted || session !== active) return {};
    if (cache.failures) result.failed = true;
    if (cache.waiting) result.waiting = true;
    const latest = newerVersion(cache, current);
    if (latest) {
      result.current = current;
      result.latest = latest;
      if (attempt.approval) result.approval = true;
    }
    await present(result.latest);
    result.until = deadline(cache);
    if (session && session === active) {
      result.realtime = session.mode;
      schedule(Math.min(result.until, Math.max(cache.retryAt, session.hintAt)));
    }
    if (due && signal && !signal.aborted) onChange();
    return result;
  }

  function checkNow() {
    if (!checking) {
      const controller = new AbortController();
      const result = check(controller.signal).finally(() => {
        if (checking?.controller === controller) checking = undefined;
      });
      checking = { controller, result };
    }
    return checking.result;
  }

  function background() {
    const session = active;
    if (session && !installing) return checkNow().catch(() => {
      if (session === active) schedule(now() + minute);
    });
  }

  async function install(version) {
    await checking?.result;
    const current = await installed();
    if (!current || life.signal.aborted) {
      retire();
      return refresh;
    }
    const cache = await savedCache();
    if (!cache) throw Error("invalid_params");
    if (cache.current !== current || cache.build !== build) return refresh;
    const prior = await attemptStatus(current);
    if (prior.pendingUntil) throw Error("install_pending");
    if (prior.approval) return { approval: true };
    if (cache.release?.version !== version || compareAppVersions(version, current) <= 0)
      return { refresh: true };
    if (cache.waiting) return { refresh: true, waiting: true };
    if (cache.failures || cache.retryAt > now()) return refresh;
    const expires = deadline(cache);
    const startedAt = now();
    const attempt = { current, build, latest: version, until: now() + installWindow };
    try {
      const next = await verify(current, cache, version);
      if (!next || next.failures) return refresh;
      if (next.waiting) return { refresh: true, waiting: true };
      if (next.release.version !== version || cache.release.id !== next.release.id) {
        await present(newerVersion(next, current));
        return { refresh: true };
      }
      await storage.set(attemptKey, attempt);
    } catch {
      return { failed: true };
    }
    // Orca follows the source in the lockfile, which can change during the storage writes.
    if ((await installed()) !== current || life.signal.aborted ||
      (expires > startedAt && expires <= now()) || now() >= startedAt + 5 * minute) {
      await storage.delete(attemptKey);
      return refresh;
    }
    try {
      // Never take a CLI target or an approval fingerprint from the editor.
      await cli(["plugin", "update", key]);
    } catch (error) {
      if (error.code === "approval_required") {
        await storage.set(attemptKey, { ...attempt, until: now() + installWindow, approval: true });
        return { approval: true };
      }
      if (error.code !== "update_failed") throw error;
    }
    // Orca has answered. Without a newer version, nothing is left to wait for.
    if ((await attemptStatus(current)).updated) {
      retire();
      return {};
    }
    await storage.delete(attemptKey);
    return { failed: true };
  }

  async function request(input, { panel }) {
    if (panel?.surface !== "editor" || panel.contributionId !== "workspace-grid")
      throw Error("invalid_params");
    if (life.signal.aborted) return {};
    if (input?.action === "status") return status(input.current);
    if (input?.action === "check") {
      await prepare();
      return checkNow();
    }
    if (input?.action === "realtime") {
      if (typeof input.enabled !== "boolean") throw Error("invalid_params");
      await prepare();
      const changed = settings.then(() => toggle(input.enabled));
      settings = changed.catch(() => {});
      if (!await changed) return {};
      const session = active;
      const result = await (session ? checkNow() : check());
      return session === active ? result : check();
    }
    if (input?.action !== "install" || !stableTag(input.version)) throw Error("invalid_params");
    const { version } = input;
    if (installing && installing.version !== version) throw Error("invalid_params");
    installing ??= {
      version,
      until: now() + installWindow,
      result: install(version).finally(() => {
        installing = undefined;
        void background();
      }).then((result) => {
        if (!life.signal.aborted && shown !== undefined && (!result.failed || result.refresh)) onChange();
        return result;
      }),
    };
    return installing.result;
  }

  request.start = async () => {
    await prepare();
    await background();
  };
  request.dispose = () => {
    life.abort();
    retire();
  };
  return request;
}
