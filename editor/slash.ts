import { confirmFile } from "./file-edit";
import type { SessionOptions } from "./options";
import type { SessionPart } from "./command-data";
import {
  isStructuredAgentSessionHostCommand,
  parseAgentSessionInteractionCommand,
} from "./native-commands.mjs";
import { newId } from "./sync";
import type { PluginRequests } from "orca";

type Command = "clear" | "new" | "compact" | "goal" | "plan" | "default";
type Action =
  | { name: Command | "model" | "effort"; argument: string; original?: false; prompt?: string }
  | { name: string; argument: string; original: true };
type Submit = {
  id: string;
  key?: string;
  agent: string;
  text: string;
  attached: boolean;
  pickedSkill: boolean;
  catalog: () => Promise<SessionPart | undefined>;
  canRun: () => boolean;
  dispatch: (
    args: PluginRequests["grid.slash"]["input"],
  ) => Promise<PluginRequests["grid.slash"]["output"]>;
};
type Outcome = { accepted: boolean; note?: string; prompt?: string };

declare module "orca" {
  interface PluginRequests {
    "grid.slash": {
      input: {
        id: string;
        key: string;
        nonce: string;
        command: Command;
        argument: string;
        confirmed: boolean;
      };
      output: { accepted: true; queued: boolean };
    };
  }
}

export function slashMatch(text: string, agent: string, catalog?: SessionPart): Action | undefined {
  const parsed = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text.trimEnd());
  if (!parsed) return;
  const name = parsed[1].toLowerCase();
  const argument = parsed[2]?.trim() ?? "";
  const mode = catalog?.modes && parseAgentSessionInteractionCommand(agent, text);
  if (mode) return { name: mode.mode, argument: "", prompt: mode.prompt || undefined };
  if (
    name === "resume" ||
    (catalog?.commands.some((c) => c.name === name && c.orcaOwned) &&
      (name === "usage" || name === "fork" || name === "side" || name === "btw"))
  )
    return { name, argument, original: true };
  if (!isStructuredAgentSessionHostCommand(text, !!catalog?.goals, agent, [], !!catalog?.mcpPanel))
    return;
  if (name === "mcp") return { name, argument, original: true };
  if (
    name === "clear" ||
    name === "new" ||
    name === "compact" ||
    name === "goal" ||
    name === "model" ||
    name === "effort"
  )
    return { name, argument };
}

function refused(note: string) {
  return { accepted: false, note };
}
export function createSlash(
  input: HTMLTextAreaElement,
  reveal: () => Promise<void>,
  showModel: (id: "model" | "effort") => void,
  refresh: () => void,
  settings: (signal: AbortSignal, requireChoices: boolean) => Promise<SessionOptions | undefined>,
  change: (key: "model" | "effort", value: string, version: string) => Promise<void>,
) {
  const life = new AbortController();
  const { signal } = life;
  async function original(name: string, canRun: Submit["canRun"]) {
    const ok = await confirmFile(
      "원본 채팅 열기",
      "/" + name + " 명령은 원본 Orca에서 사용할 수 있어요. 현재 입력은 Grid에 남아요.",
      "원본 채팅 열기",
    );
    if (ok !== "ok" || signal.aborted || !canRun()) return { accepted: false };
    try {
      await reveal();
      return { accepted: false };
    } catch {
      return refused("원본 채팅을 열 수 없어요.");
    }
  }
  let pending = false;
  async function submit({
    id,
    key,
    agent,
    text,
    attached,
    pickedSkill,
    catalog,
    canRun,
    dispatch,
  }: Submit): Promise<Outcome | undefined> {
    if (pickedSkill || !text.startsWith("/")) return;
    if (pending || signal.aborted || !canRun()) return { accepted: false };
    let command = slashMatch(text, agent);
    if (!command && /^\/(?:goal|plan|default|fork|usage|mcp|side|btw)(?:\s|$)/i.test(text)) {
      pending = true;
      try {
        const session = await catalog().catch(() => undefined);
        if (signal.aborted || !canRun()) return { accepted: false };
        if (!session) return refused("이 채팅의 명령을 확인할 수 없어요. 잠시 후 다시 시도하세요.");
        command = slashMatch(text, agent, session);
      } finally {
        pending = false;
      }
    }
    if (!command) return;
    if (attached && (command.original || !command.prompt))
      return refused("명령을 실행하려면 첨부와 인용을 먼저 제거하세요.");
    if (!key) return refused("채팅에 다시 연결한 뒤 명령을 실행하세요.");
    if (command.original) return original(command.name, canRun);
    const { name, argument } = command;
    if (argument && (name === "clear" || name === "new"))
      return refused("/" + name + " 뒤에는 다른 내용을 입력할 수 없어요.");
    if (name === "goal" && !argument)
      return refused("목표를 입력하거나 /goal pause, /goal resume, /goal clear를 사용하세요.");
    if (name === "goal" && (argument.length > 4000 || /[\r\n\u2028\u2029]/.test(argument)))
      return refused("목표는 한 줄에 4,000자 이내로 입력하세요.");
    pending = true;
    try {
      if (name === "model" || name === "effort") {
        const data = await settings(signal, !!argument);
        if (signal.aborted || !canRun()) return { accepted: false };
        if (!data) return await original(name, canRun);
        if (!argument) {
          showModel(name);
          return { accepted: true };
        }
        if (!data.models.length)
          return refused("모델 목록을 불러오지 못했어요. /model로 다시 시도하세요.");
        const model = data.models.find((m) => m.id === data.model);
        const query = argument.toLowerCase();
        const value =
          name === "model"
            ? data.models.find(
                (m) => m.id.toLowerCase() === query || m.label.toLowerCase() === query,
              )?.id
            : model?.efforts.find(
                (e) => e.value.toLowerCase() === query || e.label.toLowerCase() === query,
              )?.value;
        if (!value) return refused("지원하지 않는 값이에요. /" + name + "으로 목록을 확인하세요.");
        await change(name, value, data.version);
        return { accepted: true };
      }
      const goalClear = name === "goal" && argument.toLowerCase() === "clear";
      const confirmed = goalClear || name === "clear" || name === "new";
      if (confirmed) {
        const label = input.getAttribute("aria-label")?.replace(/ 메시지 입력$/, "") ?? "이 대화";
        const ok = await confirmFile(
          goalClear ? "목표를 지울까요?" : "대화 컨텍스트를 초기화할까요?",
          goalClear
            ? "‘" + label + "’의 현재 목표를 지웁니다."
            : "‘" + label + "’에서 다음 메시지부터 이전 대화 내용을 사용하지 않습니다.",
          goalClear ? "목표 지우기" : "초기화",
        );
        if (ok !== "ok" || signal.aborted || !canRun()) return { accepted: false };
      }
      const result = await dispatch({ id, key, nonce: newId(), command: name, argument, confirmed });
      if (!result.accepted) return refused("명령을 실행하지 못했어요.");
      if (command.prompt) return { accepted: true, prompt: command.prompt };
      refresh();
      return { accepted: true, note: result.queued ? "대기열에 추가했어요." : undefined };
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (signal.aborted || !canRun()) return { accepted: false };
      if (name === "model" || name === "effort")
        return refused("모델 설정을 확인할 수 없어요. /model로 다시 확인하세요.");
      if (code === "draft_failed") return refused("초안을 저장하지 못해 명령을 실행하지 않았어요.");
      if (code === "not_permitted") return await original(name, canRun);
      if (code === "conflict")
        return refused("채팅 상태가 바뀌었거나 작업 중이에요. 원본 채팅을 확인하세요.");
      if (code === "invalid_params" || code === "too_large")
        return refused("명령과 입력 내용을 확인하세요.");
      return refused("명령 처리 결과를 확인할 수 없어요. 원본 채팅을 확인하세요.");
    } finally {
      pending = false;
    }
  }
  return { submit, busy: () => pending, dispose: () => life.abort() };
}
