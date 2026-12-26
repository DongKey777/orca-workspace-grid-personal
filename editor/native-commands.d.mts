import type { Command, Report, Scan, SlashItem, SlashView } from "./command-data";

type Profile = { skillPrefix: "/" | "$"; skillNamePrefix?: string; keepsScannedSkills?: true };
type Discovered = Scan & { installed: boolean; directoryPath: string; description: string | null };
export function getNativeChatAgentProfile(agent: string): Profile | null;
export function expandCompactSkillDiscovery(
  roots: readonly string[],
  skills: readonly Scan[],
): Discovered[];
export function nativeChatPickerCommands(
  agent: string,
  commands: readonly Command[],
  scanned: readonly Discovered[],
): readonly Command[];
export function deriveComposerAutocomplete(
  draft: string,
  caret: number,
  commands: readonly Command[],
  skills?: readonly Discovered[],
  profile?: Profile | null,
  discovery?: {
    status: SlashView["skillStatus"];
    skills: readonly Discovered[];
    errorKind?: SlashView["skillErrorKind"];
  },
  dismissed?: string | null,
  reported?: readonly Report[],
  commandAvailable?: (name: string) => boolean,
): SlashView | { mode: "none" } | { mode: "mention"; query: string; triggerKey: string };
export function preferredNativeChatPickerIndex(items: readonly SlashItem[], query: string): number;
export function applyPickerSuggestion(
  draft: string,
  caret: number,
  item: SlashItem,
): {
  draft: string;
  caret: number;
  insertedToken: string;
  replacedEnd: number;
};
export function isSkillPickerTriggered(before: string, profile: Profile | null): boolean;
export function editReplacesTriggerToken(
  previous: string,
  next: string,
  triggerKey: string,
): boolean;
export function startAgentSessionCommandMenuQuery<T extends { commandsPending?: boolean }>(
  read: () => Promise<T>,
  accept: (result: T) => void,
  gaveUp?: () => void,
): { invalidate(): void; dispose(): void };
export function isStructuredAgentSessionHostCommand(
  text: string,
  hostSetsGoals: boolean,
  agent: string,
  snapshot: readonly { id: string }[],
  opensMcpPanel?: boolean,
): boolean;
export function parseAgentSessionInteractionCommand(
  agent: string,
  draft: string,
): {
  mode: "plan" | "default";
  token: "/plan" | "/default";
  prompt: string;
} | null;
export function prepareQueuedMessageEditText(
  agent: string,
  commands: readonly Command[] | undefined,
  hostSetsGoals: boolean,
  hostSetsInteractionMode: boolean,
  opensMcpPanel?: boolean,
): (text: string) => boolean;

export const CREATE_GRACE_MS: number;
export const AGENT_STATUS_STALE_AFTER_MS: number;
export function moveWorktreeIdsWithinGroup(
  groupIds: readonly string[],
  draggedIds: readonly string[],
  dropIndex: number,
): string[];
export function createSidebarTextComparator(): (left: string, right: string) => number;
export function compareCodePoints(left: string, right: string): number;
export function recentActivityWithCreateGrace(
  lastActivityAt: number,
  createdAt: number | undefined,
  now: number,
): number;
export function buildWorkspaceRowComparator<Row>(
  sortBy: import("./protocol").SortBy,
  read: {
    label: (row: Row) => string;
    identity: (row: Row) => string;
    repoLabel: (row: Row) => string;
    recentActivity: (row: Row) => number;
    compareRecent?: (a: Row, b: Row) => number;
    manualRank: (row: Row) => number | null;
    compareSmart: (a: Row, b: Row) => number;
  },
): (a: Row, b: Row) => number;
