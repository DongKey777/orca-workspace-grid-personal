import { moveWorktreeIdsWithinGroup } from "./native-commands.mjs";
import type { ManualOrder, Session, SessionOrder } from "./protocol";
import type { Project, Worktree } from "./session-tree";

type Kind = keyof ManualOrder;
const budgets = { projects: 32 * 1024, workspaces: 112 * 1024, chats: 108 * 1024 };
const kinds = Object.keys(budgets) as Kind[];
const hash = /^[a-f0-9]{24}$/;
function valid(kind: Kind, id: unknown): id is string {
  return (
    typeof id === "string" &&
    (kind === "chats"
      ? /^[A-Za-z0-9_-]{8,128}$/.test(id) && !id.startsWith("term_")
      : hash.test(id))
  );
}

export function manualId(kind: Kind, row: Project | Worktree | Session) {
  if ("id" in row) return kind === "chats" && valid(kind, row.id) ? row.id : undefined;
  if (row.kind === "project")
    return kind === "projects" ? /^\["([a-f0-9]{24})"\]$/.exec(row.key)?.[1] : undefined;
  const id = row.info?.workspaceId ?? row.children[0]?.workspaceId;
  return kind === "workspaces" && valid(kind, id) ? id : undefined;
}

// Orca stores the JSON text as a string, with escaped quotes around each ASCII ID.
const cost = (id: string) => id.length + 5;
export function canOrder(kind: Kind, ids: unknown): ids is readonly string[] {
  if (!Array.isArray(ids) || ids.length < 2) return false;
  let room = budgets[kind];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!valid(kind, id) || seen.has(id)) return false;
    room -= cost(id);
    if (room < 0) return false;
    seen.add(id);
  }
  return true;
}

export function readManualOrder(value: unknown): ManualOrder | undefined {
  if (!value || typeof value !== "object") return;
  const result: ManualOrder = {};
  for (const kind of kinds) {
    const ids = (value as Record<Kind, unknown>)[kind];
    if (canOrder(kind, ids)) result[kind] = ids;
  }
  return Object.keys(result).length ? result : undefined;
}

function sameIds(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

export function sameManualOrder(a?: ManualOrder, b?: ManualOrder) {
  return a === b || kinds.every((kind) => sameIds(a?.[kind] ?? [], b?.[kind] ?? []));
}

function replaceSlots(
  previous: readonly string[],
  next: readonly string[],
  keys: ReadonlySet<string>,
) {
  let slot = 0;
  const merged = previous.map((id) => (keys.has(id) ? next[slot++] : id));
  merged.push(...next.slice(slot));
  return merged;
}

export function moveInList(
  order: SessionOrder,
  kind: Kind,
  keys: readonly string[],
  from: string,
  dropIndex: number,
  siblings: readonly string[] = keys,
): SessionOrder {
  if (
    !Number.isInteger(dropIndex) ||
    dropIndex < 0 ||
    dropIndex > keys.length ||
    !canOrder(kind, siblings) ||
    !keys.includes(from)
  )
    return order;
  const visible = new Set(keys);
  if (
    siblings !== keys &&
    !sameIds(
      keys,
      siblings.filter((id) => visible.has(id)),
    )
  )
    return order;
  const moved = moveWorktreeIdsWithinGroup(keys, [from], dropIndex);
  if (sameIds(keys, moved)) return order;

  const group = siblings.length === keys.length ? moved : replaceSlots(siblings, moved, visible);
  const saved = order.manual?.[kind] ?? [];
  const scope = new Set(group);
  const merged = replaceSlots(saved, group, scope);
  let excess = merged.reduce((total, id) => total + cost(id), 0) - budgets[kind];
  const kept =
    excess <= 0
      ? merged
      : merged.filter((id) => {
          if (excess <= 0 || scope.has(id)) return true;
          excess -= cost(id);
          return false;
        });
  const mode = kind === "projects" ? "projectOrderBy" : "sortBy";
  return { ...order, [mode]: "manual", manual: { ...order.manual, [kind]: kept } };
}
