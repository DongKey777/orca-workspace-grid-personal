import { assert, test } from "orca/testing";
import type { SessionPart } from "./command-data";
import { slashMatch } from "./slash";

const enabled: SessionPart = {
  part: "session",
  commands: [
    { name: "usage", orcaOwned: true },
    { name: "fork", orcaOwned: true },
    { name: "side", orcaOwned: true },
    { name: "btw", orcaOwned: true },
  ],
  goals: true,
  modes: true,
  mcpPanel: true,
};

test("only a leading whole host command is intercepted", () => {
  for (const input of [
    "/clear.md",
    "/Users/example/file",
    "/clear/example",
    "/new-skill",
    "ask /compact",
    "/goal.toml",
    "/myCustomSkill",
    "  /CLEAR \n",
  ]) {
    assert.equal(slashMatch(input, "codex", enabled), undefined);
  }
  assert.equal(slashMatch("/CLEAR \n", "codex")?.name, "clear");
  assert.equal(
    slashMatch("/compact 요약\n프로젝트명 유지", "codex")?.argument,
    "요약\n프로젝트명 유지",
  );
  assert.equal(slashMatch("/resume 샘플", "codex")?.original, true);
  assert.equal(slashMatch("/goal pause", "codex", enabled)?.argument, "pause");
  assert.equal(slashMatch("/goal pause", "codex"), undefined);
  assert.equal(slashMatch("/new", "claude", enabled), undefined);
  assert.equal(slashMatch("/new", "codex", enabled)?.name, "new");
});

test("host panels only own the commands the current chat enables", () => {
  const provider: SessionPart = {
    ...enabled,
    goals: false,
    modes: false,
    mcpPanel: false,
    commands: [{ name: "usage" }, { name: "mcp" }, { name: "side" }],
  };
  for (const command of ["usage", "fork", "side", "btw", "mcp"]) {
    assert.equal(slashMatch("/" + command, "claude", provider), undefined);
    assert.equal(slashMatch("/" + command, "codex", enabled)?.original, true);
  }
  assert.equal(slashMatch("/plan test", "claude", provider), undefined);
  assert.equal(slashMatch("/default test", "claude", enabled), undefined);
  assert.deepEqual(slashMatch("/plan \n\ntest\nthis", "codex", enabled), {
    name: "plan",
    argument: "",
    prompt: "test\nthis",
  });
});
