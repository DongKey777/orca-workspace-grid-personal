import { assert, test } from "orca/testing";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUpdates } from "./update.mjs";

const key = "dongkey777.workspace-grid";
const repo = "https://github.com/DongKey777/orca-workspace-grid-personal";
const minute = 60_000;
const period = 5 * minute;
const api = "https://api.github.com/repos/DongKey777/orca-workspace-grid-personal/";
const latestUrl = api + "releases/latest";
const tagsUrl = api + "git/matching-refs/tags/";
const enable = { action: "realtime", enabled: true };
const disable = { action: "realtime", enabled: false };
const channel = { key: "test-key", cluster: "ap3" };
const dismissed = "grid.update.dismissed.v1";
const release = (tag_name, id = 10) => ({
  tag_name, id, draft: false, prerelease: false, published_at: "2025-01-02T10:20:30Z",
});
const panel = { surface: "editor", contributionId: "workspace-grid" };
const check = { action: "check" };
const apply = { action: "install", version: "0.18.10" };

function fixture(t) {
  const profile = mkdtempSync(join(tmpdir(), "grid-update-"));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const root = join(profile, "plugins", key, "a".repeat(64));
  mkdirSync(root, { recursive: true });
  const data = new Map();
  const listeners = new Set();
  const storage = {
    get: (k) => data.get(k),
    set(k, v) {
      data.set(k, v);
      for (const notify of listeners) notify({ key: k });
    },
    delete(k) {
      data.delete(k);
      for (const notify of listeners) notify({ key: k });
    },
    onDidChange(notify) {
      listeners.add(notify);
      return { dispose: () => listeners.delete(notify) };
    },
  };
  const plugin = {
    contentHash: "a".repeat(64),
    version: "0.18.9",
    source: { kind: "git", url: repo, ref: "v0.18.9" },
  };
  const state = {
    plugin,
    storage,
    time: Date.parse("2026-01-02T10:20:30Z"),
    release: release("v0.18.10"),
    calls: [],
    offers: [],
    changes: 0,
    sockets: [],
    timers: new Map(),
    requests: 0,
    installs: [],
    refs: ["v0.18.9", "v0.18.10", "v1.0.0-beta.1", "v1.0.0;exit"],
    install: async () => {
      plugin.version = "0.18.10";
    },
  };
  state.write = () =>
    writeFileSync(
      join(profile, "plugins", "plugins.lock.json"),
      JSON.stringify({ version: 1, plugins: { [key]: plugin } }),
    );
  state.write();
  state.fetch = async (url) => {
    if (url === latestUrl) return Response.json(state.release);
    if (url === tagsUrl) return Response.json(state.refs.map((tag) => ({ ref: "refs/tags/" + tag })));
    throw Error("unexpected URL");
  };
  state.advance = async (ms) => {
    state.time += ms;
    for (const [callback, due] of state.timers) {
      if (due <= state.time) {
        state.timers.delete(callback);
        await callback();
      }
    }
  };
  state.start = (options = {}) => {
    const request = createUpdates(storage, {
      profile,
      root,
      now: () => state.time,
      fetch: async (url, init) => {
        state.calls.push({ url, init });
        if (url === latestUrl) state.requests++;
        return state.fetch(url, init);
      },
      onOffer: (latest) => state.offers.push(latest),
      onChange: () => { state.changes++; },
      setTimer(callback, ms) {
        state.timers.set(callback, state.time + ms);
        return callback;
      },
      clearTimer: (callback) => state.timers.delete(callback),
      subscribe(socket) {
        state.sockets.push(socket);
        return () => { socket.closed = true; };
      },
      cli: async (args) => {
        state.installs.push(args);
        return state.install();
      },
      ...options,
    });
    t.after(() => request.dispose?.());
    return Object.assign((input, sender = panel) => request(input, { panel: sender }), request);
  };
  return state;
}

test("one published-release check per five minutes across panes and restarts", async (t) => {
  const f = fixture(t),
    run = f.start();
  const [a, b] = await Promise.all([run(check), run(check)]);
  assert.deepEqual(a, b);
  assert.equal(a.latest, "0.18.10");
  f.time += period - 1;
  assert.deepEqual(await f.start()(check), a);
  assert.equal(f.requests, 1);
  f.time++;
  f.release = release("v0.18.9", 9);
  assert.equal((await run(check)).latest, undefined);
  assert.equal(f.requests, 2);
  assert.deepEqual(f.installs, []);
});

test("Grid releases use Orca version ordering and ignore build metadata for an equal version", async (t) => {
  const f = fixture(t);
  const run = f.start();
  f.release = release("v0.18.9+build.99");
  assert.equal((await run(check)).latest, undefined);
  f.time += period;
  f.release = release("v0.18.10+build.1");
  assert.equal((await run(check)).latest, "0.18.10+build.1");
  assert.deepEqual(f.installs, []);
});

test("offline checks back off across restarts", async (t) => {
  const f = fixture(t);
  f.fetch = async () => { throw Error("offline"); };
  assert.equal((await f.start()(check)).latest, undefined);
  await f.start()(check);
  assert.equal(f.requests, 1);
});

test("local, fork, branch and commit installs never contact GitHub", async (t) => {
  for (const source of [
    { kind: "local-path" },
    { url: repo + "-fork" },
    { ref: "main" },
    { ref: "a".repeat(40) },
  ]) {
    const f = fixture(t);
    Object.assign(f.plugin.source, source);
    f.write();
    await f.start()(check);
    assert.equal(f.requests, 0);
  }
});

test("install requires the displayed version and rechecks the installation source", async (t) => {
  const f = fixture(t),
    run = f.start();
  await assert.rejects(run(apply));
  await run(check);
  await assert.rejects(run({ action: "install", version: "--all" }));
  f.plugin.source.kind = "local-path";
  f.write();
  assert.deepEqual(await run(apply), { failed: true, refresh: true });
  assert.deepEqual(f.installs, []);
});

test("a lost reply after worker replacement does not trigger another update", async (t) => {
  const f = fixture(t),
    run = f.start();
  await run(check);
  f.install = async () => {
    f.plugin.version = "0.18.10";
    f.plugin.source.ref = "v0.18.10";
    f.write();
    throw Error("disconnected");
  };
  await Promise.allSettled([run(apply), run(apply)]);
  assert.equal((await f.start()(check)).latest, undefined);
  assert.deepEqual(f.installs, [["plugin", "update", key]]);
  assert.equal(f.requests, 2);
});

test("an approval prompt never causes a second CLI call", async (t) => {
  const f = fixture(t),
    run = f.start();
  await run(check);
  f.install = async () => {
    throw Object.assign(Error("approval"), { code: "approval_required" });
  };
  assert.deepEqual(await run(apply), { approval: true });
  const reopened = f.start();
  assert.equal((await reopened(check)).approval, true);
  assert.deepEqual(await reopened(apply), { approval: true });
  assert.deepEqual(f.installs, [["plugin", "update", key]]);
});

test("the same GitHub repository follows tags with HTTPS, .git, lowercase and SSH URLs", async (t) => {
  for (const url of [repo, repo + ".git", repo.toLowerCase(), "git@github.com:DongKey777/orca-workspace-grid-personal.git"]) {
    const f = fixture(t);
    f.plugin.source.url = url;
    f.write();
    assert.equal((await f.start()(check)).latest, apply.version);
  }
});

test("a timed out update checks the installed version without a second CLI run", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  f.install = async () => { throw Error("disconnected"); };
  await assert.rejects(run(apply));
  const reopened = f.start();
  assert.ok((await reopened(check)).pendingUntil > f.time);
  await assert.rejects(reopened(apply));
  f.plugin.contentHash = "b".repeat(64);
  f.plugin.source.ref = f.plugin.version = "0.18.11";
  f.write();
  assert.deepEqual(await reopened({ action: "status" }), { updated: true });
  assert.equal(f.requests, 2);
  assert.equal(f.installs.length, 1);
});

test("an unconfirmed install expires without starting another install", async (t) => {
  const f = fixture(t);
  const run = f.start();
  await run(check);
  f.install = async () => { throw Error("disconnected"); };
  await assert.rejects(run(apply));
  const { pendingUntil } = await run({ action: "status" });
  f.time = pendingUntil - 1;
  assert.deepEqual(await run(check), { pendingUntil });
  f.time++;
  assert.deepEqual(await run({ action: "status" }), {});
  assert.equal((await run(check)).latest, apply.version);
  assert.equal(f.installs.length, 1);
});

test("a stale attempt cannot lock or ask for approval after a pin or downgrade", async (t) => {
  for (const approval of [false, true]) {
    const f = fixture(t), run = f.start();
    await run(check);
    f.install = async () => {
      throw Object.assign(Error("unconfirmed"), { code: approval ? "approval_required" : "timeout" });
    };
    await run(apply).catch(() => undefined);
    f.plugin.source.ref = "main";
    f.write();
    assert.deepEqual(await f.start()(check), {});
    assert.deepEqual(await run({ action: "status" }), {});
    f.plugin.source.ref = f.plugin.version = "0.18.8";
    f.write();
    const next = await f.start()(check);
    assert.equal(next.current, "0.18.8");
    assert.equal(next.approval, undefined);
    assert.equal(next.pendingUntil, undefined);
    assert.equal(f.installs.length, 1);
  }
});

test("an update that Orca refused or had nothing to install can be tried again at once", async (t) => {
  for (const install of [
    async () => { throw Object.assign(Error("refused"), { code: "update_failed" }); },
    async () => {},
  ]) {
    const f = fixture(t), run = f.start();
    await run(check);
    f.install = install;
    assert.deepEqual(await run(apply), { failed: true });
    assert.deepEqual(await run({ action: "status" }), {});
    assert.equal((await f.start()(check)).latest, apply.version);
    assert.deepEqual(await run(apply), { failed: true });
    assert.equal(f.installs.length, 2);
  }
});

test("a confirmed update keeps its result for a Grid that lost the reply", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  f.install = async () => {
    f.plugin.source.ref = f.plugin.version = "0.18.10";
    f.write();
  };
  assert.deepEqual(await run(apply), {});
  assert.equal(f.offers.at(-1), null);
  assert.deepEqual(await run({ action: "status" }), { updated: true });
});

test("checking in another window does not revoke a displayed offer", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  await Promise.all([run(check), run(apply)]);
  assert.deepEqual(f.installs, [["plugin", "update", key]]);
  assert.equal(f.requests, 2);
});

test("a replacement worker can resume a displayed offer only for the same installation", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  const restarted = f.start();
  assert.deepEqual(await restarted({ action: "install", version: "0.18.11" }), { refresh: true });
  await restarted(apply);
  assert.equal(f.installs.length, 1);
  f.plugin.source.ref = f.plugin.version = "0.18.8";
  f.write();
  assert.deepEqual(await f.start()(apply), { failed: true, refresh: true });
  assert.equal(f.installs.length, 1);
  assert.equal(f.requests, 2);
});

test("a raw tag cache grants nothing and an expired offer needs fresh evidence", async (t) => {
  const f = fixture(t), run = f.start();
  await f.storage.set("grid.update.tags.v1", { version: apply.version, until: f.time + 86_400_000 });
  await assert.rejects(run(apply));
  const offer = await run(check);
  f.time = offer.until;
  f.release = release("v0.18.10", 99);
  assert.deepEqual(await run(apply), { refresh: true });
  assert.deepEqual(f.installs, []);
  assert.equal(f.requests, 2);
  f.time += period;
  await run(apply);
  assert.deepEqual(f.calls.map(({ url }) => url), [latestUrl, latestUrl, tagsUrl, latestUrl, tagsUrl]);
  assert.equal(f.installs.length, 1);
});

test("concurrent clicks share one installation and expose pending status before the CLI starts", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  const release = Promise.withResolvers();
  f.install = async () => {
    await release.promise;
    throw Object.assign(Error("approval"), { code: "approval_required" });
  };
  const clicks = Promise.allSettled([run(apply), run(apply)]);
  const status = await run({ action: "status", current: "0.18.9" });
  release.resolve();
  const results = await clicks;
  assert.ok(status.pendingUntil > f.time);
  assert.equal(status.latest, apply.version);
  for (const result of results)
    assert.deepEqual(result, { status: "fulfilled", value: { approval: true } });
  assert.equal(f.installs.length, 1);
  const reopened = f.start();
  const approved = await reopened({ action: "status", current: "0.18.9" });
  assert.equal(approved.approval, true);
  assert.equal(approved.latest, apply.version);
});

test("the installation and offer must still match when the attempt has been saved", async (t) => {
  for (const change of ["branch", "build", "expired"]) {
    const f = fixture(t), run = f.start();
    const offer = await run(check);
    const set = f.storage.set;
    f.storage.set = async (key, value) => {
      await set(key, value);
      if (change === "branch") f.plugin.source.ref = "main";
      if (change === "build") f.plugin.contentHash = "b".repeat(64);
      if (change === "expired") f.time = offer.until;
      f.write();
    };
    assert.deepEqual(await run(apply), { failed: true, refresh: true }, change);
    assert.deepEqual(await run({ action: "status" }), {});
    assert.deepEqual(f.installs, []);
  }
});

test("a storage error before dispatch is a known failure, not a lost CLI response", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  f.storage.set = async () => { throw Error("storage unavailable"); };
  assert.deepEqual(await run(apply), { failed: true });
  assert.deepEqual(f.installs, []);
});

test("an expired offer can report an offline refresh without a second GitHub request", async (t) => {
  const f = fixture(t), run = f.start();
  f.time = (await run(check)).until;
  f.fetch = async () => { throw Error("offline"); };
  assert.deepEqual(await run(apply), { failed: true, refresh: true });
  const offline = await run(check);
  assert.equal(offline.failed, true);
  assert.equal(offline.until, f.time + minute);
  assert.equal(offline.latest, apply.version);
  assert.deepEqual(await f.start()(check), offline);
  assert.equal(f.requests, 2);
  assert.deepEqual(f.installs, []);
});

test("release checks accept only published stable GitHub releases and never follow a supplied URL", async (t) => {
  for (const change of [
    { draft: true }, { prerelease: true }, { draft: undefined }, { prerelease: "false" },
    { tag_name: "v0.18.12-rc.1" }, { tag_name: " v0.18.11 " }, { tag_name: "--force" },
    { id: -1 }, { published_at: null }, { published_at: "not published" }, { published_at: "2025" },
  ]) {
    const f = fixture(t);
    f.release = { ...f.release, ...change };
    const offer = await f.start()(check);
    assert.equal(offer.latest, undefined);
    assert.equal(offer.failed, true);
  }
  const f = fixture(t), run = f.start();
  f.release.html_url = "https://example.org/fake";
  await run(check);
  await run(apply);
  assert.deepEqual(f.calls.map(({ url }) => url), [latestUrl, latestUrl, tagsUrl]);
  for (const { init } of f.calls) {
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.body, undefined);
    assert.ok(init.signal instanceof AbortSignal);
  }
  assert.deepEqual(f.installs, [["plugin", "update", key]]);
});

test("transient failures retain a verified offer, back off, and clear it on a confirmed withdrawal", async (t) => {
  const f = fixture(t), run = f.start();
  const available = await run(check);
  assert.equal(f.offers.at(-1), available.latest);
  f.time = available.until;
  const fetch = f.fetch;
  f.fetch = async () => new Response(null, { status: 503 });
  for (const minutes of [1, 2, 4, 8, 16, 30, 30]) {
    const failed = await run(check);
    assert.equal(failed.latest, available.latest);
    assert.equal(failed.failed, true);
    assert.equal(failed.until, f.time + minutes * minute);
    const before = f.requests;
    assert.deepEqual(await f.start()(check), failed);
    assert.deepEqual(await run(apply), { failed: true, refresh: true });
    assert.equal(f.requests, before);
    f.time = failed.until;
  }
  f.fetch = fetch;
  f.release = release("v0.18.9", 9);
  const cleared = await run(check);
  assert.equal(cleared.latest, undefined);
  assert.equal(cleared.failed, undefined);
  assert.equal(cleared.until, f.time + period);
  assert.equal(f.offers.at(-1), null);
  assert.deepEqual(f.installs, []);
});

test("GitHub retry deadlines survive a restart and block install revalidation", async (t) => {
  for (const mode of ["seconds", "date", "exhausted", "both", "reset"]) {
    const f = fixture(t), run = f.start();
    await run(check);
    const until = f.time + 20 * minute;
    const headers = {
      seconds: { "retry-after": "1200" },
      reset: { "x-ratelimit-reset": String(until / 1000) },
      date: { "retry-after": new Date(until).toUTCString() },
      exhausted: { "x-ratelimit-reset": String(until / 1000), "x-ratelimit-remaining": "0" },
      both: { "retry-after": "120", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(until / 1000) },
    }[mode];
    f.fetch = async () => new Response(null, { status: 429, headers });
    assert.deepEqual(await run(apply), { failed: true, refresh: true });
    const reopened = f.start();
    const retry = await reopened(check);
    assert.equal(retry.latest, apply.version);
    assert.equal(retry.failed, true);
    assert.equal(retry.until, until, mode);
    f.time = until - 1;
    await reopened(apply);
    assert.equal(f.requests, 2);
    assert.deepEqual(f.installs, []);
  }
});

test("a newer published version or a sibling's updated offer needs a new click", async (t) => {
  for (const sibling of [false, true]) {
    const f = fixture(t), run = f.start();
    await run(check);
    f.release = release("v0.18.11", 11);
    f.refs.push("v0.18.11");
    if (sibling) {
      f.time += period;
      assert.equal((await run(check)).latest, "0.18.11");
    }
    assert.deepEqual(await run(apply), { refresh: true });
    assert.deepEqual(f.installs, []);
    assert.equal(f.offers.at(-1), "0.18.11");
    assert.equal((await run(check)).latest, "0.18.11");
    await run({ ...apply, version: "0.18.11" });
    assert.deepEqual(f.installs, [["plugin", "update", key]]);
  }
});

test("Orca must pick the displayed release tag, not an unpublished, missing or ambiguous tag", async (t) => {
  for (const refs of [["v0.18.10", "v0.18.11"], ["v0.18.9"], [], ["v0.18.10+other"], ["v0.18.10", "v0.18.10+other"]]) {
    const f = fixture(t), run = f.start();
    f.refs = refs;
    await run(check);
    const result = await run(apply);
    assert.equal(result.refresh, true);
    assert.equal(result.waiting, true);
    assert.deepEqual(await run({ action: "status" }), {});
    assert.deepEqual(f.installs, []);
  }
});

test("a partial list of tags cannot establish the highest stable release", async (t) => {
  for (const response of [{ status: 206 }, { headers: { link: '<https://example.org/page>; rel="next"' } }]) {
    const f = fixture(t), run = f.start();
    await run(check);
    const fetch = f.fetch;
    f.fetch = async (url) => url === tagsUrl
      ? Response.json([{ ref: "refs/tags/v0.18.10" }], response)
      : fetch(url);
    assert.equal((await run(apply)).refresh, true);
    assert.deepEqual(f.installs, []);
    assert.deepEqual(await run({ action: "status" }), {});
  }
});

test("a failed tag lookup cannot dispatch or leave a pending attempt", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  const fetch = f.fetch;
  f.fetch = async (url) => url === tagsUrl
    ? new Response(null, { status: 403, headers: { "retry-after": "600" } })
    : fetch(url);
  assert.deepEqual(await run(apply), { failed: true, refresh: true });
  assert.deepEqual(await run({ action: "status" }), {});
  assert.equal((await run(check)).until, f.time + 10 * minute);
  assert.deepEqual(f.installs, []);
});

test("background updates require explicit opt-in and a configured channel", async (t) => {
  for (const configured of [false, true]) {
    const f = fixture(t), run = f.start({ channel: configured ? channel : null });
    await Promise.all([run.start(), run.start()]);
    assert.deepEqual(f.offers, [null]);
    assert.equal(f.sockets.length, 0);
    assert.equal(f.timers.size, 0);
    assert.equal(f.requests, 0);
    const result = await run(check);
    assert.equal(result.realtime, configured ? "off" : undefined);
    assert.equal(result.latest, apply.version);
    assert.equal(f.requests, 1);
    assert.equal(f.timers.size, 0);
    if (!configured) assert.deepEqual(await run(enable), {});
    await assert.rejects(run({ action: "realtime", enabled: 1 }));
    await assert.rejects(run(enable, { ...panel, contributionId: "different" }));
    assert.equal(f.sockets.length, 0);
  }
});

test("marketplace, fork, local, prerelease, mismatched and invalid locks cannot use update settings", async (t) => {
  for (const change of [
    { kind: "marketplace" }, { kind: "local-path" }, { kind: "registry" },
    { url: repo + "-fork" }, { url: repo + "?ref=main" }, { url: repo + "/other" },
    { ref: "main" }, { ref: "v0.18.9+other" }, { ref: "v0.18.9-rc.1" }, { ref: "v0.18.10" }, { ref: "a".repeat(40) },
    { ref: "v0.18.9", otherBuild: true },
  ]) {
    const f = fixture(t);
    Object.assign(f.plugin.source, change);
    if (change.otherBuild) f.plugin.contentHash = "b".repeat(64);
    f.write();
    let access = 0;
    f.storage.get = f.storage.set = f.storage.onDidChange = () => { access++; };
    const run = f.start({ channel });
    await run.start();
    assert.deepEqual(await run(check), {});
    assert.deepEqual(await run(enable), {});
    assert.equal(access, 0);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.offers, []);
    assert.deepEqual(f.sockets, []);
    assert.equal(f.timers.size, 0);
  }
});

test("eight panes share one public subscription, verification and idle repair timer", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run.start();
  const results = await Promise.all(Array.from({ length: 8 }, () => run(enable)));
  assert.ok(results.every((result) => result.realtime === "connecting"));
  assert.equal(f.sockets.length, 1);
  const [socket] = f.sockets;
  assert.deepEqual(Object.keys(socket).sort(), ["cluster", "key", "onChange", "onState"]);
  assert.equal(socket.key, channel.key);
  assert.equal(socket.cluster, channel.cluster);
  assert.equal(f.requests, 1);
  socket.onState(true);
  const result = await run(check);
  assert.equal(result.realtime, "connected");
  assert.equal(result.until, f.time + 30 * minute);
  assert.equal(f.timers.size, 1);
  f.release = release("v0.18.11", 11);
  await f.advance(30 * minute - 1);
  assert.equal(f.requests, 1);
  await f.advance(1);
  assert.equal(f.requests, 2);
  assert.equal(f.offers.at(-1), "0.18.11");
  assert.equal(f.timers.size, 1);
  assert.deepEqual(f.installs, []);
});

test("a confirmed hint updates all editors, repeated revisions and bursts are bounded", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run(enable);
  const [socket] = f.sockets;
  socket.onState(true);
  await run(check);
  const changes = f.changes;
  f.release = release("v0.18.11", 11);
  for (let i = 0; i < 100; i++) socket.onChange("refresh-11");
  const result = await run(check);
  assert.equal(result.latest, "0.18.11");
  assert.equal(f.offers.at(-1), "0.18.11");
  assert.ok(f.changes > changes);
  assert.equal(f.requests, 2);
  f.release = release("v0.18.9", 9);
  for (let i = 12; i < 100; i++) socket.onChange("refresh-" + i);
  socket.onChange("withdraw-11");
  await run(check);
  assert.equal(f.requests, 2);
  await f.advance(minute);
  assert.equal(f.requests, 3);
  assert.equal(f.offers.at(-1), null);
  socket.onChange("withdraw-11");
  await run(check);
  assert.equal(f.requests, 3);
  assert.deepEqual(f.installs, []);
});

test("a hint arriving during a periodic request is reconciled even without an editor", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run(enable);
  const [socket] = f.sockets;
  const started = Promise.withResolvers(), response = Promise.withResolvers();
  const fetch = f.fetch;
  f.fetch = () => { started.resolve(); return response.promise; };
  const pending = f.advance(period);
  await started.promise;
  socket.onChange("refresh-12");
  socket.onChange("refresh-12");
  f.release = release("v0.18.12", 12);
  f.fetch = fetch;
  response.resolve(Response.json(release("v0.18.10")));
  await pending;
  await f.advance(minute);
  assert.equal(f.requests, 3);
  assert.equal(f.offers.at(-1), "0.18.12");
});

test("a delayed GitHub publication is checked again after the signal", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run(enable);
  f.sockets[0].onChange("refresh-11");
  assert.equal((await run(check)).latest, "0.18.10");
  f.release = release("v0.18.11", 11);
  await f.advance(minute);
  assert.equal(f.offers.at(-1), "0.18.11");
  assert.equal(f.requests, 3);
});

test("disconnect, success and server rate limits set the background check deadline", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run(enable);
  const [socket] = f.sockets;
  socket.onState(true);
  await run(check);
  await f.advance(period);
  assert.equal(f.requests, 1);
  const fetch = f.fetch;
  f.fetch = async () => new Response(null, { status: 429, headers: { "retry-after": "1200" } });
  socket.onState(false);
  const result = await run(check);
  assert.equal(f.requests, 2);
  assert.equal(result.realtime, "fallback");
  assert.equal(result.latest, apply.version);
  assert.equal(result.failed, true);
  assert.equal(result.until, f.time + 20 * minute);
  socket.onChange("refresh-11");
  socket.onState(true);
  await run(check);
  await f.advance(20 * minute - 1);
  assert.equal(f.requests, 2);
  f.fetch = fetch;
  f.release = release("v0.18.11", 11);
  await f.advance(1);
  assert.equal(f.requests, 3);
  assert.equal(f.offers.at(-1), "0.18.11");
  assert.equal((await run(check)).until, f.time + 30 * minute);
});

test("opt-in survives a worker restart, opt-out closes immediately and ignores old events", async (t) => {
  const f = fixture(t);
  const first = f.start({ channel });
  await first(enable);
  first.dispose();
  assert.equal(f.sockets[0].closed, true);
  assert.equal(f.timers.size, 0);
  const second = f.start({ channel });
  await second.start();
  assert.equal(f.sockets.length, 2);
  const socket = f.sockets[1];
  socket.onState(true);
  await second(check);
  const off = await second(disable);
  assert.equal(off.realtime, "off");
  assert.equal(off.latest, apply.version);
  assert.equal(socket.closed, true);
  assert.equal(f.timers.size, 0);
  const calls = f.requests;
  socket.onChange("refresh-11");
  socket.onState(true);
  await f.advance(31 * minute);
  assert.equal(f.requests, calls);
  second.dispose();
  await f.start({ channel }).start();
  assert.equal(f.sockets.length, 2);
  assert.equal(f.requests, calls);
});

test("a dismissal in another pane updates the status bar and survives replacement", async (t) => {
  const f = fixture(t), first = f.start({ channel });
  await first(enable);
  assert.equal(f.offers.at(-1), apply.version);
  const changes = f.changes;
  await f.storage.set(dismissed, apply.version);
  assert.equal(f.offers.at(-1), null);
  assert.ok(f.changes > changes);
  first.dispose();
  const second = f.start({ channel });
  await second.start();
  assert.equal(f.offers.at(-1), null);
  f.release = release("v0.18.11", 11);
  f.sockets.at(-1).onChange("refresh-11");
  await second(check);
  assert.equal(f.offers.at(-1), "0.18.11");
  assert.equal(f.requests, 2);
  second.dispose();
  f.plugin.source.ref = f.plugin.version = "0.18.11";
  f.write();
  await f.start({ channel }).start();
  assert.equal(f.offers.at(-1), null);
});

test("opting out or disposing during verification prevents late changes or reconnection", async (t) => {
  for (const stop of ["disable", "dispose"]) {
    const f = fixture(t), run = f.start({ channel });
    await run(enable);
    const [socket] = f.sockets;
    const started = Promise.withResolvers(), response = Promise.withResolvers();
    f.fetch = (url, { signal }) => { started.resolve(signal); return response.promise; };
    socket.onChange("refresh-12");
    const signal = await started.promise;
    const pending = run(check);
    if (stop === "disable") await run(disable);
    else run.dispose();
    assert.equal(socket.closed, true);
    assert.equal(signal.aborted, true);
    const changes = f.changes;
    response.resolve(Response.json(release("v0.18.12", 12)));
    await pending;
    socket.onState(true);
    socket.onChange("refresh-13");
    await f.advance(30 * minute);
    assert.equal(f.requests, 2);
    assert.equal(f.changes, changes);
    assert.equal(f.timers.size, 0);
    assert.notEqual(f.offers.at(-1), "0.18.12");
  }
});

test("changing installation source retires an active subscription before another request", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run(enable);
  f.plugin.source.ref = "main";
  f.write();
  f.sockets[0].onChange("refresh-11");
  assert.deepEqual(await run(check), {});
  assert.equal(f.requests, 1);
  assert.equal(f.sockets[0].closed, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.offers.at(-1), null);
});

test("a failed preference write still disconnects and a second opt-out persists", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run(enable);
  const set = f.storage.set;
  f.storage.set = async () => { throw Error("failed to save"); };
  await assert.rejects(run(disable));
  assert.equal(f.sockets[0].closed, true);
  f.storage.set = set;
  assert.equal((await run(disable)).realtime, "off");
  run.dispose();
  await f.start({ channel }).start();
  assert.equal(f.sockets.length, 1);
  assert.equal(f.timers.size, 0);
});

test("re-enabling while an old request is still pending starts a new repair cycle", { timeout: 3000 }, async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run(enable);
  const started = Promise.withResolvers(), late = Promise.withResolvers();
  const fetch = f.fetch;
  f.fetch = () => { started.resolve(); return late.promise; };
  f.sockets[0].onChange("refresh-12");
  await started.promise;
  const old = run(check);
  await run(disable);
  f.fetch = fetch;
  const enabled = await run(enable);
  assert.equal(enabled.realtime, "connecting");
  late.resolve(Response.json(release("v0.18.12", 12)));
  await old;
  assert.equal(f.sockets.length, 2);
  assert.equal(f.timers.size, 1);
  assert.equal((await run(check)).latest, apply.version);
});

test("startup and reconnect catch up even if a socket connects synchronously", async (t) => {
  const f = fixture(t);
  const run = f.start({ channel });
  await run(enable);
  run.dispose();
  f.time += 6 * minute;
  f.release = release("v0.18.11", 11);
  const next = f.start({
    channel,
    subscribe(socket) {
      f.sockets.push(socket);
      socket.onState(true);
      return () => {};
    },
  });
  await next.start();
  assert.equal(f.offers.at(-1), "0.18.11");
  const socket = f.sockets.at(-1);
  socket.onState(false);
  await next(check);
  f.time += 2 * minute;
  f.release = release("v0.18.12", 12);
  socket.onState(true);
  assert.equal((await next(check)).latest, "0.18.12");
  assert.equal(f.requests, 3);
});

test("a known CLI refusal keeps its message until the editor checks again", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  const changes = f.changes;
  assert.deepEqual(await run(apply), { failed: true });
  assert.equal(f.changes, changes);
});

test("the result of a successful request also honors a depleted rate limit", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  const until = f.time + 45 * minute;
  f.fetch = async () => Response.json(f.release, { headers: {
    "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(until / 1000),
  } });
  const initial = await run(enable);
  assert.equal(initial.latest, apply.version);
  assert.equal(initial.until, until);
  f.sockets[0].onChange("refresh-12");
  await run(check);
  await run(apply);
  await f.advance(45 * minute - 1);
  assert.equal(f.requests, 1);
  assert.deepEqual(f.installs, []);
});

test("an eligibility change during GitHub verification discards the response and subscription", async (t) => {
  const f = fixture(t), run = f.start({ channel });
  await run(enable);
  const fetch = f.fetch;
  f.fetch = async (url) => {
    f.plugin.source.kind = "marketplace";
    f.write();
    return fetch(url);
  };
  f.release = release("v0.18.11", 11);
  f.sockets[0].onChange("refresh-11");
  assert.deepEqual(await run(check), {});
  assert.equal(f.sockets[0].closed, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.offers.at(-1), null);
  assert.ok(!f.offers.includes("0.18.11"));
});

test("a suspended installation cannot dispatch after the worker was disposed", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  const fetch = f.fetch;
  f.fetch = async (url) => {
    if (url === tagsUrl) run.dispose();
    return fetch(url);
  };
  assert.deepEqual(await run(apply), { failed: true, refresh: true });
  assert.deepEqual(f.installs, []);
  assert.deepEqual(await f.start()({ action: "status" }), {});
});
