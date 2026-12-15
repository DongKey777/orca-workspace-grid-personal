export type CommandTarget = {
  id: string;
  scope: string;
  agent: string;
  pickedAgent?: string;
  editing?: boolean;
};

export type CatalogInput = Omit<CommandTarget, "editing"> & {
  part: "session" | "scan";
  refresh?: true;
  cursor?: string;
};

export type Command = {
  name: string;
  description?: string;
  argumentHint?: string;
  aliases?: readonly string[];
  kindUnspecified?: true;
  builtin?: true;
  orcaOwned?: true;
  opensInTerminal?: true;
  reply?: "composer" | "transcript";
};
type Source = "home" | "repo" | "bundled" | "plugin";

export type SkillFileId = string & { readonly __skillFileId: unique symbol };
export function isSkillFileId(value: unknown): value is SkillFileId {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
export type Scan = {
  name: string;
  description?: string | null;
  sourceKind: Source;
  pluginName?: string;
  skillFilePath: SkillFileId;
  directoryPath?: string;
};
export type Report = {
  name: string;
  description?: string;
  argumentHint?: string;
  unavailableReason?: string;
  path?: SkillFileId;
  locationLabel?: string;
  mcp?: true;
};
export type ScanPart = { part: "scan"; skills: Scan[]; cursor?: string };
export type SessionPart = {
  part: "session";
  commands: Command[];
  sessionSkills?: Report[];
  commandsPending?: boolean;
  goals: boolean;
  modes: boolean;
  mcpPanel: boolean;
  sideUnavailable?: true;
  cursor?: string;
};
export type SkillRef = { name: string; file: SkillFileId };
export type SkillMark = { name: string; token: string; at: number; file?: SkillFileId };

export type SlashItem = {
  name: string;
  id: string;
  token: string;
  argumentHint?: string;
} & (
  | {
      kind: "command";
      description?: string;
      aliases?: readonly string[];
      skillCollision: boolean;
      orcaOwned?: true;
      builtin?: true;
    }
  | {
      kind: "skill";
      description: string | null;
      sources: { sourceKind: Source; skillFilePath: SkillFileId }[];
      path?: SkillFileId;
      location?: string;
      unavailableReason?: string;
    }
);
export type SlashView = {
  mode: "slash";
  items: SlashItem[];
  query: string;
  prefix: "/" | "$";
  triggerKey: string;
  dispatchable: boolean;
  grouped: boolean;
  commandsEnabled: boolean;
  skillsEnabled: boolean;
  skillStatus: "idle" | "loading" | "ready" | "error";
  skillErrorKind?: "unavailable" | "timeout" | "host" | "unknown";
  skillsChecking?: boolean;
};

declare module "orca" {
  interface PluginRequests {
    "grid.catalog": { input: CatalogInput; output: SessionPart | ScanPart };
  }
}
