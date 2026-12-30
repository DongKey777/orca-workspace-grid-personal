import { assert, test } from "orca/testing";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUpdates } from "./update.mjs";

const key = "dongkey777.workspace-grid";
const repo = "https://github.com/DongKey777/orca-workspace-grid-personal";
const checkIntervalMs = 300_000;
const panel = { surface: "editor", contributionId: "workspace-grid" };
const check = { action: "check" };
const apply = { action: "install", version: "0.18.10" };

function fixture(t) {
  const profile = mkdtempSync(join(tmpdir(), "grid-update-"));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const root = join(profile, "plugins", key, "a".repeat(64));
  mkdirSync(root, { recursive: true });
  const data = new Map();
  const storage = {
    get: (k) => data.get(k),
    set: (k, v) => data.set(k, v),
    delete: (k) => data.delete(k),
  };
  const plugin = {
    contentHash: "a".repeat(64),
    version: "0.18.9",
    source: { kind: "git", url: repo, ref: "v0.18.9" },
  };
  const state = {
    plugin,
    storage,
    time: checkIntervalMs,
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
  state.start = () => {
    const request = createUpdates(storage, {
      profile,
      root,
      now: () => state.time,
      tags: async () => {
        state.requests++;
        if (!state.refs) throw Error("offline");
        return state.refs.map((tag) => ({ ref: "refs/tags/" + tag }));
      },
      cli: async (args) => {
        state.installs.push(args);
        return state.install();
      },
    });
    return (input) => request(input, { panel });
  };
  return state;
}

test("one GitHub check per five minutes across panes and restarts, only newer stable versions", async (t) => {
  const f = fixture(t),
    run = f.start();
  const [a, b] = await Promise.all([run(check), run(check)]);
  assert.deepEqual(a, b);
  assert.equal(a.latest, "0.18.10");
  f.time += checkIntervalMs - 1;
  assert.deepEqual(await f.start()(check), a);
  assert.equal(f.requests, 1);
  f.time++;
  f.refs = ["v0.18.9", "v0.18.8"];
  assert.equal((await run(check)).latest, undefined);
  assert.equal(f.requests, 2);
  assert.deepEqual(f.installs, []);
});

test("Grid tags use Orca version ordering and ignore build metadata for an equal version", async (t) => {
  const f = fixture(t);
  const run = f.start();
  f.refs = ["v0.18.9+build.99", "v0.18.10-rc.1", "not-a-version"];
  assert.equal((await run(check)).latest, undefined);
  f.time += checkIntervalMs;
  f.refs.push("v0.18.10+build.1");
  assert.equal((await run(check)).latest, "0.18.10+build.1");
  assert.deepEqual(f.installs, []);
});

test("offline checks wait five minutes before retrying", async (t) => {
  const f = fixture(t);
  f.refs = null;
  assert.equal((await f.start()(check)).latest, undefined);
  f.time += checkIntervalMs - 1;
  await f.start()(check);
  assert.equal(f.requests, 1);
  f.time++;
  await f.start()(check);
  assert.equal(f.requests, 2);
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
  await assert.rejects(run(apply));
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
  assert.equal(f.requests, 1);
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
  assert.equal(f.requests, 1);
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
  assert.deepEqual(await run({ action: "status" }), { updated: true });
});

test("checking in another window does not revoke a displayed offer", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  await Promise.all([run(check), run(apply)]);
  assert.deepEqual(f.installs, [["plugin", "update", key]]);
  assert.equal(f.requests, 1);
});

test("a replacement worker can resume a displayed offer only for the same installation", async (t) => {
  const f = fixture(t), run = f.start();
  await run(check);
  const restarted = f.start();
  await assert.rejects(restarted({ action: "install", version: "0.18.11" }));
  await restarted(apply);
  assert.equal(f.installs.length, 1);
  f.plugin.source.ref = f.plugin.version = "0.18.8";
  f.write();
  await assert.rejects(f.start()(apply));
  assert.equal(f.installs.length, 1);
  assert.equal(f.requests, 1);
});

test("a raw tag cache is not an offer and an expired offer cannot silently install", async (t) => {
  const f = fixture(t), run = f.start();
  await f.storage.set("grid.update.tags.v1", { version: apply.version, until: f.time + checkIntervalMs });
  await assert.rejects(run(apply));
  const offer = await run(check);
  f.time = offer.until;
  assert.deepEqual(await run(apply), { failed: true, refresh: true });
  assert.deepEqual(f.installs, []);
  assert.equal(f.requests, 0);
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
  f.refs = null;
  assert.deepEqual(await run(apply), { failed: true, refresh: true });
  const offline = await run(check);
  assert.equal(offline.failed, true);
  assert.equal(offline.until, f.time + checkIntervalMs);
  assert.deepEqual(await f.start()(check), offline);
  assert.equal(f.requests, 2);
  assert.deepEqual(f.installs, []);
});
