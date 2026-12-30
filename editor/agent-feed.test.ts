import { assert, test } from "orca/testing";
import { agentClusters } from "./transcript-details";
import type { Entry } from "./transcript";

const reply = { kind: "message", role: "assistant", text: "진행 상황" };
const first = { kind: "subagent", agentKey: "a", agentLabel: "check" };
const feed = { ...first, agentFeed: "a".repeat(64) };

function positions(entries: Entry[]) {
  return [...agentClusters(entries)].map(([at, groups]) => [
    at,
    groups.map((members) => members.map(({ key }) => key)),
  ]);
}

test("unannounced child activity cannot drag a panel past a parent reply", () => {
  assert.deepEqual(positions([reply, first, reply, { ...first, text: "다음" }]), [
    [1, [["a"]]],
  ]);
  // A deferred marker may represent only the newest child in a clipped range.
  for (const items of [[feed, reply], [reply, feed]]) {
    assert.deepEqual(positions(items), [[-1, [["a"]]]]);
  }
});

test("the earliest notice anchors verified siblings even if one notice lacks a group", () => {
  const a = { key: "a", label: "check" };
  const b = { ...a, key: "b", groupKey: "team" };
  const notice = (info: typeof a) => ({ kind: "subagent", roster: [info] });
  assert.deepEqual(
    positions([
      reply,
      notice(a),
      reply,
      notice(b),
      { ...feed, agentGroupKey: "team" },
      notice(a),
      { ...feed, agentKey: "c", agentGroupKey: "team" },
    ]),
    [[1, [["a", "b", "c"]]]],
  );
});

test("same labels, other parents and missing group identities never merge launches", () => {
  const member = (key: string, groupKey?: string) => ({ key, groupKey, label: "check" });
  const groups = agentClusters([
    {
      kind: "subagent",
      roster: [
        member("a", "team"), member("b", "team"),
        member("c", "nested"), member("d", "nested"),
        member("team"), member("e"),
      ],
    },
  ]);
  assert.deepEqual(groups.get(0)?.map((group) => group.map((agent) => agent.key)), [
    ["a", "b"], ["c", "d"], ["team"], ["e"],
  ]);
});
