import type { Session } from "./protocol";

type Row = Pick<Session, "state" | "updatedAt">;

/** What Grid remembers about tabs while it is open: when each was shown, and what it did unseen. */
export function createTabMemory() {
  // The one shown last comes last.
  const shown = new Set<string>();
  // Background tabs that were working, with their row in the session list at that time.
  const working = new Map<string, Row | undefined>();
  const finished = new Set<string>();
  const failed = new Set<string>();
  return {
    show(ids: Iterable<string>) {
      for (const id of ids) {
        shown.delete(id);
        shown.add(id);
        working.delete(id);
        finished.delete(id);
        failed.delete(id);
      }
    },
    /** A message from a tab out of sight did not get through. */
    fail(id: string) {
      failed.add(id);
    },
    /** A tab that was still working left the screen. */
    leaveWorking(id: string, row?: Row) {
      working.set(id, row);
    },
    /** The session list has a new row for a background tab. */
    observe(id: string, row: Row) {
      const ended = row.state === "done" || row.state === "idle";
      if (!ended) finished.delete(id);
      if (row.state === "working") {
        working.set(id, row);
        return;
      }
      if (!working.has(id)) return;
      const before = working.get(id);
      // The pane knew about the work earlier than the list does.
      if (before && before.state !== "working" && before.updatedAt === row.updatedAt) return;
      working.delete(id);
      if (ended) finished.add(id);
    },
    finished: (id: string) => finished.has(id),
    failed: (id: string) => failed.has(id),
    /** The one of these that was on screen last. */
    latest(ids: readonly string[]) {
      let last: string | undefined;
      for (const id of shown) if (ids.includes(id)) last = id;
      return last;
    },
  };
}

/** The entries to give up, oldest first, so that `limit` stay. Busy ones always stay. */
export function surplus<T>(
  kept: ReadonlyMap<string, T>,
  limit: number,
  busy: (item: T) => boolean,
) {
  let over = kept.size - limit;
  return [...kept].filter(([, item]) => over > 0 && !busy(item) && over-- > 0);
}
