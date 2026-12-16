import { assert, test } from "orca/testing";
import { createHash } from "node:crypto";
import { chatScope } from "./native-chat.mjs";
import { createCatalog, skillFileId } from "./catalog.mjs";

const target = {
  runtimeId: "runtime-a",
  worktreeId: "repo::/private/worktree",
  sessionId: "session_a",
  agent: "codex",
  generation: 4,
};
const epoch = "epoch-a";
const panel = "panel-a";
const file = "/private/home/work/SKILL.md";
const picked = "agent-session.picked-agent-commands.v1";
const fork = "agentSession.create.fork.v1";

function fixture(agent = target.agent) {
  const host = {
    target: { ...target, agent },
    page: { sessionId: target.sessionId, epoch, fence: 2, items: [] },
    options: { current: {} },
    capabilities: [picked, fork, "agent-session.mcp.v1"],
    agents: [{ agent, capabilities: {} }],
    report: {},
    scan: { compact: true, roots: [], skills: [] },
    calls: [],
    selections: [],
  };
  const input = { id: "visible_chat", agent, scope: chatScope(target, epoch) };
  const catalog = createCatalog(
    async (runtimeId, method, params) => {
      assert.equal(runtimeId, target.runtimeId);
      host.calls.push({ method, params });
      switch (method) {
        case "agentSession.history":
          assert.deepEqual(params, { sessionId: target.sessionId, direction: "tail", limit: 1 });
          return { ok: true, page: { ...host.page } };
        case "status.get":
          return { runtimeId, capabilities: host.capabilities };
        case "agentSession.agents":
          return { agents: host.agents };
        case "agentSession.options":
          return host.options;
        case "agentSession.commands":
          host.onReport?.();
          return host.report;
        case "skills.discover":
          return host.scan;
        default:
          assert.fail(method);
      }
    },
    async () => host.target,
    async (current, fromAgent, selection) => {
      host.selections.push({ current, fromAgent, selection });
      if (selection.agent === "disabled") throw Object.assign(Error(), { code: "not_permitted" });
    },
  );
  host.read = (part, extra, caller = panel, signal) =>
    catalog({ ...input, part, ...extra }, signal, caller);
  host.params = (method) => host.calls.filter((c) => c.method === method).map((c) => c.params);
  return host;
}

test("a session menu uses the active host controls and the provider's actual report", async () => {
  const f = fixture();
  f.options = {
    current: { interactionMode: "plan" },
    conversationCommands: ["clear", "compact"],
    compactInstructions: true,
    accountUsage: true,
    forkSupport: "supported",
    threadGoal: { current: { objective: "private" } },
  };
  f.agents[0].capabilities = { fork: "tip", mcpServers: true };
  f.report = {
    commandsPending: true,
    commands: [
      { name: "side", kind: "command" },
      { name: "work", kind: "command", argumentHint: "<arg>", builtin: true },
      { name: "work", kind: "skill", path: file, body: "private" },
      { name: "work", kind: "skill", path: "/private/other/SKILL.md", description: "second" },
      { name: "remote", kind: "skill", unavailableReason: "Connecting", mcp: true },
    ],
  };
  const menu = await f.read("session");
  assert.deepEqual(
    menu.commands.map((row) => row.name),
    [
      "side",
      "btw",
      "fork",
      "usage",
      "plan",
      "default",
      "mcp",
      "new",
      "model",
      "effort",
      "clear",
      "compact",
      "goal",
      "work",
      "resume",
    ],
  );
  assert.equal(
    menu.commands.find((item) => item.name === "compact").argumentHint,
    "[instructions]",
  );
  assert.deepEqual(menu.commands.at(-1).aliases, ["sessions"]);
  assert.equal(menu.commands.at(-2).builtin, true);
  assert.equal(menu.commands.at(-2).argumentHint, "<arg>");
  assert.equal(menu.goals && menu.modes && menu.mcpPanel && menu.commandsPending, true);
  const [first, second, remote] = menu.sessionSkills;
  const digest = createHash("sha256")
    .update(JSON.stringify([target.sessionId, target.worktreeId, epoch, "codex", file]))
    .digest("hex");
  assert.equal(first.path, digest);
  assert.notEqual(first.path, second.path);
  assert.ok(first.locationLabel && second.locationLabel !== first.locationLabel);
  assert.deepEqual(remote, { name: "remote", unavailableReason: "Connecting", mcp: true });
  assert.doesNotMatch(JSON.stringify(menu), /private/);
  assert.deepEqual(f.params("agentSession.commands"), [{ sessionId: target.sessionId }]);
  assert.equal(f.params("skills.discover").length, 0);
});

test("an absent report keeps discovery, an empty report suppresses it, and OpenCode keeps it", async () => {
  const f = fixture();
  assert.equal(Object.hasOwn(await f.read("session"), "sessionSkills"), false);
  f.report.commands = [];
  const menu = await f.read("session");
  assert.deepEqual(menu.sessionSkills, []);
  assert.deepEqual(
    menu.commands.map((row) => row.name),
    ["model", "effort", "goal", "resume"],
  );
  assert.equal(menu.goals || menu.modes || menu.mcpPanel, false);
  const other = fixture("opencode");
  other.report.commands = [{ name: "work", kind: "command", kindUnspecified: true }];
  const open = await other.read("session");
  assert.equal(Object.hasOwn(open, "sessionSkills"), false);
  assert.equal(open.commands.find((row) => row.name === "work").kindUnspecified, true);
});

test("the pending provider owns the reported skills and scan, while host controls stay active", async () => {
  const f = fixture();
  f.options.current.interactionMode = "default";
  f.report.commands = [{ kind: "command", name: "skill:work", path: file }];
  f.scan = {
    compact: true,
    roots: ["/private/home"],
    skills: [{ rootIndex: 0, skillFilePath: "/work/SKILL.md", name: "work", sourceKind: "repo" }],
  };
  const pick = { pickedAgent: "omp" };
  const session = await f.read("session", pick);
  const scan = await f.read("scan", { ...pick, refresh: true });
  assert.deepEqual(f.params("agentSession.commands"), [
    { sessionId: target.sessionId, pickedAgent: { agent: "omp" } },
  ]);
  assert.deepEqual(f.params("skills.discover"), [
    { worktreeId: target.worktreeId, agent: "omp", compact: true, refresh: true },
  ]);
  assert.equal(f.selections.length, 2);
  assert.deepEqual(f.selections[0], {
    current: target,
    fromAgent: "codex",
    selection: { agent: "omp" },
  });
  assert.ok(session.commands.some((c) => c.name === "default"));
  assert.ok(!session.commands.some((c) => c.name === "goal"));
  assert.equal(session.sessionSkills[0].name, "skill:work");
  assert.equal(session.sessionSkills[0].path, scan.skills[0].skillFilePath);
  assert.notEqual(session.sessionSkills[0].path, skillFileId(target, epoch, "codex", file));
  assert.doesNotMatch(JSON.stringify(scan), /private|rootIndex/);
});

test("provider commands stay visible when the host cannot replace them", async () => {
  const f = fixture("claude");
  f.report.commands = ["btw", "side", "fork", "usage", "mcp"].map((name) => ({
    name,
    kind: "command",
  }));
  f.options.forkSupport = "supported";
  f.agents[0].capabilities = { fork: "checkpoint" };
  f.capabilities = [];
  const menu = await f.read("session");
  assert.deepEqual(
    menu.commands.filter((item) => item.orcaOwned).map((item) => item.name),
    ["resume"],
  );
  assert.deepEqual(
    menu.commands.slice(2, -1).map((item) => item.name),
    ["btw", "side", "fork", "usage", "mcp"],
  );
  f.capabilities = [fork];
  f.options.forkSupport = "unsupported";
  assert.equal(
    (await f.read("session")).commands.find((row) => row.name === "side").orcaOwned,
    undefined,
  );
  f.options.forkSupport = "unknown";
  const checking = await f.read("session");
  assert.equal(checking.commands[0].name, "side");
  assert.equal(checking.commands[0].orcaOwned, true);
  assert.equal(checking.sideUnavailable, true);
  assert.equal(checking.commands.find((row) => row.name === "fork").orcaOwned, undefined);
});

test("Qwen Code discovers its own skills before the session reports commands", async () => {
  const f = fixture("qwen-code");
  const qwen = "/private/.qwen/skills";
  const codex = "/private/.codex/skills";
  const skill = (rootPath, name) => ({
    rootPath,
    name,
    installed: true,
    sourceKind: "home",
    skillFilePath: rootPath + "/" + name + "/SKILL.md",
  });
  f.scan = {
    sources: [
      { path: qwen, owner: "qwen-code" },
      { path: codex, owner: "codex" },
    ],
    skills: [skill(qwen, "docs"), skill(codex, "other")],
  };
  assert.deepEqual((await f.read("scan")).skills, [
    {
      name: "docs",
      sourceKind: "home",
      skillFilePath: skillFileId(target, epoch, "qwen-code", qwen + "/docs/SKILL.md"),
    },
  ]);
  assert.deepEqual(f.params("skills.discover"), [
    { worktreeId: target.worktreeId, agent: "qwen-code", compact: true },
  ]);
});

test("full discovery honors all shared roots, plugin namespaces, and installed status", async () => {
  const f = fixture("claude");
  const base = {
    name: "frontmatter",
    rootPath: "/private/codex",
    sourceKind: "plugin",
    pluginName: "tools",
    installed: true,
    directoryPath: "/private/claude/folder",
    skillFilePath: file,
    description: "설명",
    body: "private",
  };
  const shared = { ...base, rootPaths: [base.rootPath, "/private/claude"] };
  f.scan = {
    sources: [
      { path: base.rootPath, owner: "codex" },
      { path: "/private/claude", owner: "claude" },
    ],
    skills: [base, { ...shared, installed: false }, shared],
  };
  const result = await f.read("scan");
  assert.deepEqual(result.skills, [
    {
      name: "frontmatter",
      pluginName: "tools",
      sourceKind: "plugin",
      directoryPath: "folder",
      skillFilePath: skillFileId(target, epoch, "claude", file),
      description: "설명",
    },
  ]);
  assert.deepEqual(f.params("skills.discover"), [
    { worktreeId: target.worktreeId, agent: "claude", compact: true },
  ]);
  assert.equal(f.params("agentSession.commands").length, 0);
  const other = fixture("gemini");
  assert.deepEqual(await other.read("scan"), { part: "scan", skills: [] });
  assert.equal(other.params("skills.discover").length, 0);
});

test("only bounded display metadata and scoped file IDs cross to the panel", async () => {
  const f = fixture();
  f.report.commands = [
    {
      name: "task",
      kind: "command",
      description: "a".repeat(239) + "😀",
      argumentHint: "b".repeat(240),
    },
    { name: "work", kind: "skill", path: file, description: "at " + file, body: "private" },
    { name: "remote", kind: "skill", unavailableReason: "Sign in from /mcp to use this skill." },
    { name: "path", kind: "skill", path: "/private/../../other" },
    { name: "path", kind: "skill", path: "relative/path" },
    { name: "/private/leak", kind: "command" },
    { name: "tool", kind: "skill", description: { text: "private" } },
    { name: "bad\u202e", kind: "command" },
  ];
  const result = await f.read("session");
  const task = result.commands.find((row) => row.name === "task");
  assert.equal(task.description, "a".repeat(239));
  assert.equal(task.argumentHint, "b".repeat(80));
  assert.equal(result.sessionSkills[1].unavailableReason, "Sign in from /mcp to use this skill.");
  assert.deepEqual(
    result.sessionSkills.map((row) => row.name),
    ["work", "remote", "tool"],
  );
  assert.doesNotMatch(JSON.stringify(result), /private|relative|bad/);
  const id = result.sessionSkills[0].path;
  assert.equal(id, skillFileId({ ...target, runtimeId: "restart" }, epoch, "codex", file));
  assert.notEqual(id, skillFileId(target, "epoch-b", "codex", file));
  assert.notEqual(id, skillFileId({ ...target, worktreeId: "other" }, epoch, "codex", file));
});

test("reported skill descriptions retain the exact display slice the native picker shows", async () => {
  const f = fixture();
  f.report.commands = [
    { name: "docs", kind: "skill", path: file, description: "a".repeat(239) + " word" },
  ];
  const result = await f.read("session");
  assert.equal(result.sessionSkills[0].description, "a".repeat(239) + " ");
});

test("invalid input or stale selection cannot redirect the host catalog", async () => {
  const f = fixture();
  for (const extra of [
    { cwd: "/private" },
    { path: "/private" },
    { id: "term_fake" },
    { scope: "bad" },
    { pickedAgent: "../../another" },
    { cursor: 0 },
    { refresh: true },
    { part: "body" },
  ])
    await assert.rejects(f.read("session", extra), { code: "invalid_params" });
  await assert.rejects(f.read("session", {}, ""), { code: "not_permitted" });
  await assert.rejects(f.read("scan", {}, panel, AbortSignal.abort()), { code: "cancelled" });
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.read("session", { scope: "a".repeat(64) }), { code: "conflict" });
  await assert.rejects(f.read("session", { agent: "pi" }), { code: "conflict" });
  await assert.rejects(f.read("scan", { pickedAgent: "disabled" }), { code: "not_permitted" });
  f.capabilities = [fork];
  await assert.rejects(f.read("session", { pickedAgent: "pi" }), { code: "not_permitted" });
  assert.equal(f.params("agentSession.commands").length + f.params("skills.discover").length, 0);
});

test("a replaced chat, changed epoch, or cancelled open drops an in-flight report", async () => {
  const f = fixture();
  f.onReport = () => f.target.generation++;
  await assert.rejects(f.read("session"), { code: "conflict" });
  f.onReport = () => {
    f.page.epoch = "epoch-b";
  };
  await assert.rejects(f.read("session"), { code: "conflict" });
  f.page.epoch = epoch;
  const controller = new AbortController();
  f.onReport = () => controller.abort();
  await assert.rejects(f.read("session", {}, panel, controller.signal), { code: "cancelled" });
});

test("oversized menus preserve every selectable row in a single scoped snapshot", async () => {
  const f = fixture();
  const commands = Array.from({ length: 3000 }, (_, i) => ({
    name: "item" + i,
    kind: i < 1600 ? "command" : "skill",
    description: "가".repeat(240),
    ...(i < 1600 ? {} : { path: "/private/" + i + "/SKILL.md" }),
  }));
  f.report.commands = commands;
  let page = await f.read("session");
  const { cursor } = page;
  assert.match(cursor, /^[a-f0-9]{64}$/);
  await assert.rejects(f.read("session", { cursor }, "other-panel"), { code: "not_permitted" });
  await assert.rejects(f.read("scan", { cursor }), { code: "not_permitted" });
  const names = [];
  for (;;) {
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < 1024 * 1024);
    assert.doesNotMatch(JSON.stringify(page), /private/);
    names.push(...page.commands.map((c) => c.name).filter((name) => name.startsWith("item")));
    names.push(...page.sessionSkills.map((s) => s.name));
    if (!page.cursor) break;
    page = await f.read("session", { cursor: page.cursor });
  }
  assert.deepEqual(
    names,
    commands.map((row) => row.name),
  );
  await assert.rejects(f.read("session", { cursor }), { code: "not_permitted" });
  assert.equal(f.params("agentSession.commands").length, 1);
});

test("a floating chat uses its session report without scanning a different current folder", async () => {
  const f = fixture();
  f.target.worktreeId = "global-floating-terminal";
  const input = { scope: chatScope(f.target, epoch) };
  f.report.commands = [{ name: "pinned", kind: "skill", path: file }];
  const view = await f.read("session", input);
  assert.equal(view.sessionSkills[0].name, "pinned");
  await assert.rejects(f.read("scan", input), { code: "unavailable" });
  assert.equal(f.params("skills.discover").length, 0);
});

test("simultaneous reads validate one pending pick without caching a later menu open", async () => {
  const f = fixture();
  const input = { pickedAgent: "claude" };
  const [menu, scan] = await Promise.all([f.read("session", input), f.read("scan", input)]);
  assert.equal(menu.part, "session");
  assert.equal(scan.part, "scan");
  assert.equal(f.selections.length, 1);
  await f.read("session", input);
  assert.equal(f.selections.length, 2);
});
