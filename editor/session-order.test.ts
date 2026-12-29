import { assert, test } from "orca/testing";
import type { Session, SessionOrder, SidebarView, WorkspaceInfo } from "./protocol";
import { observeOrder } from "./session-order";
import { orderedTree, sessionTree } from "./session-tree";

const now = 10_000_000;
const follow: SessionOrder = {
  sortBy: "orca",
  groupBy: "orca",
  projectOrderBy: "orca",
  workingFirst: false,
};
const workspace = (workspaceId: string, project = "app") => ({
  workspaceId,
  workspace: workspaceId,
  project,
  projectId: project,
});
const chat = (id: string, state = "idle", updatedAt = now, project = "app") => ({
  ...workspace(id, project),
  id,
  title: id,
  updatedAt,
  state,
  agent: "codex",
});
function tree(
  sessions: readonly Session[],
  settings: Partial<SessionOrder>,
  catalog: readonly WorkspaceInfo[] = [],
  view: SidebarView = {},
) {
  return orderedTree(sessions, null, new Set(), catalog, { ...follow, ...settings }, view, now);
}
function roots(...args: Parameters<typeof tree>) {
  return tree(...args).flatMap((p) => p.children.map((w) => w.name));
}

test("empty local workspaces remain reachable in every grouping without duplicate running rows", () => {
  const catalogue = [
    { ...workspace("docs", "guide"), creation: "folder" as const },
    { ...workspace("main", "app"), creation: "git" as const },
    workspace("unrelated", "remote"),
  ];
  for (const groupBy of ["none", "repo", "workspace-status", "pr-status"] as const) {
    const settings = { sortBy: "name" as const, groupBy, workingFirst: true };
    for (const chats of [[], [chat("main", "working")]]) {
      const projects = tree(chats, settings, catalogue);
      assert.deepEqual(
        projects.flatMap((p) => p.children.map((w) => w.info?.workspaceId)).sort(),
        ["docs", "main"],
      );
    }
  }
});

test("follow preserves legacy ranks, pins and selection until the host provides a view", () => {
  const chats = [chat("w2"), chat("w10")];
  const catalog = [
    { ...workspace("w2"), sidebarRank: 1 },
    { ...workspace("w10"), sidebarRank: 0 },
  ];
  const pins = new Set(["w2"]);
  assert.deepEqual(
    orderedTree(chats, "w2", pins, catalog, follow, {}),
    sessionTree(chats, "w2", pins, catalog),
  );
  assert.deepEqual(roots(chats, {}, catalog, { sortBy: "name" }), ["w2", "w10"]);
  assert.deepEqual(roots(chats, { sortBy: "name" }, catalog, { sortBy: "manual" }), ["w2", "w10"]);
  assert.deepEqual(roots([], { sortBy: "smart" }, catalog), []);
});

test("chat overrides sort actual titles, activity and state while follow and manual retain tab order", () => {
  const chats = Object.freeze(
    [
      { ...chat("c", "idle", now), title: "tab 3", sidebarOrder: 2 },
      { ...chat("b", "working", 4), title: "tab 10", sidebarOrder: 0 },
      { ...chat("a", "waiting", 1), title: "tab 2", sidebarOrder: 1 },
      { ...chat("p"), title: "zzz", sidebarOrder: 3 },
    ].map((s) => Object.freeze({ ...s, ...workspace("only") })),
  );
  function ids(sortBy: SessionOrder["sortBy"]) {
    const [p] = orderedTree(
      chats,
      null,
      new Set(["p"]),
      [],
      { ...follow, sortBy },
      { sortBy: "smart" },
      now,
    );
    return p.children[0].children.map((s) => s.id).join("");
  }
  assert.equal(ids("orca"), "pbac");
  assert.equal(ids("manual"), "pbac");
  assert.equal(ids("name"), "pacb");
  assert.equal(ids("repo"), "pacb");
  assert.equal(ids("recent"), "pcba");
  assert.equal(ids("smart"), "pabc");
  assert.deepEqual(
    chats.map((s) => s.id),
    ["c", "b", "a", "p"],
  );
});

test("Smart follows live attention, expires done after 30 minutes and honors newer list changes", () => {
  const mode = { sortBy: "smart" } as const;
  const waiting = chat("wait", "waiting", 2);
  const done = chat("done", "done", now - 1_800_000);
  const old = chat("old", "done", done.updatedAt - 1);
  const working = chat("work", "working", 1);
  const idle = chat("idle");
  const list = [idle, working, old, done, waiting, chat("block", "blocked", 3)];
  assert.deepEqual(roots(list, mode), ["block", "wait", "done", "work", "idle", "old"]);
  const catalog = [
    { ...workspace("wait"), attention: { cls: 5, attentionTimestamp: 0, updatedAt: now - 2 } },
    { ...workspace("idle"), attention: { cls: 4, attentionTimestamp: 40, updatedAt: now } },
    {
      ...workspace("old"),
      attention: { cls: 2, attentionTimestamp: old.updatedAt, updatedAt: now },
    },
    { ...workspace("work"), attention: { cls: 1, attentionTimestamp: 6, updatedAt: now - 1 } },
  ];
  assert.deepEqual(roots(list, {}, catalog, mode), [
    "work",
    "block",
    "done",
    "idle",
    "old",
    "wait",
  ]);
  const changed = [
    ...list,
    { ...working, state: "idle", updatedAt: now },
    { ...waiting, updatedAt: now },
  ];
  assert.deepEqual(roots(changed, {}, catalog, mode), [
    "wait",
    "block",
    "done",
    "idle",
    "work",
    "old",
  ]);
});

test("Smart uses saved order when cold and ranks the whole workspace by its most demanding chat", () => {
  const catalog = [
    { ...workspace("a"), sortOrder: 8 },
    { ...workspace("b"), sortOrder: 9 },
  ];
  const list = [chat("a"), chat("b", "idle", 1)];
  const mode = { sortBy: "smart" } as const;
  assert.deepEqual(roots(list, mode, catalog), ["b", "a"]);
  const ask = { ...chat("ask", "blocked", 2), ...workspace("a") };
  assert.deepEqual(roots([...list, ask, chat("c", "working")], mode, catalog), ["a", "c", "b"]);
});

test("Recent applies creation grace to workspaces only, with independent project ordering", () => {
  const list = [chat("A"), chat("B"), chat("C", "idle", 2, "other")];
  const catalog = [
    { ...workspace("A"), lastActivityAt: now - 6, createdAt: now - 299_999, projectRank: 0 },
    { ...workspace("B"), lastActivityAt: now - 4, projectRank: 0 },
    { ...workspace("C", "other"), lastActivityAt: now - 1, projectRank: 1 },
  ];
  const view = { sortBy: "recent", projectOrderBy: "recent" } as const;
  assert.deepEqual(roots(list, {}, catalog, view), ["C", "A", "B"]);
  assert.deepEqual(roots(list, { projectOrderBy: "manual" }, catalog, view), ["A", "B", "C"]);
  const [project] = orderedTree(
    list,
    null,
    new Set(),
    catalog,
    follow,
    { sortBy: "recent" },
    now + 1,
  );
  assert.deepEqual(
    project.children.map((w) => w.name),
    ["B", "A"],
  );
});

test("main is first only for a non-manual repo group, ancestors inherit rank only outside Manual", () => {
  const catalog = [
    { ...workspace("z"), main: true, manualOrder: -2 },
    { ...workspace("p"), manualOrder: -1 },
    { ...workspace("a"), parentWorkspaceId: "p", manualOrder: 20 },
    { ...workspace("b"), sortOrder: 2 },
    { ...workspace("c"), manualRank: 3 },
  ];
  const list = [chat("a")];
  assert.deepEqual(roots(list, { sortBy: "name" }, catalog), ["z", "p", "b", "c"]);
  assert.deepEqual(roots(list, { sortBy: "manual" }, catalog), ["c", "b", "p", "z"]);
  const [all] = tree(list, { sortBy: "name", groupBy: "none" }, catalog);
  assert.equal(all.ungrouped, true);
  assert.deepEqual(
    all.children.map((w) => w.name),
    ["p · app", "b · app", "c · app", "z · app"],
  );
  assert.equal(all.children[0].branches[0].name, "a");
});

test("host label ranks resolve identical names, Repo also compares projects when ungrouped", () => {
  const catalog = [
    { ...workspace("a"), workspace: "same", labelRank: 1 },
    { ...workspace("b", "z"), workspace: "same", labelRank: 0 },
  ];
  const chats = [chat("a"), chat("b", "idle", 1, "z")];
  assert.deepEqual(roots(chats, { sortBy: "name", groupBy: "none" }, catalog), [
    "same · z",
    "same · app",
  ]);
  assert.deepEqual(roots(chats, { sortBy: "repo", groupBy: "none" }, catalog), [
    "same · app",
    "same · z",
  ]);
  const unnamed = { ...chat("missing"), workspace: "", project: "" };
  assert.deepEqual(roots([unnamed], { sortBy: "name" }), ["기타 작업 공간"]);
});

test("status groups use host order and labels, PR groups use native lanes without empty groups", () => {
  const catalog: WorkspaceInfo[] = [
    { ...workspace("a"), statusGroup: { id: "later", label: "보류", rank: 4 }, prGroup: "closed" },
    { ...workspace("b"), statusGroup: { id: "todo", label: "할 일", rank: 0 }, prGroup: "done" },
    { ...workspace("c"), prGroup: "in-review" },
    workspace("d"),
  ];
  const status = tree([chat("a")], {}, catalog, { groupBy: "workspace-status" });
  assert.deepEqual(
    status.map((p) => p.name),
    ["할 일", "진행 중", "보류"],
  );
  assert.deepEqual(
    status.map((p) => p.key),
    ["status:todo", "status:in-progress", "status:later"],
  );
  const pr = tree([chat("a")], { groupBy: "pr-status" }, catalog, { groupBy: "none" });
  assert.deepEqual(
    pr.map((p) => p.name),
    ["완료", "리뷰 중", "진행 중", "닫힘"],
  );
  assert.deepEqual(
    pr.map((p) => p.children[0].name),
    ["b · app", "c · app", "d · app", "a · app"],
  );
});

test("pinned descendants and their children occur once, separate from the main ancestor", () => {
  const catalog = [
    { ...workspace("a"), main: true },
    { ...workspace("b"), pinned: true, parentWorkspaceId: "a" },
    { ...workspace("c"), pinned: true, parentWorkspaceId: "b" },
  ];
  const list = [chat("a"), chat("b"), chat("c")];
  const mode = { ...follow, sortBy: "name" } as const;
  const groups = orderedTree(list, "c", new Set(), catalog, mode, {});
  assert.deepEqual(
    groups.map((p) => [p.name, p.current]),
    [
      ["고정됨", true],
      ["app", false],
    ],
  );
  assert.equal(groups[0].children[0].branches[0].name, "c");
  assert.equal(groups[1].children[0].branches.length, 0);
  assert.deepEqual(roots(list, mode, catalog, { pinnedInGroups: true }), ["a"]);
});

test("running chats lift out of mixed and nested workspaces exactly once with the active path", () => {
  const mode = { ...follow, sortBy: "name", workingFirst: true } as const;
  const catalog = [
    workspace("folder"),
    { ...workspace("run", "site"), parentWorkspaceId: "folder" },
    { ...workspace("mixed", "site"), parentWorkspaceId: "folder" },
  ];
  const mixed = { ...chat("other", "working", now, "site"), ...workspace("mixed", "site") };
  const active = chat("run", "working", now, "site");
  const list = [active, chat("mixed", "waiting", now, "site"), mixed, { ...mixed, updatedAt: 1 }];
  const [running, app] = orderedTree(list, active.id, new Set(), catalog, mode, {});
  assert.equal(running.name, "작업 중");
  assert.equal(running.current, true);
  assert.deepEqual(
    running.children.map((w) => w.name),
    ["mixed · site", "run · site"],
  );
  assert.deepEqual(
    running.children.map((w) => w.children.map((s) => s.id)),
    [["other"], ["run"]],
  );
  assert.equal(app.current, false);
  assert.equal(app.children[0].name, "folder");
  const branches = app.children[0].branches;
  assert.deepEqual(
    branches.map((w) => w.children.map((s) => s.id)),
    [["mixed"]],
  );
  assert.notEqual(branches[0].key, running.children[0].key);
  assert.deepEqual(roots([active], mode, catalog), ["run · site"]);
  assert.deepEqual(roots([{ ...active, state: "done" }], mode, catalog), ["folder"]);
  assert.deepEqual(roots(list, mode), ["mixed · site", "run · site", "mixed"]);
});

test("empty siblings keep cross-project folders, but a promoted-only branch leaves no shell", () => {
  const catalog = [
    workspace("first"),
    workspace("foreign", "elsewhere"),
    { ...workspace("empty"), parentWorkspaceId: "foreign" },
  ];
  const mode = { sortBy: "name", workingFirst: true } as const;
  const [local, foreign] = tree([chat("first")], mode, catalog);
  assert.equal(local.name, "app");
  assert.equal(foreign.name, "elsewhere");
  assert.equal(foreign.children[0].branches[0].name, "empty");
  assert.deepEqual(roots([chat("first", "working")], mode, catalog), ["first · app"]);
});

test("project suffixes don't change workspace name ordering, even with a partial catalog", () => {
  const catalog = [
    { ...workspace("a"), workspace: "same", labelRank: 10 },
    { ...workspace("b"), workspace: "same", labelRank: 2 },
  ];
  const list = [chat("a"), chat("b"), chat("same 2"), chat("same")];
  const [group] = tree(list, { sortBy: "name", groupBy: "none" }, catalog);
  const cards = group.children;
  assert.equal(cards[3].name, "same 2 · app");
  assert.deepEqual(
    cards.flatMap((w) => w.info?.workspaceId ?? []),
    ["b", "a"],
  );
});

test("a deep active branch stays intact when regrouped and lifted without recursion", () => {
  const catalog = Array.from({ length: 10_000 }, (_, i) => ({
    ...workspace(String(i)),
    parentWorkspaceId: i ? String(i - 1) : undefined,
  }));
  const running = chat("9999", "working");
  const idle = { ...running, id: "idle", state: "idle" };
  const mode = { ...follow, sortBy: "smart", workingFirst: true } as const;
  const [active, normal] = orderedTree([idle, running], idle.id, new Set(), catalog, mode, {}, now);
  assert.equal(active.children[0].children[0].id, running.id);
  let [node] = normal.children;
  for (let depth = 1; depth < catalog.length; depth++) {
    assert.equal(node.current, true);
    [node] = node.branches;
  }
  assert.equal(node.children[0].id, idle.id);
});

test("Smart remembers activity after the last live pane disappears", () => {
  const observer = observeOrder();
  const mode: SessionOrder = { ...follow, sortBy: "smart" };
  const view = {};
  const catalog = [
    { ...workspace("a"), sortOrder: 1, lastActivityAt: 9 },
    { ...workspace("b"), sortOrder: 2, lastActivityAt: 3 },
  ];
  const list = [chat("a"), chat("b")];
  const order = (sidebar: SidebarView) =>
    roots(list, mode, catalog, observer(mode, sidebar, list, catalog, now).view);
  assert.deepEqual(order(view), ["b", "a"]);
  assert.deepEqual(order({ liveActivity: true }), ["a", "b"]);
  assert.deepEqual(order(view), ["a", "b"]);
  const other = observeOrder();
  other(mode, view, [chat("b", "waiting")], catalog, now);
  assert.deepEqual(roots(list, mode, catalog, other(mode, view, list, catalog, now).view), [
    "a",
    "b",
  ]);
});

test("the two lists invalidate only when native grace or completion priority elapses", () => {
  const observer = observeOrder();
  const mode: SessionOrder = { ...follow, sortBy: "smart" };
  const view = {};
  const list = [chat("a", "done", now - 1_800_000 + 400)];
  const catalog = [
    { ...workspace("a"), createdAt: now - 300_000 + 100 },
    {
      ...workspace("b"),
      attention: { cls: 2, attentionTimestamp: now - 1_800_000 + 200, updatedAt: now },
    },
  ];
  const snapshot = (time: number) => observer(mode, view, list, catalog, now + time);
  const before = snapshot(0);
  assert.equal(before, snapshot(99));
  const first = snapshot(100);
  assert.notEqual(before, first);
  assert.equal(first, snapshot(200));
  const second = snapshot(201);
  assert.notEqual(first, second);
  assert.equal(second, snapshot(400));
  const third = snapshot(401);
  assert.notEqual(second, third);
  assert.equal(third, snapshot(999_999));
});
