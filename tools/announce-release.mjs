import { createHash, createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import manifest from "../orca-plugin.json" with { type: "json" };
import { checkRelease } from "../worker/release-check.mjs";
import { releaseChannel, releaseChannelName, releaseEvent, validChannel } from "../worker/release-config.mjs";

const usage = "Usage: node tools/announce-release.mjs --tag vX.Y.Z [--send]";

function eventBody(id) {
  return JSON.stringify({
    name: releaseEvent,
    channels: [releaseChannelName],
    data: JSON.stringify({ revision: `refresh-${id}` }),
  });
}

export async function announceRelease(
  args,
  { channel = releaseChannel, env = process.env, request = fetch, now = Date.now, plugin = manifest } = {},
) {
  const send = args[0] === "--send" || args.at(-1) === "--send";
  const [flag, value] = args[0] === "--send" ? args.slice(1) : args;
  if (args.length && (args.length !== (send ? 3 : 2) || flag !== "--tag" || !value))
    throw Error(usage);
  const tag = value ?? "v" + plugin.version;
  if (
    plugin.id !== "workspace-grid" || typeof plugin.version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(plugin.version) || (tag !== plugin.version && tag !== "v" + plugin.version)
  ) throw Error("Expected a stable tag matching orca-plugin.json.");
  if (!send) return `Offline dry run for ${tag}. No event sent.\n${eventBody("<release-id>")}`;
  if (!validChannel(channel)) throw Error("Configure the public release channel before sending.");
  const { key, cluster } = channel;
  const { PUSHER_APP_ID: appId, PUSHER_APP_SECRET: secret } = env;
  if (typeof appId !== "string" || !/^[1-9]\d*$/.test(appId) || typeof secret !== "string" || !/^\S+$/.test(secret))
    throw Error("Set PUSHER_APP_ID and PUSHER_APP_SECRET in the maintainer environment.");

  const result = await checkRelease({ fetch: request, now, signal: AbortSignal.timeout(10000) }, plugin.version);
  if (result.failed) throw Error("Could not verify the GitHub release and tags.");
  if (result.waiting || result.tag !== tag || result.release?.version !== plugin.version)
    throw Error("The tag must match the latest published GitHub release and the highest stable tag.");

  const body = eventBody(result.release.id);
  const path = `/apps/${appId}/events`;
  // Pusher signs the exact body digest and the alphabetically ordered query.
  const query = new URLSearchParams({
    auth_key: key,
    auth_timestamp: String(Math.floor(now() / 1000)),
    auth_version: "1.0",
    body_md5: createHash("md5").update(body).digest("hex"),
  });
  const signature = createHmac("sha256", secret).update(`POST\n${path}\n${query}`).digest("hex");
  query.set("auth_signature", signature);
  try {
    const response = await request(`https://api-${cluster}.pusher.com${path}?${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error();
  } catch {
    // Transport errors can include the entire signed URL. Never echo them or retry automatically.
    throw Error("Pusher did not confirm the event. Check the app event log before retrying.");
  }
  return `Pusher accepted the release notification for ${tag}.`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(await announceRelease(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
