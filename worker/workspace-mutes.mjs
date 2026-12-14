import { createHash } from "node:crypto";

const limit = 256;
const digest = (id) => createHash("sha256").update(id).digest("hex");

function checked(ids) {
  if (!(ids instanceof Set)) throw Error();
  for (const id of ids)
    if (typeof id !== "string" || !id || !id.isWellFormed()) throw Error();
  return ids;
}

export function createWorkspaceMutes({ read, write, load, save }) {
  let owned;
  let recovering = false;
  let dirty = false;
  const exempt = new Set();
  // Writes whose outcome Orca never confirmed. The next read settles them, not as a manual change.
  const unconfirmed = new Set();
  // Owned keys Grid set out to restore. Finding one unmuted later finishes that restore.
  const leaving = new Set();

  async function persist(reservation) {
    dirty = true;
    const hashes = [...owned];
    if (reservation) hashes.push(reservation);
    if ((await save(hashes)) === false) throw Error();
    dirty = !!reservation;
  }

  async function change(key, id, muted) {
    unconfirmed.add(key);
    let result;
    try {
      result = checked(await write(id, muted));
    } catch {
      // A lost response cannot tell us whether the host committed the change.
      result = checked(await read());
    }
    unconfirmed.delete(key);
    return result;
  }

  async function apply(wanted, stillCurrent = () => true) {
    let issue = "restore";
    try {
      if (!owned) {
        const saved = await load();
        if (!Array.isArray(saved) || saved.length > limit) return { issue };
        for (const key of saved)
          if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) return { issue };
        owned = new Set(saved);
        recovering = owned.size > 0;
      }
      // A failed save may have landed. First reconcile the ledger with confirmed ownership.
      if (dirty) await persist();
      if (stillCurrent() !== true) return {};
      if (checked(wanted).size > limit) return { issue: "unavailable" };
      const desired = new Map();
      for (const id of wanted) desired.set(digest(id), id);
      for (const key of exempt) if (!desired.has(key)) exempt.delete(key);
      if (!owned.size && !desired.size) return {};

      function observe(muted) {
        for (const [key, id] of desired) {
          if (unconfirmed.delete(key) && !muted.has(id)) {
            if (owned.delete(key)) dirty = true;
            leaving.delete(key);
            continue;
          }
          if (muted.has(id)) {
            if (!owned.has(key)) exempt.add(key);
          } else if (!recovering && owned.delete(key)) {
            if (!leaving.has(key)) exempt.add(key);
            dirty = true;
          }
          leaving.delete(key);
        }
      }

      const retiring = [...owned].filter((key) => recovering || !desired.has(key));
      for (const key of retiring) leaving.add(key);
      issue = retiring.length ? "restore" : "unavailable";
      let muted = checked(await read());
      if (stillCurrent() !== true) return {};
      observe(muted);
      issue = "restore";
      if (retiring.length) {
        const active = new Map();
        for (const id of muted) {
          const key = digest(id);
          if (owned.has(key)) active.set(key, id);
        }
        for (const key of retiring) {
          const id = active.get(key);
          if (id && muted.has(id)) {
            if (stillCurrent() !== true) break;
            muted = await change(key, id, false);
            observe(muted);
            if (muted.has(id)) continue;
          }
          owned.delete(key);
          leaving.delete(key);
          dirty = true;
        }
      }
      if (dirty) await persist();
      if (stillCurrent() !== true) return {};
      if (retiring.some((key) => owned.has(key))) return { issue };
      recovering = false;

      for (const [key, id] of desired) {
        if (stillCurrent() !== true) break;
        if (owned.has(key) || exempt.has(key)) continue;
        issue = "unavailable";
        await persist(key);
        try {
          if (stillCurrent() !== true) return {};
          muted = checked(await read());
          dirty = false;
          observe(muted);
          if (stillCurrent() !== true) return {};
          if (exempt.has(key)) continue;
          owned.add(key);
        } finally {
          if (!owned.has(key)) {
            issue = "restore";
            await persist();
            issue = "unavailable";
          }
        }
        muted = await change(key, id, true);
        const success = muted.has(id);
        if (!success) dirty = owned.delete(key);
        observe(muted);
        issue = "restore";
        if (dirty) await persist();
        if (!success) return { issue: "unavailable" };
      }
      return {};
    } catch {
      return { issue };
    }
  }

  return {
    apply,
    recover: () => apply(new Set()),
    needsRestore: () => !owned || dirty || owned.size > 0,
  };
}
