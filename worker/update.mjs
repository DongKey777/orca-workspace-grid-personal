import { readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownKey } from "./navigation.mjs";
import { runLocalOrca } from "./cli.mjs";
import { isSameGitRepository, compareAppVersions, isPrereleaseAppVersion, isValidAppVersion } from "./native-version.mjs";

const checkIntervalMs = 5 * 60_000; // 5분
const cacheKey = "grid.update.tags.v1";
const attemptKey = "grid.update.attempt.v1";
const installWindow = 11 * 60_000;
const gridRepo = "DongKey777/orca-workspace-grid-personal";
const gridUrl = "https://github.com/" + gridRepo;

function stableTag(tag) {
  return typeof tag === "string" && isValidAppVersion(tag) && !isPrereleaseAppVersion(tag);
}

async function githubTags() {
  const response = await fetch(
    "https://api.github.com/repos/" + gridRepo + "/git/matching-refs/tags/",
    {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!response.ok) throw Error("unavailable");
  return response.json();
}

// Orca follows the newest version tag for unpinned Git installs and version tags.
function newestTag(refs) {
  let latest = "0.0.0";
  for (const { ref } of refs) {
    if (!ref.startsWith("refs/tags/")) continue;
    const tag = ref.slice(10);
    if (!stableTag(tag)) continue;
    const version = tag.replace(/^v/i, "");
    if (compareAppVersions(version, latest) > 0) latest = version;
  }
  return latest;
}

export function createUpdates(
  storage,
  {
    profile = process.env.ORCA_USER_DATA_PATH,
    root = dirname(dirname(fileURLToPath(import.meta.url))),
    cli = runLocalOrca,
    tags = githubTags,
    now = Date.now,
  } = {},
) {
  const key = profile && isAbsolute(profile) && ownKey(root, profile);
  const build = basename(root);
  let checking, installing;

  // `plugin list` omits the Git ref. Never update a branch, a commit pin or another build.
  async function installed(requireRunningBuild = true) {
    if (key !== "dongkey777.workspace-grid") return;
    const data = await readFile(join(profile, "plugins", "plugins.lock.json"), "utf8");
    const lock = JSON.parse(data);
    const entry = lock.plugins?.[key];
    if (lock.version !== 1 || !entry || (requireRunningBuild && entry.contentHash !== build)) return;
    const source = entry.source;
    if (source?.kind !== "git" || typeof source.url !== "string" || !isSameGitRepository(source.url, gridUrl) || !stableTag(source.ref)) return;
    if (stableTag(entry.version) && compareAppVersions(source.ref, entry.version) === 0)
      return entry.version;
  }

  async function attemptStatus(from) {
    const attempt = await storage.get(attemptKey);
    if (!attempt || !stableTag(attempt.current) || (from && attempt.current !== from)) return {};
    const version = await installed(false);
    if (version && compareAppVersions(version, attempt.current) > 0) return { updated: true };
    if (version !== attempt.current || (attempt.build && attempt.build !== build)) return {};
    if (!(attempt.until > now() && attempt.until <= now() + installWindow)) return {};
    const latest = stableTag(attempt.latest) ? attempt.latest : undefined;
    if (attempt.approval) return { approval: true, latest };
    return { pendingUntil: attempt.until, latest };
  }

  async function status(from) {
    const saved = await attemptStatus(from);
    if (!installing || saved.pendingUntil || saved.updated || saved.approval) return saved;
    return { pendingUntil: installing.until, latest: installing.version };
  }

  const fresh = (cache) => cache?.until > now() && cache.until <= now() + checkIntervalMs;

  async function check() {
    const attempt = await status();
    if (attempt.pendingUntil) return { pendingUntil: attempt.pendingUntil };
    const current = await installed();
    if (!current) return {};
    let cache = await storage.get(cacheKey);
    if (!fresh(cache)) {
      cache = { until: now() + checkIntervalMs, current, build };
      try {
        cache.version = newestTag(await tags());
      } catch {
        // Keep the same check interval even offline or when GitHub rate-limits the request.
      }
      await storage.set(cacheKey, cache);
    }
    if (!stableTag(cache.version)) return { failed: true, until: cache.until };
    if (compareAppVersions(cache.version, current) > 0) {
      if (cache.current !== current || cache.build !== build)
        await storage.set(cacheKey, { ...cache, current, build });
      const offer = { current, latest: cache.version, until: cache.until };
      return attempt.approval ? { ...offer, approval: true } : offer;
    }
    return { until: cache.until };
  }

  async function install(version) {
    const cache = await storage.get(cacheKey);
    if (
      cache?.version !== version ||
      cache.build !== build ||
      !stableTag(cache.current) ||
      compareAppVersions(version, cache.current) <= 0
    )
      throw Error("invalid_params");
    const current = cache.current;
    const prior = await attemptStatus(current);
    if (prior.pendingUntil) throw Error("install_pending");
    if ((await installed()) !== current) throw Error("unavailable");
    if (prior.approval) return { approval: true };
    if (!fresh(cache)) return { failed: true, refresh: true };
    const attempt = { current, build, latest: version, until: now() + installWindow };
    try {
      await storage.set(attemptKey, attempt);
    } catch {
      return { failed: true };
    }
    // The CLI follows the source in the lockfile, which may change during the storage write.
    if ((await installed().catch(() => undefined)) !== current || !fresh(cache)) {
      await storage.delete(attemptKey);
      return { failed: true, refresh: true };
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
    if ((await attemptStatus(current)).updated) return {};
    await storage.delete(attemptKey);
    return { failed: true };
  }

  return async (input, { panel }) => {
    if (panel.surface !== "editor" || panel.contributionId !== "workspace-grid")
      throw Error("invalid_params");
    if (input?.action === "status") return status(input.current);
    if (input?.action === "check")
      return (checking ??= check().finally(() => {
        checking = undefined;
      }));
    if (input?.action !== "install" || !stableTag(input.version)) throw Error("invalid_params");
    const { version } = input;
    if (installing && installing.version !== version) throw Error("invalid_params");
    installing ??= {
      version,
      until: now() + installWindow,
      result: install(version).finally(() => { installing = undefined; }),
    };
    return installing.result;
  };
}
