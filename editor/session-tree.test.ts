import { assert, test } from "orca/testing";
import { recent } from "./protocol";
import { sessionTree } from "./session-tree";
import { currentTarget, projectLines, projectTargets, sameTreeRows } from "./lineage";

const base = {
  id: "chat-a",
  title: "문서",
  workspace: "main",
  project: "Orca",
  projectId: "one",
  workspaceId: "A",
  agent: "codex",
  state: "idle",
  updatedAt: 1,
};

test("same names can identify separate projects and worktrees", () => {
  const two = { ...base, id: "chat-b", workspaceId: "B", disambiguator: "bccbaa" };
  const other = { ...base, id: "chat-c", projectId: "two" };
  const projects = sessionTree([base, two, other], null, new Set());
  assert.deepEqual(
    projects.map((p) => p.children.length),
    [2, 1],
  );
  assert.deepEqual(
    projects[0].children.map((w) => w.name),
    ["main", "main · bccbaa"],
  );
  const [renamed] = sessionTree(
    [{ ...base, project: "new", workspace: "develop" }],
    null,
    new Set(),
  );
  assert.equal(renamed.key, projects[0].key);
  assert.equal(renamed.children[0].key, projects[0].children[0].key);
});

test("the active worktree comes first and pins precede newer chats inside it", () => {
  const other = { ...base, id: "other", projectId: "two", updatedAt: 10 };
  const newer = { ...base, id: "newer", updatedAt: 9 };
  const sibling = { ...base, id: "branch", workspaceId: "B", updatedAt: 11 };
  const source = [sibling, other, newer, base];
  const projects = sessionTree(source, newer.id, new Set([other.id, base.id]));
  assert.deepEqual(
    projects[0].children.map((w) => w.children.map((s) => s.id)),
    [["chat-a", "newer"], ["branch"]],
  );
  assert.deepEqual(source, [sibling, other, newer, base]);
});

test("older hosts fall back to names and keep unnamed chats reachable", () => {
  const legacy = { ...base, projectId: undefined, workspaceId: undefined };
  const projects = sessionTree(
    [legacy, { ...legacy, id: "chat-b" }, { ...legacy, id: "chat-c", project: "", workspace: "" }],
    null,
    new Set(),
  );
  assert.equal(projects[0].children[0].children.length, 2);
  assert.equal(projects[1].name, "기타 프로젝트");
  assert.equal(projects[1].children[0].name, "기타 작업 공간");
});

const workspace = (workspaceId: string, parentWorkspaceId?: string, projectId = "app") => ({
  workspaceId,
  workspace: workspaceId,
  parentWorkspaceId,
  projectId,
  project: projectId,
});
const chat = (id: string, workspaceId: string, updatedAt = 1, projectId = "app") => ({
  ...workspace(workspaceId, undefined, projectId),
  id,
  title: id,
  updatedAt,
  agent: "codex",
  state: "idle",
});

test("empty projects with a creation target can be found before the first chat", () => {
  const main = { ...workspace("root"), main: true, creation: "git" as const };
  const child = { ...workspace("test", "root"), creation: "git" as const };
  const folder = { ...workspace("folder", undefined, "docs"), creation: "folder" as const };
  const trees = sessionTree([], null, new Set(), [
    main, child, folder, workspace("old", undefined, "legacy"),
  ]);
  assert.deepEqual(trees.map((p) => p.name), ["app", "docs"]);
  const lines = projectLines(trees[0], ["test"], (s) => s.id, new Set());
  assert.deepEqual(lines.map(({ item }) => item.info?.workspaceId), ["root", "test"]);
  assert.deepEqual(sessionTree([], null, new Set(), [main, { ...main }]), []);
});

test("project actions use the unique main workspace, otherwise offer explicit targets", () => {
  const main = { ...workspace("original"), main: true, creation: "git" as const };
  const branch = { ...workspace("other"), creation: "git" as const };
  const duplicate = { ...workspace("dupe"), main: true, creation: "git" as const };
  const [group] = sessionTree([], null, new Set(), [branch, main]);
  const targets = projectTargets([branch, main, duplicate, duplicate]);
  assert.deepEqual(targets.get(group.key), [main]);
  assert.deepEqual(projectTargets([main, duplicate]).get(group.key), [main, duplicate]);
  assert.deepEqual(projectTargets([branch]).get(group.key), [branch]);
  assert.equal(targets.get("working:"), undefined);
  assert.equal(targets.get("pinned:"), undefined);
  assert.equal(targets.get("status:todo"), undefined);
});

test("creation targets keep distinct project and workspace labels without changing their IDs", () => {
  const first = {
    ...workspace("abc123", undefined, "def456"),
    project: "Store",
    workspace: "main",
    creation: "git" as const,
  };
  const other = { ...first, workspaceId: "ghi789", projectId: "jkl012" };
  const rows = [first, other];
  const targets = projectTargets(rows);
  const projects = sessionTree([], null, new Set(), rows);
  assert.deepEqual(projects.map((p) => p.name), ["Store · def456", "Store · jkl012"]);
  for (const [index, project] of projects.entries()) {
    const [row] = project.children;
    assert.equal(row.name, "main · " + rows[index].workspaceId);
    assert.equal(row.info?.project, project.name);
    assert.equal(row.info?.workspace, row.name);
    assert.equal(row.info?.workspaceId, rows[index].workspaceId);
    assert.deepEqual(targets.get(project.key), [row.info]);
  }
  assert.equal(first.project, "Store");
  assert.equal(first.workspace, "main");
});

test("an open action follows a refreshed target but never a replacement with the same name", () => {
  const initial = { ...workspace("a"), creation: "git" as const, main: true };
  const replacement = { ...initial, workspaceId: "b" };
  const current = { ...initial, lastActivityAt: 20 };
  assert.equal(currentTarget(initial, [replacement, current]), current);
  assert.equal(currentTarget(initial, [replacement]), undefined);
  assert.equal(currentTarget(initial, [{ ...initial, projectId: "elsewhere" }]), undefined);
  assert.equal(currentTarget(initial, [{ ...initial, creation: "folder" }]), undefined);
  assert.equal(currentTarget(initial, undefined), undefined);
});

test("a creation permission change refreshes rows even if chat titles stay the same", () => {
  const source = workspace("root");
  const sessions = [chat("one", "root")];
  const previous = sessionTree(sessions, null, new Set(), [source]);
  const next = sessionTree(sessions, null, new Set(), [{ ...source, creation: "git" }]);
  assert.equal(sameTreeRows(previous, next), false);
});

test("only direct chats follow sidebar order, after Grid pins and independent of recent fill", () => {
  const latest = { ...chat("latest", "B", 50), sidebarOrder: 1 };
  const hot = { ...chat("hot", "A", 40), sidebarOrder: 1 };
  const pin = { ...chat("pin", "A", 30), sidebarOrder: 2 };
  const first = { ...chat("first", "A", 20), sidebarOrder: 0 };
  const earlier = { ...chat("earlier", "B", 10), sidebarOrder: 0 };
  const sessions = [latest, hot, pin, first, earlier];
  for (const catalog of [[], [workspace("A"), workspace("B")]]) {
    const [project] = sessionTree(sessions, null, new Set(), catalog);
    assert.deepEqual(
      project.children.map((tree) => tree.children.map((s) => s.id)),
      [["earlier", "latest"], ["first", "hot", "pin"]],
    );
    const [pinned] = sessionTree(sessions, hot.id, new Set([pin.id]), catalog);
    assert.deepEqual(pinned.children[0].children, [pin, first, hot]);
  }
  assert.deepEqual(recent(sessions, [null, null]), [latest, hot]);
});

test("Orca sidebar ranks order both roots and branches without moving the active chat", () => {
  const rows = [
    { ...workspace("main"), main: true, sidebarRank: 6 },
    { ...workspace("search", "main"), sidebarRank: 0 },
    { ...workspace("mobile", "search"), sidebarRank: 0 },
    { ...workspace("android", "mobile"), sidebarRank: 0 },
    { ...workspace("ios", "mobile"), sidebarRank: 1 },
    { ...workspace("checkout", "main"), sidebarRank: 2 },
    { ...workspace("docs", "main"), sidebarRank: 3 },
    { ...workspace("other"), sidebarRank: 4 },
    { ...workspace("last"), sidebarRank: 5 },
  ];
  const sessions = [chat("latest", "last", 8), chat("active", "docs", 7), chat("old", "ios")];
  const [project] = sessionTree(sessions, "active", new Set(["old"]), rows);
  const [main] = project.children;
  assert.deepEqual(project.children.map((tree) => tree.name), ["main", "other", "last"]);
  assert.deepEqual(main.branches.map((tree) => tree.name), ["search", "checkout", "docs"]);
  assert.deepEqual(
    main.branches[0].branches[0].branches.map((tree) => tree.name),
    ["android", "ios"],
  );
  assert.ok(main.current && main.branches[2].current);
  assert.deepEqual(main.branches[2].children, [sessions[1]]);
});

test("Orca manual order keeps roots and children in place when a newer chat becomes active", () => {
  const inputs = [
    { ...workspace("first"), projectRank: 0, manualRank: 50 },
    { ...workspace("older", "first"), projectRank: 0, manualRank: 20 },
    { ...workspace("newer", "first"), projectRank: 0, manualRank: 10 },
    { ...workspace("second"), projectRank: 0, manualRank: 30 },
    { ...workspace("third", undefined, "third"), projectRank: 1, manualRank: 90 },
  ];
  const sessions = [
    chat("old", "older"),
    chat("new", "newer", 7),
    chat("second", "second", 9),
    chat("focus", "third", 20, "third"),
  ];
  const [app, other] = sessionTree(sessions, "focus", new Set(), inputs);
  assert.deepEqual([app.name, other.name], ["app", "third"]);
  assert.deepEqual(
    app.children.map((w) => w.name),
    ["first", "second"],
  );
  assert.deepEqual(
    app.children[0].branches.map((w) => w.name),
    ["older", "newer"],
  );
  assert.ok(other.current);
});

test("an active grandchild keeps both empty ancestors, its sibling and no unrelated projects", () => {
  const sessions = [chat("active", "leaf"), chat("newer", "other", 4)];
  const [project] = sessionTree(sessions, "active", new Set(), [
    workspace("sibling", "middle"),
    workspace("middle", "root"),
    workspace("unrelated", undefined, "elsewhere"),
    workspace("other"),
    workspace("root"),
    workspace("leaf", "middle"),
    workspace("empty"),
  ]);
  assert.deepEqual(
    project.children.map((w) => w.name),
    ["root", "other", "empty"],
  );
  const root = project.children[0];
  const [middle] = root.branches;
  assert.equal(middle.name, "middle");
  assert.deepEqual([root.children, middle.children], [[], []]);
  assert.deepEqual(
    middle.branches.map((w) => w.name),
    ["leaf", "sibling"],
  );
  assert.deepEqual(middle.branches[0].children, [sessions[0]]);
  assert.ok(project.current && root.current && middle.current && middle.branches[0].current);
  assert.ok(!middle.branches[1].current);
});

test("pins prioritize a family and order its direct chats without copying them to ancestors", () => {
  const sessions = [
    chat("newest", "other", 8),
    chat("recent", "leaf", 7),
    chat("neighbor", "sibling", 6),
    chat("pin", "leaf"),
    chat("parent", "root", 5),
  ];
  const [project] = sessionTree(sessions, null, new Set(["pin"]), [
    workspace("sibling", "root"),
    workspace("leaf", "root"),
    workspace("root"),
  ]);
  const [root, other] = project.children;
  assert.deepEqual([root.name, other.name], ["root", "other"]);
  assert.deepEqual(
    root.children.map((s) => s.id),
    ["parent"],
  );
  assert.deepEqual(
    root.branches.map((w) => w.name),
    ["leaf", "sibling"],
  );
  assert.deepEqual(
    root.branches[0].children.map((s) => s.id),
    ["pin", "recent"],
  );
});

test("folded branches count direct children but searches still find nested and pinned chats", () => {
  const [project] = sessionTree(
    [chat("pinned", "leaf"), chat("active", "sibling")],
    "active",
    new Set(["pinned"]),
    [
      workspace("root"),
      workspace("empty", "root"),
      workspace("leaf", "empty"),
      workspace("sibling", "root"),
      workspace("quiet", "root"),
    ],
  );
  const [root] = project.children;
  const folded = new Set(["branches:" + root.key]);
  const visible = (words: string[]) =>
    projectLines(project, words, (s) => s.id, folded).map((line) => [line.name, line.count]);
  assert.deepEqual(visible([]), [["root", 3]]);
  assert.deepEqual(visible(["root"]), [["root", 3]]);
  assert.deepEqual(visible(["pinned"]), [["root", 1]]);
  assert.deepEqual(visible(["missing"]), []);
  folded.clear();
  assert.deepEqual(visible(["root", "pinned"]), [
    ["root", 1],
    ["empty", 1],
    ["leaf", 0],
  ]);
});

test("a valid cross-project parent owns the display path while the child keeps its identity", () => {
  const row = chat("active", "leaf", 4, "child");
  const [flat] = sessionTree([row], null, new Set());
  const child = workspace("leaf", "folder", "child");
  const result = sessionTree([row], row.id, new Set(), [
    child,
    workspace("folder", undefined, "parent"),
    workspace("sibling", "folder", "third"),
    workspace("other", undefined, "child"),
    workspace("unrelated", undefined, "unused"),
  ]);
  assert.deepEqual(
    result.map((p) => p.name),
    ["parent", "child"],
  );
  const root = result[0].children[0];
  assert.equal(root.name, "folder");
  assert.deepEqual(
    root.branches.map((w) => w.name),
    ["leaf", "sibling"],
  );
  assert.equal(root.branches[0].key, flat.children[0].key);
  assert.equal(root.branches[0].info?.project, "child");
  assert.deepEqual(
    result[1].children.map((w) => w.name),
    ["other"],
  );
});

test("a rebound session occurs once and unknown IDs stay independent from matching labels", () => {
  const latest = chat("same", "new", 10);
  const legacy = { ...chat("fallback", "other"), workspaceId: undefined, workspace: "new" };
  const result = sessionTree([chat("same", "old"), latest, legacy], latest.id, new Set(), [
    workspace("old"),
    workspace("new", "old"),
    { ...workspace("other"), workspace: "new" },
  ]);
  const [old, independent, empty] = result[0].children;
  assert.deepEqual(old.children, []);
  assert.deepEqual(old.branches[0].children, [latest]);
  assert.deepEqual(independent.children, [legacy]);
  assert.equal(independent.info, undefined);
  assert.notEqual(independent.key, old.branches[0].key);
  assert.deepEqual(empty.children, []);
});

test("reject all edges in a cycle while keeping valid children of affected rows", () => {
  const [project] = sessionTree(
    [chat("active", "tip"), chat("recent", "b", 3)],
    "active",
    new Set(),
    [
      workspace("tip", "a"),
      workspace("a", "b"),
      workspace("b", "a"),
      workspace("self", "self"),
      workspace("orphan", "missing"),
    ],
  );
  const [a, b, self, orphan] = project.children;
  assert.deepEqual(
    project.children.map((w) => w.name),
    ["a", "b", "self", "orphan"],
  );
  assert.deepEqual(
    a.branches[0].children.map((s) => s.id),
    ["active"],
  );
  assert.ok(a.current && !b.current);
  assert.deepEqual([b.branches, self.branches, orphan.branches], [[], [], []]);
});

test("ambiguous metadata cannot attach either side of a relation", () => {
  const [project] = sessionTree([chat("direct", "dup"), chat("other", "child")], null, new Set(), [
    workspace("root"),
    workspace("dup", "root"),
    workspace("dup"),
    workspace("child", "dup"),
  ]);
  assert.deepEqual(
    project.children.map((w) => w.name),
    ["dup", "child", "root"],
  );
  assert.deepEqual(
    project.children.map((w) => w.branches),
    [[], [], []],
  );
});

test("a ten-thousand-level catalogue uses no recursive calls and preserves every parent", () => {
  const data = Array.from({ length: 10000 }, (_, i) =>
    workspace(String(i), i ? String(i - 1) : undefined),
  );
  const [project] = sessionTree([chat("deep", "9999")], null, new Set(), data);
  let [node] = project.children;
  for (const info of data) {
    assert.equal(node.name, info.workspace);
    if (info.workspaceId !== "9999") [node] = node.branches;
  }
  assert.equal(node.children[0].id, "deep");
});

test("an empty sibling in a second project family still has its own ancestor", () => {
  const projects = sessionTree([chat("active", "first")], null, new Set(), [
    workspace("first"),
    workspace("foreign", undefined, "elsewhere"),
    workspace("empty", "foreign"),
  ]);
  assert.deepEqual(
    projects.map((p) => p.name),
    ["app", "elsewhere"],
  );
  assert.equal(projects[1].children[0].branches[0].name, "empty");
});

test("empty branches follow Orca's descending rank and preserve the catalogue", () => {
  const rows = Object.freeze([
    workspace("root"),
    { ...workspace("old", "root"), sortOrder: 1 },
    { ...workspace("new", "root"), sortOrder: 2 },
    { ...workspace("pin", "root"), pinned: true },
  ]);
  const [project] = sessionTree([chat("one", "root")], null, new Set(), rows);
  assert.deepEqual(
    project.children[0].branches.map((w) => w.name),
    ["pin", "new", "old"],
  );
});
