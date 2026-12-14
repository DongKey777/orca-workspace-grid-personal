import { assert, test } from "orca/testing";
import { createDraftStore, deliveredPick, hasDraft, restorePick, sendRoute } from "./drafts";

test("a selected agent follows the chat across pane moves, never a new chat in the same tab", () => {
  const get = createDraftStore();
  const draft = get("tab", "before");
  draft.pick = {
    pickedFromAgent: "codex",
    agent: "claude",
    modelLabel: "Sonnet",
    options: { model: "sonnet", effort: "high" },
  };
  assert.equal(hasDraft(draft), true);
  assert.equal(sendRoute(draft), "blocked");
  assert.equal(sendRoute(draft, "key"), "native");
  const kept = restorePick(JSON.parse(JSON.stringify(get("tab", "before").pick)));
  assert.deepEqual(deliveredPick(kept, "codex", true), {
    fromAgent: "codex",
    targetSelection: { agent: "claude", options: { model: "sonnet", effort: "high" } },
  });
  assert.throws(() => deliveredPick(kept, "another", true));
  assert.equal(get("tab", "after").pick, undefined);
  draft.text = "/compact";
  assert.equal(sendRoute(draft, "key"), "blocked");
});

test("restored selections cannot supply an access mode, account, or send options for the active agent", () => {
  const pick = { pickedFromAgent: "codex", agent: "claude" };
  assert.deepEqual(restorePick(pick), pick);
  for (const invalid of [
    { ...pick, permissionMode: "full-access" },
    { ...pick, options: { account: "other" } },
    { ...pick, options: { fastMode: true } },
    { ...pick, agent: "codex" },
    { ...pick, agent: "bad\nagent" },
  ])
    assert.equal(restorePick(invalid), undefined);
  assert.deepEqual(deliveredPick(undefined, "codex", true), {
    fromAgent: "codex",
    targetSelection: { agent: "codex" },
  });
  assert.deepEqual(deliveredPick(undefined, "codex", false), {});
});

test("a new conversation in the same tab never inherits a draft, attachment or reading position", () => {
  const select = createDraftStore();
  const first = select("tab", "before");
  first.text = "보내지 않은 질문";
  first.files = [{ kind: "stored", index: 0, name: "example.txt" }];
  first.reply = { author: "assistant", text: "첫 번째 답변" };
  first.position = [2, 3];
  first.scroll = { top: 400, following: false };
  first.uncertain = true;
  const next = select("tab", "after");
  assert.deepEqual(next, { scope: "after", text: "", files: [] });
  assert.equal(select("tab"), next);
  assert.equal(hasDraft(select("other-tab", "before")), false);
  assert.equal(select("tab", "before"), first);
  assert.equal(first.files[0].kind, "stored");
  assert.deepEqual(first.position, [2, 3]);
});

test("a temporary CLI fallback keeps the native draft but cannot redirect it through the CLI", () => {
  const select = createDraftStore();
  const original = select("tab", "local");
  original.text = "유지";
  assert.equal(sendRoute(original, "checked"), "native");
  assert.equal(select("tab"), original);
  assert.equal(sendRoute(select("tab")), "blocked");
  assert.equal(select("tab", "local").text, "유지");
  assert.equal(sendRoute(select("tab", "local"), "refreshed"), "native");
  assert.equal(sendRoute(select("cli-only")), "cli");
});

test("only a standalone /compact without quotes or files keeps command semantics", () => {
  const draft = createDraftStore()("tab", "scope");
  for (const text of ["/compact", "/COMPACT  ", "/Compact\n"]) {
    draft.text = text;
    assert.equal(sendRoute(draft, "key"), "cli");
  }
  for (const text of ["/compact 설명", " /compact", "질문", "/compact\n질문"]) {
    draft.text = text;
    assert.equal(sendRoute(draft, "key"), "native");
  }
  draft.text = "/compact";
  draft.reply = { author: "user", text: "인용문" };
  assert.equal(sendRoute(draft, "key"), "native");
  assert.equal(sendRoute(draft), "blocked");
  draft.reply = undefined;
  draft.files = [{ kind: "stored", index: 0, name: "file.txt" }];
  assert.equal(sendRoute(draft, "key"), "native");
  assert.equal(sendRoute(draft), "blocked");
});
