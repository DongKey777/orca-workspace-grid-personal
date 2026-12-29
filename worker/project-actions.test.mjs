import { assert, test } from "orca/testing";
import { mkdtemp, mkdir, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createExplorer } from "./creation.mjs";
import { chooseProjectFolder, createProject, projectDefaults } from "./project-actions.mjs";

async function fixture(t) {
  const parentPath = await realpath(await mkdtemp(join(tmpdir(), "grid-project-")));
  t.after(() => rm(parentPath, { recursive: true, force: true }));
  const calls = [];
  const name = "테스트 프로젝트";
  const path = join(parentPath, name);
  const repo = { id: "repo-1", path, kind: "git", displayName: name };
  const state = { repo, target: { status: "free", folderName: name } };
  const native = async (runtime, method, params) => {
    assert.equal(runtime, "runtime");
    calls.push([method, params]);
    if (method === "repo.checkCloneTarget") {
      await state.checked?.();
      return { target: state.target };
    }
    if (state.error) throw state.error;
    return state.failure ?? { repo: state.repo };
  };
  return {
    calls,
    parentPath,
    name,
    path,
    state,
    create: (input, signal) => createProject(native, "runtime", input, signal),
    fresh: { mode: "new", parentPath, name, kind: "git" },
    existing: { mode: "existing", path },
    clone: { mode: "clone", parentPath, name, url: "https://example.org/team/repo.git" },
  };
}

test("project defaults use the host's path and Git check", async () => {
  const native = async (runtime, method, params) => {
    assert.equal(runtime, "runtime");
    assert.deepEqual(params, {});
    if (method === "repo.defaultCreateParent") return { parentPath: "~/orca/projects" };
    assert.equal(method, "repo.gitAvailable");
    return { available: false };
  };
  assert.deepEqual(await projectDefaults(native, "runtime"), {
    parentPath: join(homedir(), "orca", "projects"),
    git: false,
  });
});

test("native creation accepts a new Git or folder project including Unicode names", async (t) => {
  const { create, parentPath, name, fresh, state, calls } = await fixture(t);
  for (const kind of ["git", "folder"]) {
    state.repo.kind = kind;
    const repo = await create({ ...fresh, kind });
    assert.deepEqual(repo, state.repo);
    assert.deepEqual(calls.pop(), ["repo.create", { parentPath, name, kind }]);
  }
});

test("existing directory, linked checkout, and Git checkout register using their real path", async (t) => {
  const { create, existing, path, parentPath, calls, state } = await fixture(t);
  const marker = join(path, ".git");
  await mkdir(path);
  await symlink(path, join(parentPath, "alias"));
  state.repo.kind = "folder";
  await create({ ...existing, path: join(parentPath, "alias") });
  assert.deepEqual(calls.pop(), ["repo.add", { kind: "folder", path }]);
  state.repo.kind = "git";
  await writeFile(marker, "gitdir: ../main/.git/worktrees/example");
  await create(existing);
  assert.deepEqual(calls.pop(), ["repo.add", { kind: "git", path }]);
  await rm(marker);
  await mkdir(marker);
  await create(existing);
  assert.deepEqual(calls.pop(), ["repo.add", { kind: "git", path }]);
});

test("reject malformed fields, path traversal and non-directories without invoking Orca", async (t) => {
  const { create, calls, fresh, existing, path } = await fixture(t);
  await writeFile(path, "not a directory");
  for (const input of [
    null,
    [],
    {},
    existing,
    { ...existing, path: "~/../private" },
    { ...existing, path: "relative" },
    { ...existing, path: path + "/.." },
    { ...fresh, kind: "unknown" },
    { ...fresh, parentPath: "../invalid" },
    { ...fresh, activate: true },
    ...["", " bad ", ".", "..", "../else", "a/b", "a\\b", "a\nb", ".git"].map((name) => ({
      ...fresh,
      name,
    })),
  ])
    await assert.rejects(create(input), (e) => ["invalid_params", "invalid_path"].includes(e.code));
  assert.equal(calls.length, 0);
});

test("creation never reuses an existing path or a dangling destination symlink", async (t) => {
  const { create, calls, path, fresh, clone } = await fixture(t);
  await mkdir(path);
  await assert.rejects(create(fresh), { code: "already_exists" });
  await assert.rejects(create(clone), { code: "already_exists" });
  await rm(path, { recursive: true });
  await symlink(path + "-missing", path);
  await assert.rejects(create(fresh), { code: "already_exists" });
  assert.equal(calls.length, 0);
});

test("clone checks Orca's target before sending exactly the user-selected URL and folder", async (t) => {
  const { create, calls, clone, state, name, parentPath } = await fixture(t);
  for (const url of [
    clone.url,
    "git@example.org:team/repo.git",
    "ssh://git@example.org:2222/team/repo.git",
  ]) {
    assert.deepEqual(await create({ ...clone, url }), state.repo);
    const params = { destination: parentPath, folderName: name, url };
    assert.deepEqual(calls.splice(0), [
      ["repo.checkCloneTarget", params],
      ["repo.clone", params],
    ]);
  }
  state.target.status = "taken";
  await assert.rejects(create(clone), { code: "already_exists" });
  state.target = { status: "free", folderName: "other" };
  await assert.rejects(create(clone), { code: "conflict" });
  state.target = { status: "free", folderName: name, existingDirectory: true };
  await assert.rejects(create(clone), { code: "already_exists" });
  assert.equal(
    calls.some(([method]) => method === "repo.clone"),
    false,
  );
});

test("clone refuses credentials, options, filesystem sources and ambiguous remote paths", async (t) => {
  const { create, clone, calls } = await fixture(t);
  for (const url of [
    "https://a:b@example.org/team/repo",
    "https://access@example.org/repo",
    "ssh://git:pass@example.org/repo",
    "http://example.org/x",
    "git://example.org/x",
    "file:///repo",
    "/repo",
    "--config",
    "git@-oProxyCommand:path",
    "git@example.org:../repo",
    "https://example.org/path/%2e%2E/repo",
    "https://example.org/team?token=secret",
    "https://example.org/repo#ref",
    "https://example.org/repo\noption",
    "https://example.org/",
    "https:///local/path",
    "ssh://-o.command/team/repo",
    "git@example.org:-ooption",
  ])
    await assert.rejects(create({ ...clone, url }), { code: "invalid_url" });
  assert.equal(calls.length, 0);
});

test("a cancellation or a new target after preflight stops the clone", async (t) => {
  const { create, clone, state, calls, path } = await fixture(t);
  const stop = new AbortController();
  state.checked = () => stop.abort();
  await assert.rejects(create(clone, stop.signal), { code: "cancelled" });
  await assert.rejects(chooseProjectFolder(stop.signal), { code: "cancelled" });
  state.checked = () => mkdir(path);
  await assert.rejects(create(clone), { code: "already_exists" });
  assert.equal(
    calls.some(([method]) => method === "repo.clone"),
    false,
  );
});

test("a parent shortcut redirected during clone preflight never starts the clone", async (t) => {
  const { create, clone, calls, state, parentPath } = await fixture(t);
  const first = join(parentPath, "a");
  const second = join(parentPath, "b");
  const shortcut = join(parentPath, "destination");
  await mkdir(first);
  await mkdir(second);
  await symlink(first, shortcut);
  state.checked = async () => {
    await unlink(shortcut);
    await symlink(second, shortcut);
    state.repo.path = join(second, clone.name);
  };
  await assert.rejects(create({ ...clone, parentPath: shortcut }), { code: "conflict" });
  assert.deepEqual(calls.map(([method]) => method), ["repo.checkCloneTarget"]);
});

test("overlapping panels reserve a single destination through real and linked parents", async (t) => {
  const { fresh, state, parentPath } = await fixture(t);
  const alias = join(parentPath, "alias");
  await symlink(parentPath, alias);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let writes = 0;
  const request = createExplorer({
    inventory: async () => ({ runtimeId: "r", worktrees: [], repos: [] }),
    native: async (_, method) => {
      if (method === "repo.defaultCreateParent") return { parentPath };
      if (method === "repo.gitAvailable") return { available: true };
      assert.equal(method, "repo.create");
      if (++writes === 1) {
        started.resolve();
        await finish.promise;
      }
      throw Object.assign(Error(), { code: "timeout" });
    },
  });
  async function create(panel, project) {
    const { token } = await request({ action: "projectInfo" }, undefined, panel);
    return request({ action: "project", token, project }, undefined, panel);
  }
  const first = assert.rejects(create("one", fresh), { code: "timeout" });
  await started.promise;
  try {
    await assert.rejects(create("two", { ...fresh, parentPath: alias }), { code: "conflict" });
    assert.equal(writes, 1);
  } finally {
    finish.resolve();
    await first;
  }
  // The worker does not auto-retry the timed-out call or leave its reservation behind.
  await assert.rejects(create("two", fresh), { code: "timeout" });
  assert.equal(writes, 2);
});

test("creation reports known errors, never retries or exposes internal detail", async (t) => {
  const { create, fresh, calls, state } = await fixture(t);
  for (const [errorCode, code] of [
    ["gitIdentityMissing", "git_identity"],
    ["initialCommitFailed", "git_init"],
    ["gitInitFailed", "git_init"],
    ["targetNotEmpty", "already_exists"],
    ["unrecognized", "action_failed"],
  ]) {
    state.failure = { errorCode, error: "private details" };
    await assert.rejects(create(fresh), { code, message: code });
  }
  state.error = Object.assign(new Error("private details"), { code: "timeout" });
  await assert.rejects(create(fresh), { code: "timeout", message: "timeout" });
  assert.equal(calls.length, 6);
});

test("a different path, kind, host or empty ID cannot be treated as the requested project", async (t) => {
  const { create, fresh, state, path } = await fixture(t);
  const { repo } = state;
  for (const change of [
    { path: path + "-other" },
    { path: basename(path) },
    { kind: "folder" },
    { executionHostId: "ssh:server" },
    { id: "" },
  ]) {
    state.repo = { ...repo, ...change };
    await assert.rejects(create(fresh), { code: "conflict" });
  }
});
