import { assert, test } from "orca/testing";
import { Readable } from "node:stream";
import { syncBuiltinESMExports } from "node:module";
import childProcess from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { readWorktrees, runCLI, runLocalOrca } from "./cli.mjs";
import { callNative, callProfile, openGridEditor, readGridTab, readSidebarView } from "./local.mjs";
import { createWorktreeCatalog } from "./worktree-catalog.mjs";

const profile = "/private/synthetic-orca";
const endpoint = profile + "/runtime.sock";
const worktree = { id: "folder:프로젝트", hostId: "local", path: "/work/source" };
const show = ["worktree", "show", "--worktree", "id:" + worktree.id];
const listing = {
  agents: [
    {
      orcaSessionId: "session-a",
      paneKey: "pane-a",
      kind: "chat",
      hostId: "local",
      worktreeId: worktree.id,
      workspace: "프로젝트",
      agent: "codex",
    },
    { orcaSessionId: "remote-id", kind: "chat", hostId: "ssh:r", paneKey: "pane-b" },
  ],
  truncated: true,
  hostScope: { hostIds: ["local"], omittedHostIds: ["ssh:r"] },
};

function fixture(t) {
  const saved = process.env.ORCA_USER_DATA_PATH;
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const state = {
    runtimeId: "runtime-a",
    token: "fake-a",
    requests: [],
    commands: [],
    reads: 0,
    mode: 0o600,
    socketMode: 0o600,
    uid: process.getuid(),
  };
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    if (saved === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = saved;
    Object.defineProperty(process, "platform", platform);
  });
  process.env.ORCA_USER_DATA_PATH = profile;
  Object.defineProperty(process, "platform", { value: "darwin" });
  t.mock.method(fs, "openSync", (path, flags) => {
    assert.equal(path, profile + "/orca-runtime.json");
    assert.ok(flags & fs.constants.O_NOFOLLOW);
    if (state.fileError) throw Object.assign(Error("private error"), { code: state.fileError });
    return 91;
  });
  t.mock.method(fs, "fstatSync", () => ({
    isFile: () => true,
    mode: state.mode,
    uid: state.uid,
    size: 128,
  }));
  t.mock.method(fs, "readFileSync", (fd) => {
    assert.equal(fd, 91);
    state.reads++;
    return JSON.stringify({
      runtimeId: state.runtimeId,
      startedAt: state.startedAt,
      authToken: state.token,
      transports: state.transports ?? [{ kind: "unix", endpoint: state.endpoint ?? endpoint }],
    });
  });
  t.mock.method(fs, "closeSync", () => {});
  t.mock.method(fs, "lstatSync", (path) => ({
    uid: process.getuid(),
    mode: path === endpoint ? state.socketMode : 0o700,
    isDirectory: () => path === profile,
    isSocket: () => path === endpoint,
  }));
  t.mock.method(net, "createConnection", (path) => {
    assert.equal(path, endpoint);
    const socket = new Readable({ read() {} });
    socket.write = (line) => {
      const row = JSON.parse(line);
      assert.equal(row.authToken, state.token);
      state.requests.push({ method: row.method, params: row.params });
      if (state.respond) return state.respond(socket, row);
      const result = state.result ?? (row.method === "agent.list" ? listing : { worktree });
      const reply = {
        id: row.id,
        _meta: { runtimeId: state.replyId ?? state.runtimeId },
        ...(state.refuse ? { ok: false, error: { code: state.refuse } } : { ok: true, result }),
      };
      socket.push(JSON.stringify(reply) + "\n");
    };
    queueMicrotask(() => {
      if (!socket.destroyed) socket.emit("connect");
    });
    return socket;
  });
  t.mock.method(fs, "accessSync", () => {});
  t.mock.method(childProcess, "execFile", (file, args, options, finish) => {
    state.commands.push(args);
    assert.equal(options.shell, false);
    assert.equal(options.env.ORCA_USER_DATA_PATH, profile);
    assert.equal(options.env.PATH, "/usr/bin:/bin:/usr/sbin:/sbin");
    if (state.execute) return state.execute(finish);
    finish(
      null,
      JSON.stringify({ ok: true, result: { cli: true }, _meta: { runtimeId: "legacy" } }),
    );
  });
  syncBuiltinESMExports();
  return state;
}

test("the Grid inventory reads only the verified local host and preserves all owner fields", async (t) => {
  const state = fixture(t);
  assert.deepEqual(await runCLI(["list"]), { ...listing, runtimeId: "runtime-a" });
  assert.deepEqual(await runLocalOrca(show), { worktree });
  assert.deepEqual(state.requests, [
    { method: "agent.list", params: {} },
    { method: "worktree.show", params: { worktree: show[3], matchFolderWorkspaces: true } },
  ]);
  assert.equal(state.reads, 2);
  assert.deepEqual(state.commands, []);
});

test("a local list carries the current runtime's start time for restored chats", async (t) => {
  const host = fixture(t);
  host.startedAt = 1200;
  assert.equal((await runCLI(["list"])).runtimeStartedAt, 1200);
  host.startedAt = "1200";
  assert.equal((await runCLI(["list"])).runtimeStartedAt, undefined);
});

test("one bounded worktree.ps read uses the verified profile without opening generic RPC", async (t) => {
  const state = fixture(t);
  state.result = { worktrees: [{ worktreeId: worktree.id, agents: [] }], totalCount: 1 };
  assert.deepEqual(await readWorktrees(), state.result);
  assert.deepEqual(state.requests, [{ method: "worktree.ps", params: { limit: 10000 } }]);
  await assert.rejects(callNative(state.runtimeId, "worktree.ps", {}), { code: "not_permitted" });
  state.result = {};
  await assert.rejects(readWorktrees(), { code: "action_failed" });
  state.refuse = "runtime_access_denied";
  await assert.rejects(readWorktrees(), { code: "not_permitted" });
  state.refuse = "rate_limited";
  await assert.rejects(readWorktrees(), { code: "rate_limited" });
  state.replyId = "other";
  await assert.rejects(readWorktrees(), { code: "conflict" });
  await assert.rejects(readWorktrees(AbortSignal.abort()), { code: "cancelled" });
  assert.deepEqual(state.commands, []);
});

test("an unavailable worktree.ps falls back once to the same-profile one-shot CLI", async (t) => {
  const state = fixture(t);
  state.refuse = "method_not_found";
  state.execute = (finish) => finish(null, JSON.stringify({ ok: true, result: { worktrees: [] } }));
  assert.deepEqual(await readWorktrees(), { worktrees: [] });
  assert.deepEqual(state.commands, [["worktree", "ps", "--limit", "10000", "--json"]]);
});

test("following recent projects retains the manual order for a Grid override", async (t) => {
  const host = fixture(t);
  const replies = {
    "ui.get": {
      ui: {
        sortBy: "smart",
        groupBy: "workspace-status",
        projectOrderBy: "recent",
        workspaceStatuses: [{ id: "private-check", label: "점검 중", icon: "secret" }],
        collapsedGroups: ["lineage:local|repo::/private/work"],
        activeWorktreeId: "private",
      },
    },
    "repo.list": { repos: [{ id: "private" }, { id: "repo", path: "/private" }] },
    "worktree.ps": {
      worktrees: [
        { worktreeId: "repo::/private/work", hostId: "local" },
        { worktreeId: "private::/private/other", hostId: "local" },
      ],
    },
  };
  host.respond = (socket, { id, method }) => {
    const reply = { id, _meta: { runtimeId: host.runtimeId }, ok: true, result: replies[method] };
    socket.push(JSON.stringify(reply) + "\n");
  };
  const read = createWorktreeCatalog(readWorktrees, readSidebarView);
  const result = await read();
  assert.deepEqual(result.view, {
    sortBy: "smart",
    groupBy: "workspace-status",
    projectOrderBy: "recent",
  });
  assert.deepEqual(result.worktrees.map((w) => w.projectRank), [1, 0]);
  assert.equal(result.worktrees[0].collapsed, true);
  assert.equal(result.worktrees[0].statusGroup.label, "점검 중");
  assert.doesNotMatch(JSON.stringify(result), /private|lineage:|activeWorktreeId|secret/);
  assert.deepEqual(host.requests, [
    { method: "worktree.ps", params: { limit: 10000 } },
    { method: "ui.get", params: {} },
    { method: "repo.list", params: { deferInlineIcons: true } },
  ]);
  await assert.rejects(callProfile("repo.list", {}), { code: "not_permitted" });
  await assert.rejects(callNative(host.runtimeId, "ui.get", {}), { code: "not_permitted" });
  await assert.rejects(readSidebarView(AbortSignal.abort()), { code: "cancelled" });
  assert.equal(host.requests.length, 3);
  assert.deepEqual(host.commands, []);
});

test("an older host without repo.list still supplies its sidebar preferences", async (t) => {
  const host = fixture(t);
  host.respond = (socket, { id, method }) => {
    const reply =
      method === "ui.get"
        ? { ok: true, result: { ui: { sortBy: "name", projectOrderBy: "manual" } } }
        : { ok: false, error: { code: "method_not_found" } };
    socket.push(JSON.stringify({ id, _meta: { runtimeId: host.runtimeId }, ...reply }) + "\n");
  };
  const read = createWorktreeCatalog(async () => ({ worktrees: [] }), readSidebarView);
  assert.deepEqual(await read(), {
    worktrees: [],
    view: { sortBy: "name", projectOrderBy: "manual" },
  });
  assert.deepEqual(host.requests.map((r) => r.method), ["ui.get", "repo.list"]);
  assert.deepEqual(host.commands, []);
});

test("fresh reads follow a rotated runtime and reject old replies or revoked permissions", async (t) => {
  const state = fixture(t);
  assert.equal((await runCLI(["list"])).runtimeId, "runtime-a");
  state.runtimeId = "runtime-b";
  state.token = "fake-b";
  assert.equal((await runCLI(["list"])).runtimeId, "runtime-b");
  state.replyId = "runtime-a";
  await assert.rejects(runLocalOrca(show), { code: "conflict" });
  state.replyId = undefined;
  state.mode = 0o644;
  await assert.rejects(runCLI(["list"]), { code: "not_permitted" });
  state.mode = 0o600;
  state.socketMode = 0o660;
  await assert.rejects(runLocalOrca(show), { code: "not_permitted" });
  state.socketMode = 0o600;
  state.endpoint = "/outside/other.sock";
  await assert.rejects(runCLI(["list"]), { code: "not_permitted" });
  assert.equal(state.requests.length, 3);
  assert.deepEqual(state.commands, []);
});

test("unsupported and offline inventory reads fall back once through the original CLI", async (t) => {
  const state = fixture(t);
  state.refuse = "method_not_found";
  assert.deepEqual(await runCLI(["list"]), { cli: true, runtimeId: "legacy" });
  state.respond = (socket) => socket.emit("error", { code: "ECONNREFUSED" });
  assert.deepEqual(await runLocalOrca(show), { cli: true });
  state.fileError = "ENOENT";
  await runCLI(["list"]);
  state.fileError = undefined;
  state.transports = [];
  await runLocalOrca(show);
  assert.deepEqual(state.commands, [
    ["agent", "list", "--json"],
    [...show, "--json"],
    ["agent", "list", "--json"],
    [...show, "--json"],
  ]);
});

test("fragmented replies preserve multibyte characters and ignore blank lines", async (t) => {
  const state = fixture(t);
  const result = { text: "한글 🌲\n두 번째 줄" };
  state.respond = (socket, { id }) => {
    const line = JSON.stringify({ id, _meta: { runtimeId: state.runtimeId }, ok: true, result });
    const data = Buffer.from(" \r\n\n\t\n" + line + "\r\n");
    socket.push(data.subarray(0, 7));
    for (let i = 7; i < data.length; i++) socket.push(data.subarray(i, i + 1));
  };
  assert.deepEqual(await callNative(state.runtimeId, "agentSession.history", {}), result);
  assert.equal(state.requests.length, 1);
  assert.deepEqual(state.commands, []);
});

test("an incomplete UTF-8 sequence still counts toward the socket byte limit", async (t) => {
  const state = fixture(t);
  state.respond = (socket) => {
    socket.push(Buffer.alloc(12 * 1024 * 1024, 0x20));
    socket.push(Buffer.from([0xf0]));
    setImmediate(() => {
      if (!socket.destroyed) socket.emit("error", { code: "ECONNRESET" });
    });
  };
  await assert.rejects(runCLI(["list"]), { code: "too_large" });
  assert.deepEqual(state.commands, []);
});

test("a malformed read response cannot supply inventory or trigger a second route", async (t) => {
  const state = fixture(t);
  state.respond = (socket, { id }) =>
    socket.push(
      JSON.stringify({
        id,
        _meta: { runtimeId: state.runtimeId },
        ok: true,
        result: {},
      }) + "\n",
    );
  await assert.rejects(runCLI(["list"]), { code: "action_failed" });
  await assert.rejects(runLocalOrca(show), { code: "action_failed" });
  state.respond = (socket) => socket.push("not an envelope\n");
  await assert.rejects(runCLI(["list"]), { code: "action_failed" });
  assert.deepEqual(state.commands, []);
});

test("cancellation wins over a pending response and a queued fallback", async (t) => {
  const state = fixture(t);
  const first = new AbortController();
  state.respond = (socket, { id }) => {
    socket.push(
      JSON.stringify({
        id,
        _meta: { runtimeId: state.runtimeId },
        ok: true,
        result: listing,
      }) + "\n",
    );
    first.abort();
  };
  await assert.rejects(runCLI(["list"], first.signal), { code: "cancelled" });
  const second = new AbortController();
  state.respond = (socket) => {
    socket.emit("error", { code: "ECONNREFUSED" });
    second.abort();
  };
  await assert.rejects(runLocalOrca(show, second.signal), { code: "cancelled" });
  assert.deepEqual(state.commands, []);
  const third = new AbortController();
  state.respond = (socket) => socket.emit("error", { code: "ECONNREFUSED" });
  state.execute = (finish) => {
    third.abort();
    finish(Error("aborted"));
  };
  await assert.rejects(runLocalOrca(show, third.signal), { code: "cancelled" });
  assert.deepEqual(state.commands, [[...show, "--json"]]);
});

test("denials and cancellations cannot replay a request through the CLI", async (t) => {
  const state = fixture(t);
  for (const code of ["runtime_access_denied", "unauthorized", "not_permitted"]) {
    state.refuse = code;
    await assert.rejects(runCLI(["list"]), { code: "not_permitted" });
  }
  state.refuse = "rate_limited";
  await assert.rejects(runCLI(["list"]), { code: "rate_limited" });
  state.refuse = "runtime_timeout";
  await assert.rejects(runLocalOrca(show), { code: "timeout" });
  state.uid++;
  await assert.rejects(runCLI(["list"]), { code: "not_permitted" });
  state.uid--;
  state.fileError = "EACCES";
  await assert.rejects(runLocalOrca(show), { code: "not_permitted" });
  state.fileError = "ELOOP";
  await assert.rejects(runLocalOrca(show), { code: "not_permitted" });
  state.fileError = undefined;
  state.respond = (socket) => socket.emit("error", { code: "EPERM" });
  await assert.rejects(runCLI(["list"]), { code: "not_permitted" });
  const controller = new AbortController();
  state.respond = () => controller.abort();
  await assert.rejects(runLocalOrca(show, controller.signal), { code: "cancelled" });
  await assert.rejects(runCLI(["list"], controller.signal), { code: "cancelled" });
  assert.deepEqual(state.commands, []);
});

test("a mutation still requires the specified runtime and has no second attempt", async (t) => {
  const state = fixture(t);
  await assert.rejects(callNative("retired", "agentSession.send", {}), { code: "unavailable" });
  assert.deepEqual(state.requests, []);
  state.refuse = "method_not_found";
  await assert.rejects(callNative(state.runtimeId, "agentSession.send", {}), {
    code: "action_failed",
  });
  assert.deepEqual(state.requests, [{ method: "agentSession.send", params: {} }]);
  assert.deepEqual(state.commands, []);
});

test("Grid opens its editor through the local profile without exposing a general plugin call", async (t) => {
  const state = fixture(t);
  const params = {
    pluginKey: "local.workspace-grid",
    filePath: "/private/Grid/Grid.workspace-grid",
  };
  state.result = { ...params, kind: "editor", editorId: "workspace-grid" };
  const result = await openGridEditor({ ...params, panelId: "other" }, undefined, assert.fail);
  assert.deepEqual(result, state.result);
  await assert.rejects(callProfile("plugins.open", params), { code: "not_permitted" });
  await assert.rejects(callNative(state.runtimeId, "plugins.open", params), {
    code: "not_permitted",
  });
  assert.deepEqual(state.requests, [{ method: "plugins.open", params }]);
});

test("the shortcut distinguishes an empty workspace from its active Grid editor", async (t) => {
  const state = fixture(t);
  const filePath = "/private/Grid/Café/Grid.workspace-grid";
  const workspaceId = "project::/private/Grid/Café";
  const tab = { id: "a", type: "file", filePath: filePath.normalize("NFD") };
  const read = () => readGridTab({ workspaceId, filePath });
  state.result = { worktree: workspaceId, tabs: [] };
  assert.equal(await read(), "inactive");
  assert.deepEqual(state.requests, [
    { method: "session.tabs.list", params: { worktree: "id:" + workspaceId } },
  ]);
  state.result = { worktree: workspaceId, activeTabId: "a", tabs: [tab] };
  assert.equal(await read(), "active");
  state.result.tabs.push({ ...tab, id: "b", filePath: "/unrelated/Grid.workspace-grid" });
  state.result.activeTabId = "b";
  assert.equal(await read(), "inactive");
  state.result.tabs = [{ ...tab, id: "b", type: "terminal" }];
  assert.equal(await read(), "inactive");
  assert.deepEqual(state.commands, []);
});

test("an unconfirmed tab inventory is never mistaken for a closed editor", async (t) => {
  const state = fixture(t);
  const workspaceId = "project::/private/Grid";
  const filePath = "/private/Grid/Grid.workspace-grid";
  const read = (signal) => readGridTab({ workspaceId, filePath }, signal);
  for (const frame of [
    { worktree: "unrelated", tabs: [] },
    { worktree: workspaceId },
    { worktree: workspaceId, activeTabId: "missing", tabs: [] },
    { worktree: workspaceId, tabs: [{ id: "a", type: "file", filePath }] },
    { worktree: workspaceId, activeTabId: "a", tabs: [{ id: "a", type: "file" }] },
  ]) {
    state.result = frame;
    assert.equal(await read(), "unknown");
  }
  state.refuse = "method_not_found";
  assert.equal(await read(), "unknown");
  state.fileError = "ENOENT";
  assert.equal(await read(), "unknown");
  await assert.rejects(read(AbortSignal.abort()), { code: "cancelled" });
  assert.deepEqual(state.commands, []);
});

test("only a confirmed refusal to create an editor reports an unavailable editor", async (t) => {
  const state = fixture(t);
  const pluginKey = "dongkey777.workspace-grid", filePath = "/private/Grid/Grid.workspace-grid";
  const problem = { code: "invalid_argument", message: "The editor did not open." };
  state.respond = (socket, { id }) =>
    socket.push(JSON.stringify({ id, _meta: { runtimeId: state.runtimeId }, ok: false, error: problem }) + "\n");
  state.execute = (finish) => finish(Error("refused"), JSON.stringify({ ok: false, error: problem }));
  const check = async (code) => {
    await assert.rejects(openGridEditor({ pluginKey, filePath }, undefined, assert.fail), { code });
    await assert.rejects(runLocalOrca(["plugin", "open", pluginKey, "--editor", filePath]), { code });
  };
  await check("editor_unavailable");
  problem.message = "Other invalid request";
  await check("action_failed");
  assert.equal(state.requests.length, 2);
  assert.equal(state.commands.length, 2);
});

test("an editor launch falls back only before dispatch and never after a refusal or lost reply", async (t) => {
  const state = fixture(t);
  let fallback = 0;
  const open = (signal) =>
    openGridEditor(
      { pluginKey: "local.workspace-grid", filePath: "/private/Grid/Grid.workspace-grid" },
      signal,
      () => ++fallback,
    );
  state.fileError = "ENOENT";
  assert.equal(await open(), 1);
  await assert.rejects(open(AbortSignal.abort()), { code: "cancelled" });
  state.fileError = "EACCES";
  await assert.rejects(open(), { code: "not_permitted" });
  state.fileError = undefined;
  state.socketMode = 0o660;
  await assert.rejects(open(), { code: "not_permitted" });
  assert.deepEqual(state.requests, []);
  state.socketMode = 0o600;
  state.refuse = "runtime_access_denied";
  await assert.rejects(open(), { code: "action_failed" });
  state.replyId = "different";
  await assert.rejects(open(), { code: "conflict" });
  state.respond = (socket) => socket.emit("end");
  await assert.rejects(open(), { code: "unavailable" });
  const controller = new AbortController();
  state.respond = () => controller.abort();
  await assert.rejects(open(controller.signal), { code: "cancelled" });
  assert.equal(state.requests.length, 4);
  assert.equal(fallback, 1);
});

test("flags and writes stay on their original path and are never retried", async (t) => {
  const state = fixture(t);
  await runCLI(["list", "--state", "working"]);
  await runLocalOrca([...show, "--limit", "1"]);
  await runLocalOrca(["worktree", "show", "--worktree", "current"]);
  await runLocalOrca(["agent", "list"]);
  state.execute = (finish) =>
    finish(
      Error("private"),
      JSON.stringify({
        ok: false,
        error: { code: "runtime_unavailable" },
      }),
    );
  await assert.rejects(runCLI(["send", "message"]), { code: "unavailable" });
  assert.deepEqual(state.commands, [
    ["agent", "list", "--state", "working", "--json"],
    [...show, "--limit", "1", "--json"],
    ["worktree", "show", "--worktree", "current", "--json"],
    ["agent", "list", "--json"],
    ["agent", "send", "message", "--json"],
  ]);
  assert.deepEqual(state.requests, []);
  assert.equal(state.reads, 0);
  await assert.rejects(callNative("runtime-a", "agent.list", { extra: true }), {
    code: "not_permitted",
  });
  await assert.rejects(callNative("runtime-a", "worktree.show", { worktree: "other" }), {
    code: "not_permitted",
  });
});

test("a Grid update reports approval_required without retrying or approving", async (t) => {
  const state = fixture(t);
  state.execute = (finish) => finish(Error("denied"), JSON.stringify({
    ok: false, error: { code: "approval_required" },
  }));
  const args = ["plugin", "update", "dongkey777.workspace-grid"];
  await assert.rejects(runLocalOrca(args), { code: "approval_required" });
  assert.deepEqual(state.commands, [[...args, "--json"]]);
});

test("a Grid update tells an answer from Orca apart from a lost one", async (t) => {
  const state = fixture(t);
  const args = ["plugin", "update", "dongkey777.workspace-grid"];
  const outcome = async (code) => {
    state.execute = (finish) =>
      finish(Error("failed"), code ? JSON.stringify({ ok: false, error: { code } }) : "");
    return runLocalOrca(args).then(() => "ok", (error) => error.code);
  };
  for (const code of ["plugin_install_failed", "plugin_invalid", "git_auth_failed", "runtime_error"])
    assert.equal(await outcome(code), "update_failed", code);
  for (const code of ["runtime_timeout", "runtime_unavailable", "invalid_runtime_response", ""])
    assert.notEqual(await outcome(code), "update_failed", code);
});
