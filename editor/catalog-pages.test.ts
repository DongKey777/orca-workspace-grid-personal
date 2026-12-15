import { assert, test } from "orca/testing";
import type { CatalogInput, SessionPart } from "./command-data";
import { readCatalog } from "./catalog-pages";

const cursor = "f".repeat(64);
const target = { id: "session_a", agent: "codex", scope: "a".repeat(64) };
const base: SessionPart = {
  part: "session",
  goals: false,
  modes: true,
  mcpPanel: false,
  commands: [],
};

async function read(input: CatalogInput, pages: unknown[], controller = new AbortController()) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "orca");
  let index = 0;
  const request = (method: string, params: CatalogInput) => {
    assert.equal(method, "grid.catalog");
    assert.deepEqual(params, index ? { ...input, cursor } : input);
    return structuredClone(pages[index++]);
  };
  Object.defineProperty(globalThis, "orca", { configurable: true, value: { plugin: { request } } });
  try {
    const result = await readCatalog(input, controller.signal);
    assert.equal(index, pages.length);
    return result;
  } finally {
    if (previous) Object.defineProperty(globalThis, "orca", previous);
    else Reflect.deleteProperty(globalThis, "orca");
  }
}

test("catalog pages preserve command and skill order without exposing a partial menu", async () => {
  const first = { name: "side", orcaOwned: true };
  const second = { name: "project" };
  const skill = { name: "skill", path: "b".repeat(64) };
  const meta = { ...base, commandsPending: true, sideUnavailable: true };
  const view = await read({ ...target, part: "session" }, [
    { ...meta, commands: [first], sessionSkills: [], cursor },
    { ...meta, commands: [second], sessionSkills: [skill] },
  ]);
  assert.deepEqual(view, { ...meta, commands: [first, second], sessionSkills: [skill] });
  const scan = { name: "scan", skillFilePath: "c".repeat(64), sourceKind: "repo" };
  const other = { name: "other", skillFilePath: "d".repeat(64), sourceKind: "home" };
  assert.deepEqual(
    await read({ ...target, part: "scan", pickedAgent: "claude", refresh: true }, [
      { part: "scan", skills: [scan], cursor },
      { part: "scan", skills: [other] },
    ]),
    { part: "scan", skills: [scan, other] },
  );
});

test("a malformed, looping, or mismatched continuation never replaces an open catalog", async () => {
  const part = { ...base, commands: [{ name: "item" }] };
  for (const next of [
    { ...part, cursor },
    { ...part, modes: false },
    { ...part, sessionSkills: [] },
    { ...part, cursor: "bad" },
    { part: "scan", skills: [] },
  ])
    await assert.rejects(
      read({ ...target, part: "session" }, [{ ...part, cursor }, next]),
      /conflict/,
    );
  await assert.rejects(
    read({ ...target, part: "session" }, [
      { ...part, sessionSkills: [{ name: "file", path: "/private/secret" }] },
    ]),
    /conflict/,
  );
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    read({ ...target, part: "session" }, [], cancelled),
    (error) => error === cancelled.signal.reason,
  );
});
