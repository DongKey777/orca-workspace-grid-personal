import { compareAppVersions, isPrereleaseAppVersion, isValidAppVersion } from "./native-version.mjs";

const repo = "DongKey777/orca-workspace-grid-personal";
export const maxRetry = 7 * 86_400_000;
export const gridUrl = "https://github.com/" + repo;

export function stableTag(tag) {
  return typeof tag === "string" && tag.length <= 128 && tag.trim() === tag &&
    isValidAppVersion(tag) && !isPrereleaseAppVersion(tag);
}

function retryDeadline({ headers, status }, now) {
  const after = headers.get("retry-after");
  const retry = /^\d+$/.test(after) ? now + Number(after) * 1000 : Date.parse(after);
  const reset = status === 429 || headers.get("x-ratelimit-remaining") === "0"
    ? Number(headers.get("x-ratelimit-reset")) * 1000 : 0;
  return Math.min(now + maxRetry, Math.max(...[0, retry, reset].filter(Number.isSafeInteger)));
}

// Orca picks the highest stable version tag, including tags without a release.
function matchesUniqueHighestTag(refs, tag) {
  if (!Array.isArray(refs)) throw Error("unavailable");
  let found = false;
  for (const entry of refs) {
    if (typeof entry?.ref !== "string" || !entry.ref.startsWith("refs/tags/")) throw Error("unavailable");
    const candidate = entry.ref.slice(10);
    if (candidate === tag) found = true;
    else if (isValidAppVersion(candidate) && !isPrereleaseAppVersion(candidate) &&
      compareAppVersions(candidate, tag) >= 0) return false;
  }
  return found;
}

export async function checkRelease({ fetch, now, signal }, installing) {
  let retryAt = 0;
  async function read(path) {
    signal.throwIfAborted();
    const response = await fetch("https://api.github.com/repos/" + repo + "/" + path, {
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    retryAt = retryDeadline(response, now());
    if (response.status !== 200 || /\brel\s*=\s*"?next\b/i.test(response.headers.get("link") ?? ""))
      throw Error("unavailable");
    return response.json();
  }

  try {
    const data = await read("releases/latest");
    if (!Number.isSafeInteger(data?.id) || data.id < 1 || !stableTag(data.tag_name) ||
      data.draft !== false || data.prerelease !== false ||
      typeof data.published_at !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(data.published_at) ||
      !Number.isFinite(Date.parse(data.published_at)))
      throw Error("unavailable");
    const release = { id: data.id, version: data.tag_name.replace(/^v/i, ""), checkedAt: now() };
    if (release.version === installing) {
      if (retryAt > now()) throw Error("unavailable");
      const refs = await read("git/matching-refs/tags/");
      if (!matchesUniqueHighestTag(refs, data.tag_name)) return { release, retryAt, waiting: true };
    }
    return { release, retryAt, tag: data.tag_name };
  } catch {
    return { failed: true, retryAt };
  }
}
