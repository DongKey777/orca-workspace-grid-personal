import type { PickValues } from "./drafts";
import type { SessionOptions } from "./options";
import { unlistedModelLabel } from "./native-picker.mjs";

export type AgentRow = { agent: string; label: string };
export type PickerAgents = { activeAgent: string; canSwitch: boolean; agents: AgentRow[] };
type Level = { value: string; label: string; description?: string };
type Model = SessionOptions["models"][number] & {
  isDefault: boolean;
  chatEfforts?: Level[];
  supportsFastMode?: boolean;
  defaultFastMode?: boolean;
  serviceTiers?: Level[];
  isLegacy?: boolean;
  hidden?: boolean;
  description?: string;
};
type Catalog = {
  origin: "unknown" | "live-session" | "probe";
  models?: Model[];
  fetchedAt?: number;
  listingInProgress?: boolean;
  unavailable?: { reason: string };
  fastModeSupport?: { supported: boolean };
};
type Defaults = { model?: string; options?: PickValues };
export type PickerModels = {
  agent: string;
  activeAgent: string;
  catalog: Catalog;
  structured: Defaults;
};
export type AgentEntry = AgentRow & {
  catalog: Catalog;
  structured: Defaults;
  coherentCatalog: true;
  catalogRead: "pending" | "settled" | "failed";
  surfaces: ["chat"];
  defaultSurface: "chat";
  rows: [{ agent: string; kind: "chat" }];
  terminal: Record<string, never>;
};

export type SessionDescriptor = {
  id: string;
  category: string;
  label: string;
  settable: boolean;
  transport: "agent-session";
  valueSource: "reported" | "unknown";
  fallbackModel?: string;
  kind:
    | { type: "select"; currentValue?: string; placeholder?: string; choices: Level[] }
    | { type: "boolean"; currentValue: boolean };
};

export function descriptors(
  settings: SessionOptions,
  writable: boolean,
  catalog?: Catalog,
): SessionDescriptor[] {
  const { model, fallbackModel, effort, speed, models } = settings;
  const active = models.find((row) => row.id === (fallbackModel || model));
  const shown = fallbackModel || model;
  const placeholder =
    shown &&
    (catalog?.models?.find((row) => row.id === shown)?.label ??
      unlistedModelLabel(settings.agent, shown));
  const base = { settable: writable, transport: "agent-session" as const };
  const rows: SessionDescriptor[] = [
    {
      ...base,
      id: "model",
      label: "Model",
      category: "model",
      valueSource: model ? "reported" : "unknown",
      fallbackModel,
      kind: {
        type: "select",
        currentValue: model,
        placeholder,
        choices: models.map(({ id, label }) => ({ value: id, label })),
      },
    },
  ];
  if (effort || active?.efforts.length)
    rows.push({
      ...base,
      id: "effort",
      label: "Effort",
      category: "thought_level",
      valueSource: effort ? "reported" : "unknown",
      kind: { type: "select", currentValue: effort, choices: active?.efforts ?? [] },
    });
  if (speed)
    rows.push({
      ...base,
      id: speed.key,
      label: "Speed",
      category: "model_config",
      valueSource: speed.value ? "reported" : "unknown",
      kind:
        speed.key === "fastMode"
          ? { type: "boolean", currentValue: speed.value === "true" }
          : { type: "select", currentValue: speed.value, choices: speed.choices },
    });
  return rows;
}
function activeCatalog(settings: SessionOptions): Catalog {
  const { models, model, speed } = settings;
  if (!models.length && model) {
    return {
      origin: "live-session",
      fetchedAt: 0,
      models: [
        {
          id: model,
          label: unlistedModelLabel(settings.agent, model),
          efforts: [],
          isDefault: false,
          hidden: true,
        },
      ],
    };
  }
  return {
    origin: "live-session",
    fetchedAt: 0,
    models: models.map((row) => ({
      ...row,
      isDefault: row.id === model,
      ...(row.id === model && speed?.key === "serviceTier"
        ? { serviceTiers: speed.choices.filter((t) => t.value !== "default") }
        : {}),
      ...(row.id === model && speed?.key === "fastMode"
        ? { supportsFastMode: true, defaultFastMode: speed.value === "true" }
        : {}),
    })),
  };
}
export function pickerEntry(
  row: AgentRow,
  settings: SessionOptions,
  loaded?: PickerModels,
  state?: AgentEntry["catalogRead"],
): AgentEntry {
  const current = row.agent === settings.agent;
  const fresh = loaded?.catalog;
  const catalog =
    current && !fresh?.models?.length && !fresh?.unavailable
      ? activeCatalog(settings)
      : (fresh ?? { origin: "unknown" as const });
  return {
    ...row,
    rows: [{ agent: row.agent, kind: "chat" }],
    surfaces: ["chat"],
    defaultSurface: "chat",
    terminal: {},
    structured: current
      ? { ...loaded?.structured, model: settings.model }
      : (loaded?.structured ?? {}),
    catalog,
    coherentCatalog: true,
    catalogRead: state ?? (catalog.origin === "unknown" ? "pending" : "settled"),
  };
}
