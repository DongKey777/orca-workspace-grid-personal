import { assert, test } from "orca/testing";
import { createHash } from "node:crypto";
import { createWorkspaceMutes } from "./workspace-mutes.mjs";

const a = "repo::/work/한글 프로젝트";
const b = "folder:b";
const c = "folder:c";
const hash = (id) => createHash("sha256").update(id).digest("hex");
const wanted = (...ids) => new Set(ids);
const unavailable = { issue: "unavailable" };
const restore = { issue: "restore" };

function fixture(muted = [], journal = []) {
  const state = {
    muted: new Set(muted), journal, reads: 0, loads: 0, writes: [], saves: [],
  };
  const adapters = {
    async read() {
      state.reads++;
      if (state.onRead) return state.onRead();
      return new Set(state.muted);
    },
    async write(id, enabled) {
      state.writes.push([id, enabled, [...state.journal]]);
      if (state.onWrite) return state.onWrite(id, enabled);
      if (enabled) state.muted.add(id);
      else state.muted.delete(id);
      return new Set(state.muted);
    },
    async load() {
      state.loads++;
      if (state.onLoad) return state.onLoad();
      return [...state.journal];
    },
    async save(list) {
      state.saves.push([...list]);
      if (state.onSave) return state.onSave(list);
      state.journal = [...list];
    },
  };
  const restart = () => createWorkspaceMutes(adapters);
  return { state, restart, ...restart() };
}

test("idle startup reads only the journal, then idle heartbeats are silent", async () => {
  const { recover, apply, needsRestore, state } = fixture();
  assert.deepEqual(await recover(), {});
  assert.equal(needsRestore(), false);
  await apply(wanted());
  await recover();
  assert.equal(state.loads, 1);
  assert.equal(state.reads, 0);
  assert.deepEqual(state.saves, []);
  assert.deepEqual(state.writes, []);
});

test("journal precedes every new mute; preexisting and unrelated settings are preserved", async () => {
  const { apply, needsRestore, state } = fixture([b, c]);
  assert.deepEqual(await apply(wanted(a, b, a)), {});
  assert.deepEqual(state.writes, [[a, true, [hash(a)]]]);
  assert.equal(needsRestore(), true);
  const before = state.reads;
  await apply(wanted(a, b));
  assert.equal(state.reads, before + 1);
  assert.equal(state.writes.length, 1);
  state.muted.add("unrelated");
  await apply(wanted());
  assert.deepEqual(state.writes.at(-1), [a, false, [hash(a)]]);
  assert.deepEqual(state.muted, wanted(b, c, "unrelated"));
  assert.deepEqual(state.journal, []);
  assert.equal(needsRestore(), false);
});

test("restore before muting a new scope, preserving continuously visible worktrees", async () => {
  const { apply, state } = fixture();
  await apply(wanted(a, b));
  await apply(wanted(b, c));
  assert.deepEqual(state.writes.map(([id, enabled]) => [id, enabled]), [
    [a, true], [b, true], [a, false], [c, true],
  ]);
  assert.deepEqual(new Set(state.journal), wanted(hash(b), hash(c)));
  assert.ok(state.writes[3][2].includes(hash(c)));
  assert.ok(!state.writes[3][2].includes(hash(a)));
  for (const list of state.saves)
    for (const token of list) assert.match(token, /^[0-9a-f]{64}$/);
});

test("manual unmute of either an owned or preexisting mute wins until visibility ends", async () => {
  const { apply, needsRestore, state } = fixture([b]);
  await apply(wanted(a, b));
  state.muted.clear();
  await apply(wanted(a, b));
  await apply(wanted(b, a));
  assert.deepEqual(state.journal, []);
  assert.equal(needsRestore(), false);
  assert.equal(state.writes.length, 1);
  state.muted.add(a);
  await apply(wanted());
  assert.deepEqual(state.muted, wanted(a));
  state.muted.delete(a);
  await apply(wanted(a, b));
  assert.deepEqual(state.muted, wanted(a, b));
  assert.equal(state.writes.length, 3);
});

test("startup recovery intersects hashes with the current state before a new mute", async () => {
  const { apply, state } = fixture([a, c], [hash(a), hash("already-restored")]);
  assert.deepEqual(await apply(wanted(b)), {});
  assert.deepEqual(state.writes.map(([id, enabled]) => [id, enabled]), [[a, false], [b, true]]);
  assert.deepEqual(state.muted, wanted(b, c));
  assert.deepEqual(state.journal, [hash(b)]);
});

test("restoration failures keep claims and prevent acquiring any new worktree", async () => {
  const { apply, state, needsRestore } = fixture([a], [hash(a)]);
  state.onWrite = () => new Set(state.muted);
  assert.deepEqual(await apply(wanted(b)), restore);
  assert.deepEqual(state.journal, [hash(a)]);
  assert.equal(needsRestore(), true);
  assert.deepEqual(state.muted, wanted(a));
  state.onWrite = undefined;
  assert.deepEqual(await apply(wanted(b)), {});
  assert.deepEqual(state.muted, wanted(b));
  assert.deepEqual(state.journal, [hash(b)]);
});

test("a lost reply is reconciled against a fresh read without repeating the mutation", async () => {
  const { apply, state, needsRestore } = fixture();
  state.onWrite = (id, enabled) => {
    if (enabled) state.muted.add(id);
    else state.muted.delete(id);
    throw Error(id);
  };
  assert.deepEqual(await apply(wanted(a)), {});
  assert.deepEqual(state.journal, [hash(a)]);
  assert.deepEqual(await apply(wanted()), {});
  assert.equal(state.writes.length, 2);
  assert.equal(needsRestore(), false);
});

test("if the host becomes unreachable after a write, recovery retains enough evidence", async () => {
  const { apply, state, restart, needsRestore } = fixture([c]);
  state.onWrite = (id) => {
    state.muted.add(id);
    state.onRead = () => { throw Error(id); };
    throw Error(id);
  };
  assert.deepEqual(await apply(wanted(a, b)), unavailable);
  assert.equal(needsRestore(), true);
  assert.deepEqual(state.journal, [hash(a)]);
  assert.deepEqual(await apply(wanted()), restore);
  assert.deepEqual(state.muted, wanted(a, c));
  state.onWrite = undefined;
  state.onRead = undefined;
  assert.deepEqual(await restart().recover(), {});
  assert.deepEqual(state.muted, wanted(c));
  assert.deepEqual(state.journal, []);
});

test("a silent mute refusal never becomes a durable claim against a future user mute", async () => {
  const { apply, state, needsRestore } = fixture();
  state.onWrite = () => new Set();
  assert.deepEqual(await apply(wanted(a)), unavailable);
  assert.deepEqual(state.journal, []);
  assert.equal(needsRestore(), false);
  state.muted.add(a);
  await apply(wanted());
  assert.deepEqual(state.muted, wanted(a));
  assert.equal(state.writes.length, 1);
});

test("a failed journal reservation cannot change host mute state, even if save actually landed", async () => {
  const { apply, state, needsRestore } = fixture();
  state.onSave = (list) => { state.journal = list; throw Error(a); };
  assert.deepEqual(await apply(wanted(a)), unavailable);
  assert.deepEqual(state.writes, []);
  state.muted.add(a);
  state.onSave = undefined;
  assert.deepEqual(await apply(wanted()), {});
  assert.deepEqual(state.journal, []);
  assert.equal(needsRestore(), false);
  assert.deepEqual(state.muted, wanted(a));
  assert.deepEqual(state.writes, []);
});

test("failed cleanup retries only storage and never undoes a subsequent user remute", async () => {
  const { apply, state, needsRestore } = fixture();
  await apply(wanted(a));
  state.onSave = () => { throw Error(a); };
  assert.deepEqual(await apply(wanted()), restore);
  assert.deepEqual(state.muted, wanted());
  assert.equal(needsRestore(), true);
  state.muted.add(a);
  state.onSave = undefined;
  assert.deepEqual(await apply(wanted()), {});
  assert.equal(needsRestore(), false);
  assert.deepEqual(state.journal, []);
  assert.deepEqual(state.muted, wanted(a));
  assert.equal(state.writes.length, 2);
});

test("stale intent after reservation rolls it back before any mutation", async () => {
  const { apply, state, needsRestore } = fixture();
  let current = true;
  state.onSave = (list) => { state.journal = list; current = false; };
  assert.deepEqual(await apply(wanted(a, b), () => current), {});
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.journal, []);
  assert.equal(needsRestore(), false);
});

test("a newer intent arriving during the first mute prevents further mutes", async () => {
  const { apply, state } = fixture();
  let current = true;
  state.onWrite = (id) => {
    state.muted.add(id);
    current = false;
    return new Set(state.muted);
  };
  await apply(wanted(a, b), () => current);
  assert.deepEqual(state.muted, wanted(a));
  assert.deepEqual(state.journal, [hash(a)]);
  state.onWrite = undefined;
  await apply(wanted(c));
  assert.deepEqual(state.muted, wanted(c));
  assert.deepEqual(state.writes.map(([id, enabled]) => [id, enabled]), [[a, true], [a, false], [c, true]]);
});

test("failed or malformed recovery never exposes host details or overwrites an unknown ledger", async () => {
  const { apply, state, needsRestore } = fixture([a]);
  state.onLoad = () => { throw Error("private " + a); };
  assert.deepEqual(await apply(wanted(b)), restore);
  assert.equal(needsRestore(), true);
  state.onLoad = () => [hash(a), "not-a-digest"];
  assert.deepEqual(await apply(wanted(b)), restore);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.saves, []);
  state.onLoad = () => [];
  state.onRead = () => [];
  assert.deepEqual(await apply(wanted(b)), unavailable);
  assert.deepEqual(state.writes, []);
});

test("a user mute made while the reservation is being saved never becomes ours", async () => {
  const { apply, state, needsRestore } = fixture();
  state.onSave = (list) => {
    state.journal = list;
    if (list.length) state.muted.add(a);
  };
  assert.deepEqual(await apply(wanted(a)), {});
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.journal, []);
  assert.equal(needsRestore(), false);
  await apply(wanted());
  assert.deepEqual(state.muted, wanted(a));
});

test("a write response reporting a manual unmute relinquishes that workspace immediately", async () => {
  const { apply, state } = fixture();
  await apply(wanted(a));
  state.onWrite = (id) => {
    state.muted.delete(a);
    state.muted.add(id);
    return new Set(state.muted);
  };
  assert.deepEqual(await apply(wanted(a, b)), {});
  assert.deepEqual(state.journal, [hash(b)]);
  state.onWrite = undefined;
  state.muted.add(a);
  await apply(wanted());
  assert.deepEqual(state.muted, wanted(a));
});

test("user mutes at the first observation remain exempt across other host writes", async () => {
  const { apply, state } = fixture([b]);
  state.onWrite = (id) => {
    state.muted.delete(b);
    state.muted.add(id);
    return new Set(state.muted);
  };
  await apply(wanted(a, b));
  assert.deepEqual(state.muted, wanted(a));
  assert.deepEqual(state.journal, [hash(a)]);
});

test("one unavailable restore leaves only its own record and blocks new mutes", async () => {
  const { apply, state } = fixture([a, b], [hash(a), hash(b)]);
  state.onWrite = (id) => {
    if (id === b) state.muted.delete(id);
    return new Set(state.muted);
  };
  assert.deepEqual(await apply(wanted(c)), restore);
  assert.deepEqual(state.journal, [hash(a)]);
  assert.deepEqual(state.muted, wanted(a));
  state.onWrite = undefined;
  assert.deepEqual(await apply(wanted(c)), {});
  assert.deepEqual(state.muted, wanted(c));
});

test("overlapping startup claims are restored before a new visibility period is acquired", async () => {
  const { apply, state } = fixture([a], [hash(a)]);
  assert.deepEqual(await apply(wanted(a)), {});
  assert.deepEqual(state.writes.map(([id, enabled]) => [id, enabled]), [[a, false], [a, true]]);
  assert.deepEqual(state.journal, [hash(a)]);
});

test("an invalidated intent or failed read after saving cannot adopt an unrelated user mute", async () => {
  for (const failure of ["intent", "read"]) {
    const { apply, state } = fixture();
    let reserved = false;
    state.onSave = (list) => {
      state.journal = list;
      reserved = list.length > 0;
    };
    const current = () => {
      if (failure === "intent" && reserved) throw Error(a);
      return true;
    };
    state.onRead = () => {
      if (failure === "read" && reserved) throw Error(a);
      return new Set(state.muted);
    };
    await apply(wanted(a), current);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.journal, []);
    state.onRead = undefined;
    state.muted.add(a);
    await apply(wanted());
    assert.deepEqual(state.muted, wanted(a));
    assert.deepEqual(state.journal, []);
  }
});

test("a reservation recheck respects simultaneous manual changes to both worktrees", async () => {
  const { apply, state } = fixture();
  await apply(wanted(a));
  state.onSave = (list) => {
    state.journal = list;
    if (list.includes(hash(b))) {
      state.muted.delete(a);
      state.muted.add(b);
    }
  };
  assert.deepEqual(await apply(wanted(a, b)), {});
  assert.deepEqual(state.journal, []);
  assert.deepEqual(state.muted, wanted(b));
  state.muted.add(a);
  await apply(wanted());
  assert.deepEqual(state.muted, wanted(a, b));
});

test("a mute whose reply and fallback read were both lost is retried, not taken for a manual unmute", async () => {
  const { apply, state } = fixture();
  state.onWrite = () => {
    state.onRead = () => {
      throw Error();
    };
    throw Error();
  };
  assert.deepEqual(await apply(wanted(a)), unavailable);
  assert.deepEqual(state.journal, [hash(a)]);
  delete state.onWrite;
  delete state.onRead;
  assert.deepEqual(await apply(wanted(a)), {});
  assert.deepEqual(state.muted, wanted(a));
  assert.deepEqual(state.journal, [hash(a)]);
  assert.deepEqual(state.writes.map(([id, enabled]) => [id, enabled]), [[a, true], [a, true]]);
  assert.deepEqual(await apply(wanted()), {});
  assert.deepEqual(state.muted, wanted());
  assert.deepEqual(state.journal, []);
});

test("a mute that landed while both replies were lost stays Grid's to undo", async () => {
  const { apply, state } = fixture();
  state.onWrite = (id) => {
    state.muted.add(id);
    state.onRead = () => {
      throw Error();
    };
    throw Error();
  };
  assert.deepEqual(await apply(wanted(a)), unavailable);
  delete state.onWrite;
  delete state.onRead;
  assert.deepEqual(await apply(wanted(a)), {});
  assert.equal(state.writes.length, 1);
  assert.deepEqual(await apply(wanted()), {});
  assert.deepEqual(state.muted, wanted());
  assert.deepEqual(state.journal, []);
});

test("an unmute whose replies were lost does not exempt the worktree when it shows again", async () => {
  const { apply, state } = fixture();
  await apply(wanted(a));
  state.onWrite = (id) => {
    state.muted.delete(id);
    state.onRead = () => {
      throw Error();
    };
    throw Error();
  };
  assert.deepEqual(await apply(wanted()), restore);
  delete state.onWrite;
  delete state.onRead;
  assert.deepEqual(await apply(wanted(a)), {});
  assert.deepEqual(state.muted, wanted(a));
  assert.deepEqual(state.journal, [hash(a)]);
});

test("a restore Grid could not finish and the person completed is not taken for an unmute of the next view", async () => {
  const { apply, state } = fixture();
  await apply(wanted(a));
  state.onRead = () => {
    throw Error();
  };
  assert.deepEqual(await apply(wanted()), restore);
  delete state.onRead;
  state.muted.delete(a);
  assert.deepEqual(await apply(wanted(a)), {});
  assert.deepEqual(state.muted, wanted(a));
  assert.deepEqual(state.journal, [hash(a)]);
});
