import type { PickValues } from "./drafts";
import type { AgentEntry, SessionDescriptor } from "./picker-data";

export function unlistedModelLabel(agent: string, id: string): string;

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
