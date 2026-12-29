import type { Attachment } from "./attachments";
import { isSkillFileId, type SkillMark, type SkillRef } from "./command-data";
import { skillMarkFits } from "./skill-marks";
import type { ReplySnapshot } from "./reply";

export type Draft = {
  readonly scope?: string;
  text: string;
  files: Attachment[];
  reply?: ReplySnapshot;
  pick?: DraftPick;
  skills?: SkillMark[];
  position?: [number, number];
  scroll?: { top: number; following: boolean; firstItem?: string };
  turn?: { requestId: string; waiting?: boolean; notice?: string };
  note?: string;
  uncertain?: boolean;
};

// Orca keeps the visible session ID across /clear. A temporary CLI history
// response has no scope, so it cannot establish a new conversation.
export function createDraftStore(held: (draft: Draft) => boolean = () => false) {
  const latest = new Map<string, Draft>();
  const scopes = new Map<string, string>();
  const conversations = new Map<string, { id: string; draft: Draft }>();
  // Keep recent reading positions. Rotate past protected drafts in bounded
  // steps so switching conversations never scans a large collection of edits.
  function trim() {
    for (let checked = 0; conversations.size >= 64 && checked < 8; checked++) {
      const [key, entry] = conversations.entries().next().value!;
      const { id, draft } = entry;
      conversations.delete(key);
      if (
        hasDraft(draft) || draft.skills?.length || draft.turn || draft.uncertain ||
        draft.note || held(draft)
      ) {
        conversations.set(key, entry);
        continue;
      }
      if (latest.get(id) === draft) {
        latest.delete(id);
        // A CLI fallback must still be blocked from sending as this native chat.
        if (draft.scope) scopes.set(id, draft.scope);
      }
    }
  }
  const prepare = (id: string, scope?: string) => {
    if (!scope) {
      const prior = latest.get(id);
      if (prior) return prior;
      scope = scopes.get(id);
    }
    const key = JSON.stringify([id, scope]);
    const existing = conversations.get(key);
    if (existing) return existing.draft;
    trim();
    const draft: Draft = { scope, text: "", files: [] };
    conversations.set(key, { id, draft });
    return draft;
  };
  const get = (id: string, scope?: string) => {
    const draft = prepare(id, scope);
    scopes.delete(id);
    latest.set(id, draft);
    return draft;
  };
  return Object.assign(get, {
    prepare,
    pendingSession(listed: (id: string) => boolean) {
      for (const [id, draft] of latest) if (hasDraft(draft) && listed(id)) return id;
    },
    *all() {
      for (const { draft } of conversations.values()) yield draft;
    },
  });
}

export function hasDraft(draft: Draft) {
  return !!(draft.text || draft.reply || draft.files.length || draft.pick);
}

export function sendRoute(draft: Draft, key?: string) {
  if (!key)
    return draft.scope || draft.files.length || draft.reply || draft.pick || draft.skills?.length
      ? "blocked"
      : "cli";
  return "native";
}

export function restoreSkills(text: string, stored: unknown): SkillMark[] | undefined {
  if (!Array.isArray(stored) || !stored.length) return;
  const marks: SkillMark[] = [];
  for (const item of stored) {
    if (
      !item ||
      typeof item.name !== "string" ||
      !item.name ||
      /[\s\x00-\x1f\x7f]/.test(item.name) ||
      typeof item.token !== "string" ||
      !skillMarkFits(text, item) ||
      (item.file !== undefined && !isSkillFileId(item.file))
    )
      return;
    const { at, token, name, file } = item;
    marks.push({ at, token, name, ...(file ? { file } : {}) });
  }
  return marks;
}

export function skillRefs(text: string, marks: SkillMark[] = [], editing = false) {
  const files = new Map<string, SkillRef>();
  for (const mark of marks) {
    if (mark.file && (editing || mark.token.startsWith("$")) && skillMarkFits(text, mark))
      files.set(mark.file, { name: mark.name, file: mark.file });
  }
  return [...files.values()];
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
