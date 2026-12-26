import { boardTree, type Board } from "./board";
import { frameBudget, readWithRetry, retryAfter } from "./requests";
import { flat, readTile } from "./tiling";

type Store = {
  get(key: string): Promise<unknown>;
  set(key: string, widths: number[]): Promise<void>;
};

const widthKey = (layout: string, count: number) => layout + ".widths." + count;

export function columnWidths(store: Store, budget = frameBudget) {
  const pending = new Map<string, { widths: number[]; writing: boolean }>();

  async function remember(layout: string, before: Board, next: Board) {
    const count = before.slots.length;
    if (count < 2 || (count === next.slots.length && flat(boardTree(next)))) return;
    const row = boardTree(before);
    if (typeof row === "number" || !flat(row)) return;
    const key = widthKey(layout, count);
    const writing = pending.get(key)?.writing;
    pending.set(key, { widths: row.parts.map(([width]) => width), writing: true });
    if (writing) return;
    let retries = 0;
    while (pending.has(key)) {
      const save = pending.get(key)!;
      try {
        budget.spend();
        await store.set(key, save.widths);
      } catch (error) {
        if (save !== pending.get(key)) continue;
        const wait = retryAfter(error);
        if (wait === undefined || retries++ >= 2) {
          save.writing = false;
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, wait || 500));
        continue;
      }
      if (save === pending.get(key)) pending.delete(key);
    }
  }

  async function read(layout: string, count: number) {
    const key = widthKey(layout, count);
    const widths =
      pending.get(key)?.widths ??
      (await readWithRetry(() => {
        budget.spend();
        return store.get(key);
      }));
    if (!Array.isArray(widths) || widths.length !== count) return;
    return readTile({ axis: "x", parts: widths.map((width, i) => [width, i]) }, count);
  }

  return { remember, read };
}
