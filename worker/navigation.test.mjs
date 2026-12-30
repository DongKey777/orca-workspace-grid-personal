import { test, assert } from "orca/testing";
import { mkdtemp, mkdir, writeFile, readFile, symlink, unlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNavigation, launcher, ownKey } from "./navigation.mjs";

const folder = "/test/space/Grid",
  file = folder + "/Grid.workspace-grid";
function fixture(key = "local.workspace-grid") {
  const calls = [],
    saved = new Map();
  const previous = {
    id: "original",
    kind: "worktree",
    hostId: "local",
    path: "/user/work/project",
    projectId: "a",
  };
  const grid = {
    id: "grid-workspace",
    projectId: "grid-project",
    kind: "folder",
    hostId: null,
    path: folder,
  };
  const project = {
    id: "grid-project",
    kind: "folder",
    path: folder,
    hostId: "local",
    hidden: false,
  };
  const state = {
    active: previous.id,
    workspaces: [previous],
    projects: [],
    truncated: false,
    time: 0,
    waits: [],
    inventories: 0,
    tones: [],
    badges: [],
    tab: "active",
    probes: [],
  };
  const orca = {
    commands: {
      register(id, handler) {
        assert.equal(id, "grid.toggle");
        state.command = handler;
      },
    },
    panels: {
      handle(id, handler) {
        assert.equal(id, "grid.toggle");
        state.panel = handler;
      },
    },
    storage: {
      get: async (key) => saved.get(key),
      set: async (key, v) => saved.set(key, v),
      delete: async (key) => saved.delete(key),
    },
    log: () => {},
    host: {
      async call(method, p) {
        if (method === "workspace.list" || method === "project.list") state.inventories++;
        if (method === "workspace.readContext")
          return state.active ? { workspaceId: state.active } : null;
        if (method === "workspace.list")
          return { workspaces: state.workspaces, truncated: state.truncated };
        if (method === "project.list")
          return { projects: state.projects, truncated: state.truncated };
        if (method === "statusBar.update") {
          state.tones.push(p.tone);
          state.badges.push(p);
          if (state.holdStatus) await state.holdStatus;
          return { ok: true };
        }
        calls.push([method, p]);
        if (method === "project.setHidden") {
          project.hidden = p.hidden;
          return { hidden: p.hidden };
        }
        if (method === "commands.run") {
          if (!state.blockBack && !state.delayed) state.active = previous.id;
          return { ran: true };
        }
        if (method === "workspace.open") {
          state.active = p.workspaceId;
          return { opened: true };
        }
        throw Error("unexpected action");
      },
    },
  };
  const cli = async (args) => {
    calls.push(args);
    if (args[0] === "repo") {
      state.projects.push(project);
      state.workspaces.push(grid);
      if (state.switching) state.active = "other";
      return { repo: project };
    }
    if (!state.wrongOwner) {
      state.active = grid.id;
      state.tab = "active";
    }
    state.time += state.openTime ?? 0;
    return {
      kind: "editor",
      pluginKey: key,
      editorId: "workspace-grid",
      filePath: file,
    };
  };
  const create = (openEditor = (_params, _signal, fallback) => fallback()) =>
    createNavigation(orca, {
      cli,
      openEditor,
      readTab: async (target, signal) => {
        state.probes.push(target);
        return state.probe ? state.probe(signal) : state.tab;
      },
      profile: "/test/profile",
      root: join("/test/profile/plugins", key, "a".repeat(64)),
      prepare: async () => ({ folder, file }),
      wait: async (ms) => {
        state.waits.push(ms);
        state.time += ms;
        if (state.delayed) state.active = previous.id;
      },
      now: () => state.time,
    });
  return { create, state, grid, project, calls, saved, storage: orca.storage };
}
function inGrid() {
  const f = fixture("dongkey777.workspace-grid");
  f.project.hidden = true;
  f.state.projects.push(f.project);
  f.state.workspaces.push(f.grid);
  f.state.active = f.grid.id;
  return f;
}
test("first shortcut creates one private non-Git folder, hides only that project and coalesces double activation", async () => {
  const { create, state, calls, project, saved } = fixture();
  const nav = create();
  const command = nav.run();
  assert.equal(command, nav.run());
  assert.equal(await command, "opened");
  assert.equal(state.active, "grid-workspace");
  assert.deepEqual(calls, [
    ["repo", "add", "--path", folder, "--kind", "folder"],
    ["project.setHidden", { projectId: project.id, hostId: "local", hidden: true }],
    ["plugin", "open", "local.workspace-grid", "--editor", file],
  ]);
  assert.match([...saved.values()][0], /^[a-f0-9]{64}$/);
  assert.equal(await nav.run(), "busy");
  assert.equal(await create().run(), "returned");
  assert.equal(saved.size, 0);
  assert.equal(state.active, "original");
  assert.equal(await create().run(), "opened");
  assert.equal(calls.filter((x) => x[0] === "repo").length, 1);
});
test("a confirmed switch accepts a quick return without waiting for a poll", async () => {
  const { create, state, calls } = fixture();
  const nav = create();
  assert.equal(await nav.run(), "opened");
  const before = state.inventories;
  state.time += 150;
  assert.equal(await nav.run(), "returned");
  assert.equal(state.inventories, before);
  assert.equal(state.active, "original");
  assert.deepEqual(state.waits, []);
  assert.deepEqual(state.tones, []);
  assert.equal(calls.filter(([method]) => method === "commands.run").length, 1);
  state.openTime = 480;
  state.time += 150;
  assert.equal(await nav.run(), "opened");
  assert.equal(state.inventories, before + 2);
  assert.equal(await nav.run(), "returned");
  assert.deepEqual(state.waits, []);
  nav.dispose();
});
test("a GitHub Grid workspace without its active file opens it once and keeps the prior route", async () => {
  const { create, state, calls, grid, saved } = inGrid();
  state.active = "original";
  assert.equal(await create().run(), "opened");
  const savedOrigin = [...saved.entries()];
  calls.length = 0;
  state.tab = "inactive";
  const nav = create();
  const opening = nav.run();
  assert.equal(nav.run(), opening);
  assert.equal(await opening, "opened");
  assert.ok(state.probes.length);
  for (const probe of state.probes)
    assert.deepEqual(probe, { workspaceId: grid.id, filePath: file });
  assert.deepEqual(calls, [["plugin", "open", "dongkey777.workspace-grid", "--editor", file]]);
  assert.deepEqual([...saved.entries()], savedOrigin);
  assert.equal(await nav.run(), "busy");
  state.time += 200;
  assert.equal(await nav.run(), "returned");
  assert.equal(state.active, "original");
  assert.deepEqual(calls.at(-1), ["workspace.open", { workspaceId: "original" }]);
  nav.dispose();
});
test("closing a confirmed Grid tab lets the next shortcut reopen it instead of leaving", async () => {
  const { create, state, calls, grid, saved } = fixture();
  const nav = create();
  assert.equal(await nav.run(), "opened");
  const savedOrigin = [...saved.entries()];
  state.tab = "inactive";
  state.time += 200;
  calls.length = 0;
  assert.equal(await nav.run(), "opened");
  assert.equal(state.active, grid.id);
  assert.deepEqual(calls, [["plugin", "open", "local.workspace-grid", "--editor", file]]);
  assert.deepEqual([...saved.entries()], savedOrigin);
  const before = state.inventories;
  state.time += 200;
  assert.equal(await nav.run(), "returned");
  assert.equal(state.inventories, before);
  assert.equal(state.active, "original");
  nav.dispose();
});
test("a closed tab cannot reuse a workspace whose owner has changed", async () => {
  const { create, state, calls, grid, saved } = fixture();
  const nav = create();
  assert.equal(await nav.run(), "opened");
  const savedOrigin = [...saved.entries()];
  state.time += 200;
  state.tab = "inactive";
  grid.projectId = "another-project";
  calls.length = 0;
  assert.match(await nav.run(), /확인하지 못/);
  assert.deepEqual(calls, []);
  assert.deepEqual([...saved.entries()], savedOrigin);
  nav.dispose();
});
test("an inconclusive tab check keeps the existing return behavior", async () => {
  const { create, state, calls } = inGrid();
  state.tab = "unknown";
  const nav = create();
  assert.equal(await nav.run(), "returned");
  assert.deepEqual(calls, [["commands.run", { action: "worktree.history.back" }]]);
  nav.dispose();
});
test("a change of workspace or cancellation during the tab check prevents either action", async () => {
  for (const cancel of [true, false]) {
    const { create, state, calls, saved } = inGrid();
    const controller = new AbortController();
    state.probe = (signal) => {
      assert.equal(signal, controller.signal);
      if (cancel) controller.abort();
      else state.active = "somewhere-else";
      return "inactive";
    };
    const nav = create();
    assert.match(await nav.run(controller.signal), cancel ? /취소/ : /바뀌어/);
    assert.deepEqual(calls, []);
    assert.equal(saved.size, 0);
    nav.dispose();
  }
});
test("clearing a navigation warning restores the newest available release", async () => {
  const { create, state } = fixture();
  const nav = create();
  try {
    await nav.showRelease("0.18.37");
    assert.deepEqual(state.badges[0], {
      id: "grid",
      tone: "accent",
      text: "⊞ Grid ↑",
      tooltip: "Grid 0.18.37 업데이트 · 열기 / 돌아가기 · ⌘⌥G",
    });
    state.wrongOwner = true;
    await nav.run();
    await nav.showRelease("0.18.38");
    assert.equal(state.badges.at(-1).tone, "warning");
    state.wrongOwner = false;
    assert.equal(await nav.run(), "opened");
    assert.equal(state.badges.at(-1).tone, "accent");
    assert.match(state.badges.at(-1).tooltip, /0\.18\.38/);
    await nav.showRelease(null);
    assert.deepEqual(state.badges.at(-1), {
      id: "grid",
      text: "⊞ Grid",
      tone: "neutral",
      tooltip: "Workspace Grid 열기 / 돌아가기 · ⌘⌥G",
    });
  } finally {
    nav.dispose();
  }
});

test("a slow status bar update cannot replace a dismissal or outlive the worker", async () => {
  const { create, state } = fixture();
  const nav = create();
  let release;
  state.holdStatus = new Promise((resolve) => { release = resolve; });
  const first = nav.showRelease("0.18.37");
  await Promise.resolve();
  const clear = nav.showRelease(null);
  await Promise.resolve();
  assert.deepEqual(state.tones, ["accent"]);
  release();
  await Promise.all([first, clear]);
  assert.deepEqual(state.tones, ["accent", "neutral"]);
  nav.dispose();
  await nav.showRelease("0.18.38");
  assert.deepEqual(state.tones, ["accent", "neutral"]);
});

test("the ten-second warning timer respects both new and dismissed updates", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const dismissed of [false, true]) {
    const { create, state } = fixture();
    const nav = create();
    state.wrongOwner = true;
    await nav.run();
    await nav.showRelease("0.18.37");
    if (dismissed) await nav.showRelease(null);
    t.mock.timers.tick(9999);
    assert.deepEqual(state.tones, ["warning"]);
    t.mock.timers.tick(1);
    await Promise.resolve();
    assert.deepEqual(state.tones, ["warning", dismissed ? "neutral" : "accent"]);
    nav.dispose();
  }
});

test("a refused editor reports a safe warning and waits for a new action after a partial switch", async () => {
  const { create, state, calls, grid, saved } = inGrid();
  state.active = "original";
  const requests = [];
  const nav = create(async (params) => {
    requests.push(params);
    state.active = grid.id;
    state.tab = requests.length > 1 ? "active" : "inactive";
    if (state.tab === "inactive")
      throw Object.assign(new Error("sensitive host detail"), { code: "editor_unavailable" });
    return { ...params, kind: "editor", editorId: "workspace-grid" };
  });
  assert.equal(await nav.run(), "Orca가 Grid 탭을 열지 못했어요. 저장 중단 안내가 있었다면 여유 공간을 확인하고 Orca를 다시 시작하세요.");
  assert.equal(requests.length, 1);
  assert.equal(saved.size, 0);
  assert.deepEqual(calls, []);
  state.time += 200;
  assert.equal(await nav.run(), "opened");
  assert.equal(requests.length, 2);
  assert.deepEqual(calls, []);
  assert.equal(saved.size, 0);
  assert.deepEqual(state.tones, ["warning", "neutral"]);
  nav.dispose();
});
test("a host that acknowledges a workspace before its editor cannot turn an empty tab into success", async () => {
  for (const appears of [false, true]) {
    const { create, state, calls, grid, saved } = inGrid();
    state.active = "original";
    let attempts = 0;
    const nav = create(async (params) => {
      attempts++;
      state.active = grid.id;
      state.probe = () => (appears && state.time > 0 ? "active" : "inactive");
      return { ...params, kind: "editor", editorId: "workspace-grid" };
    });
    const outcome = await nav.run();
    if (appears) assert.equal(outcome, "opened");
    else assert.match(outcome, /Grid 탭을 열지 못/);
    assert.equal(saved.size, appears ? 1 : 0);
    assert.equal(attempts, 1);
    assert.deepEqual(calls, []);
    nav.dispose();
  }
});
test("a timed-out open is never replayed and cannot displace a newer selection", async () => {
  const { create, state, calls, saved } = inGrid();
  state.active = "original";
  let attempts = 0;
  const nav = create(async () => {
    attempts++;
    state.active = "another-workspace";
    throw Object.assign(new Error("private detail"), { code: "timeout" });
  });
  assert.match(await nav.run(), /Grid를 열지 못/);
  assert.equal(attempts, 1);
  assert.equal(state.active, "another-workspace");
  assert.equal(saved.size, 0);
  assert.deepEqual(calls, []);
  nav.dispose();
});
test("lost origin storage leaves a successful switch intact and allows a return via history", async () => {
  const { create, state, calls, storage } = fixture();
  storage.get = storage.set = storage.delete = async () => { throw Error("unavailable"); };
  const nav = create();
  assert.equal(await nav.run(), "opened");
  state.time += 200;
  assert.equal(await nav.run(), "returned");
  assert.equal(state.active, "original");
  state.time += 200;
  assert.equal(await nav.run(), "opened");
  const restarted = create();
  assert.equal(await restarted.run(), "returned");
  assert.equal(state.active, "original");
  assert.equal(calls.filter(([method]) => method === "commands.run").length, 2);
  assert.deepEqual(state.tones, []);
  nav.dispose();
  restarted.dispose();
});
test("leaving Grid manually makes the next shortcut verify the destination again", async () => {
  const { create, state, grid, calls } = fixture();
  const nav = create();
  assert.equal(await nav.run(), "opened");
  state.time += 200;
  state.active = "another workspace";
  state.workspaces.push({ ...grid, id: "duplicate" });
  assert.match(await nav.run(), /확인하지 못/);
  assert.equal(state.active, "another workspace");
  assert.equal(calls.filter(([method]) => method === "commands.run").length, 0);
  nav.dispose();
});
test("duplicate shortcuts and a delayed renderer perform a single return", async () => {
  const { create, state, calls } = fixture();
  const nav = create();
  assert.equal(await nav.run(), "opened");
  state.time += 20;
  assert.equal(await nav.run(), "busy");
  state.time += 150;
  state.delayed = true;
  assert.equal(await nav.run(), "returned");
  assert.equal(state.active, "original");
  assert.ok(state.waits.length);
  assert.equal(calls.filter(([method]) => method === "commands.run").length, 1);
  nav.dispose();
});
test("a local editor reply must match the verified Grid and never repeats via CLI", async () => {
  for (const invalid of [
    { pluginKey: "other.workspace-grid" },
    { kind: "panel" },
    { editorId: "other" },
    { filePath: "/tmp/other.workspace-grid" },
  ]) {
    const { create, state, calls, project, grid, saved } = fixture();
    state.projects.push(project);
    state.workspaces.push(grid);
    project.hidden = true;
    const requests = [];
    const nav = create(async (params) => {
      requests.push(params);
      state.active = grid.id;
      return { ...params, kind: "editor", editorId: "workspace-grid", ...invalid };
    });
    assert.match(await nav.run(), /확인하지 못/);
    assert.deepEqual(requests, [{ pluginKey: "local.workspace-grid", filePath: file }]);
    assert.deepEqual(calls, []);
    assert.equal(saved.size, 0);
    nav.dispose();
  }
});
test("a CLI response alone does not save an origin if the render window stayed elsewhere", async () => {
  const { state, create, saved } = fixture();
  state.wrongOwner = true;
  const nav = create();
  assert.match(await nav.run(), /확인하지 못/);
  assert.equal(saved.size, 0);
  state.wrongOwner = false;
  assert.equal(await nav.run(), "opened");
  assert.deepEqual(state.tones, ["warning", "neutral"]);
  nav.dispose();
});
test("a registered command and editor shortcut share one navigation owner and restore via history", async () => {
  const { create, state, saved, calls } = fixture();
  const nav = create();
  nav.register();
  const ctx = {
    signal: new AbortController().signal,
    panel: { surface: "editor", contributionId: "workspace-grid" },
  };
  await assert.rejects(state.panel({ path: "/another-dir" }, ctx), { code: "invalid_params" });
  await assert.rejects(state.panel({}, { ...ctx, panel: { surface: "panel" } }), {
    code: "invalid_params",
  });
  assert.equal(await state.command(undefined, ctx), null);
  assert.equal(state.active, "grid-workspace");
  assert.deepEqual(await state.panel({}, ctx), { outcome: "busy" });
  state.time += 450;
  assert.deepEqual(await state.panel({}, ctx), { outcome: "returned" });
  assert.equal(state.active, "original");
  assert.equal(saved.size, 0);
  assert.deepEqual(calls.at(-1), ["commands.run", { action: "worktree.history.back" }]);
  nav.dispose();
});
test("missing history never retries a navigation command automatically", async () => {
  const { create, state, grid, project, calls } = fixture();
  state.projects.push(project);
  state.workspaces.push(grid);
  state.active = grid.id;
  state.blockBack = true;
  const nav = create();
  assert.match(await nav.run(), /이전 작업/);
  assert.deepEqual(calls, [["commands.run", { action: "worktree.history.back" }]]);
  nav.dispose();
});
test("mismatched owners, duplicate roots, Git and truncated listings do not change a project", async () => {
  for (const scenario of ["git", "duplicate", "other", "unknown"]) {
    const { create, state, grid, project, calls } = fixture();
    state.projects = [project];
    state.workspaces.push(grid);
    if (scenario === "git") project.kind = "git";
    if (scenario === "duplicate") state.workspaces.push({ ...grid, id: "second" });
    if (scenario === "other") grid.projectId = "another";
    if (scenario === "unknown") state.truncated = true;
    const nav = create();
    assert.match(await nav.run(), /확인하지 못/);
    assert.deepEqual(calls, []);
    nav.dispose();
  }
});
test("cancellation and changed selection do not open the Grid over another workspace", async () => {
  const { create, state, calls } = fixture();
  const ctl = new AbortController();
  ctl.abort();
  const first = create();
  await first.run(ctl.signal);
  assert.equal(calls.length, 0);
  first.dispose();
  state.switching = true;
  const nav = create();
  assert.match(await nav.run(), /바뀌어/);
  assert.equal(calls.length, 1);
  nav.dispose();
});
test("development, installed and GitHub version keys bind to the executing plugin", () => {
  const hash = "a".repeat(64);
  assert.equal(ownKey("/dev/project", "/dev/home"), "local.workspace-grid");
  assert.equal(
    ownKey("/dev/home/plugins/publisher.workspace-grid/" + hash, "/dev/home"),
    "publisher.workspace-grid",
  );
  assert.equal(
    ownKey("/dev/home/plugins/other.plugin/" + hash, "/dev/home"),
    "local.workspace-grid",
  );
});
test("launcher is stable across updates, separate per profile and never overwrites a user's file", async () => {
  const home = await mkdtemp(join(tmpdir(), "orca-grid-"));
  try {
    await mkdir(join(home, "Library", "Application Support"), { recursive: true });
    const make = (profile = "/test/one") => launcher(home, profile, "local.workspace-grid");
    const first = await make();
    assert.deepEqual(await make(), first);
    assert.notEqual(first.folder, (await make("/test/two")).folder);
    assert.deepEqual(JSON.parse(await readFile(first.file, "utf8")).slots, [null, null, null]);
    await writeFile(first.file, "keep");
    await assert.rejects(make());
    assert.equal(await readFile(first.file, "utf8"), "keep");
    await unlink(first.file);
    const other = join(home, "unrelated");
    await writeFile(other, "other");
    await symlink(other, first.file);
    await assert.rejects(make());
    assert.equal(await readFile(other, "utf8"), "other");
    await unlink(first.file);
    await writeFile(join(first.folder, "mine"), "preserve");
    await assert.rejects(make());
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("a partial inventory may reuse a verified hidden folder, never create or hide a project", async () => {
  const { create, state, project, grid, calls } = fixture();
  project.hidden = true;
  state.projects.push(project);
  state.workspaces.push(grid);
  state.truncated = true;
  const nav = create();
  assert.equal(await nav.run(), "opened");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ["plugin", "open"]);
  nav.dispose();
});
