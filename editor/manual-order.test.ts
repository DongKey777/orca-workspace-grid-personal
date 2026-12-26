import { assert, test } from "orca/testing";
import { canOrder, manualId, moveInList } from "./manual-order";
import type { Session, SessionOrder, WorkspaceInfo } from "./protocol";
import { followOrca, readSessionOrder } from "./session-preference";
import { orderedTree } from "./session-tree";

const hash = (id: number) => id.toString(16).padStart(24, "0");
const projectA = hash(90),
  projectB = hash(91);
function workspace(n: number, projectId = projectA): WorkspaceInfo {
  return {
    projectId,
    project: "server",
    projectRank: projectId === projectA ? 0 : 1,
    workspaceId: hash(n),
    workspace: "branch " + n,
    manualOrder: 20 - n,
  };
}
function chat(id: number, tree: WorkspaceInfo = workspace(1)): Session {
  return {
    id: "session-" + id,
    title: "chat " + id,
    agent: "codex",
    state: "idle",
    updatedAt: 50,
    sidebarOrder: id,
    project: tree.project,
    projectId: tree.projectId,
    workspace: tree.workspace,
    workspaceId: tree.workspaceId,
  };
}

test("only opaque worktree and project IDs and selectable chats are movable", () => {
  const [project] = orderedTree([chat(1)], null, new Set(), [], followOrca, {});
  assert.equal(manualId("projects", project), projectA);
  assert.equal(manualId("workspaces", project.children[0]), hash(1));
  assert.equal(manualId("chats", chat(1)), "session-1");
  assert.equal(manualId("projects", chat(1)), undefined);
  for (const key of ["all:", "pr:done", "working:", "pinned:", '["server"]', '["/tmp/example-project"]'])
    assert.equal(manualId("projects", { ...project, key }), undefined);
  for (const id of ["short", "term_123456", "/tmp/private", "x".repeat(129)])
    assert.equal(manualId("chats", { ...chat(1), id }), undefined);
  const tree = { ...project.children[0], info: { ...workspace(1), workspaceId: "/private/path" } };
  assert.equal(manualId("workspaces", tree), undefined);
});

test("bad targets, duplicate rows and drops beside the same row leave the preference alone", () => {
  const [a, b] = [hash(1), hash(2)];
  const move = (ids: string[], slot: number) => moveInList(followOrca, "workspaces", ids, a, slot);
  for (const slot of [0, 1, -1, 3, NaN, Infinity, 1.5])
    assert.equal(move([a, b], slot), followOrca);
  for (const list of [[], [a, a], [b, hash(3)], [a, "/var/example-project"], [a, "server"]])
    assert.equal(move(list, 2), followOrca);
  assert.equal(
    moveInList(followOrca, "chats", ["session-1", "term_2345"], "session-1", 2),
    followOrca,
  );
});

test("filtered moves change only known slots, survive a new sibling and preserve other groups", () => {
  const sessions = [1, 2, 3, 4].map((n) => Object.freeze(chat(n)));
  const other = workspace(2);
  sessions.push(chat(5, other), chat(6, other));
  const list = Object.freeze(sessions);
  const display = (order: SessionOrder, chats: readonly Session[] = list) =>
    orderedTree(chats, null, new Set(), [workspace(1), other], order, {})[0].children.map((w) =>
      w.children.map((s) => s.title.slice(-1)).join(""),
    );
  const move = (order: SessionOrder, ids: number[], id: number, slot: number) =>
    moveInList(
      order,
      "chats",
      ids.map((i) => chat(i).id),
      chat(id).id,
      slot,
    );
  const first = move(followOrca, [1, 3], 3, 0);
  assert.equal(first.sortBy, "manual");
  assert.deepEqual(display(first), ["3214", "56"]);
  const second = move(first, [5, 6], 5, 2);
  const third = move(second, [3, 2, 1, 4], 4, 0);
  const filtered = move(third, [4, 1], 4, 2);
  assert.deepEqual(display(filtered), ["1324", "65"]);
  assert.deepEqual(display(filtered, [...list, { ...chat(7), sidebarOrder: 2.5 }]), [
    "13724",
    "65",
  ]);
  assert.deepEqual(display(readSessionOrder(JSON.stringify(filtered))), ["1324", "65"]);
  assert.deepEqual(display(first), ["3214", "56"]);
  assert.deepEqual(display({ ...filtered, sortBy: "name" }), ["1234", "56"]);
  assert.deepEqual(display(followOrca), ["1234", "56"]);
});

test("projects, branches, pinned rows and running chats keep independent sibling orders", () => {
  const catalog = [
    workspace(1),
    workspace(2),
    workspace(3),
    { ...workspace(4), parentWorkspaceId: hash(1) },
    { ...workspace(5), parentWorkspaceId: hash(1) },
    workspace(6, projectB),
    { ...workspace(7), pinned: true },
  ];
  const sessions = catalog.map((w, i) => chat(i + 1, w));
  sessions.push(chat(8), chat(9), { ...chat(10), state: "working" });
  const pins = new Set([chat(1).id]);
  const display = (order: SessionOrder) =>
    orderedTree(sessions, chat(5).id, pins, catalog, order, {
      sortBy: "manual",
      projectOrderBy: "manual",
    });
  const headers = moveInList(
    { ...followOrca, workingFirst: true },
    "projects",
    [projectA, projectB],
    projectB,
    0,
  );
  assert.equal(headers.projectOrderBy, "manual");
  assert.equal(headers.sortBy, "orca");
  assert.deepEqual(
    display(headers).map((p) => p.key),
    ["working:", "pinned:", JSON.stringify([projectB]), JSON.stringify([projectA])],
  );
  const roots = moveInList(headers, "workspaces", [1, 2, 3].map(hash), hash(3), 0);
  const nested = moveInList(roots, "workspaces", [4, 5].map(hash), hash(4), 2);
  const order = moveInList(nested, "chats", [chat(8).id, chat(9).id], chat(9).id, 0);
  const sections = display(order);
  const project = sections[3];
  assert.deepEqual(
    project.children.map((w) => w.info?.workspaceId),
    [3, 1, 2].map(hash),
  );
  const parent = project.children[1];
  assert.ok(parent.current);
  assert.deepEqual(
    parent.branches.map((w) => w.info?.workspaceId),
    [5, 4].map(hash),
  );
  assert.deepEqual(
    parent.children.map((s) => s.id),
    [chat(1).id, chat(9).id, chat(8).id],
  );
  assert.deepEqual(
    sections[0].children[0].children.map((s) => s.id),
    [chat(10).id],
  );
  assert.deepEqual(
    display({ ...order, sortBy: "orca" })[3].children.map((w) => w.info?.workspaceId),
    [1, 2, 3].map(hash),
  );
  assert.equal(display({ ...order, projectOrderBy: "orca" })[2].key, JSON.stringify([projectA]));
  assert.equal(display({ ...order, groupBy: "none" })[2].key, "all:");
});

test("a new pin stays first and removing it restores the previous manual order", () => {
  const sessions = [1, 2, 3, 4].map((n) => chat(n));
  const keys = sessions.map((s) => s.id);
  const order = moveInList(followOrca, "chats", keys, keys[0], 4);
  const names = (...pinned: number[]) =>
    orderedTree(
      sessions,
      null,
      new Set(pinned.map((k) => chat(k).id)),
      [],
      order,
      {},
    )[0].children[0].children.map((s) => s.id);
  assert.deepEqual(
    names(1, 3),
    [3, 1, 2, 4].map((i) => chat(i).id),
  );
  assert.deepEqual(
    names(),
    [2, 3, 4, 1].map((i) => chat(i).id),
  );
});

test("a large catalog keeps the latest moved siblings within Orca's encoded value limit", () => {
  const ids = (n: number, begin: number, len: number) =>
    Array.from({ length: n }, (_, i) => (begin + i).toString(16).padStart(len, "0"));
  let order = followOrca;
  for (const [kind, count, length] of [
    ["workspaces", 3954, 24],
    ["projects", 1129, 24],
    ["chats", 831, 128],
  ] as const) {
    const old = ids(count, 0, length);
    assert.ok(canOrder(kind, old));
    assert.ok(!canOrder(kind, [...old, "f".repeat(length)]));
    order = moveInList(order, kind, old, old[0], count);
    assert.deepEqual(order.manual?.[kind]?.at(-1), old[0]);
    const more = ids(110, 9999, length);
    order = moveInList(order, kind, more, more[109], 0);
    assert.deepEqual(order.manual?.[kind]?.slice(-110), [more[109], ...more.slice(0, 109)]);
  }
  const encoded = JSON.stringify(order);
  assert.ok(new TextEncoder().encode(JSON.stringify(encoded)).length < 256 * 1024);
  assert.deepEqual(readSessionOrder(encoded), order);
});

test("changing search filters preserves the slots of hidden rows in the full sibling list", () => {
  const sessions = [1, 2, 3, 4, 5].map((n) => chat(n));
  const display = (order: SessionOrder) =>
    orderedTree(sessions, null, new Set(), [], order, {})[0].children[0].children.map((s) => s.id);
  const ids = (values: string) => Array.from(values, (k) => chat(+k).id);
  const first = moveInList(followOrca, "chats", ids("13"), chat(3).id, 0, ids("12345"));
  assert.deepEqual(display(first), ids("32145"));
  const second = moveInList(first, "chats", ids("32"), chat(2).id, 0, display(first));
  assert.deepEqual(display(second), ids("23145"));
  assert.equal(moveInList(first, "chats", ids("32"), chat(2).id, 0, ids("12345")), first);
  assert.equal(moveInList(first, "chats", ids("34"), chat(4).id, 0, ids("321")), first);
});

test("every pair of filters keeps nonmatching sessions in their original slots", () => {
  const sessions = [1, 2, 3, 4, 5].map((n) => chat(n));
  const display = (order: SessionOrder) =>
    orderedTree(sessions, null, new Set(), [], order, {})[0].children[0].children.map((s) => s.id);
  function moves(order: SessionOrder) {
    const full = display(order);
    const orders: SessionOrder[] = [];
    for (let mask = 1; mask < 1 << full.length; mask++) {
      const visible = full.filter((_, i) => mask & (1 << i));
      if (visible.length < 2) continue;
      const next = moveInList(order, "chats", visible, visible.at(-1)!, 0, full);
      const expected = [visible.at(-1), ...visible.slice(0, -1)];
      assert.deepEqual(
        display(next),
        full.map((id) => (visible.includes(id) ? expected.shift() : id)),
      );
      orders.push(next);
    }
    return orders;
  }
  const cases = moves(followOrca).flatMap(moves);
  assert.equal(cases.length, 676);
});
