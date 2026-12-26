import { assert, test } from "orca/testing";
import { createGrid } from "./grid.mjs";
import { createWorktreeCatalog } from "./worktree-catalog.mjs";

const row = (id, fields) => ({
  worktreeId: "r::/private/" + id,
  repoId: "r",
  repo: "Group",
  displayName: id,
  worktreeInstanceId: "instance-" + id,
  ...fields,
});
const parent = (id, child) => ({
  parentWorktreeId: "r::/private/" + id,
  parentWorktreeInstanceId: "instance-" + id,
  lineageWorktreeInstanceId: "instance-" + child,
});
const catalog = (worktrees, fields) =>
  createWorktreeCatalog(async () => ({ worktrees, ...fields }))();

async function sidebar(worktreeOrder, worktrees) {
  const result = await createWorktreeCatalog(
    async () => ({ worktrees }),
    async () => ({ worktreeOrder }),
  )();
  assert.doesNotMatch(JSON.stringify(result), /private|instance-|worktreeId/);
  return result.worktrees.sort((a, b) => a.sidebarRank - b.sidebarRank);
}

test("manual order uses the native text comparator to break ties without promoting ancestors", async () => {
  const ordered = await sidebar("manual", [
    row("stage10", { manualOrder: 55 }),
    row("stage2", { manualOrder: 55 }),
    row("older", { manualOrder: 1 }),
    row("newer", { ...parent("older", "newer"), manualOrder: 99 }),
  ]);
  assert.deepEqual(
    ordered.map((w) => w.workspace),
    ["newer", "stage2", "stage10", "older"],
  );
});

test("recent worktrees inherit descendant activity through empty ancestors", async () => {
  const ordered = await sidebar("recent", [
    row("main", { isMainWorktree: true, lastActivityAt: 2035 }),
    row("docs", { ...parent("main", "docs"), lastActivityAt: 1600 }),
    row("checkout", { ...parent("main", "checkout"), lastActivityAt: 1668 }),
    row("search", { ...parent("main", "search"), lastActivityAt: 1222 }),
    row("mobile", { ...parent("search", "mobile"), lastActivityAt: 922 }),
    row("ios", { ...parent("mobile", "ios"), lastActivityAt: 2085 }),
    row("android", { ...parent("mobile", "android"), lastActivityAt: 2309 }),
  ]);
  const branches = (name) => {
    const owner = ordered.find((w) => w.workspace === name);
    return ordered.filter((w) => w.parentWorkspaceId === owner.workspaceId).map((w) => w.workspace);
  };
  assert.deepEqual(branches("main"), ["search", "checkout", "docs"]);
  assert.deepEqual(branches("mobile"), ["android", "ios"]);
});

test("recent uses the five-minute creation grace, then natural names for ties", async (t) => {
  let now = 300_999;
  t.mock.method(Date, "now", () => now);
  const rows = [
    row("w10", { lastActivityAt: 300_000 }),
    row("w2", { lastActivityAt: 300_000 }),
    row("new", { createdAt: 1_000, lastActivityAt: 1_000 }),
  ];
  const names = async () => (await sidebar("recent", rows)).map((w) => w.workspace);
  assert.deepEqual(await names(), ["new", "w2", "w10"]);
  now++;
  assert.deepEqual(await names(), ["w2", "w10", "new"]);
});

test("name sort uses folded natural labels, canonical ties and private host keys", async () => {
  const ordered = await sidebar("name", [
    row("w10"),
    row("w2"),
    row("w02"),
    row("éclair"),
    row("eclair"),
    row("z", { displayName: "Alpha", sortOrder: 1 }),
    row("a", { displayName: "Alpha", sortOrder: 2 }),
  ]);
  assert.deepEqual(
    ordered.map((w) => w.workspace),
    ["Alpha", "Alpha", "eclair", "éclair", "w02", "w2", "w10"],
  );
  assert.deepEqual(
    ordered.slice(0, 2).map((w) => w.sortOrder),
    [2, 1],
  );
});

test("a cleared workspace name sorts by the path basename without forwarding the path", async () => {
  const ordered = await sidebar("name", [
    row("bravo", { sortOrder: 1 }),
    row("z", { displayName: "", path: "private/alpha/", sortOrder: 2 }),
    row("a", { displayName: "  ", path: "C:\\private\\charlie", sortOrder: 3 }),
  ]);
  assert.deepEqual(
    ordered.map((w) => w.sortOrder),
    [2, 1, 3],
  );
});

test("switching modes keeps the host's private name ties, manual order and creation time", async () => {
  const worktrees = [
    row("z", { displayName: "Alpha", manualOrder: -2, sortOrder: 9, createdAt: 123 }),
    row("a", { displayName: "Alpha", manualOrder: 7, sortOrder: 1, createdAt: 111 }),
    row("b", { displayName: "", path: "/private/w10", manualOrder: Infinity, createdAt: "old" }),
    row("c", { displayName: "w2" }),
  ];
  for (const worktreeOrder of ["smart", "recent", "manual", "name", "repo", undefined]) {
    const result = await createWorktreeCatalog(
      async () => ({ worktrees }),
      async () => ({ worktreeOrder }),
    )();
    const rows = result.worktrees;
    assert.deepEqual(
      rows.map((w) => w.labelRank),
      [1, 0, 3, 2],
    );
    assert.deepEqual(
      rows.map((w) => w.manualOrder),
      [-2, 7, undefined, undefined],
    );
    assert.deepEqual(
      rows.map((w) => w.createdAt),
      [123, 111, undefined, undefined],
    );
    assert.equal(rows[0].manualRank, worktreeOrder === "manual" ? -2 : undefined);
    assert.doesNotMatch(JSON.stringify(result), /private|instance-|path|w10/);
  }
});

test("workspace groups keep workflow order, translate defaults and preserve renamed statuses", async () => {
  const worktrees = ["done-secret", "in-progress", "todo", "completed", "deleted", "in-review"].map(
    (workspaceStatus, i) => row(String(i), { workspaceStatus }),
  );
  const workspaceStatuses = [
    { id: "completed", label: "Done" },
    { id: "done-secret", label: "  내부   검토  ", color: "private" },
    { id: "in-progress", label: "In progress" },
    { id: "in-review", label: "테스트" },
    { id: "todo", label: "Todo" },
  ];
  const result = await createWorktreeCatalog(
    async () => ({ worktrees }),
    async () => ({ workspaceStatuses }),
  )();
  const groups = result.worktrees.map((w) => w.statusGroup);
  assert.deepEqual(
    groups.map((s) => s.label),
    ["내부 검토", "진행 중", "할 일", "완료", "진행 중", "테스트"],
  );
  assert.deepEqual(
    groups.map((s) => s.rank),
    [1, 2, 4, 0, 2, 3],
  );
  assert.equal(groups[1].id, "in-progress");
  assert.doesNotMatch(JSON.stringify(result), /private|done-secret|deleted|color/);
});

test("invalid status definitions fall back to default lanes without leaking paths", async () => {
  const worktrees = ["todo", "in-progress", "in-review", "completed", "unknown", undefined].map(
    (workspaceStatus, i) => row(String(i), { workspaceStatus }),
  );
  const workspaceStatuses = [
    null,
    { id: "todo", label: "file:///private/todo" },
    { id: "/private/path", label: "private" },
    { id: "in-progress", label: "C:\\private\\file" },
    { id: "in-review", label: "private".repeat(10) },
    { id: "completed", label: "  " },
    { id: "unknown", label: {} },
  ];
  const result = await createWorktreeCatalog(
    async () => ({ worktrees }),
    async () => ({ workspaceStatuses }),
  )();
  assert.deepEqual(
    result.worktrees.map((w) => w.statusGroup),
    [
      { id: "todo", label: "할 일", rank: 0 },
      undefined,
      { id: "in-review", label: "검토 중", rank: 2 },
      { id: "completed", label: "완료", rank: 3 },
      undefined,
      undefined,
    ],
  );
  assert.doesNotMatch(JSON.stringify(result), /private|unknown/);
});

test("PR lanes use only cached review states and never return issue or PR details", async () => {
  const rows = ["OPEN", "draft", "closed", "merged", "unknown", undefined, {}, null].map(
    (state, i) =>
      row(String(i), {
        linkedPR:
          state === null ? null : { state, number: 87654, title: "private", url: "/private" },
      }),
  );
  const result = await catalog(rows);
  assert.deepEqual(
    result.worktrees.map((w) => w.prGroup ?? "in-progress"),
    [
      "in-review",
      "in-progress",
      "closed",
      "done",
      "in-progress",
      "in-progress",
      "in-progress",
      "in-progress",
    ],
  );
  assert.doesNotMatch(JSON.stringify(result), /private|linkedPR|87654|title|url/);
});

test("repo and saved smart order use their own keys and unknown settings leave rows alone", async () => {
  const rows = [
    row("c", { repo: "Zulu", sortOrder: 20, manualOrder: 99 }),
    row("a", { repo: "Zulu", sortOrder: 30 }),
    row("b", { repo: "Alpha", sortOrder: 10 }),
  ];
  assert.deepEqual(
    (await sidebar("repo", rows)).map((w) => w.workspace),
    ["b", "a", "c"],
  );
  assert.deepEqual(
    (await sidebar("smart", rows)).map((w) => w.workspace),
    ["a", "c", "b"],
  );
  assert.deepEqual(await sidebar("future", rows), (await catalog(rows)).worktrees);
});

const agent = (state, started, more) => ({
  state,
  stateStartedAt: started,
  updatedAt: started,
  paneKey: "private-pane",
  orcaSessionId: "secret",
  prompt: "private",
  lastAssistantMessage: "private",
  ...more,
});

test("smart order scores the most demanding pane and keeps only aggregate clocks", async (t) => {
  const now = 4_000_000;
  const old = now - 30 * 60_000 - 1;
  t.mock.method(Date, "now", () => now);
  const rows = [
    row("idle", { agents: [], sortOrder: 99 }),
    row("old", { agents: [agent("working", old, { hasLivePty: true })] }),
    row("running", { agents: [agent("working", now)] }),
    row("failure", {
      agents: [agent("done", old + 1, { mainAgent: { state: "done", outcome: "failure" } })],
    }),
    row("question", {
      agents: [
        agent("working", now),
        agent("blocked", now - 100),
        agent("waiting", now - 6),
        agent("done", now - 1),
      ],
    }),
    row("approval", { agents: [agent("blocked", now - 5)] }),
  ];
  const ordered = await sidebar("smart", rows);
  assert.deepEqual(
    ordered.map((w) => w.workspace),
    ["approval", "question", "failure", "running", "old", "idle"],
  );
  assert.deepEqual(
    ordered.map((w) => w.attention?.cls),
    [1, 1, 2, 3, 4, undefined],
  );
  assert.deepEqual(ordered[1].attention, { cls: 1, attentionTimestamp: now - 6, updatedAt: now });
  assert.doesNotMatch(JSON.stringify(ordered), /private|secret|paneKey|mainAgent|agent|prompt/);
  const other = await sidebar("name", rows);
  assert.deepEqual(other.find((w) => w.workspace === "question").attention, ordered[1].attention);
});

test("stops and stale completions cannot displace working agents or resurrect old work", async (t) => {
  const now = 4_000_000;
  const old = now - 30 * 60_000 - 1;
  t.mock.method(Date, "now", () => now);
  const inactive = [
    agent("working", old),
    agent("done", old, { updatedAt: now }),
    agent("done", now, { interrupted: true }),
    agent("done", now, { mainAgent: { state: "done", outcome: "cancellation" } }),
    agent("done", now, { mainAgent: { state: "done", outcome: "superseded" } }),
    agent("waiting", now, { hasLivePty: true, restoredUnconfirmed: true }),
    agent("done", now, { sessionBoundary: true }),
  ];
  const ordered = await sidebar("smart", [
    ...inactive.map((a, i) => row("idle" + i, { agents: [a], lastActivityAt: i })),
    row("live", { agents: [agent("working", old, { structuredHostOwned: true })] }),
  ]);
  assert.equal(ordered[0].workspace, "live");
  assert.deepEqual(ordered[0].attention, { cls: 3, attentionTimestamp: old, updatedAt: old });
  assert.equal(ordered[1].workspace, "idle6");
  assert.ok(ordered.slice(1).every((w) => w.attention.cls === 5));
  assert.equal(ordered.at(-1).attention.updatedAt, old);
});

test("only explicit permission or running status can stand in for missing agent data", async (t) => {
  t.mock.method(Date, "now", () => 300);
  const { worktrees } = await catalog([
    row("ask", { status: "permission", lastActivityAt: 123 }),
    row("hookless", { status: "active", sidebarStatus: "working", lastActivityAt: 200 }),
    row("old-done", { status: "done", lastActivityAt: 300 }),
    row("invalid", {
      agents: [
        null,
        agent("future", 70),
        agent("done", NaN),
        agent("waiting", -1),
        agent("working", 0, { updatedAt: {} }),
      ],
    }),
    row("empty", { agents: "none", status: "inactive" }),
  ]);
  assert.deepEqual(
    worktrees.map((w) => w.attention),
    [
      { cls: 1, attentionTimestamp: 300, updatedAt: 123 },
      { cls: 3, attentionTimestamp: 200, updatedAt: 200 },
      undefined,
      undefined,
      undefined,
    ],
  );
});

test("the local sidebar order and folds survive projection without exposing workspace keys", async () => {
  const root = row("root", { hostId: "local", sortOrder: 9, manualOrder: 42, unread: true });
  const mobile = row("mobile", {
    hostId: "local",
    ...parent("root", "mobile"),
    sortOrder: 5,
    hasHostSidebarActivity: false,
    liveTerminalCount: 0,
    agents: [],
    status: "inactive",
  });
  const remote = row("root", { hostId: "other", sortOrder: 1 });
  const result = await createWorktreeCatalog(
    async () => ({ worktrees: [root, mobile, remote] }),
    async () => ({
      worktreeOrder: "manual",
      projectIds: ["other", "r"],
      folds: ["lineage:local|" + root.worktreeId],
    }),
  )();
  const [a, b, c] = result.worktrees;
  assert.equal(a.manualRank, 42);
  assert.equal(b.manualRank, 5);
  assert.equal(a.projectRank, 1);
  assert.equal(a.collapsed, true);
  assert.equal(a.unread, true);
  assert.equal(b.sleeping, true);
  assert.equal(c.collapsed, undefined);
  assert.doesNotMatch(JSON.stringify(result), /private|lineage:|other/);
});

test("unavailable optional sidebar preferences never take down the catalogue", async () => {
  const worktrees = [row("root"), row("child", parent("root", "child"))];
  const result = await createWorktreeCatalog(
    async () => ({ worktrees }),
    async () => {
      throw Error("offline");
    },
  )();
  assert.deepEqual(result, await catalog(worktrees));
});

test("only known view values leave the worker, independently of one another", async () => {
  const read = (preferences) =>
    createWorktreeCatalog(
      async () => ({ worktrees: [row("root")] }),
      async () => preferences,
    )();
  const invalid = {
    worktreeOrder: "other",
    groupBy: ["repo"],
    projectOrderBy: "/private",
    projectIds: {},
    folds: "private",
    pinnedInGroups: "true",
  };
  assert.deepEqual(await read(invalid), await catalog([row("root")]));
  for (const sortBy of ["manual", "recent", "smart", "name", "repo"]) {
    const result = await read({ ...invalid, worktreeOrder: sortBy });
    assert.deepEqual(result.view, { sortBy });
  }
  for (const groupBy of ["none", "workspace-status", "pr-status", "repo"]) {
    const result = await read({ ...invalid, groupBy });
    assert.deepEqual(result.view, { groupBy });
  }
});

test("worktree.ps preserves empty ancestors, siblings and cross-project labels without exposing host data", async () => {
  const root = row("root", {
    hostId: "local",
    isMainWorktree: true,
    isPinned: true,
    sortOrder: -1,
    lastActivityAt: 42,
    childWorktreeIds: [row("middle").worktreeId],
    preview: "private",
    agents: [{ orcaSessionId: "private" }],
  });
  const middle = row("middle", { ...parent("root", "middle"), removing: true });
  const leaf = row("leaf", {
    ...parent("middle", "leaf"),
    worktreeId: "b::/private/leaf",
    repoId: "b",
    repo: "C:\\private\\Web",
    displayName: "feature/new",
  });
  const result = await catalog([
    leaf,
    root,
    middle,
    row("sibling"),
    row("old", { isArchived: true }),
  ]);
  const [child, top, branch, sibling] = result.worktrees;
  assert.equal(result.worktrees.length, 4);
  const grid = createGrid(() => ({
    agents: [
      { kind: "chat", orcaSessionId: "session-a", worktreeId: leaf.worktreeId, hostId: "local" },
    ],
  }));
  const [chat] = (await grid.list()).sessions;
  assert.deepEqual(child, {
    workspaceId: chat.workspaceId,
    workspace: "feature/new",
    projectId: chat.projectId,
    project: "Web",
    parentWorkspaceId: branch.workspaceId,
  });
  assert.equal(branch.parentWorkspaceId, top.workspaceId);
  assert.equal(sibling.projectId, top.projectId);
  assert.notEqual(top.projectId, child.projectId);
  assert.match(top.workspaceId, /^[a-f0-9]{24}$/);
  assert.deepEqual(top, {
    workspaceId: top.workspaceId,
    workspace: "root",
    projectId: top.projectId,
    project: "Group",
    main: true,
    pinned: true,
    sortOrder: -1,
    lastActivityAt: 42,
  });
  assert.doesNotMatch(JSON.stringify(result), /private|instance-|agents|worktreeId|preview/);
});

test("folder keys join agent.list even when the chat has no project, and check saved folder instances", async () => {
  const folder = {
    workspaceKind: "folder-workspace",
    worktreeId: "folder:group",
    repoId: "folder-workspace:project",
    displayName: "/private/Folder",
    repo: "Group",
  };
  const edge = { parentWorkspaceKey: "folder:group", parentInstanceId: "group" };
  const {
    worktrees: [top, valid, stale],
  } = await catalog([
    folder,
    row("valid", { workspaceLineage: { ...edge, childInstanceId: "instance-valid" } }),
    row("stale", { workspaceLineage: { ...edge, parentInstanceId: "prior" } }),
  ]);
  const grid = createGrid(() => ({
    agents: [{ kind: "chat", orcaSessionId: "session-a", worktreeId: folder.worktreeId }],
  }));
  assert.equal(top.workspaceId, (await grid.list()).sessions[0].workspaceId);
  assert.equal(top.workspace, "Folder");
  assert.equal(valid.parentWorkspaceId, top.workspaceId);
  assert.equal(stale.parentWorkspaceId, undefined);
});

test("only verified links survive ambiguous ids, stale instances, missing parents and host conflicts", async () => {
  const { worktrees } = await catalog([
    row("top", { childWorktreeIds: [row("unrelated").worktreeId] }),
    row("top", { hostId: "ssh:two" }),
    row("remote", { hostId: "ssh:two", ...parent("top", "remote") }),
    row("legacy", { parentWorktreeId: row("top").worktreeId }),
    row("other", { hostId: "ssh:three", ...parent("top", "other") }),
    row("unrelated", { displayName: "top" }),
    row("stale-child", { ...parent("top", "before") }),
    row("stale-parent", { ...parent("top", "stale-parent"), parentWorktreeInstanceId: "before" }),
    row("half", { ...parent("top", "half"), lineageWorktreeInstanceId: undefined }),
    row("duplicate"),
    row("duplicate", { worktreeInstanceId: "another" }),
    row("ambiguous", { ...parent("duplicate", "ambiguous") }),
    row("archived", { isArchived: true }),
    row("orphan", { ...parent("archived", "orphan") }),
    row("broken", { parentWorktreeId: row("missing").worktreeId }),
    row("self", { ...parent("self", "self") }),
    row("invalid", { hostId: {} }),
    null,
    { worktreeId: "" },
  ]);
  const [local, remote, child, legacy] = worktrees;
  assert.notEqual(local.workspaceId, remote.workspaceId);
  assert.equal(child.parentWorkspaceId, remote.workspaceId);
  assert.equal(legacy.parentWorkspaceId, local.workspaceId);
  assert.deepEqual(
    worktrees.filter((w) => w.parentWorkspaceId).map((w) => w.workspace),
    ["remote", "legacy"],
  );
  assert.ok(!worktrees.some((w) => ["archived", "duplicate", "invalid"].includes(w.workspace)));
});

test("a cycle detaches all its members while keeping their own valid children", async () => {
  const {
    worktrees: [valid, a, b, c],
  } = await catalog([
    row("valid", parent("a", "valid")),
    row("a", parent("b", "a")),
    row("b", parent("c", "b")),
    row("c", parent("a", "c")),
  ]);
  assert.equal(valid.parentWorkspaceId, a.workspaceId);
  assert.ok([a, b, c].every((w) => !w.parentWorkspaceId));
});

test("panel input is closed and malformed responses cannot become inventory", async () => {
  let calls = 0;
  const read = createWorktreeCatalog(async () => {
    calls++;
    return {};
  });
  for (const input of [null, [], "x", { fresh: 1 }, { method: "worktree.show" }, { limit: 3 }])
    await assert.rejects(read(input), { code: "invalid_params" });
  await assert.rejects(read({}, AbortSignal.abort()), { code: "cancelled" });
  assert.equal(calls, 0);
  await assert.rejects(read({}), { code: "action_failed" });
  await assert.rejects(createWorktreeCatalog()(), { code: "unavailable" });
  for (const fields of [
    { truncated: true },
    { totalCount: 2 },
    { hostScope: { omittedHostIds: ["ssh:x"] } },
  ])
    assert.equal((await catalog([], fields)).partial, true);
});

test("one read per Grid survives a cancelled waiter and expires without holding errors", async (t) => {
  let now = 1;
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  let finish;
  const read = createWorktreeCatalog(async (signal) => {
    calls++;
    if (calls === 1) await new Promise((resolve) => (finish = resolve));
    if (calls === 3) throw Object.assign(Error("unavailable"), { code: "unavailable" });
    assert.equal(signal.aborted, false);
    return { worktrees: [row(String(calls))] };
  });
  const controller = new AbortController();
  const first = read({}, controller.signal);
  const second = read({ fresh: true });
  await Promise.resolve();
  controller.abort();
  await assert.rejects(first, { code: "cancelled" });
  finish();
  assert.equal((await second).worktrees[0].workspace, "1");
  assert.equal((await read()).worktrees[0].workspace, "1");
  assert.equal((await read({ fresh: true })).worktrees[0].workspace, "2");
  now += 60_000;
  await assert.rejects(read(), { code: "unavailable" });
  assert.equal((await read()).worktrees[0].workspace, "4");
});

test("a stuck transport times out, aborts host work and permits a new read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let first;
  const read = createWorktreeCatalog((signal) => {
    if (first) return { worktrees: [] };
    first = signal;
    return new Promise(() => {});
  });
  const pending = read();
  t.mock.timers.tick(8_000);
  await assert.rejects(pending, { code: "timeout" });
  assert.equal(first.aborted, true);
  assert.deepEqual(await read(), { worktrees: [] });
});

test("conflicting metadata, stale folders and raw path labels cannot cross into the panel", async () => {
  const { worktrees } = await catalog([
    row("head", { displayName: row("head").worktreeId, repo: "file:///private/Project" }),
    row("hidden", { identity: { executionHostId: "ssh:elsewhere" } }),
    row("stale", { identity: { instanceId: "former" } }),
    row("unrelated", {
      workspaceLineage: { parentWorkspaceKey: "folder:f", childInstanceId: "former" },
    }),
    { worktreeId: "folder:f", displayName: "Folder" },
  ]);
  assert.equal(worktrees.length, 3);
  assert.doesNotMatch(JSON.stringify(worktrees), /private|hidden|instance|stale|parentWorkspaceId/);
});

test("an oversized projection cannot reach the panel", async () => {
  await assert.rejects(catalog(Array(10_001).fill(null)), { code: "too_large" });
  const large = Array.from({ length: 1200 }, (_, i) =>
    row(String(i), { displayName: "한".repeat(220), repo: "글".repeat(220) }),
  );
  await assert.rejects(catalog(large), { code: "too_large" });
});

test("workspaces with many agents expose the same bounded aggregate as one agent", async (t) => {
  t.mock.method(Date, "now", () => 123);
  const first = agent("blocked", 120);
  const large = agent("working", 119, {
    prompt: "private".repeat(1024),
    toolInput: "/private/file",
    subagents: [{ id: "private" }],
    stateHistory: [{ state: "waiting", startedAt: Infinity }],
  });
  const many = await catalog([row("one", { agents: [first, ...Array(100).fill(large)] })]);
  assert.deepEqual(many, await catalog([row("one", { agents: [first] })]));
  assert.equal(many.worktrees[0].attention.cls, 1);
  assert.doesNotMatch(JSON.stringify(many), /private|secret|stateHistory|toolInput/);
});

test("extra sort data yields to the catalog byte limit before dropping any workspaces", async (t) => {
  const now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const read = async (count) => {
    const worktrees = Array.from({ length: count }, (_, i) =>
      row("점검 " + i, {
        sortOrder: count - i,
        manualOrder: i,
        createdAt: now - 1500,
        lastActivityAt: now - 500,
        workspaceStatus: "in-review",
        linkedPR: { state: "OPEN" },
        agents: [agent("working", now - 300)],
      }),
    );
    const result = await createWorktreeCatalog(
      async () => ({ worktrees }),
      async () => ({ worktreeOrder: "smart", projectOrderBy: "manual", projectIds: ["r"] }),
    )();
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 850_000);
    assert.equal(result.worktrees.length, count);
    assert.equal(result.worktrees.at(-1).sidebarRank, count - 1);
    assert.equal(result.worktrees.at(-1).projectRank, 0);
    assert.equal(result.view.sortBy, "smart");
    return result.worktrees.at(-1);
  };
  assert.equal((await read(1000)).labelRank, 999);
  const active = await read(2000);
  assert.equal(active.attention.cls, 3);
  assert.equal(active.statusGroup.label, "검토 중");
  assert.equal(active.prGroup, "in-review");
  await read(3500);
});

test("an attached terminal starts live activity sorting even when no chat needs attention", async () => {
  const read = createWorktreeCatalog(
    async () => ({
      worktrees: [
        row("earlier", { sortOrder: 2, lastActivityAt: 3 }),
        row("later", { sortOrder: 1, lastActivityAt: 6, hasAttachedPty: true }),
      ],
    }),
    async () => ({ worktreeOrder: "smart" }),
  );
  const first = await read();
  assert.equal(first.view.liveActivity, true);
  assert.equal(first.worktrees[1].sidebarRank, 0);
});
