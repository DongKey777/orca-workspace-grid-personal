import { bindCatalog, type CatalogDemand } from "./host";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PortalContainerContext } from "@/components/ui/portal-container-context";
import { NativeChatSessionOptionPickers } from "@/components/native-chat/session/options/controls/NativeChatSessionOptionPickers";
import type { NativeChatComposerPickedSwitch } from "@/components/native-chat/session/options/controls/native-chat-harness-switcher-options";
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface,
} from "@shared/native-chat/input/native-chat-session-options";
import type { AgentPickerEntry } from "@shared/agent-launch/picker/agent-launch-picker";
export { unlistedModelLabel } from "@shared/agent-session/options/model-catalog/model-id-label";

export interface View {
  session: string;
  version: string;
  activeAgent: string;
  snapshot: SessionOptionDescriptor[];
  entries?: AgentPickerEntry[];
  pendingSwitch?: NativeChatComposerPickedSwitch | null;
  queuedSwitch?: { agent: string } | null;
  targetModelLabel?: string;
  switching?: boolean;
  isWorking?: boolean;
}
export type Pick =
  | {
      kind: "switch";
      agent: string;
      options?: Readonly<Record<string, string>>;
      modelLabel?: string;
    }
  | { kind: "live"; agent: string; options?: Readonly<Record<string, string>> };
export interface Host {
  pick: (pick: Pick, version: string) => Promise<boolean>;
  onError: (error: unknown) => void;
  onDemand?: CatalogDemand;
  onOpen?: () => void;
  onClose?: () => void;
  focusComposer?: () => void;
}
export function mountPicker(trigger: HTMLElement, host: Host) {
  const portal = document.createElement("div");
  trigger.dataset.gridPicker = "trigger";
  portal.dataset.gridPicker = "portal";
  document.body.append(portal);
  const demand = bindCatalog(host.onDemand);
  const root = createRoot(trigger);
  let view: View | undefined;
  let disposed = false;
  let request: { id: string; consume: () => void } | undefined;
  function theme() {
    const dark = document.documentElement.classList.contains("dark");
    for (const el of [trigger, portal]) el.classList.toggle("dark", dark);
  }
  const observer = new MutationObserver(theme);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  const picking = () =>
    Boolean(portal.querySelector('[data-slot="popover-content"][data-state="open"]'));
  let wasOpen = false;
  const visibility = new MutationObserver(() => {
    const open = picking();
    if (wasOpen && !open) host.onClose?.();
    wasOpen = open;
  });
  visibility.observe(portal, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-state"],
  });
  theme();
  function render(state?: View) {
    if (disposed) return;
    view = state;
    trigger.hidden = !state;
    if (!state) {
      root.render(null);
      return;
    }
    const { activeAgent, snapshot, entries, pendingSwitch, queuedSwitch, version } = state;
    const pending = pendingSwitch?.agent !== activeAgent ? pendingSwitch : null;
    const pick = async (choice: Pick) => {
      if (disposed || view?.session !== state.session || view.version !== version || view.switching)
        return false;
      try {
        return await host.pick(choice, version);
      } catch (error) {
        if (!disposed) host.onError(error);
        return false;
      }
    };
    const surface: SessionOptionsSurface = {
      getSnapshot: () => snapshot,
      demandModelCatalog: host.onOpen,
      subscribe: () => () => {},
      async setOption(id, value) {
        const ok = await pick({
          kind: "live",
          agent: activeAgent,
          options: { [id]: String(value) },
        });
        return { ok, snapshot: view?.snapshot ?? snapshot };
      },
      async invokeAction() {
        return { ok: false as const, snapshot };
      },
    };
    const { agent, ...options } = pending ?? { agent: activeAgent };
    const selected = pending ? { agent, options } : undefined;
    root.render(
      <TooltipProvider>
        <PortalContainerContext value={portal}>
          <NativeChatSessionOptionPickers
            key={state.session}
            surface={surface}
            snapshot={snapshot}
            isWorking={Boolean(state.isWorking)}
            focusComposer={host.focusComposer}
            pickerRequest={request}
            harnessSwitch={
              entries && {
                entries: entries.map((entry) => ({ ...entry, ownerKey: demand.ownerKey })),
                activeAgent,
                pendingSwitch: pending ?? null,
                queuedSwitch,
                selectedAgent: pending?.agent ?? activeAgent,
                switching: Boolean(state.switching),
                pickedTargetSelection: selected,
                targetModelLabel: pending ? state.targetModelLabel : undefined,
                switchTo: (agent, options, modelLabel) =>
                  agent === activeAgent
                    ? pick({ kind: "live", agent, options })
                    : pick({ kind: "switch", agent, options, modelLabel }),
              }
            }
          />
        </PortalContainerContext>
      </TooltipProvider>,
    );
  }
  return {
    update: render,
    open(id = "model") {
      if (!view || disposed) return;
      request = {
        id,
        consume: () => {
          request = undefined;
        },
      };
      render(view);
    },
    picking,
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      visibility.disconnect();
      demand.dispose();
      root.unmount();
      portal.remove();
      trigger.classList.remove("dark");
      delete trigger.dataset.gridPicker;
    },
  };
}
