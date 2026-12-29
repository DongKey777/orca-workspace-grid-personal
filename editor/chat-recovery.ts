import { backupFor, maxBackupBytes } from "./backup";
import { hasDraft, restorePick, restoreSkills, type Draft } from "./drafts";
import type { Attachment } from "./attachments";

type RecordState = {
  box: ReturnType<typeof backupFor>;
  status: "loading" | "protected" | "empty";
  ready: Promise<void>;
  writing?: Promise<void>;
  notice?: { save: Promise<void>; saved: () => void; issue: (error: unknown) => void };
  unread?: boolean;
};
const states = new WeakMap<Draft, RecordState>();
const pasted = new WeakMap<File, Promise<string>>();

// A pending operation, failed read or ambiguous clear can still own a backup.
export function chatRecovery(draft: Draft) {
  const state = states.get(draft);
  return !state ? "new" : state.status === "empty" ? "empty" : "protected";
}

type Stored = {
  text: string;
  pick?: Draft["pick"];
  skills?: Draft["skills"];
  reply?: Draft["reply"];
  position?: Draft["position"];
  pasted?: string[];
  reattach?: boolean;
  uncertain?: boolean;
  pendingSend?: string;
};

function restore(draft: Draft, raw: string) {
  const next: Stored = JSON.parse(raw);
  if (
    !next ||
    typeof next.text !== "string" ||
    (next.position !== undefined &&
      (!Array.isArray(next.position) ||
        next.position.length !== 2 ||
        !next.position.every((n) => Number.isSafeInteger(n) && n >= 0))) ||
    (next.pasted !== undefined &&
      (!Array.isArray(next.pasted) ||
        next.pasted.length > 64 ||
        !next.pasted.every((text) => typeof text === "string"))) ||
    (next.reply !== undefined &&
      (!next.reply ||
        (next.reply.author !== "assistant" && next.reply.author !== "user") ||
        typeof next.reply.text !== "string")) ||
    (next.uncertain !== undefined && typeof next.uncertain !== "boolean") ||
    (next.reattach !== undefined && typeof next.reattach !== "boolean") ||
    (next.pendingSend !== undefined && (typeof next.pendingSend !== "string" || !next.pendingSend))
  ) throw Error("Invalid chat draft");
  const files: Attachment[] = (next.pasted ?? []).map((text) => ({
    kind: "new",
    file: new File([text], "붙여넣은 텍스트.txt", { type: "text/plain;charset=utf-8" }),
    pastedText: true,
  }));
  draft.text = next.text;
  draft.position = next.position;
  draft.reply = next.reply;
  draft.files = files;
  draft.pick = restorePick(next.pick);
  draft.skills = restoreSkills(next.text, next.skills);
  if (next.uncertain || next.pendingSend) {
    draft.uncertain = true;
    draft.note = "이전 전송 결과를 확인한 뒤 다시 보내세요.";
    if (next.reattach) draft.note += " 첨부 파일을 다시 선택하세요.";
  } else if (next.pick !== undefined && !draft.pick) {
    draft.uncertain = true;
    draft.note = "이전 에이전트 선택을 복원하지 못했어요. 전송할 모델을 확인하세요.";
  } else if (next.skills?.length && !draft.skills) {
    draft.note = "초안을 복원했어요. /를 눌러 스킬을 다시 선택하세요.";
  } else if (next.reattach) draft.note = "초안을 복원했어요. 첨부 파일을 다시 선택하세요.";
}

export function restoreChat(draft: Draft, identity: string) {
  const prior = states.get(draft);
  if (prior) return prior.ready;
  const box = backupFor("chat", identity);
  const state: RecordState = { box, status: "loading", ready: Promise.resolve() };
  states.set(draft, state);
  state.ready = box
    .read((raw) => {
      if (hasDraft(draft)) throw Error("New local draft");
      restore(draft, raw);
    })
    .then(
      (value) => {
        if (state.status === "loading") state.status = value === undefined ? "empty" : "protected";
      },
      () => {
        state.unread = true;
        if (state.status === "loading") {
          state.status = "protected";
          draft.note = "저장된 초안을 읽지 못했어요.";
        }
      },
    );
  return state.ready;
}
function pastedBody(item: Extract<Attachment, { kind: "new" }>) {
  let task = pasted.get(item.file);
  if (!task) {
    task = item.file.text();
    pasted.set(item.file, task);
  }
  return task;
}

function fits(text: string) {
  return (
    text.length * 3 <= maxBackupBytes ||
    (text.length <= maxBackupBytes && new TextEncoder().encode(text).length <= maxBackupBytes)
  );
}

// Only the current queued builder should retain its text and attachments during a slow write.
function serialize(draft: Draft, pendingSend: string | undefined, oversized: () => void) {
  if (!hasDraft(draft) && !pendingSend) return;
  const original: Stored = {
    text: draft.text,
    pick: draft.pick,
    skills: draft.skills,
    position: draft.position,
    reply: draft.reply,
    uncertain: draft.uncertain,
  };
  const files = draft.files.filter(
    (f): f is Extract<Attachment, { kind: "new" }> => f.kind === "new" && !!f.pastedText,
  );
  if (files.length !== draft.files.length) original.reattach = true;
  const data = pendingSend ? { ...original, uncertain: true, pendingSend } : original;
  if (!files.length) return JSON.stringify(data);
  return async () => {
    if (files.reduce((size, item) => size + item.file.size, 0) <= maxBackupBytes) {
      const texts = await Promise.all(files.map(pastedBody));
      const packed = JSON.stringify({ ...data, pasted: texts });
      if (fits(packed)) return packed;
      // Never evict a recoverable paste to make room for a send marker.
      if (pendingSend && fits(JSON.stringify({ ...original, pasted: texts })))
        throw Object.assign(Error("marker_too_large"), { code: "marker_too_large" });
    }
    oversized();
    return JSON.stringify({ ...data, reattach: true });
  };
}

// One outstanding batch can absorb many edits while the host is busy. Keep
// just its latest warning callback, and never report an older batch over it.
function observe(state: RecordState, save: Promise<void>) {
  const take = () => {
    const notice = state.notice;
    if (notice?.save !== save) return;
    state.notice = undefined;
    return notice;
  };
  return save.then(
    () => {
      state.unread = false;
      take()?.saved();
    },
    (error) => take()?.issue(error),
  );
}

export function backUpChat(draft: Draft, notify: (text: string) => void, pendingSend?: string) {
  const state = states.get(draft);
  if (!state) return;
  state.status = "protected";
  const issue = (error: unknown) => {
    const code = (error as { code?: string })?.code;
    if (code === "marker_too_large")
      notify("전송 확인 정보를 저장할 공간이 부족해 보내지 않았어요. 글을 줄이거나 파일로 첨부하세요.");
    else if (code === "conflict")
      notify(
        state.unread
          ? "기존 초안을 보존했어요. 닫기 전에 이 창의 새 내용을 복사하세요."
          : "다른 창에서 초안이 바뀌어 이 창의 내용을 저장하지 못했어요.",
      );
    else notify("초안을 백업하지 못했어요. 닫기 전에 내용을 복사하세요.");
  };
  let backupNote = "";
  const value = serialize(draft, pendingSend, () => {
    backupNote = "붙여넣은 파일이 커서 초안에는 본문만 저장돼요.";
  });
  const present = value !== undefined;
  const saved = () => {
    if (!present) state.status = "empty";
    notify(
      present && !state.box.persistent
        ? "암호화 저장소를 사용할 수 없어 초안은 현재 실행 중에만 유지돼요."
        : backupNote,
    );
  };
  const save = state.box.write(value, undefined, !!pendingSend);
  const watched = state.notice?.save === save;
  state.notice = { save, saved, issue };
  if (!watched) state.writing = observe(state, save);
}

export async function flushChat(draft: Draft, requireSuccess = false) {
  const state = states.get(draft);
  if (!state) return;
  if (requireSuccess) {
    await state.ready;
    await state.box.flush();
  } else await state.box.flush().catch(() => {});
  await state.writing;
}
