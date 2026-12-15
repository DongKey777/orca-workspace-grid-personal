import { assert, test } from "orca/testing";
import { sessionTree } from "./session-tree";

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
