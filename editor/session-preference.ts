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
  let version = 0;
  let saving = false;
  let pendingRead = false;
  let synced = false;
  let disposed = false;

  function apply(next: SessionOrder) {
    if (
      next.sortBy === order.sortBy &&
      next.groupBy === order.groupBy &&
      next.projectOrderBy === order.projectOrderBy &&
      next.workingFirst === order.workingFirst &&
      sameManualOrder(next.manual, order.manual)
    )
      return false;
    order = next;
    render(next);
    return true;
  }

  async function refresh() {
    const token = ++version;
    try {
      const raw = await readWithRetry(() => {
        budget.spend();
        return store.get(orderKey);
      });
      if (!disposed && version === token) {
        synced = true;
        apply(readSessionOrder(raw));
      }
    } catch {}
  }

  async function save() {
    saving = true;
    for (;;) {
      const current = order;
      const encoded = JSON.stringify(current);
      for (let attempt = 0; ; attempt++) {
        try {
          budget.spend();
          await store.set(orderKey, encoded);
          synced = current === order;
          break;
        } catch (error) {
          if (current !== order) break;
          const wait = retryAfter(error);
          if (wait === undefined || attempt >= 2) {
            if (!disposed) failed();
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, wait || 500));
          if (current !== order) break;
        }
      }
      if (current === order) break;
    }
    saving = false;
    if (!disposed && synced && pendingRead) void refresh();
    pendingRead = false;
  }

  const watcher = store.onDidChange(({ key }) => {
    if (key !== orderKey) return;
    if (saving) pendingRead = true;
    else void refresh();
  });
  void refresh();
  return {
    change(next: SessionOrder) {
      if (disposed || (!apply(next) && (synced || saving))) return;
      synced = false;
      version++;
      if (!saving) void save();
    },
    dispose() {
      disposed = true;
      watcher.dispose();
    },
  };
}
