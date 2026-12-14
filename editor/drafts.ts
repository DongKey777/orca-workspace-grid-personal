import type { Attachment } from "./attachments";
import type { ReplySnapshot } from "./reply";

export type Draft = {
  readonly scope?: string;
  text: string;
  files: Attachment[];
  reply?: ReplySnapshot;
  pick?: DraftPick;
  position?: [number, number];
  scroll?: { top: number; following: boolean };
  note?: string;
  uncertain?: boolean;
};

// Orca keeps the visible session ID across /clear. A temporary CLI history
// response has no scope, so it cannot establish a new conversation.
export function createDraftStore() {
  const latest = new Map<string, Draft>();
  const conversations = new Map<string, Draft>();
  return (id: string, scope?: string) => {
    if (!scope) {
      const prior = latest.get(id);
      if (prior) return prior;
    }
    const key = JSON.stringify([id, scope]);
    const draft: Draft = conversations.get(key) ?? { scope, text: "", files: [] };
    conversations.set(key, draft);
    latest.set(id, draft);
    return draft;
  };
}

export function hasDraft(draft: Draft) {
  return !!(draft.text || draft.reply || draft.files.length || draft.pick);
}

export function sendRoute(draft: Draft, key?: string) {
  if (!key)
    return draft.scope || draft.files.length || draft.reply || draft.pick ? "blocked" : "cli";
  // The CLI interprets a bare /compact as a command. The native message
  // transport would send it to the model as literal text.
  if (!draft.files.length && !draft.reply && draft.text.trimEnd().toLowerCase() === "/compact")
    return draft.pick ? "blocked" : "cli";
  return "native";
}

export type ModelKey = "model" | "effort" | "serviceTier" | "fastMode";
export type PickValues = Partial<Record<ModelKey, string>>;
export type TargetSelection = { agent: string; options?: PickValues };
export type DraftPick = TargetSelection & { pickedFromAgent: string; modelLabel?: string };
export type SendPick = { fromAgent: string; targetSelection: TargetSelection };

function name(s: unknown, limit: number): s is string {
  return (
    typeof s === "string" &&
    !!s &&
    s.length <= limit &&
    s.trim() === s &&
    !/[\x00-\x1f\x7f]/.test(s)
  );
}

export function restorePick(raw: unknown): DraftPick | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const { pickedFromAgent, agent, modelLabel, options } = raw as Record<string, unknown>;
  if (
    !name(agent, 64) ||
    !/^[a-z][\w-]*$/i.test(agent) ||
    !name(pickedFromAgent, 64) ||
    !/^[a-z][\w-]*$/i.test(pickedFromAgent) ||
    agent === pickedFromAgent ||
    (modelLabel !== undefined && !name(modelLabel, 512)) ||
    Object.keys(raw).some(
      (key) => !["agent", "pickedFromAgent", "modelLabel", "options"].includes(key),
    )
  )
    return;
  if (options !== undefined) {
    if (
      !options ||
      typeof options !== "object" ||
      Array.isArray(options) ||
      !Object.keys(options).length ||
      ("serviceTier" in options && "fastMode" in options)
    )
      return;
    for (const [key, value] of Object.entries(options)) {
      if (
        !["model", "effort", "serviceTier", "fastMode"].includes(key) ||
        !name(value, key === "model" ? 256 : 64) ||
        (key === "fastMode" && value !== "true" && value !== "false")
      )
        return;
    }
  }
  return raw as DraftPick;
}

export function deliveredPick(
  pick: DraftPick | undefined,
  active: string | undefined,
  canSwitch: boolean,
): SendPick | Record<string, never> {
  if (!pick)
    return active && canSwitch ? { fromAgent: active, targetSelection: { agent: active } } : {};
  if (!active || pick.pickedFromAgent !== active || pick.agent === active)
    throw Error("stale pick");
  const { agent, options } = pick;
  return { fromAgent: active, targetSelection: { agent, ...(options && { options }) } };
}
