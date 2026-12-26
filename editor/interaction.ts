import type { Session } from "./protocol";
import type { Entry } from "./transcript";
export { dragCss, dragTitle } from "./pane-drag";

type Activity = Pick<Session, "state" | "updatedAt">;

export function sessionStamp(row: Activity) {
  return row.updatedAt + "-" + row.state;
}

export function paneStatus(
  row: Activity,
  history: { state: string; stamp: string } | undefined,
  unreadFrom: number | undefined,
) {
  if (row.state === "waiting" || row.state === "blocked" || row.state === "failed") return row.state;
  const state = history?.stamp === sessionStamp(row) ? history.state : row.state;
  return unreadFrom !== undefined && (state === "done" || state === "idle") ? "finished" : state;
}

// A marker belongs to the missed journal row, not to its index in a sliding tail.
function received(row: Entry) {
  return row.role !== "user" || (row.recallable === false && !row.steering);
}

function grew(before: Entry, after: Entry) {
  return (
    (after.text?.length ?? 0) > (before.text?.length ?? 0) ||
    (after.output?.length ?? 0) > (before.output?.length ?? 0) ||
    (after.detail?.length ?? 0) > (before.detail?.length ?? 0) ||
    (after.images?.length ?? 0) > (before.images?.length ?? 0)
  );
}

export function firstNew(previous: Entry[], next: Entry[], missed?: number) {
  if (!next.length) return undefined;
  const anchor = missed === undefined ? undefined : previous[missed];
  const first = (at: number) => {
    const idx = next.findIndex((row, i) => i >= at && received(row));
    return idx < 0 ? undefined : idx;
  };
  if (!previous.length) return first(0);
  if (next[0].itemId && previous[0].itemId) {
    if (anchor?.itemId) {
      const index = next.findIndex((row) => row.itemId === anchor.itemId);
      if (index >= 0) return index;
      if (anchor.sequence != null) {
        const at = next.findIndex(
          (row) => row.sequence != null && row.sequence >= anchor.sequence!,
        );
        if (at >= 0) return first(at);
      }
      return first(0);
    }
    const known = new Map(previous.map((row) => [row.itemId, row]));
    const end = previous.at(-1)?.sequence;
    const idx = next.findIndex((row) => {
      if (!received(row)) return false;
      const prior = known.get(row.itemId);
      if (prior) return grew(prior, row);
      return row.sequence == null || end == null || row.sequence >= end;
    });
    return idx < 0 ? undefined : idx;
  }
  const prior = previous.map((v) => JSON.stringify(v)),
    incoming = next.map((v) => JSON.stringify(v));
  for (let n = Math.min(prior.length, incoming.length); n > 0; n--) {
    if (incoming[0] !== prior[prior.length - n]) continue;
    if (incoming.slice(0, n).every((v, i) => v === prior[prior.length - n + i]))
      return first(missed === undefined ? n : Math.max(0, missed + n - prior.length));
  }
  if (anchor) return first(0);
  // A state-only transition on a running tool is not a new message.
  const idx = next.findIndex(
    (row, i) =>
      received(row) &&
      (row.kind !== "tool" ? incoming[i] !== prior[i] : !!previous[i] && grew(previous[i], row)),
  );
  return idx < 0 ? undefined : idx;
}
