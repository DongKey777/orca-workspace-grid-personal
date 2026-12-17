import { readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownKey } from "./navigation.mjs";
import { runLocalOrca } from "./cli.mjs";
import { compareAppVersions, isPrereleaseAppVersion, isValidAppVersion } from "./native-version.mjs";

const day = 86_400_000;
const cacheKey = "grid.update.tags.v1";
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
  let checking,
    installing = false,
    offered;

  // `plugin list` omits the Git ref. Never update a branch, a commit pin or another build.
  async function installed() {
    if (key !== "dongkey777.workspace-grid") return;
    const data = await readFile(join(profile, "plugins", "plugins.lock.json"), "utf8");
    const lock = JSON.parse(data);
    const entry = lock.plugins?.[key];
    if (lock.version !== 1 || entry?.contentHash !== basename(root)) return;
    const source = entry.source;
    if (source?.kind !== "git" || source.url !== gridUrl || !stableTag(source.ref)) return;
    if (stableTag(entry.version) && compareAppVersions(source.ref, entry.version) === 0)
      return entry.version;
  }

  async function check() {
    offered = undefined;
    const current = await installed();
    if (!current) return {};
    let cache = await storage.get(cacheKey);
    if (!(cache?.until > now() && cache.until <= now() + day)) {
      cache = { until: now() + day };
      try {
        cache.version = newestTag(await tags());
      } catch {
        // Keep the daily limit even offline or when GitHub rate-limits the request.
      }
      await storage.set(cacheKey, cache);
    }
    if (stableTag(cache.version) && compareAppVersions(cache.version, current) > 0) {
      offered = { current, latest: cache.version, until: cache.until };
      return offered;
    }
    return { until: cache.until };
  }

  return async (input, { panel }) => {
    if (panel.surface !== "editor" || panel.contributionId !== "workspace-grid")
      throw Error("invalid_params");
    if (input?.action === "check")
      return (checking ??= check().finally(() => {
        checking = undefined;
      }));
    if (
      input?.action !== "install" ||
      installing ||
      !offered ||
      input.version !== offered.latest ||
      now() >= offered.until
    )
      throw Error("invalid_params");
    const current = offered.current;
    installing = true;
    try {
      if ((await installed()) !== current) throw Error("unavailable");
      // Never take a CLI target or an approval fingerprint from the editor.
      await cli(["plugin", "update", key]);
      return {};
    } catch (error) {
      if (error.code === "approval_required") return { approval: true };
      throw error;
    } finally {
      installing = false;
    }
  };
}
