import { assert, test } from "orca/testing";
import { createExplorer, targetsFor } from "./creation.mjs";
import { createWorktreeCatalog, identity } from "./worktree-catalog.mjs";

const workspace = (name, repoId = "demo") => ({
  repoId,
  repo: "Demo",
  workspaceKind: "git",
  worktreeId: repoId + "::/private/" + name,
  worktreeInstanceId: "instance-" + name,
  identity: { key: "key-" + name, instanceId: "instance-" + name, executionHostId: "local" },
  hostId: "local",
  displayName: name,
  branch: "refs/heads/" + name,
  isMainWorktree: name === "main",
});

function fixture() {
  const main = workspace("main");
  const workspaceId = identity("local", main.worktreeId);
  const data = { runtimeId: "r", repos: [{ id: main.repoId, kind: "git" }], worktrees: [main] };
  const calls = [];
  const added = workspace("new");
  const host = {
    has: (name) => name === "workspace.create",
    async call(method, args) {
      calls.push({ method, args });
      data.worktrees.push(added);
      return { workspaceId: "identity:" + added.identity.key };
    },
  };
  const native = async (runtime, method, args) => {
    assert.equal(runtime, data.runtimeId);
    calls.push({ method, args });
    if (method === "repo.defaultCreateParent") return { parentPath: "/projects" };
    if (method === "repo.gitAvailable") return { available: true };
    if (method !== "worktree.create") throw Error("unexpected operation");
    data.worktrees.push(added);
    return { worktree: { ...added, id: added.worktreeId } };
  };
  const grid = {
    async creationAgents() {
      return [{ id: "claude", name: "Claude", default: true }];
    },
    async createChat(target, agent) {
      calls.push({ target, agent });
      return { created: "blank_chat" };
    },
  };
  const request = createExplorer({
    inventory: async () => data, native, host, grid, chooseFolder: async () => null,
  });
  const run = (action, fields = {}, caller = "panel") =>
    request({ action, workspaceId, ...fields }, undefined, caller);
  return { main, data, workspaceId, calls, added, host, grid, request, run };
}

test("empty workspaces are creatable only on an unambiguous visible local project", async () => {
  const { data, main } = fixture();
  data.repos.push({ id: "folder", kind: "folder" }, { id: "hidden", kind: "git", hiddenAt: 42 });
  data.worktrees.push(
    workspace("notes", "folder"), workspace("private", "hidden"),
    { ...workspace("other"), hostId: "ssh:another" },
    { ...workspace("old"), isArchived: true },
    { ...workspace("bot"), botHome: true },
    { ...workspace("stale"), worktreeInstanceId: "changed" },
    workspace("duplicate"), workspace("duplicate"),
  );
  const list = await createWorktreeCatalog(async () => data, async () => ({ repos: data.repos }))();
  assert.deepEqual(list.worktrees.filter((w) => w.creation).map((w) => w.creation), ["git", "folder"]);
  assert.doesNotMatch(JSON.stringify(list), /::|instance-|key-main/);
  assert.deepEqual(targetsFor(data).map((w) => w.workspace), ["main", "notes"]);
  data.worktrees.push({ ...main });
  assert.deepEqual(targetsFor(data).map((w) => w.workspace), ["notes"]);
});

test("the new chat grant binds the panel, exact workspace and supported agent once", async () => {
  const { main, calls, run } = fixture();
  const info = await run("agents");
  assert.doesNotMatch(JSON.stringify(info), /private|instance-|demo/);
  const fields = { token: info.token, agent: "claude" };
  await assert.rejects(run("chat", fields, "other"), { code: "conflict" });
  await assert.rejects(run("chat", { ...fields, workspaceId: "0".repeat(24) }), { code: "conflict" });
  await assert.rejects(run("chat", { ...fields, prompt: "no" }), { code: "invalid_params" });
  assert.deepEqual(await run("chat", fields), { created: "blank_chat" });
  await assert.rejects(run("chat", fields), { code: "conflict" });
  await assert.rejects(run("chat", { token: (await run("agents")).token, agent: "codex" }), {
    code: "not_permitted",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target.worktreeId, main.worktreeId);
});

test("a runtime or folder replacement invalidates pending work, even with the same label", async () => {
  for (const mutate of [
    ({ data }) => data.runtimeId = "other",
    ({ main }) => main.identity.instanceId = main.worktreeInstanceId = "new-owner",
    ({ main }) => main.branch = "refs/heads/another",
    ({ data }) => data.repos[0].hiddenAt = 1,
    ({ main }) => main.isArchived = true,
  ]) {
    const f = fixture();
    const { token } = await f.run("agents");
    mutate(f);
    await assert.rejects(f.run("chat", { token, agent: "claude" }), { code: "conflict" });
    assert.equal(f.calls.length, 0);
  }
});

test("workspace creation honors the host permission, skips setup and never switches Grid away", async () => {
  const { host, run, calls, added } = fixture();
  const { token } = await run("worktreeInfo");
  const next = await run("worktree", { token, name: "new", child: false, baseBranch: "origin/main" });
  assert.equal(next.workspaceId, identity("local", added.worktreeId));
  assert.deepEqual(calls, [{
    method: "workspace.create",
    args: { name: "new", projectId: "demo", hostId: "local", baseBranch: "origin/main", setup: "skip", open: false },
  }]);
  host.has = () => false;
  await assert.rejects(run("worktreeInfo"), { code: "not_permitted" });
});

test("a child worktree uses the selected parent and never accepts routing or shell fields", async () => {
  const { main, run, calls } = fixture();
  for (const bad of [
    { name: "../bad" }, { name: "-x" }, { baseBranch: "a..b" }, { baseBranch: "-x" },
    { baseBranch: "bad\nref" }, { parentWorktree: "active" }, { setup: "run" }, { command: "pwd" },
  ]) {
    const { token } = await run("worktreeInfo");
    await assert.rejects(run("worktree", { token, name: "new", child: true, ...bad }), {
      code: "invalid_params",
    });
  }
  const { token } = await run("worktreeInfo");
  await run("worktree", { token, name: "new", child: true });
  assert.equal(calls.length, 1);
  const [{ method, args }] = calls;
  assert.equal(method, "worktree.create");
  assert.equal(args.parentWorktree, "identity:" + main.identity.key);
  assert.equal(args.activate, false);
  assert.equal(args.setupDecision, "skip");
  assert.equal(args.runHooks, false);
  assert.equal(args.baseBranch, "main");
});

test("correcting an invalid child name keeps the original parent and a single-use grant", async () => {
  for (const replace of [false, true]) {
    const { run, calls, main } = fixture();
    const first = await run("worktreeInfo");
    const create = (token, name) => run("worktree", { token, name, child: true });
    await assert.rejects(create(first.token, ".git"), { code: "invalid_params" });
    await assert.rejects(create(first.token, "child"), { code: "conflict" });
    assert.equal(typeof first.retry, "string");
    await assert.rejects(create(first.retry, "child"), { code: "conflict" });
    await assert.rejects(run("worktreeInfo", { token: first.retry }, "other"), { code: "conflict" });
    if (replace) {
      main.identity.key = "replacement";
      main.identity.instanceId = main.worktreeInstanceId = "replacement";
    }
    const refresh = () => run("worktreeInfo", { token: first.retry });
    if (replace) {
      await assert.rejects(refresh(), { code: "conflict" });
      assert.equal(calls.length, 0);
    } else {
      const next = await refresh();
      assert.notEqual(next.token, first.token);
      await create(next.token, "child");
      assert.equal(calls.length, 1);
      assert.equal(calls[0].args.parentWorktree, "identity:key-main");
    }
    await assert.rejects(refresh(), { code: "conflict" });
  }
});

test("losing a reply cannot replay the mutation; folder cancellation does not consume a project grant", async () => {
  const { run, request, grid } = fixture();
  let count = 0;
  grid.createChat = async () => {
    count++;
    throw Object.assign(Error(), { code: "timeout" });
  };
  const fields = { token: (await run("agents")).token, agent: "claude" };
  await assert.rejects(run("chat", fields), { code: "timeout" });
  await assert.rejects(run("chat", fields), { code: "conflict" });
  assert.equal(count, 1);
  const { token } = await request({ action: "projectInfo" }, undefined, "panel");
  const choose = () => request({ action: "chooseFolder", token }, undefined, "panel");
  assert.deepEqual(await choose(), { path: null });
  assert.deepEqual(await choose(), { path: null });
  await assert.rejects(request({ action: "project", token, project: {} }, undefined, "panel"));
  await assert.rejects(choose(), { code: "conflict" });
});

test("a parent replaced while checking agent support cannot receive an empty chat", async () => {
  for (const change of ["hidden", "replaced", "runtime", "duplicate"]) {
    const { data, grid, run, main } = fixture();
    const { token } = await run("agents");
    let opened = false;
    grid.createChat = async (target, agent, signal, beforeCreate) => {
      if (change === "hidden") data.repos[0].hiddenAt = 1;
      if (change === "replaced") main.identity.instanceId = main.worktreeInstanceId = "new";
      if (change === "runtime") data.runtimeId = "other";
      if (change === "duplicate") data.worktrees.push({ ...main });
      await beforeCreate?.();
      opened = true;
      return { created: "wrong_owner" };
    };
    await assert.rejects(run("chat", { token, agent: "claude" }), { code: "conflict" });
    assert.equal(opened, false);
  }
});

test("choosing the first agent cannot cross a replacement at the same newly created path", async () => {
  const { added, run } = fixture();
  const info = await run("worktreeInfo");
  const created = await run("worktree", { token: info.token, name: "new", child: false });
  const fields = { workspaceId: created.workspaceId, ...(created.selection && { token: created.selection }) };
  added.identity.instanceId = added.worktreeInstanceId = "replaced";
  await assert.rejects(run("agents", fields), { code: "conflict" });
  // Explicitly choosing the workspace again from the refreshed list is still allowed.
  const next = await run("agents", { workspaceId: created.workspaceId });
  assert.equal(next.agents[0].id, "claude");
});

test("the first listing must match the created instance before the first chat is offered", async () => {
  for (const change of ["instance", "key", "nested", "missing"]) {
    const { data, host, workspaceId, added } = fixture();
    const listed = structuredClone(added);
    if (change === "key") listed.identity.key = "different";
    else if (change === "missing") delete listed.identity;
    else listed.worktreeInstanceId = listed.identity.instanceId = "different";
    const worktree = { ...added, id: added.worktreeId };
    if (change === "nested") delete worktree.worktreeInstanceId;
    if (change === "instance") delete worktree.identity;
    const request = createExplorer({
      inventory: async () => data,
      host,
      native: async (_, method) => {
        assert.equal(method, "worktree.create");
        data.worktrees.push(listed);
        return { worktree };
      },
    });
    const { token } = await request({ action: "worktreeInfo", workspaceId }, undefined, "one");
    const result = await request(
      { action: "worktree", workspaceId, token, name: "new", child: true }, undefined, "one",
    );
    assert.deepEqual(result, { projectId: identity("local", "demo"), name: "new" });
  }
});

test("the handoff to a newly created workspace belongs to one panel and is single-use", async () => {
  const { run } = fixture();
  const info = await run("worktreeInfo");
  const created = await run("worktree", { token: info.token, name: "new", child: false });
  assert.equal(typeof created.selection, "string");
  const fields = { workspaceId: created.workspaceId, token: created.selection };
  await assert.rejects(run("agents", fields, "other"), { code: "conflict" });
  const options = await run("agents", fields);
  assert.notEqual(options.token, fields.token);
  await assert.rejects(run("agents", fields), { code: "conflict" });
  assert.deepEqual(
    await run("chat", { ...fields, token: options.token, agent: "claude" }),
    { created: "blank_chat" },
  );
});

test("a confirmed creation is still successful when the subsequent inventory is unavailable", async () => {
  const { data, workspaceId, host, calls } = fixture();
  let reads = 0;
  const request = createExplorer({
    host,
    inventory: async () => {
      if (++reads > 2) throw Object.assign(Error("slow inventory"), { code: "rate_limited" });
      return data;
    },
  });
  const { token } = await request({ action: "worktreeInfo", workspaceId }, undefined, "one");
  const input = { action: "worktree", workspaceId, token, name: "new", child: false };
  const result = await request(input, undefined, "one");
  assert.deepEqual(result, { projectId: identity("local", "demo"), name: "new" });
  await assert.rejects(request(input, undefined, "one"), { code: "conflict" });
  assert.equal(calls.length, 1);
});

test("overlapping panels cannot create the same branch twice, even with different Unicode forms", async () => {
  const { data, host, run, added } = fixture();
  const first = await run("worktreeInfo", {}, "one");
  const second = await run("worktreeInfo", {}, "two");
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let starts = 0;
  host.call = async () => {
    if (++starts === 1) {
      started.resolve();
      await finish.promise;
      data.worktrees.push(added);
    }
    return { workspaceId: added.worktreeId };
  };
  const fields = { name: "개선", child: false };
  const creating = run("worktree", { token: first.token, ...fields }, "one");
  await started.promise;
  try {
    await assert.rejects(
      run("worktree", { token: second.token, ...fields, name: fields.name.normalize("NFD") }, "two"),
      { code: "conflict" },
    );
  } finally {
    finish.resolve();
    await creating;
  }
  assert.equal(starts, 1);
});
