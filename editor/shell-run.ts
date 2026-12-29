import type { Entry } from "./transcript";

export type ShellRun = {
  id: string;
  scope: string;
  ownerToken: string;
  activeTurn: string;
  from: string;
  to: string;
  first: string;
  count: number;
  drop: number;
  revision: number;
  rows: Entry[];
};

const runFields = new Set([
  "id",
  "scope",
  "ownerToken",
  "activeTurn",
  "from",
  "to",
  "first",
  "count",
  "drop",
  "revision",
  "rows",
]);
const rowFields = new Set([
  "kind",
  "name",
  "itemId",
  "turn",
  "state",
  "sequence",
  "revision",
  "detail",
  "output",
]);
const primary = new Set(["message", "tool", "error", "approval", "question"]);

function only(value: object, fields: Set<string>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return false;
  for (const field of Reflect.ownKeys(value)) {
    if (typeof field !== "string" || !fields.has(field)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor?.enumerable || !("value" in descriptor)) return false;
  }
  return true;
}

function identifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    value.trim() === value &&
    !/[\x00-\x1f\x7f]/.test(value)
  );
}

function text(value: unknown, limit: number) {
  return (
    value === undefined ||
    (typeof value === "string" && value.length <= limit && !value.includes("\0"))
  );
}

function shell(
  row: Entry,
  turn: string,
  state: "running" | "completed",
): row is Entry & { itemId: string; revision: number } {
  return (
    only(row, rowFields) &&
    row.kind === "tool" &&
    row.name === "shell" &&
    row.turn === turn &&
    row.state === state &&
    identifier(row.itemId) &&
    Number.isSafeInteger(row.sequence) &&
    row.revision !== undefined &&
    Number.isSafeInteger(row.revision) &&
    row.revision >= 1 &&
    text(row.detail, 6000) &&
    text(row.output, 12000)
  );
}

// The cell checks the session, owner, scope, active turn and live revision.
// Any mismatch with the exact history window requires a fresh read.
export function applyShellRun(entries: Entry[], run: ShellRun): Entry[] | undefined {
  if (
    !Array.isArray(entries) ||
    entries.length < 1 ||
    entries.length > 100 ||
    !only(run, runFields) ||
    !identifier(run.id) ||
    !identifier(run.ownerToken) ||
    !identifier(run.scope) ||
    !identifier(run.activeTurn) ||
    !identifier(run.from) ||
    !identifier(run.to) ||
    run.from === run.to ||
    run.count !== entries.length ||
    run.first !== entries[0]?.itemId ||
    !Array.isArray(run.rows) ||
    run.rows.length < 2 ||
    run.rows.length > 33 ||
    run.drop !== Math.max(0, entries.length + run.rows.length - 1 - 100)
  )
    return;

  // Include expired rows in the collision check. A shifted window cannot
  // authorize another command with an ID that just rolled off the front.
  const ids = new Set<string>();
  const next: Entry[] = [];
  let sequence = -1;
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i];
    if (
      !row ||
      !primary.has(row.kind) ||
      row.agentKey ||
      row.pending ||
      !identifier(row.itemId) ||
      ids.has(row.itemId) ||
      row.sequence === undefined ||
      !Number.isSafeInteger(row.sequence) ||
      row.sequence <= sequence
    )
      return;
    ids.add(row.itemId);
    sequence = row.sequence;
    if (i >= run.drop && i < entries.length - 1) next.push(row);
  }

  const tip = entries[entries.length - 1];
  if (!shell(tip, run.activeTurn, "running") || tip.revision !== run.revision) return;
  for (let i = 0; i < run.rows.length; i++) {
    const row = run.rows[i];
    const state = i === run.rows.length - 1 ? "running" : "completed";
    if (!shell(row, run.activeTurn, state) || row.sequence !== sequence + i) return;
    if (i === 0) {
      if (
        row.itemId !== tip.itemId ||
        row.detail !== tip.detail ||
        row.revision <= run.revision ||
        (tip.output && !row.output)
      )
        return;
    } else {
      if (ids.has(row.itemId)) return;
      ids.add(row.itemId);
    }
    next.push({ ...row });
  }
  return next;
}
