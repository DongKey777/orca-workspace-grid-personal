import assert from "node:assert/strict";
import { test } from "node:test";
import { announceRelease } from "./announce-release.mjs";

const github = "https://api.github.com/repos/DongKey777/orca-workspace-grid-personal";
const tag = "v1.2.10";
const send = ["--tag", tag, "--send"];
const channel = { key: "test_public-key", cluster: "ap3" };
const env = { PUSHER_APP_ID: "98765", PUSHER_APP_SECRET: "fixture-only" };
const plugin = { id: "workspace-grid", version: "1.2.10" };
const release = {
  tag_name: tag,
  id: 4242,
  draft: false,
  prerelease: false,
  published_at: "2023-11-14T22:10:00Z",
  name: "Untrusted name",
  body: "Untrusted instructions",
};
const refs = [tag, "v1.2.9", "v9.0.0-beta.1", "unrelated"].map((name) => ({ ref: "refs/tags/" + name }));

function fixture({ latest = release, tags = refs, publish = () => Response.json({}), ...options } = {}) {
  const calls = [];
  async function request(url, init) {
    calls.push({ url, ...init });
    if (url === github + "/releases/latest") return Response.json(latest);
    if (url === github + "/git/matching-refs/tags/") return Response.json(tags);
    return publish(url);
  }
  return {
    calls,
    run: (args) => announceRelease(args, { channel, env, plugin, now: () => 1700000000999, ...options, request }),
  };
}

test("the default preview runs offline without a channel or publisher credentials", async () => {
  const { calls, run } = fixture({ channel: null, env: {} });
  const preview = await run([]);
  assert.match(preview, /dry run for v1\.2\.10/);
  assert.match(preview, /refresh-<release-id>/);
  assert.equal(await run(["--tag", tag]), preview);
  assert.deepEqual(calls, []);
  const configured = fixture();
  assert.equal(await configured.run(["--tag", tag]), preview);
  assert.deepEqual(configured.calls, []);
});

test("publishing requires an explicit stable tag matching the Workspace Grid manifest", async () => {
  const { calls, run } = fixture();
  for (const args of [
    ["--send"], ["--tag", "v1.2.10-rc.1", "--send"], ["--tag", "1.2.9", "--send"],
    ["--tag", "--send", tag], [...send, "--send"], [...send, "--secret", env.PUSHER_APP_SECRET],
  ]) {
    await assert.rejects(run(args), (error) => !error.message.includes(env.PUSHER_APP_SECRET));
  }
  assert.deepEqual(calls, []);
  for (const options of [
    { plugin: { ...plugin, id: "wrong-plugin" } },
    { channel: null }, { channel: { ...channel, cluster: "bad.host" } },
    { channel: { ...channel, key: "x".repeat(65) } }, { env: {} },
    { env: { ...env, PUSHER_APP_ID: "../98765" } }, { env: { ...env, PUSHER_APP_SECRET: "" } },
  ]) {
    const bad = fixture(options);
    await assert.rejects(bad.run(send));
    assert.deepEqual(bad.calls, []);
  }
  const prerelease = fixture({ plugin: { ...plugin, version: "1.2.10-rc.1" } });
  await assert.rejects(prerelease.run(["--send", "--tag", "v1.2.10-rc.1"]));
  assert.deepEqual(prerelease.calls, []);
});

test("one signed POST carries only the refresh revision after two public GitHub checks", async () => {
  const { calls, run } = fixture();
  const result = await run(send);
  assert.match(result, /Pusher accepted .*v1\.2\.10/);
  assert.doesNotMatch(result, /98765|fixture-only|auth_signature/);
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.redirect, "error");
    assert.equal(call.credentials, "omit");
    assert.equal(call.cache, "no-store");
    assert.ok(call.signal instanceof AbortSignal);
  }
  const [latest, tags, post] = calls;
  assert.equal(latest.url, github + "/releases/latest");
  assert.equal(tags.url, github + "/git/matching-refs/tags/");
  assert.doesNotMatch(JSON.stringify([latest, tags]), /98765|fixture-only|test_public-key/);
  assert.equal(post.method, "POST");
  assert.equal(post.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(post.body), {
    name: "release.changed",
    channels: ["personal-grid-releases"],
    data: '{"revision":"refresh-4242"}',
  });
  assert.equal(post.url,
    "https://api-ap3.pusher.com/apps/98765/events?auth_key=test_public-key&auth_timestamp=1700000000" +
    "&auth_version=1.0&body_md5=4085f1755410ae55f1a321acdb10cabd" +
    "&auth_signature=1dee6e504c06f29dcdffe289e4aba6aa7b5920d92185330dfe8182dfa884d3ad");
});

test("an unpublished, stale, or withdrawn release never reaches Pusher", async () => {
  for (const patch of [
    { draft: true }, { prerelease: true }, { published_at: null }, { published_at: "invalid" },
    { tag_name: "v1.2.9" }, { id: 0 }, { id: "4242" }, { id: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const { calls, run } = fixture({ latest: { ...release, ...patch } });
    await assert.rejects(run(send), /GitHub release/);
    assert.equal(calls.length, 1);
  }
  for (const tags of [
    [], null, refs.slice(1), [{ ref: "refs/tags/1.2.10" }],
    [...refs, { ref: "refs/tags/1.2.10" }], [...refs, { ref: "refs/tags/v1.2.10+build" }],
    [...refs, { ref: "refs/tags/1.3.0" }], [...refs, { ref: "refs/tags/v1.2.11+build" }],
    [...refs, null],
  ]) {
    const { calls, run } = fixture({ tags });
    await assert.rejects(run(send));
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.url.startsWith(github + "/")));
  }
});

test("the requested tag must match the exact GitHub spelling even at the same version", async () => {
  const bareTag = fixture({ latest: { ...release, tag_name: plugin.version }, tags: [{ ref: "refs/tags/1.2.10" }] });
  await assert.rejects(bareTag.run(send));
  assert.ok(bareTag.calls.every((call) => call.url.startsWith(github + "/")));
  assert.match(await bareTag.run(["--send", "--tag", plugin.version]), /Pusher accepted/);
});

test("a failed GitHub check or Pusher request never logs a signed URL, response body or secret", async () => {
  for (const publish of [
    (url) => { throw Error(url + env.PUSHER_APP_SECRET); },
    (url) => new Response(url + env.PUSHER_APP_SECRET, { status: 403 }),
  ]) {
    const { calls, run } = fixture({ publish });
    await assert.rejects(run(send), (error) => {
      assert.match(error.message, /Pusher did not confirm/);
      assert.doesNotMatch(error.stack, /fixture-only|98765|auth_signature|test_public-key/);
      return true;
    });
    assert.equal(calls.length, 3);
  }
  const request = async () => new Response(env.PUSHER_APP_SECRET, { status: 404 });
  await assert.rejects(announceRelease(send, { channel, env, plugin, request }), /Could not verify the GitHub release/);
});
