import { assert, test } from "orca/testing";
import type { SkillFileId } from "./command-data";
import type { CommandTarget, ScanPart, SessionPart } from "./command-data";
import { commandFilter, pickAction } from "./command-menu";
import { preferredNativeChatPickerIndex } from "./native-commands.mjs";

const target: CommandTarget = { id: "chat", scope: "worktree", agent: "codex" };
const session: SessionPart = {
  part: "session",
  commands: [{ name: "model" }, { name: "check-all" }, { name: "resume", aliases: ["sessions"] }],
  goals: false,
  modes: false,
  mcpPanel: false,
};
const file = "a".repeat(64) as SkillFileId;
const scan: ScanPart = {
  part: "scan",
  skills: [{ name: "check", skillFilePath: file, sourceKind: "repo", description: "Check docs" }],
};

test("caret queries rank a skill above a fuzzier command and resolve provider aliases", () => {
  const filter = commandFilter(target, session, scan);
  const view = filter("먼저 /check 다음", 9)!;
  assert.equal(view.dispatchable, false);
  assert.deepEqual(
    view.items.map((item) => item.token),
    ["/check-all", "$check"],
  );
  assert.equal(preferredNativeChatPickerIndex(view.items, view.query), 1);
  assert.equal(filter("/sess", 5)?.items[0].name, "resume");
  assert.deepEqual(
    filter("$ch", 3)?.items.map((item) => item.token),
    ["$check"],
  );
  assert.equal(filter("echo $HOME", 10), undefined);
  assert.equal(filter("path /dir/abc", 13), undefined);
});

test("a report, including an empty one, owns visibility; matching scans enrich only that file", () => {
  const reported = commandFilter(
    target,
    {
      ...session,
      sessionSkills: [
        { name: "tool", path: file, locationLabel: "프로젝트" },
        { name: "tool", path: "b".repeat(64) as SkillFileId, locationLabel: "개인" },
      ],
    },
    scan,
  );
  const items = reported("$", 1)!.items;
  assert.deepEqual(
    items.map((item) => item.kind === "skill" && [item.location, item.description]),
    [
      ["프로젝트", "Check docs"],
      ["개인", null],
    ],
  );
  assert.equal(
    commandFilter(target, { ...session, sessionSkills: [] }, scan)("$", 1)?.items.length,
    0,
  );
  assert.equal(commandFilter(target, session, scan)("$", 1)?.items[0].name, "check");
});

test("pending agent controls the prefix, plugin namespace and shared-name collisions", () => {
  const claude = { ...target, pickedAgent: "claude" };
  const filter = commandFilter(claude, session, {
    ...scan,
    skills: [{ ...scan.skills[0], pluginName: "tools", directoryPath: "doc" }],
  });
  assert.equal(filter("$", 1), undefined);
  assert.equal(filter("/tools", 6)?.items[0].token, "/tools:doc");
  const collision = commandFilter(claude, { ...session, sessionSkills: [{ name: "model" }] })(
    "/model",
    6,
  )!;
  assert.equal(collision.items.length, 1);
  assert.equal(collision.items[0].kind === "command" && collision.items[0].skillCollision, true);
  assert.equal(
    commandFilter({ ...target, pickedAgent: "pi" }, session, scan)("/check", 6)?.items[0].token,
    "/check-all",
  );
  assert.equal(
    commandFilter({ ...target, pickedAgent: "pi" }, session, scan)("/skill:", 7)?.items[0].token,
    "/skill:check",
  );
});

test("Qwen Code completes scanned skills with a slash until the session reports its own list", () => {
  const qwen = { ...target, agent: "qwen-code" };
  const text = "use /ch";
  const items = commandFilter(qwen, session, scan)(text, text.length)?.items;
  assert.deepEqual(items?.filter((item) => item.kind === "skill").map((item) => item.token), [
    "/check",
  ]);
  const reported = commandFilter(qwen, { ...session, sessionSkills: [] }, scan);
  assert.equal(reported(text, text.length)?.items.some((item) => item.kind === "skill"), false);
});

test("queued edits hide supported host actions and retain provider text commands", () => {
  const edit = { ...target, editing: true };
  const commands = ["model", "compact", "resume", "goal", "mcp", "plan", "review"].map((name) => ({
    name,
  }));
  const filter = commandFilter(edit, {
    ...session,
    commands,
    goals: true,
    modes: true,
    mcpPanel: true,
  });
  assert.deepEqual(
    filter("/", 1)?.items.map((item) => item.name),
    ["review"],
  );
  const other = commandFilter(edit, { ...session, commands });
  assert.deepEqual(
    other("/", 1)?.items.map((item) => item.name),
    ["goal", "mcp", "plan", "review"],
  );
});

test("a scan cannot offer an unreported skill or let Enter dispatch a partial command early", () => {
  const waiting = commandFilter(target, undefined, scan)("/check", 6)!;
  assert.equal(waiting.skillStatus, "loading");
  assert.deepEqual(waiting.items, []);
  const view = commandFilter(target, session)("/check", 6)!;
  const menu = { target, session, view };
  assert.equal(pickAction(menu, view.items[0], "Enter"), "ignore");
  assert.equal(pickAction(menu, view.items[0], "Tab"), "complete");
  assert.equal(commandFilter(target, null, scan)("/", 1)?.skillStatus, "error");
});

test("only leading commands dispatch; host panels, side questions and queue edits keep their own actions", () => {
  const data: SessionPart = {
    ...session,
    commands: [
      { name: "review" },
      { name: "side", orcaOwned: true },
      { name: "resume", orcaOwned: true },
    ],
    sessionSkills: [
      { name: "check" },
      { name: "remote", path: file, unavailableReason: "Sign in" },
    ],
  };
  const filter = commandFilter(target, data);
  const view = filter("/", 1)!;
  const menu = { view, target, session: data };
  const [review, side, resume, check, remote] = view.items;
  assert.equal(pickAction(menu, review, "Enter"), "dispatch");
  assert.equal(pickAction(menu, review, "pointer"), "complete");
  assert.equal(pickAction(menu, resume, "pointer"), "dispatch");
  assert.equal(pickAction(menu, resume, "Tab"), "complete");
  assert.equal(pickAction(menu, side, "Enter"), "complete");
  assert.equal(
    pickAction({ ...menu, session: { ...data, sideUnavailable: true } }, side, "Enter"),
    "ignore",
  );
  assert.equal(pickAction(menu, check, "Enter"), "complete");
  assert.equal(pickAction(menu, remote, "Enter"), "ignore");
  assert.equal(pickAction({ ...menu, view: filter("use /", 5)! }, review, "Enter"), "complete");
  assert.equal(
    pickAction({ ...menu, target: { ...target, editing: true } }, review, "Enter"),
    "complete",
  );
});

test("providers without a scanner can resolve mid-text session skills on the first slash", () => {
  const provider = { ...target, agent: "kimi" };
  const text = "use /skill:";
  assert.equal(commandFilter(provider)(text, text.length)?.skillStatus, "loading");
  const filter = commandFilter(provider, {
    ...session,
    sessionSkills: [{ name: "skill:doc" }, { name: "skill:remote", mcp: true }],
  });
  assert.deepEqual(
    filter(text, text.length)?.items.map((item) => item.token),
    ["/skill:doc"],
  );
});
