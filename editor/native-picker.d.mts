import type { SlashView } from "./command-data";
import type { PickValues } from "./drafts";
import type { AgentEntry, SessionDescriptor } from "./picker-data";

export function unlistedModelLabel(agent: string, id: string): string;
export function suggestRepoMonogram(displayName: string, taken?: Iterable<string>): string;
export function agentGlyph(agent: string): Node;
export function agentStatusLabel(state: string): string | undefined;
export function agentStatusGlyph(state: string): Node;
export function formatAgentTypeLabel(agent: string): string;

export function mountSlashMenu(
  container: HTMLElement,
  handlers: { choose: (index: number) => void; retry: () => void },
): {
  update: (autocomplete: SlashView, activeIndex: number, listboxId: string) => void;
  dispose: () => void;
};

export type View = {
  session: string;
  version: string;
  activeAgent: string;
  snapshot: SessionDescriptor[];
  entries?: AgentEntry[];
  pendingSwitch?: { agent: string } & PickValues;
  queuedSwitch?: { agent: string };
  targetModelLabel?: string;
  switching: boolean;
  isWorking: boolean;
};
export type Pick = {
  kind: "switch" | "live";
  agent: string;
  options?: PickValues;
  modelLabel?: string;
};

export function mountPicker(
  trigger: HTMLElement,
  host: {
    pick: (pick: Pick, version: string) => Promise<boolean>;
    onError: (error: unknown) => void;
    onOpen: () => void;
    onClose: () => void;
    onDemand: (agent: string, selectedModel?: string) => void;
    focusComposer: () => void;
  },
): {
  update: (view?: View) => void;
  open: (id?: string) => void;
  picking: () => boolean;
  dispose: () => void;
};
