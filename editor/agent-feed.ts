import { element, markdown } from "./markdown";
import { requestSlot } from "./requests";
import { pageHidden } from "./visible-workspaces";
import type { Entry } from "./transcript";
import type { AgentGroup, HistoryContext } from "./transcript-details";

type Page = { entries: Entry[]; next?: number };
declare module "orca" {
  interface PluginRequests {
    "grid.agentRows": {
      input: HistoryContext & { token: string; offset: number };
      output: Page;
    };
  }
}

function available(box: HTMLDetailsElement) {
  return box.isConnected && !box.closest(".pane[hidden]") &&
    !document.hidden && (!pageHidden() || document.hasFocus());
}

// Do not detach unchanged steps or summaries. They can contain an expanded
// output, a live selection or the focused control in a worker-dock disclosure.
export function reconcile(parent: HTMLElement, nodes: HTMLElement[]) {
  const keep = new Set(nodes);
  for (const child of Array.from(parent.children))
    if (!keep.has(child as HTMLElement)) child.remove();
  nodes.forEach((node, i) => {
    if (node !== parent.children[i]) parent.insertBefore(node, parent.children[i] ?? null);
  });
}

type Step = { row: Entry; node: HTMLElement };
type RowId = string | number;
type Draw = (row: Entry, context?: HistoryContext) => HTMLElement;
let version = 0;
const feeds = new WeakMap<HTMLElement, AgentFeed>();

class AgentFeed {
  private signature?: string;
  private steps = new Map<RowId, Step>();
  private pages = new Map<string, Page>();
  private reading?: { controller: AbortController; done: Promise<void> };
  private search?: AbortSignal;
  private label = "";
  private body?: HTMLElement;
  private notice?: HTMLElement;

  constructor(
    private box: HTMLDetailsElement,
    private group: AgentGroup,
    private context: HistoryContext | undefined,
    private draw: Draw,
  ) {
    box.ontoggle = () => this.toggle();
  }

  update(group: AgentGroup, label: string) {
    if (this.label !== label) {
      this.label = label;
      const status = this.body?.querySelector(".agent-status");
      if (status) status.textContent = label;
    }
    const signature = JSON.stringify([group.rows.map((row) => row.agentFeed ?? row), group.info?.result]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.group = group;
    this.cancel();
    this.box.dataset.agentPending = String(++version);
    if (!this.open()) {
      this.clearBody();
    } else {
      // Keep the previous disclosure in place while the first new page is
      // in transit. Search must ignore only this superseded content.
      if (this.body?.firstChild) this.box.dataset.agentStale = "";
      const tokens = new Set(group.rows.map((row) => row.agentFeed));
      for (const token of this.pages.keys()) if (!tokens.has(token)) this.pages.delete(token);
      void this.load().catch(() => {});
    }
  }

  private open() {
    return this.box.open && !this.box.parentElement?.closest(".agent-cluster:not([open])");
  }

  cancel() {
    this.reading?.controller.abort();
    this.reading = undefined;
    this.body?.removeAttribute("aria-busy");
    this.notice?.remove();
  }

  toggle() {
    if (this.open()) {
      delete this.box.dataset.agentSearch;
      void this.load().catch(() => {});
    } else if (!this.search || this.search.aborted) this.cancel();
  }

  async find(signal: AbortSignal) {
    signal.throwIfAborted();
    if (!this.body && !this.box.open) this.box.dataset.agentSearch = "";
    this.search = signal;
    const stop = () => {
      if (this.search === signal && !this.open()) this.cancel();
    };
    signal.addEventListener("abort", stop, { once: true });
    try {
      await this.load();
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", stop);
      if (this.search === signal) this.search = undefined;
    }
  }

  private clearBody() {
    this.body?.remove();
    this.body = this.notice = undefined;
    this.steps.clear();
    this.pages.clear();
    delete this.box.dataset.agentSearch;
    delete this.box.dataset.agentStale;
  }

  releaseSearch() {
    this.cancel();
    this.clearBody();
    this.box.dataset.agentPending = String(++version);
  }

  private async page(token: string, offset: number, signal: AbortSignal) {
    if (!this.context?.id || !this.context.scope) throw Error("conflict");
    const current = () => !signal.aborted && available(this.box);
    await requestSlot(current);
    if (!current()) throw Error("cancelled");
    const page: Page = await orca.plugin.request(
      "grid.agentRows",
      { ...this.context, token, offset },
      { signal },
    );
    if (!current()) throw Error("cancelled");
    if (
      !page.entries.length ||
      page.entries.some((row) =>
        row.kind !== "subagent" || row.agentKey !== this.group.key || !row.itemId || row.agentFeed
      ) ||
      (page.next !== undefined && (!Number.isSafeInteger(page.next) || page.next <= offset))
    ) throw Error("conflict");
    return page;
  }

  private async rows(signal: AbortSignal, body: HTMLElement, notice: HTMLElement) {
    const byId = new Map<RowId, Entry>();
    let failed = false;
    // A manual older page and the live window can cover the same child.
    function merge(entry: Entry) {
      const id = entry.itemId ?? byId.size;
      const prior = byId.get(id);
      if (!prior || (entry.revision ?? 0) >= (prior.revision ?? 0)) byId.set(id, entry);
    }
    for (const row of this.group.rows) {
      const token = row.agentFeed;
      if (!token) {
        merge(row);
        continue;
      }
      // A token identifies an immutable range. Only resume the offset for
      // that token. A live replacement can change even its first record.
      let page = this.pages.get(token);
      if (!page) {
        page = { entries: [], next: 0 };
        this.pages.set(token, page);
      }
      page.entries.forEach(merge);
      while (page.next !== undefined) {
        let part: Page;
        try {
          part = await this.page(token, page.next, signal);
        } catch (error) {
          if (signal.aborted || !available(this.box)) throw error;
          failed = true;
          break;
        }
        signal.throwIfAborted();
        page.entries.push(...part.entries);
        page.next = part.next;
        part.entries.forEach(merge);
        // A running child may supersede the token before the last page.
        // Show confirmed progress without shrinking an existing disclosure.
        if (page.next !== undefined && this.open() && byId.size >= this.steps.size)
          this.show(body, byId, notice);
      }
    }
    return { rows: byId, failed };
  }

  private show(body: HTMLElement, rows: Map<RowId, Entry>, notice?: HTMLElement) {
    const steps = new Map<RowId, Step>();
    const nodes: HTMLElement[] = [];
    const ordered = [...rows];
    if (this.pages.size > 1) ordered.sort(([, a], [, b]) => (a.sequence ?? 0) - (b.sequence ?? 0));
    for (const [id, row] of ordered) {
      const old = this.steps.get(id);
      const node = old && (old.row === row || JSON.stringify(old.row) === JSON.stringify(row))
        ? old.node : this.draw(row, this.context);
      const step = { row, node };
      steps.set(id, step);
      nodes.push(step.node);
    }
    this.steps = steps;
    const result = this.group.info?.result;
    if (!notice && result && ![...rows.values()].some((row) => row.text === result)) {
      const summary = element("div", "agent-step prose");
      markdown(summary, result);
      nodes.push(summary);
    }
    nodes.push(notice ?? element("span", "agent-status agent-verb", this.label));
    const detail: { restore?: () => void } = {};
    if (this.open())
      this.box.dispatchEvent(new CustomEvent("grid-agent-layout", { bubbles: true, detail }));
    reconcile(body, nodes);
    delete this.box.dataset.agentStale;
    detail.restore?.();
  }

  private async load() {
    if (!this.box.hasAttribute("data-agent-pending")) return;
    if (this.reading) return this.reading.done;
    if (!available(this.box)) throw Error("cancelled");
    const controller = new AbortController();
    const { signal } = controller;
    const body = this.body ??= element("div", "agent-feed");
    const notice = this.notice ??= element("div", "agent-verb");
    const retry = !!notice.querySelector("button");
    if (!body.parentElement) this.box.append(body);
    body.setAttribute("aria-busy", "true");
    notice.setAttribute("role", "status");
    notice.textContent = "활동을 불러오는 중…";
    body.append(notice);
    const done = this.rows(signal, body, notice).then(({ rows, failed }) => {
      signal.throwIfAborted();
      if (!available(this.box)) throw Error("cancelled");
      if (failed) {
        const button = element("button", "read-entire", "다시 불러오기");
        button.type = "button";
        button.onclick = () => {
          this.box.querySelector("summary")?.focus({ preventScroll: true });
          this.toggle();
        };
        notice.replaceChildren("활동을 불러오지 못했어요. ", button);
        this.show(body, rows, notice);
        throw Error("unavailable");
      }
      this.show(body, rows);
      delete this.box.dataset.agentPending;
      if (retry) this.box.dispatchEvent(new Event("agentloaded", { bubbles: true }));
    }).finally(() => {
      if (signal.aborted) return;
      this.reading = undefined;
      body.removeAttribute("aria-busy");
    });
    this.reading = { controller, done };
    return done;
  }
}

export function bindAgentFeed(
  panel: HTMLDetailsElement,
  group: AgentGroup,
  context: HistoryContext | undefined,
  label: string,
  draw: Draw,
) {
  const feed = feeds.get(panel) ?? new AgentFeed(panel, group, context, draw);
  feeds.set(panel, feed);
  feed.update(group, label);
}

export function toggleAgentMembers(cluster: HTMLElement) {
  for (const panel of cluster.querySelectorAll<HTMLElement>(".agent-log[open]"))
    feeds.get(panel)?.toggle();
}

export function clearAgentLoads(stream: HTMLElement) {
  feeds.get(stream)?.cancel();
  for (const panel of stream.querySelectorAll<HTMLElement>("[data-agent-pending]"))
    feeds.get(panel)?.cancel();
}

export function resumeAgentLoads(stream: HTMLElement) {
  for (const panel of stream.querySelectorAll<HTMLElement>(".agent-log[open][data-agent-pending]"))
    feeds.get(panel)?.toggle();
}

export async function loadAgentSearch(panel: HTMLElement, signal: AbortSignal) {
  await feeds.get(panel)?.find(signal);
}

export function releaseAgentSearch(stream: HTMLElement) {
  for (const panel of stream.querySelectorAll<HTMLElement>("[data-agent-search]:not([open])"))
    feeds.get(panel)?.releaseSearch();
}
