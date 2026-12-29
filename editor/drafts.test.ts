import { assert, test } from "orca/testing";
import {
  createDraftStore,
  type Draft,
  deliveredPick,
  hasDraft,
  restorePick,
  restoreSkills,
  skillRefs,
  sendRoute,
} from "./drafts";

test("a thousand empty conversations leave a bounded history and keep the native fallback route", () => {
  const select = createDraftStore();
  const first = select("tab", "before");
  first.text = "보관해야 하는 초안";
  select("tab", "current");
  for (let i = 0; i < 1000; i++) select("tab-" + i, "scope-" + i);
  assert(Array.from(select.all()).length <= 64);
  const fallback = select("tab");
  assert.equal(fallback.scope, "current");
  assert.equal(fallback.text, "");
  assert.equal(sendRoute(fallback), "blocked");
  assert.equal(select("tab", "current"), fallback);
  assert.equal(select.pendingSession(() => true), undefined);
  assert.equal(select("tab", "before"), first);
  assert.equal(select.pendingSession(() => true), "tab");
});

test("trimming old scopes preserves active cells and every form of pending work", () => {
  const held = new Set<Draft>();
  const select = createDraftStore((draft) => held.has(draft));
  const active = select("tab", "active");
  active.scroll = { top: 50, following: false };
  held.add(active);
  const states: Partial<Draft>[] = [
    { text: "아직 보내지 않음" },
    { files: [{ kind: "stored", index: 0, name: "테스트.png" }] },
    { reply: { author: "assistant", text: "reply" } },
    { pick: { pickedFromAgent: "codex", agent: "claude" } },
    { skills: [{ name: "mark", token: "$mark", at: 0 }] },
    { uncertain: true },
    { note: "recover" },
    { turn: { requestId: "in-flight" } },
  ];
  const protectedDrafts = states.map((state, i) =>
    Object.assign(select("tab", "kept-" + i), state),
  );
  for (let i = 0; i < 1000; i++) select("tab", "empty-" + i);
  assert(Array.from(select.all()).length <= 64);
  for (const d of [...protectedDrafts, active]) assert.equal(select("tab", d.scope), d);
  held.clear();
  for (let i = 0; i < 200; i++) select("tab", "new-" + i);
  assert(!Array.from(select.all()).includes(active));
  for (const d of protectedDrafts) assert.equal(select("tab", d.scope), d);
});

test("pressure cannot evict populated scopes even when they outnumber the empty history", () => {
  const select = createDraftStore();
  const anchors = Array.from({ length: 150 }, (_, i) => {
    const draft = select("tab", "keep-" + i);
    draft.text = "초안 " + i;
    return draft;
  });
  for (let i = 0; i < 1000; i++) select("tab", "discard-" + i);
  for (const draft of anchors) assert.equal(select("tab", draft.scope), draft);
  assert(Array.from(select.all()).length <= anchors.length + 64);
});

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
  assert.equal(sendRoute(draft, "key"), "native");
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

test("the native resolver owns /compact without a second interpretation by the CLI", () => {
  const draft = createDraftStore()("tab", "scope");
  for (const text of ["/compact", "/COMPACT  ", "/Compact\n"]) {
    draft.text = text;
    assert.equal(sendRoute(draft, "key"), "native");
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

test("recovered picks retain only selected file IDs, never a path or a typed name", () => {
  const mark = { name: "check", token: "$check", at: 0, file: "c".repeat(64) };
  const marks = restoreSkills("$check $check /check", [
    mark,
    { ...mark, at: 7 },
    { ...mark, at: 14, token: "/check", file: "b".repeat(64) },
  ]);
  assert.equal(marks?.length, 3);
  assert.deepEqual(skillRefs("$check $check /check", marks), [{ name: "check", file: mark.file }]);
  assert.equal(skillRefs("$check $check /check", marks, true).length, 2);
  assert.deepEqual(skillRefs("$check-other", marks), []);
  assert.deepEqual(skillRefs("$check"), []);
  assert.equal(restoreSkills("$check", [{ ...mark, file: "/invalid/path" }]), undefined);
  assert.equal(restoreSkills("deleted", [mark]), undefined);
  assert.equal(sendRoute({ text: "$check", files: [], skills: marks }), "blocked");
});
