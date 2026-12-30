import type { WorkerItem } from "./worker-dock";
import { errorCode } from "./requests";
import type { QuestionPrompt, Answer } from "./questions";
import type { Entry } from "./transcript";
import type { ShellRun } from "./shell-run";
import type { FileSource, SideFile } from "./side-file";
import type { FileInfo, FileDestination } from "./file-menu";
import type { SessionOptions } from "./options";
import type { PickerAgents, PickerModels } from "./picker-data";
import type { TargetSelection } from "./drafts";
import type { SkillRef } from "./command-data";
import type { QueueAction, QueueCard } from "./queue";
export type QueueView = { key: string; cards: QueueCard[]; pause?: string };
export type PromptSuggestion = { id: string; text: string };
export type QuietChat = { id: string; scope: string };
export type QuietStatus = { enabled: boolean; issue?: "unavailable" | "restore" };
export type ReleaseConnection = "off" | "connecting" | "connected" | "fallback";
export type StreamWelcome = { show: true; auto: boolean; canSave: boolean };
export type SortBy = "name" | "smart" | "recent" | "repo" | "manual";
export type GroupBy = "none" | "workspace-status" | "pr-status" | "repo";
export type ProjectOrder = "manual" | "recent";
export type SidebarView = {
  sortBy?: SortBy;
  groupBy?: GroupBy;
  projectOrderBy?: ProjectOrder;
  pinnedInGroups?: boolean;
  liveActivity?: boolean;
};
export type ManualOrder = {
  projects?: readonly string[];
  workspaces?: readonly string[];
  chats?: readonly string[];
};
export type SessionOrder = {
  sortBy: SortBy | "orca";
  groupBy: GroupBy | "orca";
  projectOrderBy: ProjectOrder | "orca";
  workingFirst: boolean;
  manual?: ManualOrder;
};
export type WorkspaceInfo = {
  creation?: "git" | "folder";
  createdAt?: number;
  manualOrder?: number;
  labelRank?: number;
  attention?: { cls: number; attentionTimestamp: number; updatedAt: number };
  statusGroup?: { id: string; label: string; rank: number };
  prGroup?: "done" | "in-review" | "in-progress" | "closed";

  workspaceId: string;
  workspace: string;
  projectId?: string;
  project?: string;
  parentWorkspaceId?: string;
  main?: boolean;
  pinned?: boolean;
  sortOrder?: number;
  lastActivityAt?: number;
  sleeping?: boolean;
  unread?: boolean;
  manualRank?: number;
  sidebarRank?: number;
  projectRank?: number;
  collapsed?: boolean;
};
export type Session = {
  id: string;
  ownerToken?: string;
  title: string;
  workspace: string;
  project?: string;
  projectId?: string;
  workspaceId?: string;
  disambiguator?: string;
  agent: string;
  state: string;
  updatedAt: number;
  sidebarOrder?: number;
};
export type ReplyAppend = {
  id: string;
  itemId: string;
  from: string;
  to: string;
  offset: number;
  text: string;
} & (
  | { role: "assistant" | "reasoning" }
  | { role: "tool-output"; fromRevision: number; revision: number }
);
export type ActivityUpdate = {
  id: string;
  role: "activity";
  from: string;
  to: string;
  text: string;
  scope: string;
  ownerToken: string;
  activeTurn: string;
};
export type OlderPage = { id: string; scope: string; older?: string; entries: Entry[] };
export type History =
  | {
      id: string;
      version: string;
      unchanged?: false;
      ownerToken?: string;
      entries: Entry[];
      workers?: WorkerItem[];
      state?: string;
      queue?: QueueView;
      startedAt?: number;
      activity?: string;
      turnKey?: string;
      activeTurn?: string;
      live?: boolean;
      promptSuggestion?: PromptSuggestion;
      question?: QuestionPrompt;
      scope?: string;
      draftKey?: string;
      older?: string;
      historyKey?: string;
      truncated: boolean;
    }
  | { id: string; version: string; unchanged: true };
declare module "orca" {
  interface PluginPanelEvents {
    "grid.updateChanged": Record<string, never>;
    "grid.changed": {
      ids: string[];
      appends?: (ReplyAppend | ActivityUpdate)[];
      runs?: ShellRun[];
      checks?: { id: string; revision: string }[];
      openings?: { id: string; token: string }[];
    };
  }
  interface PluginRequests {
    "grid.toggle": { input: Record<string, never>; output: { outcome: string } };
    "grid.older": {
      input: { id: string; token: string };
      output: OlderPage;
    };
    "grid.picker": {
      input:
        | { id: string; action: "agents" }
        | { id: string; action: "models"; agent: string; selectedModel?: string; relist?: true };
      output: PickerAgents | PickerModels;
    };
    "grid.initialOptions": {
      input: { items: { id: string; ownerToken: string; scope: string }[] };
      output: {
        items: { id: string; ownerToken: string; scope: string; settings: SessionOptions }[];
        refused?: string[];
      };
    };
    "grid.options": {
      input: { ownerToken?: string; scope?: string } & (
        | { id: string; action: "get" | "catalog" }
        | {
            id: string;
            action: "set";
            key: "model" | "effort" | "serviceTier" | "fastMode";
            value: string;
            version: string;
          }
      );
      output: SessionOptions;
    };
    "grid.answer": {
      input: {
        id: string;
        key: string;
        nonce: string;
        action: "answer" | "skip";
        answers?: Answer[];
      };
      output: { accepted: true };
    };
    "grid.reveal": { input: { id: string; key: string }; output: { opened: true } };
    "grid.saveFile": {
      input: {
        id: string;
        scope: string;
        href: string;
        fromChange?: true;
        fromMessage?: string;
        revision: string;
        nonce: string;
        size: number;
        offset: number;
        content: string;
      };
      output: { received: number; revision?: string; contentHash?: string };
    };
    "grid.openFile": {
      input: {
        id: string;
        scope: string;
        href: string;
        fromChange?: true;
        fromMessage?: string;
        destination: FileDestination | "info" | "side" | "head";
      };
      output:
        | FileInfo
        | SideFile
        | { opened: true }
        | { head: "tracked" | "untracked"; text: string }
        | { head: "unavailable" };
    };
    "grid.attachmentAction": {
      input: { key: string; destination: "system" | "finder" | "info" | "browser" | "side" };
      output: FileInfo | SideFile | { opened: true };
    };
    "grid.preview": { input: { key: string }; output: { text: string } };
    "grid.draftAction": {
      input: {
        id: string;
        scope: string;
        token: string;
        destination: "browser" | "system" | "finder";
      };
      output: { opened: true };
    };
    "grid.fileMedia": {
      input:
        | { source: Extract<FileSource, { href: string }> | { key: string } }
        | { ticket: string; offset: number }
        | { ticket: string; cancel: true };
      output:
        | { ticket: string; offset: number; size: number; content: string }
        | { cancelled: true };
    };
    "grid.update": {
      input:
        | { action: "check" }
        | { action: "status"; current?: string }
        | { action: "install"; version: string }
        | { action: "realtime"; enabled: boolean };
      output: {
        current?: string;
        latest?: string;
        until?: number;
        approval?: boolean;
        failed?: boolean;
        refresh?: boolean;
        waiting?: boolean;
        updated?: boolean;
        pendingUntil?: number;
        realtime?: ReleaseConnection;
      };
    };
    "grid.visible": {
      input: { ids: string[]; shellRuns?: boolean; activities?: boolean; openings?: boolean; verify?: boolean };
      output: {};
    };
    "grid.quiet": {
      input:
        | { action: "status" }
        | { action: "set"; enabled: boolean }
        | { action: "report"; frame: string; seq: number; focused: boolean; chats: QuietChat[] };
      output: QuietStatus;
    };
    "grid.welcome": {
      input: { action: "claim" | "shown" | "release" };
      output: StreamWelcome | { show: false };
    };
    "grid.stream": {
      input: {
        action: "status" | "connect" | "disconnect" | "auto";
        code?: string;
        remember?: boolean;
      };
      output: {
        connected: boolean;
        saved: boolean;
        configured: boolean;
        canSave: boolean;
        auto?: boolean;
        issue?: string;
      };
    };
    "grid.stop": { input: { id: string; turnKey: string }; output: { stopped: true } };
    "grid.upload": {
      input:
        | {
            id: string;
            action: "start";
            name: string;
            size: number;
            previous?: string;
            delivery?: { nonce: string; key: string };
          }
        | { id: string; action: "append"; token: string; offset: number; content: string }
        | { id: string; action: "commit" | "abort"; token: string };
      output: { token?: string; received?: number };
    };
    "grid.sendFiles": {
      input: {
        id: string;
        text: string;
        attachments: string[];
        targetSelection?: TargetSelection;
        skillRefs?: SkillRef[];
        fromAgent?: string;
        key: string;
        nonce: string;
        steer?: boolean;
      };
      output: {
        id: string;
        accepted: true;
        requestId?: string;
        delivery: "admitted_submitted" | "admitted_queued";
      };
    };
    "grid.imageCache": { input: { enabled?: boolean }; output: { enabled: boolean } };
    "grid.image": {
      input: { key: string; offset: number; digest?: string; fresh?: boolean };
      output: {
        key: string;
        offset: number;
        digest: string;
        type: string;
        total: number;
        content: string;
      };
    };
    "grid.list": { input: { fresh?: boolean }; output: { sessions: Session[]; partial?: boolean } };
    "grid.worktrees": {
      input: { fresh?: boolean };
      output: { worktrees: WorkspaceInfo[]; partial?: boolean; view?: SidebarView };
    };
    "grid.read": {
      input: { id: string; limit: number; ifVersion?: string; retainHistory?: boolean };
      output: History & { liveRevision?: string; openingToken?: string };
    };
    "grid.queue": {
      input: {
        id: string;
        key: string;
        action: QueueAction;
        messageId: string;
        fingerprint: string;
        editId: string;
        batchKey?: string;
        attachments?: (number | string)[];
        skillRefs?: SkillRef[];
        move?: import("./queue").QueueMove;
        text?: string;
      };
      output: { leaseMs?: number };
    };
    "grid.wait": {
      input: { id: string; requestId: string };
      output:
        | { id: string; done: true; outcome: "success" | "failure" | "cancellation" }
        | { id: string; done: false; stage: string; blockedOn?: string };
    };
    "grid.send": {
      input: { id: string; text: string; nonce: string; ownerToken?: string };
      output: {
        id: string;
        accepted: true;
        requestId?: string;
        delivery?: "admitted_submitted" | "admitted_queued";
      };
    };
  }
}
export function describeError(e: unknown) {
  switch (errorCode(e)) {
    case "stale_skill":
      return "선택한 스킬을 이 채팅에서 찾지 못했어요. /를 눌러 다시 선택하세요.";
    case "not_permitted":
      return "이 채팅을 찾을 수 없어요. 세션 목록을 확인하세요.";
    case "too_large":
      return "내용이 너무 커서 처리하지 못했어요.";
    case "timeout":
      return "Orca 응답 시간이 초과됐어요.";
    case "rate_limited":
      return "요청이 많아 잠시 후 다시 확인합니다.";
    case "conflict":
      return "세션이 바뀌었어요. 대상을 다시 확인하세요.";
    case "unavailable":
      return "Orca에 연결할 수 없어요. 앱이 실행 중인지 확인하세요.";
    case "capability_denied":
      return "이 작업에 필요한 플러그인 권한이 없어요.";
    case "cancelled":
      return "요청이 취소됐어요.";
    case "invalid_params":
      return "요청 내용을 확인하세요.";
    default:
      return "요청을 처리하지 못했어요. 잠시 후 다시 시도하세요.";
  }
}
export const statusLabel = (s: string) =>
  (
    {
      working: "작업 중",
      blocked: "확인 필요",
      waiting: "응답 대기",
      done: "완료",
      failed: "실패",
      idle: "대기",
      // Only Grid says this, about a tab that was out of sight.
      finished: "작업이 끝났어요",
    } as Record<string, string>
  )[s] || "상태 확인 중";
export function recent(sessions: Session[], slots: readonly (string | null)[]) {
  const selected = new Set(slots);
  const key = (s: Session) => s.projectId || s.project || s.workspaceId || s.workspace || s.id;
  const projects = new Set(sessions.filter((s) => selected.has(s.id)).map(key));
  const preferred: Session[] = [];
  const rest: Session[] = [];
  const count = slots.filter((id) => id === null).length;
  for (const session of sessions) {
    if (selected.has(session.id)) continue;
    selected.add(session.id);
    const project = key(session);
    if (projects.has(project)) rest.push(session);
    else {
      preferred.push(session);
      projects.add(project);
    }
    if (preferred.length === count) break;
  }
  return preferred.concat(rest).slice(0, count);
}
