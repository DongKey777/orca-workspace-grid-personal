import { bindCatalog, type CatalogDemand } from "./host";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import {
  AgentStateDot,
  agentStateLabel,
  type AgentDotState,
} from "@/components/agent/status/AgentStateDot";
import { AgentTypeIcon } from "@/components/agent/icons/agent-type-icon";
import { agentTypeToIconAgent } from "@shared/agent-status/presentation/agent-type-icon-agent";
import { NativeChatPickerMenu } from "@/components/native-chat/composer/pickers/NativeChatAutocompleteMenus";
import type { ComposerAutocomplete } from "@shared/native-chat/input/composer/native-chat-composer-autocomplete";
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
export { suggestRepoMonogram } from "@shared/repository/appearance/repo-monogram";
export { formatAgentTypeLabel } from "@shared/agent-status/presentation/agent-type-label";

const glyphs = new Map<string, Element>();
let glyphRenderer: { container: HTMLElement; root: ReturnType<typeof createRoot> } | undefined;
let gradientId = 0;

function glyphCopy(key: string | undefined, size: number, content: ReactNode): HTMLElement {
  let glyph = key && glyphs.get(key);
  if (!glyph) {
    if (!glyphRenderer) {
      const container = document.createElement("div");
      glyphRenderer = { container, root: createRoot(container) };
    }
    const { container, root } = glyphRenderer;
    flushSync(() =>
      root.render(
        <span
          data-grid-picker="glyph"
          aria-hidden
          style={{
            display: "inline-flex",
            color: "inherit",
            flex: "none",
            width: size,
            height: size,
          }}
        >
          {content}
        </span>,
      ),
    );
    glyph = container.firstElementChild!.cloneNode(true) as Element;
    if (key) glyphs.set(key, glyph);
  }
  const clone = glyph.cloneNode(true) as HTMLElement;
  clone.classList.toggle("dark", document.documentElement.classList.contains("dark"));
  return clone;
}

export function agentStatusLabel(state: string) {
  return agentStateLabel(state as AgentDotState);
}

export function agentStatusGlyph(state: string): Node {
  const title = agentStatusLabel(state);
  const dot: AgentDotState = title ? (state as AgentDotState) : "idle";
  const clone = glyphCopy("state:" + dot, 10, <AgentStateDot state={dot} title={null} />);
  if (title) clone.title = title;
  return clone;
}

export function agentGlyph(agent: string): Node {
  const known = agentTypeToIconAgent(agent);
  const clone = glyphCopy(
    known ? "agent:" + known : undefined,
    13,
    <AgentTypeIcon agentType={agent} size={13} />,
  );
  const gradient = clone.querySelector("linearGradient");
  if (gradient) {
    const path = clone.querySelector('[fill="url(#' + gradient.id + ')"]');
    gradient.id = "grid-agent-gradient-" + ++gradientId;
    path?.setAttribute("fill", "url(#" + gradient.id + ")");
  }
  return clone;
}

function watchTheme(...elements: HTMLElement[]) {
  function theme() {
    const dark = document.documentElement.classList.contains("dark");
    for (const el of elements) el.classList.toggle("dark", dark);
  }
  const observer = new MutationObserver(theme);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  theme();
  return observer;
}

type SlashView = Extract<ComposerAutocomplete, { mode: "slash" }>;

export function mountSlashMenu(
  container: HTMLElement,
  handlers: { choose: (index: number) => void; retry: () => void },
) {
  container.dataset.gridPicker = "slash";
  container.classList.add("native-chat-appearance");
  const observer = watchTheme(container);
  const root = createRoot(container);
  let latest: SlashView | undefined;
  return {
    update(autocomplete: SlashView, activeIndex: number, listboxId: string) {
      latest = autocomplete;
      root.render(
        <NativeChatPickerMenu
          autocomplete={autocomplete}
          activeIndex={activeIndex}
          listboxId={listboxId}
          onChoose={(item) => {
            // A previous React render can still receive a pointer event after the query changes.
            if (latest === autocomplete) handlers.choose(autocomplete.items.indexOf(item));
          }}
          onRetry={handlers.retry}
        />,
      );
    },
    dispose() {
      latest = undefined;
      observer.disconnect();
      root.unmount();
      container.classList.remove("dark", "native-chat-appearance");
      delete container.dataset.gridPicker;
    },
  };
}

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
  const observer = watchTheme(trigger, portal);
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
