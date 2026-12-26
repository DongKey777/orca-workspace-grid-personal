import { readManualOrder, sameManualOrder } from "./manual-order";
import type { SessionOrder, SidebarView } from "./protocol";
import { frameBudget, readWithRetry, retryAfter } from "./requests";

export const orderKey = "grid.sessions.order.v1";
export const followOrca: SessionOrder = {
  sortBy: "orca",
  groupBy: "orca",
  projectOrderBy: "orca",
  workingFirst: false,
};

export type ListSettings = { order: SessionOrder; view: SidebarView };
export const initialSettings: ListSettings = { order: followOrca, view: {} };

export function readSessionOrder(raw: unknown): SessionOrder {
  if (typeof raw !== "string" || raw.length > 256 * 1024) return followOrca;
  try {
    const value = JSON.parse(raw);
    const { sortBy, groupBy, projectOrderBy, workingFirst } = value;
    const manual = readManualOrder(value.manual);
    return {
      sortBy: ["name", "smart", "recent", "repo", "manual"].includes(sortBy) ? sortBy : "orca",
      groupBy: ["none", "workspace-status", "pr-status", "repo"].includes(groupBy)
        ? groupBy
        : "orca",
      projectOrderBy: ["manual", "recent"].includes(projectOrderBy) ? projectOrderBy : "orca",
      workingFirst: workingFirst === true,
      ...(manual ? { manual } : {}),
    };
  } catch {
    return followOrca;
  }
}

const settings = ["sortBy", "groupBy", "projectOrderBy", "workingFirst"] as const;
const categories = ["projects", "workspaces", "chats"] as const;
type Field = (typeof settings)[number] | (typeof categories)[number];

function changes(before: SessionOrder, after: SessionOrder) {
  const changed: Field[] = settings.filter((key) => before[key] !== after[key]);
  for (const key of categories) {
    const a = before.manual?.[key];
    const b = after.manual?.[key];
    if (a !== b && !sameManualOrder({ [key]: a }, { [key]: b })) changed.push(key);
  }
  return changed;
}

function merge(saved: SessionOrder, local: SessionOrder, edits: ReadonlyMap<Field, number>) {
  const next = { ...saved };
  for (const key of settings) {
    if (edits.has(key)) Object.assign(next, { [key]: local[key] });
  }
  const manual = { ...saved.manual };
  for (const key of categories) {
    if (!edits.has(key)) continue;
    if (local.manual?.[key]) manual[key] = local.manual[key];
    else delete manual[key];
  }
  if (Object.keys(manual).length) next.manual = manual;
  else delete next.manual;
  return next;
}

type Store = {
  get(key: string): Promise<unknown>;
  set(key: string, value: string): Promise<void>;
  onDidChange(listener: (change: { key: string }) => void): { dispose(): void };
};

export function sessionPreference(
  store: Store,
  render: (order: SessionOrder) => void,
  failed: () => void,
  budget = frameBudget,
) {
  let order = followOrca;
  let saved: SessionOrder | undefined;
  const edits = new Map<Field, number>();
  let version = 0;
  let pendingRead: number | undefined = 0;
  let busy = false;
  let disposed = false;

  function display(next: SessionOrder) {
    order = next;
    render(next);
  }

  function receive(incoming: SessionOrder, at: number) {
    if (at !== pendingRead) {
      saved ??= incoming;
      return;
    }
    if (saved) {
      for (const key of changes(saved, incoming)) {
        if ((edits.get(key) ?? 0) < at) edits.delete(key);
      }
    }
    saved = incoming;
    pendingRead = undefined;
    const next = edits.size ? merge(saved, order, edits) : saved;
    if (edits.size && !changes(saved, next).length) edits.clear();
    if (changes(order, next).length) display(next);
  }

  async function sync() {
    if (busy || disposed) return;
    busy = true;
    let refusals = 0;
    try {
      while (!disposed) {
        if (pendingRead !== undefined) {
          const at = pendingRead;
          let raw: unknown;
          try {
            raw = await readWithRetry(() => {
              budget.spend();
              return store.get(orderKey);
            });
          } catch {
            if (at !== pendingRead) continue;
            if (!disposed && edits.size) failed();
            return;
          }
          if (!disposed) receive(readSessionOrder(raw), at);
          continue;
        }
        if (!edits.size) return;
        const current = order;
        const at = version;
        try {
          budget.spend();
          await store.set(orderKey, JSON.stringify(current));
          saved = current;
          for (const [key, when] of edits) if (when <= at) edits.delete(key);
          refusals = 0;
        } catch (error) {
          if (disposed) return;
          if (current !== order) {
            refusals = 0;
            continue;
          }
          const wait = retryAfter(error);
          if (wait === undefined || refusals++ >= 2) {
            failed();
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, wait || 500));
        }
      }
    } finally {
      busy = false;
    }
  }

  const watcher = store.onDidChange(({ key }) => {
    if (key !== orderKey) return;
    pendingRead = ++version;
    void sync();
  });
  void sync();
  return {
    change(next: SessionOrder) {
      if (disposed) return;
      const fields = changes(order, next);
      if (!fields.length && pendingRead === undefined && !edits.size) return;
      const touched = next === followOrca ? [...settings, ...categories] : fields;
      const at = ++version;
      for (const key of touched) edits.set(key, at);
      if (fields.length) display(next);
      if (edits.size) void sync();
    },
    dispose() {
      disposed = true;
      watcher.dispose();
    },
  };
}
