import { backupFor, maxBackupBytes } from "./backup";
import { hasDraft, restorePick, restoreSkills, type Draft } from "./drafts";
import type { Attachment } from "./attachments";

type RecordState = {
  box: ReturnType<typeof backupFor>;
  version: number;
  ready: Promise<void>;
  writing?: Promise<void>;
};
const states = new WeakMap<Draft, RecordState>();
const pasted = new WeakMap<File, Promise<string>>();
type Stored = {
  text: string;
  pick?: Draft["pick"];
  skills?: Draft["skills"];
  reply?: Draft["reply"];
  position?: Draft["position"];
  pasted?: string[];
  reattach?: boolean;
  uncertain?: boolean;
};

export function restoreChat(draft: Draft, identity: string) {
  const prior = states.get(draft);
  if (prior) return prior.ready;
  const box = backupFor("chat", identity);
  const state: RecordState = { box, version: 0, ready: Promise.resolve() };
  states.set(draft, state);
  state.ready = box
    .read()
    .then((raw) => {
      if (!raw || state.version || hasDraft(draft)) return;
      const next: Stored = JSON.parse(raw);
      if (typeof next.text !== "string") return;
      draft.text = next.text;
      draft.position = next.position;
      if (
        next.reply &&
        (next.reply.author === "assistant" || next.reply.author === "user") &&
        typeof next.reply.text === "string"
      )
        draft.reply = next.reply;
      draft.files = (next.pasted ?? []).map((text) => ({
        kind: "new",
        file: new File([text], "붙여넣은 텍스트.txt", { type: "text/plain;charset=utf-8" }),
        pastedText: true,
      }));
      draft.pick = restorePick(next.pick);
      draft.skills = restoreSkills(next.text, next.skills);
      if (next.pick !== undefined && !draft.pick) {
        draft.uncertain = true;
        draft.note = "이전 에이전트 선택을 복원하지 못했어요. 전송할 모델을 확인하세요.";
      } else if (next.skills?.length && !draft.skills) {
        draft.note = "초안을 복원했어요. /를 눌러 스킬을 다시 선택하세요.";
      } else if (next.uncertain) {
        draft.uncertain = true;
        draft.note = "이전 전송 결과를 확인한 뒤 다시 보내세요.";
      } else if (next.reattach) draft.note = "초안을 복원했어요. 첨부 파일을 다시 선택하세요.";
    })
    .catch(() => {
      if (!state.version) draft.note = "저장된 초안을 읽지 못했어요.";
    });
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

export function backUpChat(draft: Draft, warning: (text: string) => void) {
  const state = states.get(draft);
  if (!state) return;
  const version = ++state.version;
  const notify = (message: string) => {
    if (version === state.version) warning(message);
  };
  const issue = (error: unknown) =>
    notify(
      (error as { code?: string })?.code === "conflict"
        ? "다른 창에서 초안이 바뀌어 이 창의 내용을 저장하지 못했어요."
        : "초안을 백업하지 못했어요. 닫기 전에 내용을 복사하세요.",
    );
  let backupNote = "";
  const store = (value?: string | (() => Promise<string>)) => {
    state.writing = state.box
      .write(value)
      .then(() => {
        notify(
          value && !state.box.persistent
            ? "암호화 저장소를 사용할 수 없어 초안은 현재 실행 중에만 유지돼요."
            : backupNote,
        );
      })
      .catch(issue);
  };
  if (!hasDraft(draft)) {
    store();
    return;
  }
  const data: Stored = {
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
  if (files.length !== draft.files.length) data.reattach = true;
  if (!files.length) {
    store(JSON.stringify(data));
    return;
  }
  store(async () => {
    if (files.reduce((size, item) => size + item.file.size, 0) <= maxBackupBytes) {
      const texts = await Promise.all(files.map(pastedBody));
      const packed = JSON.stringify({ ...data, pasted: texts });
      if (
        packed.length * 3 <= maxBackupBytes ||
        (packed.length <= maxBackupBytes &&
          new TextEncoder().encode(packed).length <= maxBackupBytes)
      )
        return packed;
    }
    backupNote = "붙여넣은 파일이 커서 초안에는 본문만 저장돼요.";
    return JSON.stringify({ ...data, reattach: true });
  });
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
