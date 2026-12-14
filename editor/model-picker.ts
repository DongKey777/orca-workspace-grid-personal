import { mountPicker, type Pick } from "./native-picker.mjs";
import pickerStyles from "./native-picker-style.mjs";
import { element as el } from "./markdown";
import {
  descriptors,
  pickerEntry,
  type AgentEntry,
  type AgentRow,
  type PickerModels,
} from "./picker-data";
import { restorePick, type DraftPick, type PickValues } from "./drafts";
import type { SessionOptions } from "./options";
import { requestSlot } from "./requests";

export type PickerContext = {
  id: string;
  scope: string;
  settings: SessionOptions;
  pick?: DraftPick;
  queuedAgent?: string;
  working: boolean;
  writable: boolean;
};
export type PickerActions = {
  change: (values: PickValues, version: string) => Promise<void>;
  select: (pick: DraftPick | undefined) => void;
  load: (signal: AbortSignal) => Promise<SessionOptions>;
  focus: () => void;
  error: (note: string) => void;
};

type Listing = {
  row: AgentRow;
  reply?: PickerModels;
  state?: AgentEntry["catalogRead"];
  request?: AbortController;
  requestedEfforts?: Set<string>;
};

function ensureStyle() {
  if (document.querySelector("style[data-native-models]")) return;
  const sheet = el("style");
  sheet.dataset.nativeModels = "";
  sheet.textContent = pickerStyles;
  document.head.append(sheet);
}

export function createModelPicker(actions: PickerActions) {
  ensureStyle();
  const model = el("div", "model-trigger");
  model.hidden = true;
  let current: PickerContext | undefined;
  let open: AbortController | undefined;
  let agentSwitch: boolean | undefined;
  let agents = new Map<string, Listing>();
  let applying = false;

  function close() {
    open?.abort();
    open = undefined;
    for (const item of agents.values()) item.request?.abort();
  }

  function render() {
    if (!current) return picker.update(undefined);
    const { id, scope, settings, working, writable, pick, queuedAgent } = current;
    const active = settings.agent;
    const rows: Listing[] = [...agents.values()];
    for (const agent of [active, pick?.agent]) {
      if (agent && !agents.has(agent)) rows.push({ row: { agent, label: agent } });
    }
    picker.update({
      session: JSON.stringify([id, scope, active]),
      activeAgent: active,
      version: settings.version,
      snapshot: descriptors(settings, writable, agents.get(active)?.reply?.catalog),
      entries:
        agentSwitch === false && !pick
          ? undefined
          : rows.map(({ row, reply, state }) => pickerEntry(row, settings, reply, state)),
      switching: !writable || applying,
      isWorking: working,
      pendingSwitch: pick && { agent: pick.agent, ...pick.options },
      targetModelLabel: pick?.modelLabel,
      queuedSwitch: queuedAgent ? { agent: queuedAgent } : undefined,
    });
  }

  async function load(item: Listing, fresh: boolean, selectedModel?: string) {
    if (!current || !open) return;
    const { id, settings } = current;
    const { agent } = item.row;
    item.request?.abort();
    item.request = new AbortController();
    const signal = AbortSignal.any([open.signal, item.request.signal]);
    item.state = "pending";
    try {
      for (const delay of [0, 350, 800, 1600]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (signal.aborted) return;
        await requestSlot();
        signal.throwIfAborted();
        const result = await orca.plugin.request(
          "grid.picker",
          {
            id,
            action: "models",
            agent,
            ...(selectedModel
              ? { selectedModel }
              : fresh && !delay
                ? { relist: true as const }
                : {}),
          },
          { signal },
        );
        if (signal.aborted) return;
        if (
          !("catalog" in result) ||
          result.agent !== agent ||
          result.activeAgent !== settings.agent
        )
          throw Error("stale agent");
        if (result.catalog.listingInProgress && !result.catalog.models?.length) continue;
        item.reply = result;
        if (!result.catalog.listingInProgress) {
          item.state =
            result.catalog.origin === "unknown" && !result.catalog.unavailable
              ? "failed"
              : "settled";
          return;
        }
      }
      item.state = "failed";
    } catch {
      if (!signal.aborted) item.state = "failed";
    } finally {
      if (!signal.aborted) {
        item.request = undefined;
        render();
      }
    }
  }

  function refreshAgent(agent: string, selectedModel?: string) {
    const item = agents.get(agent);
    if (!item || !open || !current || applying) return;
    if (selectedModel) {
      const requested = (item.requestedEfforts ??= new Set());
      if (requested.has(selectedModel)) return;
      requested.add(selectedModel);
    } else {
      item.requestedEfforts?.clear();
    }
    void load(item, true, selectedModel);
    if (current.settings.agent === agent) void actions.load(open.signal).catch(() => {});
    render();
  }

  async function discover() {
    if (!current) return;
    close();
    open = new AbortController();
    const { signal } = open;
    const { id, settings } = current;
    const active = settings.agent;
    if (!settings.models.length) void actions.load(signal).catch(() => {});
    try {
      await requestSlot();
      signal.throwIfAborted();
      const menu = await orca.plugin.request("grid.picker", { id, action: "agents" }, { signal });
      if (signal.aborted || !("agents" in menu) || menu.activeAgent !== active) return;
      agentSwitch = menu.canSwitch;
      agents = new Map(menu.agents.map((row) => [row.agent, { row, state: "pending" }]));
      render();
      const items = [...agents.values()];
      const priority = current?.pick?.agent ?? active;
      items.sort((a, b) => Number(b.row.agent === priority) - Number(a.row.agent === priority));
      async function next() {
        while (items.length && !signal.aborted) await load(items.shift()!, false);
      }
      await Promise.all([next(), next(), next()]);
    } catch {
      if (signal.aborted) return;
      agents = new Map([[active, { row: { agent: active, label: active }, state: "failed" }]]);
      render();
    }
  }

  async function apply(choice: Pick, version: string) {
    const ctx = current;
    if (!ctx?.writable || applying || ctx.settings.version !== version) return false;
    const { agent, options, modelLabel } = choice;
    const active = ctx.settings.agent;
    if (choice.kind === "switch") {
      const item = agents.get(agent);
      if (!agentSwitch || !item) return false;
      const catalog = item.reply?.catalog;
      if (
        catalog?.unavailable ||
        (options?.model && !catalog?.models?.some((m) => m.id === options.model))
      ) {
        actions.error("이 에이전트에서 사용할 수 있는 모델을 다시 확인하세요.");
        return false;
      }
      const pick = restorePick({
        agent,
        pickedFromAgent: active,
        modelLabel,
        ...(options && Object.keys(options).length ? { options } : {}),
      });
      if (!pick) return false;
      actions.select(pick);
      return true;
    }
    if (agent !== active) return false;
    applying = true;
    try {
      if (options && Object.keys(options).length) {
        if (!ctx.settings.models.length && open) {
          const fresh = await actions.load(open.signal);
          if (fresh.agent !== active || fresh.model !== ctx.settings.model || !fresh.models.length)
            return false;
          version = fresh.version;
        }
        await actions.change(options, version);
      }
      if (
        current?.scope !== ctx.scope ||
        current?.id !== ctx.id ||
        current?.settings.agent !== active
      )
        return false;
      if (ctx.pick) actions.select(undefined);
      return true;
    } catch {
      if (current?.scope === ctx.scope && current.id === ctx.id) {
        actions.error("모델 설정을 다시 확인하세요.");
        if (open) void actions.load(open.signal).catch(() => {});
      }
      return false;
    } finally {
      applying = false;
      render();
    }
  }

  const picker = mountPicker(model, {
    pick: apply,
    onOpen: discover,
    onClose: close,
    onDemand: refreshAgent,
    focusComposer: actions.focus,
    onError: () => actions.error("모델 설정을 확인하지 못했어요."),
  });
  function update(next?: PickerContext) {
    const prev = current;
    if (prev === next) return;
    if (
      prev &&
      next &&
      prev.id === next.id &&
      prev.scope === next.scope &&
      prev.settings.agent === next.settings.agent
    ) {
      if (
        prev.settings.version === next.settings.version &&
        prev.pick === next.pick &&
        prev.queuedAgent === next.queuedAgent &&
        prev.working === next.working &&
        prev.writable === next.writable
      )
        return;
    } else {
      close();
      agents.clear();
      agentSwitch = undefined;
    }
    current = next;
    render();
  }
  return {
    model,
    update,
    picking: picker.picking,
    supportsSwitch: () => agentSwitch === true,
    openModel: (id?: string) => picker.open(id),
    dispose() {
      close();
      current = undefined;
      picker.dispose();
    },
  };
}
