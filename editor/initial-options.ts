import type { SessionOptions } from "./options";
import { readWithRetry, requestSlot } from "./requests";

type Request = {
  id: string;
  ownerToken: string;
  scope: string;
  current: () => boolean;
  finish: (settings?: SessionOptions | null) => void;
};

type Batch = { entries: Request[]; timer?: number };
let waiting: Batch | undefined;

export function initialOptions(id: string, ownerToken: string, scope: string, current: () => boolean) {
  return new Promise<SessionOptions | null | undefined>((finish) => {
    waiting ??= { entries: [], timer: window.setTimeout(flushInitialOptions, 105) };
    waiting.entries.push({ id, ownerToken, scope, current, finish });
  });
}

export function prioritizeOptions(id: string | null) {
  if (!waiting) return;
  const index = waiting.entries.findIndex((entry) => entry.id === id && entry.current());
  if (index < 0) return;
  const [selected] = waiting.entries.splice(index, 1);
  selected.finish();
  if (!waiting.entries.length) {
    window.clearTimeout(waiting.timer);
    waiting = undefined;
  }
}

export async function flushInitialOptions() {
  if (waiting?.timer === undefined) return;
  const group = waiting;
  window.clearTimeout(group.timer);
  group.timer = undefined;
  const ready = () => group.entries.filter((entry) => entry.current());
  const results = await readWithRetry(async () => {
    let admitted = false;
    await requestSlot(() => {
      admitted = ready().length >= 2;
      return admitted;
    });
    if (waiting === group) waiting = undefined;
    if (!admitted) return;
    const items = ready().map(({ id, ownerToken, scope }) => ({ id, ownerToken, scope }));
    if (items.length < 2) return;
    return orca.plugin.request("grid.initialOptions", { items });
  }).catch(() => undefined);
  const items = Array.isArray(results?.items) ? results.items : [];
  const refused = Array.isArray(results?.refused) ? results.refused : [];
  for (const { id, ownerToken, scope, finish } of group.entries) {
    if (refused.includes(id)) finish(null);
    else finish(items.find((item) =>
      item?.id === id && item.ownerToken === ownerToken && item.scope === scope,
    )?.settings);
  }
}
