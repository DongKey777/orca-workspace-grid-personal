import { createWorkerDock, workerDockCss, refreshWorkerClocks } from "./worker-dock";
import { applyShellRun, type ShellRun } from "./shell-run";
import { createSlash } from "./slash";
import { createCommandMenu } from "./command-menu";
import type { CommandTarget, SessionPart, SkillRef } from "./command-data";
import { createFind, findCss } from "./find";
import { restoreChat, backUpChat, flushChat, chatRecovery } from "./chat-recovery";
import { preventCompositionBreak, visualEdge, recallItems, TEXT_LIMIT } from "./composer-input";
import { closeQuestions, createQuestions, pendingQuestionSession, questionCss, type QuestionPrompt } from "./questions";
import { flat, MAX_PANES } from "./tiling";
import { layoutGrid, geometry, minimum } from "./layout";
import { neighbor } from "./geometry";
import {
  addColumn,
  balance,
  boardTree,
  closePane,
  insertPane,
  saveTree,
  selectColumns,
  type Placement,
} from "./board";
import { columnWidths } from "./column-widths";
import {
  addTab,
  allTabs,
  applyDrop,
  createHistory,
  MAX_TABS,
  normalize,
  paneOf,
  placeNames,
  removeTab,
  replaceTab,
  showTab,
  tabsOf,
  type TabDrop,
} from "./tabs";
import { createTabMemory, surplus } from "./tab-state";
import { createTabStrip, tabStripCss, type Tab } from "./tab-strip";
import { element as el, markdownCss } from "./markdown";
import { openFileError } from "./file-links";
import {
  createLatest,
  frameBudget,
  readWithRetry,
  requestSlot,
  retryAfter,
  errorCode,
} from "./requests";
import {
  activateFile,
  fileMenuCss,
  loadFilePreference,
  fileShortcut,
  type FileGesture,
} from "./file-menu";
import { previewStyles } from "./attachment-preview";
import { createFilePane, filePaneCss } from "./file-pane";
import { appendToolOutput } from "./tool-output";
import {
  appendTranscript, renderTranscript, refreshElapsed, updateActivity, type Entry,
} from "./transcript";
import { clearAgentLoads, resumeAgentLoads } from "./transcript-details";
import { recentHistoryStart } from "./responses";
import { prepareMove } from "./motion";
import { imagesCss, preview, setImageLoader } from "./images";
import { loadChatImage } from "./image-loader";
import { createQueue, queueCss, type QueueCard, type QueueAction, type QueueMove } from "./queue";
import { createAttachments, attachmentsCss, draftFiles, type Attachment } from "./attachments";
import { withUploads } from "./upload";
import { connectionCss, connectionDialog } from "./connection";
import { updateNotice } from "./update";
import { offerStreamWelcome } from "./welcome";
import { createOptions, optionsCss, type SessionOptions } from "./options";
import { initialOptions, flushInitialOptions, prioritizeOptions } from "./initial-options";
import { suggestionField, suggestionCss } from "./suggestion";
import { registerGridShortcut } from "./grid-shortcut";
import { onShortcut } from "./shortcut-events";
import {
  clearKey,
  holdTip,
  keys,
  openShortcuts,
  registerHints,
  shortcutCss,
  showKey,
} from "./shortcut-hints";
import { type Action, keyText, matchShortcut, type ShortcutMatch, shortcuts } from "./shortcuts";
import { pageHidden, visibleInStage, visibleWorkspaces } from "./visible-workspaces";
import {
  type Session,
  type WorkspaceInfo,
  type QueueView,
  type OlderPage,
  type ReplyAppend,
  type ActivityUpdate,
  type PromptSuggestion,
  describeError,
  recent,
  statusLabel,
} from "./protocol";
import {
  type Board,
  type Slot,
  parseBoard,
  start,
  newId,
  layoutKey,
  restore,
  createWriter,
  followLayout,
} from "./sync";
import { button, icon, keepFocus, sameSessionLabels, style, subtitle, title } from "./view";
import { type AddPaneAction, picker, pickerCss, type PickerTarget } from "./picker";
import { openCreation, creationCss, type CreationIntent } from "./creation";
import { observeOrder } from "./session-order";
import { sessionOrderCss } from "./session-order-menu";
import { reorderCss } from "./session-reorder";
import { initialSettings, sessionPreference } from "./session-preference";
import { createRail, railCss } from "./rail";
import { appearance, openLayout, menuCss } from "./menu";
import { dragCss, dragTitle, firstNew, paneStatus, sessionStamp } from "./interaction";
import { createReply, replyCss } from "./reply";
import {
  createDraftStore,
  deliveredPick,
  hasDraft,
  sendRoute,
  skillRefs,
  type Draft,
  type DraftPick,
  type PickValues,
} from "./drafts";

setImageLoader(loadChatImage);
style(
  pickerCss +
    creationCss +
    sessionOrderCss +
    reorderCss +
    menuCss +
    dragCss +
    railCss +
    queueCss +
    workerDockCss +
    questionCss +
    findCss +
    markdownCss +
    imagesCss +
    fileMenuCss +
    filePaneCss +
    previewStyles +
    attachmentsCss +
    connectionCss +
    replyCss +
    suggestionCss +
    optionsCss +
    tabStripCss +
    shortcutCss,
);
void appearance();
void loadFilePreference();
document.documentElement.lang = "ko";
const sync = button("다시 시도", "icon", "sync");
const notice = el("div", "status");
const noticeText = el("span");
notice.append(noticeText, sync);
notice.setAttribute("role", "status");
notice.hidden = true;
const stage = el("div", "stage");
const root = el("main", "grid");
const frame = el("div", "grid-frame");
const workspace = el("div", "grid-workspace");
const toolbar = el("div", "grid-toolbar");
toolbar.setAttribute("role", "group");
toolbar.setAttribute("aria-label", "그리드 관리");
toolbar.hidden = true;
const railButton = button("그리드 세션 목록 열기", "icon grid-toggle", "sidebar");
const restorePane = button("원래 크기로 복원", "icon restore-pane", "shrink");
showKey(restorePane, "zoom");
restorePane.onclick = () => toggleZoom(active);
const layoutButton = button("분할 및 배치", "icon layout-trigger", "panels");
layoutButton.append(icon("swap"));
layoutButton.setAttribute("aria-haspopup", "dialog");
layoutButton.setAttribute("aria-expanded", "false");
showKey(layoutButton, "layout-menu");
layoutButton.onclick = layoutMenu;
const addPane = button(shortcuts["add-pane"].label, "icon add-column", "split");
addPane.onclick = () => extendGrid("add-pane");
toolbar.append(railButton, restorePane, layoutButton, addPane);
const nativeInputSizing = CSS.supports("field-sizing", "content");
const compact = matchMedia("(max-width: 759px)");
const railKey = "grid.rail.open.v1";
let partial = false;
const rail = createRail(
  (s, newTab) => {
    if (!writeable() || !lookup.has(s.id)) return;
    if (compact.matches) showRail(false);
    select(active, s, newTab);
  },
  closeRail,
  (id) => refreshCreated(id, active),
  (id) => lookup.get(id),
  { available: () => removals.available({ board, active }, known), restore: restoreRemoved },
  (next) => preference.change(next),
  (anchor, intent) => startCreation(active, anchor, intent),
);
rail.node.id = "grid-sessions";
rail.node.hidden = true;
showKey(railButton, "session-list");
railButton.setAttribute("aria-controls", rail.node.id);
railButton.setAttribute("aria-expanded", "false");
railButton.onclick = () => showRail(true);
compact.addEventListener("change", () => {
  if (compact.matches && !rail.node.hidden) showRail(false, false);
});
stage.append(root);
workspace.append(toolbar, stage);
frame.append(rail.node, workspace);
let wantFocus: { cell?: Cell; from: Element | "startup" } | undefined =
  document.activeElement === document.body ? { from: "startup" } : undefined;
function cancelFocus() {
  wantFocus = undefined;
}
document.addEventListener("pointerdown", cancelFocus, true);
document.addEventListener("focusin", cancelFocus, true);
document.addEventListener("keydown", (event) => {
  if (event.key === "Tab") cancelFocus();
}, true);
document.body.replaceChildren(notice, frame);
const filesPane = createFilePane(
  frame,
  () => {
    requestAnimationFrame(() =>
      cells[active]?.node.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
  },
  () => valid && !doc.readOnly && !muted,
  () => giveFocus(active),
);

const [doc, railOpen] = await Promise.all([
  start(),
  compact.matches ? false : orca.storage.get(railKey).catch(() => false),
]);
let board: Board = { version: 1, slots: [null], splits: {} };
let valid = false;
let muted = false;
// Electron can keep the host window visible while its Grid tab is parked.
// Focus wins over a stale WebKit visibility flag after a macOS wake.
function suspended() {
  return document.hidden || (pageHidden() && !document.hasFocus());
}
let parked = suspended();
let storageKey = "";
const write = createWriter(orca.storage);
const widths = columnWidths(orca.storage);
let sharedLayout: ReturnType<typeof followLayout> | undefined;
let saving = false;
let saveNumber = 0;
let revision = 0;
let active = 0;
let zoomed = false;
let menuClose: (() => void) | undefined;
const focusKey = () => storageKey + ".focus";
const menuOpen = () =>
  !!document.querySelector(
    '.layout-menu,.picker,.session-order-menu:popover-open,[data-reordering],.session-options,.file-menu,.pane-options,dialog[open],[data-grid-picker=portal] [data-slot="popover-content"][data-state=open]',
  );
function filesPaneFocused() {
  return !!document.activeElement?.closest(".file-pane");
}
let savedFocus: number | undefined;
// Walking the panes writes the pane a person stopped at, not every one on the way.
const focusWrite = createLatest();
function rememberFocus() {
  if (!valid || doc.readOnly || !storageKey || active === savedFocus) return;
  const index = active;
  const key = focusKey();
  savedFocus = index;
  focusWrite.send(async () => {
    try {
      await orca.storage.set(key, index);
    } catch (error) {
      if (retryAfter(error) !== undefined) throw error;
      if (savedFocus === index) savedFocus = undefined;
    }
  });
}

let layout: ReturnType<typeof layoutGrid> | undefined;
function disposeLayout() {
  layout?.dispose();
  layout = undefined;
}
let sessionPicker: ReturnType<typeof picker> | undefined;
let sessions: Session[] = [];
let worktrees: readonly WorkspaceInfo[] = [];
let settings = initialSettings;
let sidebarView = initialSettings.view;
const listOrder = observeOrder();
let lastTreeRead = -Infinity;
let treeFlight: Promise<void> | undefined;
let lookup = new Map<string, Session>();
let lastList = 0;
let online = false;
let listFlight: Promise<void> | undefined;
let readingChoices = false;
let choicesAfter = -Infinity;
let cells: Cell[] = [];
// The Cells of tabs behind the shown one, the one longest out of sight first.
const resting = new Map<string, Cell>();
const MAX_RESTING = 12;
const everyCell = () => [...cells, ...resting.values()];
let tabMemory = createTabMemory();
let removals = createHistory();
const known = (id: string) => lookup.has(id);
const hiddenTabs = () => allTabs(board).filter((id) => !board.slots.includes(id));
const quiet = visibleWorkspaces(stage, () => {
  if (!valid || !online || muted) return [];
  // Orca silences a whole worktree, and nobody sees what a chat behind a tab wants to report.
  const audible = new Set(hiddenTabs().map((id) => lookup.get(id)?.workspaceId));
  return cells.flatMap(({ id, scope, loaded, stale, node, body, stream, disposed }) => {
    const chat = id && lookup.get(id);
    if (!chat || !scope || !loaded || stale || disposed || node.hidden || body.hidden) return [];
    return chat.workspaceId && audible.has(chat.workspaceId) ? [] : [{ id, scope, stream }];
  });
});
const cliOwners = new WeakMap<Draft, string>();
const sending = new Set<string>();
const pendingDelivery = new WeakMap<Draft, { text: string; nonce: string }>();
const draftFor = createDraftStore((draft) =>
  pendingDelivery.has(draft) ||
  chatRecovery(draft) === "protected" ||
  everyCell().some((cell) => cell.draft === draft),
);
const writeable = () => valid && !doc.readOnly;
function updateRail() {
  rail.update(sessions, board, active, writeable(), partial, sending, worktrees, settings);
}
function refreshLists(order = settings.order) {
  settings = listOrder(order, sidebarView, sessions, worktrees);
  sessionPicker?.update(sessions, partial, worktrees, settings);
  updateRail();
}
// The sidebar catalogue can be slow on large hosts. Never hold up chat reads for it.
function refreshWorktrees(fresh = false) {
  if (treeFlight || (!fresh && Date.now() - lastTreeRead < 10_000)) return treeFlight;
  treeFlight = readWorktrees(fresh);
  return treeFlight;
}
async function readWorktrees(fresh: boolean) {
  try {
    await requestSlot();
    const next = await orca.plugin.request("grid.worktrees", { fresh }, { timeoutMs: 8500 });
    if (!Array.isArray(next?.worktrees) || muted || !valid) return;
    const view = next.view ?? {};
    const sameView = JSON.stringify(view) === JSON.stringify(sidebarView);
    if (sameView && JSON.stringify(next.worktrees) === JSON.stringify(worktrees)) return;
    if (!sameView) sidebarView = view;
    worktrees = next.worktrees;
    refreshLists();
  } catch {
    // Older hosts still provide selectable chats through agent.list.
  } finally {
    lastTreeRead = Date.now();
    treeFlight = undefined;
  }
}
function closeRail() {
  showRail(false);
  giveFocus(active);
}
function toggleRail() {
  if (rail.node.hidden) showRail(true);
  else closeRail();
}
function refreshChoices() {
  if (muted || suspended() || !valid || !online) return;
  if (!listFlight && performance.now() >= choicesAfter) void poll(true, "inventory");
  void refreshWorktrees();
}
function showRail(open: boolean, interactive = true) {
  if (!open) rail.closeMenu();
  rail.node.hidden = !open;
  if (open && interactive) refreshChoices();
  railButton.hidden = open;
  railButton.setAttribute("aria-expanded", String(open));
  updateRail();
  for (const cell of cells) cell.strip.fit();
  if (!interactive) return;
  if (!compact.matches) void orca.storage.set(railKey, open).catch(() => {});
  if (open) rail.search.focus({ preventScroll: true });
}
let saveError = "",
  connectionError = "",
  passing = "";
let passingTimer: ReturnType<typeof setTimeout> | undefined;
/** One line that goes away by itself and leaves the layout alone. */
function showNote(text: string) {
  clearTimeout(passingTimer);
  passing = text;
  if (text) passingTimer = setTimeout(showNote, 5000, "");
  announce();
}
function announce() {
  const error = saveError || connectionError;
  const stale = cells.some((c) => c.stale);
  const lasting =
    error ||
    (stale ? "일부 대화를 갱신하지 못했어요." : "") ||
    (!valid
      ? "잘못된 그리드 파일입니다. Source에서 내용을 확인하세요."
      : doc.readOnly
        ? "읽기 전용입니다. 변경하려면 편집 가능한 파일로 여세요."
        : "");
  const text = error || passing || lasting;
  if (noticeText.textContent !== text) noticeText.textContent = text;
  notice.classList.toggle("passing", !lasting);
  const hideSync = !(saveError || connectionError || stale);
  if (sync.hidden !== hideSync) sync.hidden = hideSync;
  if (notice.hidden !== !text) notice.hidden = !text;
}
function sameOwner(a: Session, b: Session | undefined) {
  return (
    a.id === b?.id &&
    a.agent === b.agent &&
    a.workspaceId === b.workspaceId &&
    a.ownerToken === b.ownerToken
  );
}
function controls(previous?: ReadonlyMap<string, Session>) {
  if (sync.disabled !== !!listFlight) sync.disabled = !!listFlight;
  for (const cell of cells) {
    if (previous && cell.id) {
      const before = previous.get(cell.id);
      const after = lookup.get(cell.id);
      if (
        before && after && sameOwner(before, after) &&
        before.state === after.state && sameSessionLabels(before, after)
      ) {
        if (before.updatedAt !== after.updatedAt) cell.updateIndicator();
        cell.updateTabs();
        continue;
      }
    }
    cell.update();
  }
  updateRail();
  announce();
}
function focus(index: number) {
  if (index < 0 || index >= cells.length) return;
  const changed = active !== index;
  active = index;
  if (changed) {
    prioritizeOptions(cells[index].id);
    rememberFocus();
    updateRail();
  }
  cells[index].readIfFollowing();

  cells.forEach((c, i) => c.node.classList.toggle("selected", i === index));
}
function persist() {
  if (!valid || doc.readOnly) return;
  const gen = revision;
  const seq = ++saveNumber;
  saving = true;
  void write(storageKey, board).then(
    () => {
      if (gen === revision && seq === saveNumber) {
        saving = false;
        saveError = "";
        // A change heard while this was saving waits for it. Our own write needs no read of its own.
        sharedLayout?.resume();
        announce();
      }
    },
    () => {
      if (gen === revision && seq === saveNumber) {
        saving = false;
        saveError = "배치 자동 저장 실패 · 새로고침 버튼으로 다시 시도하세요.";
        announce();
      }
    },
  );
}
function giveFocus(index: number) {
  const c = cells[index];
  if (!c) return;
  if (zoomed && index !== active) {
    zoomed = false;
    position();
  }
  focus(index);
  if (compact.matches && !rail.node.hidden) showRail(false);
  c.node.scrollIntoView({ block: "nearest", inline: "nearest" });
  wantFocus = undefined;
  if (c.vacant()) {
    (c.change.disabled ? layoutButton : c.change).focus({ preventScroll: true });
    return;
  }
  if (c.questions.blocking()) {
    c.questions.node.focus({ preventScroll: true });
    return;
  }
  if (c.queue.editing()) {
    c.queue.node.querySelector("textarea")?.focus({ preventScroll: true });
    return;
  }
  if (c.input.disabled) {
    // Not a button: what a person types before the chat is there must not press anything.
    c.stream.focus({ preventScroll: true });
    if (document.activeElement === c.stream) wantFocus = { cell: c, from: c.stream };
    return;
  }
  focusInput(c);
}
function focusInput(c: Cell) {
  if (document.activeElement === c.input) return;
  c.input.focus({ preventScroll: true });
  const pos = c.draft.position;
  if (pos) c.input.setSelectionRange(...pos);
}
function finishFocus() {
  if (!wantFocus?.cell) return;
  const { cell: c, from } = wantFocus;
  if (
    cells[active] !== c || c.node.hidden || c.vacant() || !writeable() ||
    c.stale || c.questions.blocking() || c.queue.editing() || keysBlocked()
  ) return cancelFocus();
  // Chromium can still report the disabled composer or send button until blur.
  if (c.input.disabled) return;
  if (document.activeElement !== document.body && document.activeElement !== from)
    return cancelFocus();
  if (!document.hasFocus() || pageHidden()) return;
  cancelFocus();
  if (!visibleInStage(c.input, stage.getBoundingClientRect())) return;
  focusInput(c);
  if ((from === c.compose || from === c.stream) && c.input.selectionStart !== c.input.selectionEnd)
    c.input.selectionStart = c.input.selectionEnd;
}
function nameOf(id: string) {
  const chat = lookup.get(id);
  return chat ? title(chat) : lastList ? "세션 다시 선택" : "불러오는 중…";
}
function tabRow(id: string): Tab {
  const chat = lookup.get(id);
  return {
    id,
    name: nameOf(id),
    detail: chat ? subtitle(chat) : "",
    state: tabMemory.failed(id) ? "failed" : tabMemory.finished(id) ? "finished" : chat?.state,
    locked: sending.has(id),
  };
}
/** Shows an open chat, whichever pane or tab it is in. */
function goToTab(id: string) {
  const pane = paneOf(board, id);
  if (pane < 0) return;
  if (board.slots[pane] === id || setBoard({ board: showTab(board, pane, id), active: pane }))
    giveFocus(pane);
}
function stepTab(step: 1 | -1) {
  const tabs = tabsOf(board, active);
  if (tabs.length < 2) return showNote("이 칸에는 다른 탭이 없어요.");
  const at = tabs.indexOf(board.slots[active]!) + step;
  goToTab(tabs[(at + tabs.length) % tabs.length]);
}
function select(index: number, { id }: Session, add = false) {
  if (paneOf(board, id) >= 0) return goToTab(id);
  if (!writeable() || !cells[index] || !lookup.has(id)) return;
  const next = add ? addTab(board, index, id) : replaceTab(board, index, id);
  if (!next) noteTabLimit();
  else if (setBoard({ board: next, active: index })) giveFocus(index);
}
function noteTabLimit() {
  showNote(`탭은 ${MAX_TABS}개까지 열 수 있어요.`);
}
async function refreshCreated(
  id: string | undefined,
  index: number,
  cell = cells[index],
  current?: () => boolean,
) {
  const generation = revision;
  const selection = new AbortController();
  const stop = () => selection.abort();
  for (const type of ["pointerdown", "keydown", "compositionstart", "input"])
    document.addEventListener(type, stop, { capture: true, signal: selection.signal });
  try {
    for (const ms of [0, 240, 620, 1000]) {
      if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
      if (generation !== revision || (current && !current())) return;
      await poll(true, "inventory");
      if (generation !== revision || (current && !current()) || !id || muted || !writeable()) return;
      if (
        selection.signal.aborted || suspended() || cell !== cells[index] ||
        active !== index || cell.busy() || filesPaneFocused() || menuOpen()
      ) break;
      const session = lookup.get(id);
      if (!session) continue;
      if (compact.matches) showRail(false);
      select(index, session, !cell.vacant());
      return;
    }
  } finally {
    selection.abort();
  }
  showNote("새 채팅을 만들었어요. 세션 목록에서 선택하세요.");
}
function startCreation(index: number, anchor: HTMLElement, intent: CreationIntent) {
  const cell = cells[index];
  const gen = revision;
  const canRun = () => !muted && gen === revision && writeable() && !frame.inert && cells[index] === cell;
  if (!cell || !canRun()) return;
  if (intent.kind === "chat" && allTabs(board).length >= MAX_TABS) return noteTabLimit();
  focus(index);
  openCreation(anchor, intent, {
    canRun,
    async refresh() {
      await treeFlight;
      if (canRun()) await refreshWorktrees(true);
    },
    created: (id) => refreshCreated(id, index, cell, canRun),
    notify: showNote,
  });
}
/** A vacant pane has no tab to keep, so there this fills the pane. */
function newTab(index = active) {
  const cell = cells[index];
  if (!cell) return;
  const add = !cell.vacant();
  if ((add || !cell.id) && allTabs(board).length >= MAX_TABS) return noteTabLimit();
  choose(index, add ? cell.add : cell.change, add ? "add" : "fill");
}
function changeSession(index = active) {
  if (cells[index]) choose(index, cells[index].change);
}
function choose(
  index: number,
  anchor: HTMLElement,
  mode: PickerTarget["mode"] = cells[index].vacant() ? "fill" : "change",
) {
  if (!writeable()) return;
  const toggle = anchor.getAttribute("aria-expanded") === "true";
  sessionPicker?.dismiss();
  menuClose?.();
  if (toggle) return;
  refreshChoices();
  const gen = revision;
  sessionPicker = picker(
    sessions,
    {
      mode,
      current: board.slots[index],
      places: placeNames(board, index),
    },
    (s) => {
      if (gen === revision && writeable()) select(index, s, mode === "add");
    },
    anchor,
    partial,
    () => {
      sessionPicker = undefined;
    },
    worktrees,
    settings,
    preference.change,
    (target, intent) => startCreation(index, target, intent),
  );
}
function fillRecent() {
  if (!writeable()) return;
  const open = allTabs(board);
  const picks = recent(sessions, [...board.slots, ...open]).slice(0, MAX_TABS - open.length);
  if (!picks.length) return showNote("더 불러올 채팅이 없어요. Orca에서 새 채팅을 열어 주세요.");
  const slots = board.slots.map((id) => id ?? picks.shift()?.id ?? null);
  if (setBoard({ board: { ...board, slots }, active })) giveFocus(active);
}
/** The Cells that `next` takes off the Grid. */
function leavingCells(next: Board) {
  const open = new Set(allTabs(next));
  return everyCell().filter(({ id }) => id && !open.has(id));
}
/** Every change of the board made here goes through this. "bulk" replaces the arrangement. */
function setBoard(change: Placement, kind?: "bulk" | "restore") {
  if (!writeable()) return false;
  const next = normalize(change.board);
  const index = Math.max(0, Math.min(change.active, next.slots.length - 1));
  const open = new Set(allTabs(next));
  const leaving = allTabs(board).filter((id) => !open.has(id));
  const going = leavingCells(next);
  if (leaving.some((id) => sending.has(id)) || going.some((c) => c.delivering())) {
    showNote("전송 중인 채팅은 전송이 끝나면 뺄 수 있어요.");
    return false;
  }
  if (going.some((c) => c.queue.editing())) {
    showNote("편집 중인 대기 메시지를 저장하거나 취소한 뒤 칸을 바꾸세요.");
    return false;
  }
  const moved = prepareMove(cells);
  if (kind !== "restore") removals.record({ board, active }, next);
  if (board.tree !== next.tree || board.slots.length !== next.slots.length)
    void widths.remember(storageKey, board, next).catch(() => showNote("칸 너비를 저장하지 못했어요."));
  if (kind === "bulk" || index !== active || next.slots.length !== cells.length) zoomed = false;
  board = next;
  active = index;
  draw();
  moved?.(cells);
  if (kind === "bulk" ? leaving.length : leaving.length > 1)
    showNote(
      `채팅 ${leaving.length}개를 Grid에서 뺐어요. ${keyText("restore")}로 되돌릴 수 있어요.`,
    );
  else if (leaving.length || kind === "restore") showNote("");
  persist();
  rememberFocus();
  return true;
}
/** The tab a pane falls back to when this one leaves it. */
function shownBefore(pane: number, id: string) {
  return tabMemory.latest(tabsOf(board, pane).filter((tab) => tab !== id));
}
/** Takes a chat off the Grid. The last tab of a pane takes the pane with it. */
function takeOffTab(id = board.slots[active]) {
  if (!id) return takeOffPane(active);
  const pane = paneOf(board, id);
  if (pane < 0) return;
  if (tabsOf(board, pane).length < 2) return takeOffPane(pane);
  const next = removeTab(board, pane, id, shownBefore(pane, id));
  if (setBoard({ board: next, active: pane })) giveFocus(pane);
}
function canRemovePane(index: number) {
  return writeable() && (cells.length > 1 || !!board.slots[index]);
}
function takeOffPane(index: number) {
  if (!canRemovePane(index)) return;
  if (setBoard(closePane(board, index, active))) giveFocus(active);
}
function restoreRemoved() {
  if (!writeable()) return;
  const back = removals.restore({ board, active }, known);
  if (!back) return showNote("되돌릴 채팅이 없어요.");
  if (setBoard(back, "restore")) giveFocus(active);
  else removals.record(back, board);
}
function canAddPane() {
  return writeable() && board.slots.length < MAX_PANES;
}
function extendGrid(action: AddPaneAction, index = active) {
  if (!writeable()) return;
  if (!canAddPane()) return showNote(`칸은 ${MAX_PANES}개까지 만들 수 있어요.`);
  const next = action === "add-pane"
    ? addColumn(board)
    : insertPane(board, index, action === "split-right" ? "x" : "y", null);
  openPane(next, action);
}
function openPane(next: Placement, action: AddPaneAction) {
  if (!setBoard(next)) return;
  giveFocus(next.active);
  choose(next.active, cells[next.active].change, action);
}
async function changeCount(count: number) {
  const before = board;
  const menu = menuClose;
  let remembered;
  let missed = false;
  if (count > 1) {
    try {
      remembered = await widths.read(storageKey, count);
    } catch {
      missed = true;
    }
    if (menu !== menuClose || board !== before || !writeable() || muted || keysBlocked()) return;
  }
  const next = selectColumns(board, count, active, remembered);
  const selected = board.slots[active];
  const index = selected ? next.slots.indexOf(selected) : active;
  if (!setBoard({ board: next, active: index }, "bulk")) return;
  giveFocus(active);
  // After taking chats off, the note says how to bring them back.
  if (missed && count >= before.slots.length) showNote("저장한 칸 너비를 읽지 못했어요.");
}
function toggleZoom(index: number) {
  if (cells.length < 2) return;
  sessionPicker?.dismiss();
  menuClose?.();
  focus(index);
  const moved = prepareMove(cells);
  zoomed = !zoomed;
  position();
  moved?.(cells);
  giveFocus(index);
}
function balancePanes() {
  if (!writeable() || board.slots.length < 2) return;
  zoomed = false;
  board = balance(board);
  position();
  cells[active].node.scrollIntoView({ block: "nearest", inline: "nearest" });
  persist();
}
function layoutMenu() {
  const { index } = cells[active];
  const toggle = layoutButton.getAttribute("aria-expanded") === "true";
  sessionPicker?.dismiss();
  menuClose?.();
  if (toggle) return;
  menuClose = openLayout(layoutButton, {
    board,
    active,
    quiet,
    updates,
    paneCommands: [
      {
        action: "split-right",
        label: "오른쪽으로 나누기",
        enabled: canAddPane(),
        run: () => extendGrid("split-right", index),
      },
      {
        action: "split-down",
        label: "아래로 나누기",
        enabled: canAddPane(),
        run: () => extendGrid("split-down", index),
      },
      {
        action: "zoom",
        label: zoomed ? "원래 크기로 복원" : "칸 확대",
        enabled: cells.length > 1,
        run: () => toggleZoom(index),
      },
      {
        action: "remove-pane",
        label: shortcuts["remove-pane"].label,
        enabled: canRemovePane(index),
        run: () => takeOffPane(index),
      },
    ],
    writable: writeable(),
    recent: writeable() && online && !!sessions.length && board.slots.includes(null),
    resize: changeCount,
    fill: fillRecent,
    append: () => extendGrid("add-pane"),
    reset: balancePanes,
    apply: (saved, index) => {
      if (setBoard({ board: saved, active: index }, "bulk")) giveFocus(active);
    },
  });
}
/** Keys that change the board do nothing on one that cannot be written. */
function usable(action: Action) {
  if (action === "remove-pane" || action === "remove-tab") return canRemovePane(active);
  return writeable() || !shortcuts[action].edits;
}
function runShortcut({ action, code }: ShortcutMatch) {
  switch (action) {
    case "new-tab":
      return newTab();
    case "previous-tab":
      return stepTab(-1);
    case "next-tab":
      return stepTab(1);
    case "remove-tab":
      return takeOffTab();
    case "restore":
      return restoreRemoved();
    case "change-session":
      return changeSession();
    case "add-pane":
    case "split-right":
    case "split-down":
      return extendGrid(action);
    case "balance":
      return balancePanes();
    case "one-row":
      if (!flat(boardTree(board))) return changeCount(board.slots.length);
      return;
    case "go-pane":
      return giveFocus(Number(code.at(-1)) - 1);
    case "go-neighbor": {
      const { boxes } = geometry(boardTree(board), stage.clientWidth, stage.clientHeight);
      return giveFocus(neighbor(boxes, active, code));
    }
    case "remove-pane":
      return takeOffPane(active);
    case "zoom":
      return toggleZoom(active);
    case "session-list":
      return toggleRail();
    case "layout-menu":
      return layoutMenu();
    case "all-shortcuts":
      return openShortcuts();
  }
}
function keysBlocked() {
  return frame.inert || !cells[active] || menuOpen() || root.matches(".dragging,.resizing");
}
// Orca posts two messages of its own for every keydown with ⌘ or ⌃, one from the frame shell and
// one from the preload. The page cannot stop them or see which ones Orca refused.
window.addEventListener(
  "keydown",
  (e) => {
    if (e.isTrusted && !e.repeat && (e.metaKey || e.ctrlKey)) frameBudget.key();
  },
  { capture: true, passive: true },
);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || keysBlocked()) return;
  const { reply, input } = cells[active];
  if (reply.active() && !input.disabled) {
    e.preventDefault();
    reply.clear();
    input.focus({ preventScroll: true });
  } else if (zoomed) {
    e.preventDefault();
    toggleZoom(active);
  }
});
// This listens last, so an editor or a file link inside Grid keeps the ⌘⌥ keys it uses itself.
onShortcut(
  (e) => {
    // The rich editor claims every Enter. The one it uses with ⌘⌥, on a link, does not get here.
    const claimed =
      e.defaultPrevented &&
      !(e.key === "Enter" && e.target instanceof Element && e.target.closest(".ProseMirror"));
    const match = matchShortcut(e, claimed);
    if (!match || keysBlocked()) return;
    if (match.action !== "go-neighbor") {
      if (!usable(match.action)) return;
      if (filesPaneFocused() && shortcuts[match.action].chatOnly) return;
    }
    return match;
  },
  (match) => {
    if (!match.repeat) runShortcut(match);
  },
);
document.addEventListener(
  "pointerdown",
  (e) => {
    if (compact.matches && !rail.node.hidden && !rail.node.contains(e.target as Node) &&
        !(e.target as Element).closest(".creation-menu, .creation-dialog"))
      showRail(false);
  },
  true,
);
/** The parts of a header where a quick second click counts: a × of either kind and the empty part. */
function repeatable(target: Element) {
  if (target.matches(".pane-head")) return "header";
  if (target.closest(".tab-close")) return "tab";
  if (target.closest(".pane-head>.close")) return "pane";
}
// The first click can bring another tab, pane or button under the pointer. So a quick second one
// counts only where it meets the same part again.
let firstClick: ReturnType<typeof repeatable>;
document.addEventListener(
  "click",
  (e) => {
    const target = e.target as Element;
    const part = repeatable(target);
    if (e.detail < 2) firstClick = part;
    else if (target.closest(".pane-head,.grid-toolbar") && (!part || part !== firstClick))
      e.stopPropagation();
  },
  true,
);

class Cell {
  node = el("section", "pane");
  draft: Draft = { text: "", files: [] };
  input = el("textarea");
  suggestion = suggestionField(this.input);
  promptSuggestion?: PromptSuggestion;
  question?: QuestionPrompt;
  compose = el("div", "compose");
  commandAnchor = el("div");
  commandTarget(card?: QueueCard): CommandTarget | undefined {
    const { id, scope } = this;
    const agent = id && lookup.get(id)?.agent;
    if (
      !id ||
      !scope ||
      !agent ||
      this.recheck ||
      !online ||
      this.disposed ||
      this.stale ||
      scope !== this.draft.scope
    )
      return;
    const next = card ? (card.editAgent ?? card.targetAgent) : this.draft.pick?.agent;
    return {
      id,
      scope,
      agent,
      ...(next && next !== agent ? { pickedAgent: next } : {}),
      ...(card ? { editing: true } : {}),
    };
  }
  commands = createCommandMenu(this.input, this.commandAnchor, {
    target: () => this.commandTarget(),
    marks: () => this.draft.skills ?? [],
    setMarks: (marks) => {
      this.draft.skills = marks.length ? marks : undefined;
    },
    dispatch: (session) => void this.submit(false, session),
  });
  questions = createQuestions(
    () => !this.disposed && active === this.index && !this.node.hidden && !menuOpen(),
    async (answer) => {
      const id = this.id;
      if (
        !id ||
        !valid ||
        !online ||
        doc.readOnly ||
        this.stale ||
        this.disposed ||
        this.question?.key !== answer.key ||
        sending.has(id)
      )
        throw { code: "conflict" };
      sending.add(id);
      this.update();
      try {
        const result = await orca.plugin.request("grid.answer", { id, ...answer });
        if (result.accepted !== true) throw Error("unconfirmed");
      } finally {
        sending.delete(id);
        if (!this.disposed) this.update();
      }
    },
    () => {
      if (!this.disposed) {
        this.version = undefined;
        this.update();
        void this.refresh(true);
      }
    },
    () => this.id,
  );
  slash = createSlash(
    this.input,
    () => this.openOriginal(),
    (id) => this.options.openModel(id),
    () => {
      this.optionsRead = 0;
      void this.refresh(true);
    },
    async (signal, requireChoices) =>
      !this.settings || (requireChoices && !this.settings.models.length)
        ? this.loadModels(signal)
        : this.settings,
    async (key, value, version) => {
      await this.changeOptions({ [key]: value }, version);
      if (this.draft.pick) this.selectAgent(undefined);
    },
  );
  submittedSuggestion?: string;
  head = el("div", "pane-head");
  change = button("세션 변경", "choose");
  private indicator = el("span", "dot");
  strip = createTabStrip(this.change, goToTab, takeOffTab);
  add = button("새 탭으로 세션 추가", "icon new-tab", "plus");
  zoom = button("확대", "icon maximize", "zoom");
  recentButton = button("최근 채팅 열기", "recent");
  cancelDrag: () => void;
  version?: string;
  liveRevision?: string;
  entries: Entry[] = [];
  private historyStart = 0;
  scope?: string;
  ownerToken?: string;
  older?: string;
  // Display-only command changes may move the first row of the 100-row
  // window. Only grid.read may supply a cursor for the new boundary.
  private shifted = false;
  private requestEarlier = false;
  private historyKey?: string;
  private olderRequest?: AbortController;
  private historyStatus = el("div", "history-status");
  private historyPaused = false;
  private historyFrame = 0;
  private triedFill = false;
  private expandedHistory?: "reading" | "returned" | { firstMessage?: string };
  renderState: Parameters<typeof renderTranscript>[2] = { state: "", truncated: false };
  settings?: SessionOptions;
  optionsRead = 0;
  context = el("div", "chat-context");
  workspaceLabel = el("span", "clip");
  workspaceButton = button("원본 채팅 열기", "context-workspace", "branch");
  streamButton = button("실시간 응답 연결", "context-stream", "activity");
  optionRevision = 0;
  changingOption = false;
  options = createOptions({
    change: (values, version) => this.changeOptions(values, version),
    select: (pick) => this.selectAgent(pick),
    reveal: () => this.openOriginal(),
    load: (signal) => this.loadModels(signal),
    focus: () => {
      if (!this.disposed && !this.node.hidden && active === this.index && !this.input.disabled)
        this.input.focus({ preventScroll: true });
    },
    error: (note) => {
      if (this.disposed || this.draft.uncertain) return;
      this.draft.note = note;
      this.update();
    },
  });
  selectAgent(pick: DraftPick | undefined) {
    const id = this.id;
    if (
      !id ||
      this.disposed ||
      !this.scope ||
      this.scope !== this.draft.scope ||
      doc.readOnly ||
      !valid ||
      !online ||
      this.stale ||
      sending.has(id) ||
      (pick && (pick.pickedFromAgent !== lookup.get(id)?.agent || !this.queueView?.key))
    )
      throw { code: "conflict" };
    this.draft.pick = pick;
    this.commands.reset();
    if (!this.draft.uncertain) this.draft.note = undefined;
    this.backup();
    this.update();
  }
  async loadModels(life: AbortSignal): Promise<SessionOptions> {
    const { id, scope, ownerToken } = this;
    if (!id || this.changingOption) throw { code: "conflict" };
    const revision = ++this.optionRevision;
    const signal = AbortSignal.any([life, AbortSignal.timeout(6500)]);
    const check = () => {
      signal.throwIfAborted();
      if (
        this.disposed ||
        this.node.hidden ||
        !online ||
        this.stale ||
        !lookup.has(id) ||
        this.id !== id ||
        this.scope !== scope ||
        revision !== this.optionRevision
      )
        throw { code: "conflict" };
    };
    // Native waitForListing can outlive the local socket. Only poll an active listing.
    for (const delay of [0, 350, 800, 1600]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      check();
      await requestSlot();
      check();
      const result = await orca.plugin.request(
        "grid.options",
        { id, action: "catalog", ownerToken, scope },
        { signal },
      );
      check();
      if (result.listingInProgress) continue;
      this.settings = result;
      this.optionsRead = Date.now();
      this.update();
      return result;
    }
    throw { code: "unavailable" };
  }
  async changeOptions(values: PickValues, version: string) {
    const { id, ownerToken, scope } = this;
    if (
      !id ||
      this.disposed ||
      doc.readOnly ||
      !online ||
      !valid ||
      this.stale ||
      !lookup.has(id) ||
      this.changingOption ||
      this.settings?.version !== version ||
      sending.has(id)
    )
      throw { code: "conflict" };
    this.changingOption = true;
    const revision = ++this.optionRevision;
    this.optionsRead = 0;
    this.update();
    try {
      for (const key of ["model", "effort", "serviceTier", "fastMode"] as const) {
        const value = values[key];
        if (value === undefined) continue;
        const settings: SessionOptions | undefined = this.settings;
        if (!settings || settings.agent !== lookup.get(id)?.agent || this.stale || this.id !== id ||
            this.scope !== scope || this.ownerToken !== ownerToken || lookup.get(id)?.ownerToken !== ownerToken)
          throw { code: "conflict" };
        const selected: string | undefined =
          key === "model" || key === "effort"
            ? settings[key]
            : settings.speed?.key === key
              ? settings.speed.value
              : undefined;
        if (selected === value) continue;
        const result: SessionOptions = await orca.plugin.request("grid.options", {
          id,
          action: "set" as const,
          ownerToken, scope,
          key,
          value,
          version: settings.version,
        });
        if (this.disposed || revision !== this.optionRevision || this.id !== id)
          throw { code: "conflict" };
        this.settings = result;
      }
      this.optionsRead = Date.now();
    } finally {
      this.changingOption = false;
      if (!this.disposed) this.update();
    }
  }
  async openOriginal() {
    if (!this.id || !this.queueView?.key || this.disposed || !online) throw Error("unavailable");
    await orca.plugin.request("grid.reveal", { id: this.id, key: this.queueView.key });
  }
  fileNotice = "";
  openDraft(event: FileGesture) {
    if (!event.isTrusted || this.disposed || !(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>(
      "button.attachment-file,button.attachment-thumb",
    );
    const draft = button && draftFiles.get(button);
    const { id, scope } = this;
    if (!button || !draft || !id || !scope || button.disabled) return;
    if (button.classList.contains("attachment-thumb") && !event.shiftKey && event.type === "click")
      return;
    const currentLink = () =>
      !this.disposed && this.id === id && this.scope === scope && this.node.contains(button)
        ? button
        : undefined;
    activateFile(
      event,
      button,
      { id, scope, draft: draft.file },
      {
        currentLink,
        editor: (_anchor, { openCopy }) => draft.show(openCopy),
        fail: (error) => {
          if (currentLink()) this.showFileNotice(openFileError(error));
        },
      },
    );
  }
  showFileNotice(message: string) {
    this.fileNotice = message;
    this.update();
    setTimeout(() => {
      if (!this.disposed && this.fileNotice === message) {
        this.fileNotice = "";
        this.update();
      }
    }, 5000);
  }
  openFile(event: FileGesture) {
    if (!event.isTrusted || this.disposed || !(event.target instanceof Element)) return;
    if ("button" in event && event.type === "auxclick" && event.button !== 1) return;
    const selector = "button[data-file-href],button[data-attachment-key]";
    const button = event.target.closest<HTMLButtonElement>(selector);
    const { id, scope } = this;
    if (!button || !id) return;
    const container = [this.stream, this.questions.node, this.queue.node].find((node) =>
      node.contains(button),
    );
    if (!container) return;
    event.preventDefault();
    const { fileHref: href, attachmentKey: key, attachmentName: name } = button.dataset;
    const changedRow = ".changed-files .file-row";
    const fromChange =
      container === this.stream && href?.startsWith("/") && button.matches(changedRow);
    const messageId = (node: Element) =>
      node.closest<HTMLElement>("[data-tool-id]")?.dataset.toolId ??
      node.closest<HTMLElement>("[data-message-id]")?.dataset.messageId;
    const fromMessage = !fromChange && container === this.stream && href && messageId(button);
    const source =
      href && scope
        ? {
            id,
            scope,
            href,
            ...(fromChange ? { fromChange: true as const } : fromMessage ? { fromMessage } : {}),
          }
        : undefined;
    // A streaming update can replace the message DOM while file metadata is in flight.
    const currentLink = () => {
      if (this.disposed || this.id !== id || this.scope !== scope) return;
      if (
        container.contains(button) &&
        (!fromChange || button.matches(changedRow)) &&
        (!fromMessage || messageId(button) === fromMessage)
      )
        return button;
      return Array.from(container.querySelectorAll<HTMLButtonElement>(selector)).find((candidate) =>
        href
          ? candidate.dataset.fileHref === href &&
            (!fromChange || candidate.matches(changedRow)) &&
            (!fromMessage || messageId(candidate) === fromMessage)
          : !!key && candidate.dataset.attachmentKey === key,
      );
    };
    const fail = (error: unknown) => {
      if (!currentLink()) return;
      const message = scope ? openFileError(error) : "로컬 채팅에 연결된 뒤 파일을 열 수 있어요.";
      this.showFileNotice(message);
    };
    if (this.fileNotice) {
      this.fileNotice = "";
      this.update();
    }
    const target = source ?? (key && name ? { key, name } : undefined);
    if (!scope || !target) return fail(Error("unavailable"));
    activateFile(event, button, target, {
      direct: button.classList.contains("file-row"),
      currentLink,
      editor: (anchor, hint) => {
        if (key?.startsWith("image:") && anchor instanceof HTMLButtonElement) preview(anchor);
        else void filesPane.open(target, anchor, hint);
      },
      fail,
    });
  }
  recalled?: { items: string[]; index: number };
  unreadFrom?: number;
  editing = false;
  private draftKey?: string;
  private recheck?: { agent: string; workspaceId?: string; timer?: number };

  inventoryChanged(before?: Session, after?: Session) {
    if (!before) {
      if (!after || !this.recheck) return false;
      if (this.recheck.agent !== after.agent || this.recheck.workspaceId !== after.workspaceId)
        this.input.blur();
      return true;
    }
    if (sameOwner(before, after) || (!this.loaded && !this.readPending && !this.recheck))
      return false;
    this.retireOwner(before, !after && partial);
    return !!after;
  }
  private retireOwner(before: Session, incomplete: boolean) {
    // Retire the previous grant, including reads and appends already in transit.
    ++this.queueRevision;
    ++this.optionRevision;
    this.settings = undefined;
    this.optionsRead = 0;
    this.pauseHistory();
    this.triedFill = false;
    this.older = undefined;
    this.shifted = false;
    this.expandedHistory = undefined;
    this.historyKey = undefined;
    this.live = false;
    this.ownerToken = undefined;
    this.version = undefined;
    this.liveRevision = undefined;
    this.turnKey = undefined;
    this.queueView = undefined;
    this.question = undefined;
    this.queueOffline = true;
    this.lastRead = 0;

    const check = (this.recheck ??= { agent: before.agent, workspaceId: before.workspaceId });
    if (
      !incomplete || !this.editing || !this.scope || !this.draftKey || !before.agent ||
      this.draft.scope !== this.scope || this.input !== document.activeElement
    ) {
      this.input.blur();
      return;
    }
    // Allow only this local composition. The regular poll may be several seconds away.
    if (check.timer) return;
    check.timer = window.setTimeout(() => {
      if (this.recheck === check && this.editing) this.input.blur();
    }, 2000);
    window.setTimeout(() => {
      if (
        this.recheck === check && !this.disposed && !this.node.hidden &&
        this.vacant() && !listFlight && !muted && !suspended()
      ) void poll(true, this);
    }, 250);
  }
  remove = button("칸 빼기", "icon close", "close");
  pick = button("세션 선택", "pick");
  empty = el("div", "empty");
  body = el("div", "body");
  stream = el("div", "transcript");
  workerDock = createWorkerDock(this.stream);
  finder = createFind(
    this.stream,
    () => ({
      id: this.id,
      scope: this.scope,
      entries: this.entries,
      older: !!this.older || this.shifted,
      active: active === this.index && !this.node.hidden,
    }),
    () => {
      this.following = false;
    },
    () => this.showLoadedHistory(),
  );
  restoring = false;
  backupWarning = "";
  backup(owner = this.draft) {
    if (this.restoring || !valid || doc.readOnly) return;
    const pending = pendingDelivery.get(owner);
    backUpChat(
      owner,
      (message) => {
        if (!this.disposed && owner === this.draft && this.backupWarning !== message) {
          this.backupWarning = message;
          this.update();
        }
      },
      pending?.text === owner.text ? pending.nonce : undefined,
    );
  }
  bottom = button("최신 메시지", "latest", "down");
  foot = el("div", "foot");
  queueView?: QueueView;
  queueOffline = false;
  queueRevision = 0;
  queueKeys = new Map<string, string>();
  attachments: ReturnType<typeof createAttachments>;
  reply = createReply(
    () => {
      const agent = this.id && lookup.get(this.id)?.agent;
      return agent ? agent[0].toUpperCase() + agent.slice(1) : "Agent";
    },
    () => {
      if (!this.id || this.disposed) return;
      this.draft.reply = this.reply.snapshot() ?? undefined;
      this.backup();
    },
  );
  queue = createQueue(
    (action, card, editId, text, files, move, refs) =>
      this.queueAction(action, card, editId, text, files, move, refs),
    () => {
      if (!this.disposed && !this.input.disabled && active === this.index && !this.node.hidden)
        this.input.focus({ preventScroll: true });
    },
    (card) => this.commandTarget(card),
  );
  where = el("span", "where clip");
  state = el("span", "state clip");
  send = button("메시지 전송", "send", "send");
  stop = button("에이전트 중지", "stop", "stop");
  stopping = false;
  turnKey?: string;
  live = false;
  private observation?: { state: string; stamp: string };
  get observedState() {
    return this.observation?.state;
  }
  note = el("div", "note");
  index = -1;
  stale = "";
  stamp = "";
  lastRead = 0;
  private readPending?: "queued" | ReplyAppend[];
  private openingToken?: string;
  private pendingOpening?: string;
  again = false;
  loaded = false;
  following = true;
  private previousTop = 0;
  private readingPress?: AbortController;
  disposed = false;
  lastLabel = "";
  observer: ResizeObserver;
  constructor(
    index: number,
    readonly id: Slot,
  ) {
    this.moveTo(index);
    this.stream.addEventListener("pointerdown", (event) => {
      if (event.isPrimary && this.following && this.unreadFrom !== undefined)
        this.holdDivider(event.pointerId);
    }, true);
    this.node.onpointerdown = (event) => {
      focus(this.index);
      if (event.button === 0 && event.target === this.input && this.input.disabled && writeable())
        wantFocus = { cell: this, from: document.body };
    };
    this.node.addEventListener("focusin", () => focus(this.index));
    this.change.onclick = () => changeSession(this.index);
    this.add.onclick = () => newTab(this.index);
    this.remove.onclick = () => takeOffPane(this.index);
    this.pick.onclick = () => choose(this.index, this.pick);
    this.pick.prepend(icon("plus"));
    this.pick.append(keys("new-tab"));
    const extras = el("div", "extras");
    extras.append(this.zoom, this.finder.button);
    this.head.append(this.strip.node, this.add, extras, this.remove);
    this.strip.watch();
    showKey(this.pick, "new-tab");
    showKey(this.add, "new-tab");
    showKey(this.zoom, "zoom");
    showKey(this.remove, "remove-pane");
    for (const { dataset } of [this.pick, this.change]) dataset.hintAt = "start";
    let beforeDrag = index;
    let restoreFocus = () => {};
    this.head.addEventListener(
      "pointerdown",
      () => {
        beforeDrag = active;
        restoreFocus = keepFocus();
      },
      true,
    );
    const place = (drop: TabDrop, id?: string) => {
      // The other panes are out of sight, so only the order of the tabs can change.
      if (zoomed && drop.zone !== "strip") return;
      const from = this.index;
      return applyDrop({ board, from, id, next: id && shownBefore(from, id) }, drop);
    };
    this.cancelDrag = dragTitle(this.change, this.node, {
      canDrag: (id) =>
        !this.disposed &&
        !this.node.hidden &&
        writeable() &&
        ((cells.length > 1 && !zoomed) || (!!id && tabsOf(board, this.index).length > 1)) &&
        !menuOpen() &&
        !root.matches(".resizing") &&
        !cells.some((c) => c.editing),
      preview: (drop, id) => {
        const next = place(drop, id);
        if (!next) return;
        return geometry(boardTree(next.board), stage.clientWidth, stage.clientHeight).boxes[
          next.active
        ];
      },
      move: (drop, id) => {
        const next = place(drop, id);
        if (next && setBoard(next)) giveFocus(next.active);
      },
      cancel: () => {
        // A board that changed on the way has chosen its own pane and focus.
        if (cells[this.index] !== this || !cells[beforeDrag]) return;
        focus(beforeDrag);
        const { activeElement } = document;
        const lost = activeElement === document.body || this.head.contains(activeElement);
        if (!document.hasFocus() || !lost) return;
        giveFocus(beforeDrag);
        restoreFocus();
      },
    });
    this.head.title =
      "탭을 다른 제목 줄로 끌어 옮기거나 가장자리로 끌어 분할\n빈 곳을 끌어 칸 전체 이동 · 두 번 클릭해 확대 또는 복원";
    this.head.ondblclick = (e) => {
      if (e.target === this.head && firstClick === "header") toggleZoom(this.index);
    };
    this.zoom.onclick = () => toggleZoom(this.index);
    const inner = el("div", "empty-inner");
    this.recentButton.onclick = fillRecent;
    inner.append(this.pick, this.recentButton, holdTip());
    this.empty.append(inner);

    this.historyStatus.setAttribute("role", "status");
    this.historyStatus.hidden = true;
    this.body.append(
      this.finder.bar,
      this.stream,
      this.bottom,
      this.workerDock.node,
      this.historyStatus,
    );
    this.stream.tabIndex = 0;
    this.node.addEventListener(
      "keydown",
      (event) => {
        if (!fileShortcut(event)) return;
        this.openDraft(event);
        if (!event.defaultPrevented) this.openFile(event);
      },
      true,
    );
    for (const type of ["click", "auxclick", "contextmenu"] as const) {
      this.node.addEventListener(type, (event) => this.openDraft(event), true);
      this.node.addEventListener(type, (event) => this.openFile(event));
    }
    this.stream.addEventListener("grid-image-size", () => this.end());
    this.stream.addEventListener("grid-agent-layout", (event) => {
      if (
        this.following || this.historyPaused || this.node.hidden || !(event.target instanceof HTMLElement) ||
        event.target.getBoundingClientRect().bottom > this.stream.getBoundingClientRect().top
      ) return;
      const detail = (event as CustomEvent<{ restore?: () => void }>).detail;
      detail.restore = this.keepPosition("refresh");
    });
    this.node.addEventListener("grid-image-expired", () => {
      // A replaced worker must issue new image grants from this chat's history.
      this.version = undefined;
      void this.refresh(true);
    });
    this.stream.setAttribute("aria-label", "대화 기록");
    // At the upper edge (including a pane too short to scroll), an upward
    // wheel gesture fires no scroll event. Leave native scrolling untouched.
    this.stream.addEventListener(
      "wheel",
      (event) => {
        if (
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.defaultPrevented ||
          event.deltaY >= 0 ||
          Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
          this.stream.scrollTop > (this.historyStatus.hidden ? 1 : 600) ||
          (!this.older && !this.shifted && !this.historyStart)
        )
          return;
        for (
          let node = event.target as Element | null;
          node && node !== this.stream;
          node = node.parentElement
        ) {
          if (node.scrollHeight <= node.clientHeight) continue;
          const style = getComputedStyle(node);
          if (
            /^(auto|scroll)$/.test(style.overflowY) &&
            (node.scrollTop > 0 || style.overscrollBehaviorY !== "auto")
          )
            return;
        }
        void this.fetchOlder();
      },
      { passive: true },
    );
    this.stream.addEventListener("keydown", (event) => {
      if (event.key === "Home" || ((event.ctrlKey || event.metaKey) && event.code === "KeyA"))
        this.showLoadedHistory();
      if (
        event.target === this.stream &&
        this.stream.scrollTop <= 1 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        ["PageUp", "ArrowUp", "Home"].includes(event.key)
      )
        void this.fetchOlder();
    });
    this.stream.onscroll = () => {
      if (this.node.hidden || !this.stream.clientHeight) return;
      const top = this.stream.scrollTop;
      const gap = this.stream.scrollHeight - this.stream.clientHeight - top;
      if (gap <= 4) {
        if (top > this.previousTop) this.resumeFollowing();
        else if (!this.olderRequest) this.following = true;
      } else if (top < this.previousTop) this.following = false;
      const atBottom = gap < 48 && (this.following || this.unreadFrom === undefined);
      if (this.bottom.hidden !== atBottom) this.bottom.hidden = atBottom;
      if (this.historyStatus.hidden && !this.following && top < this.previousTop && top < 600)
        void this.fetchOlder();
      if (!this.historyStatus.hidden && !this.olderRequest && (top > 600 || (top > 0 && this.following)))
        this.historyStatus.hidden = true;
      this.previousTop = top;
      this.readIfFollowing();
    };
    this.bottom.hidden = true;
    this.bottom.onclick = () => this.followLatest();
    this.observer = new ResizeObserver(() => this.layoutHistory());
    this.observer.observe(this.stream);
    this.node.addEventListener("keydown", this.questions.keydown);
    const compose = this.compose;
    const meta = el("div", "meta");
    this.note.setAttribute("role", "status");
    this.attachments = createAttachments(this.input, this.node, () => {
      if (!this.id) return;
      this.draft.files = this.attachments.items();
      this.backup();
      if (!this.draft.uncertain) this.draft.note = undefined;
      this.update();
      this.end();
    });
    meta.append(
      this.attachments.button,
      this.options.permission,
      this.where,
      this.state,
      this.options.model,
      this.send,
      this.stop,
    );
    compose.append(this.reply.node, this.attachments.node, this.suggestion.node, meta);
    let marginPress: PointerEvent | undefined;
    compose.onpointerdown = (event) => {
      marginPress = event.button === 0 && (event.target === compose || event.target === meta)
        ? event : undefined;
    };
    compose.onclick = (event) => {
      const down = marginPress;
      marginPress = undefined;
      if (
        !down || event.target !== down.target || !event.isTrusted ||
        Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) >= 4 ||
        !document.getSelection()?.isCollapsed
      ) return;
      wantFocus = { cell: this, from: compose };
      finishFocus();
    };
    this.workspaceButton.append(this.workspaceLabel);
    this.workspaceButton.onclick = (e) => {
      if (!e.isTrusted || e.detail > 1 || this.disposed || !this.id) return;
      const draft = this.draft;
      void this.openOriginal().catch(() => {
        if (!this.disposed && draft === this.draft) {
          draft.note = "원본 채팅을 열지 못했어요.";
          this.update();
        }
      });
    };
    this.streamButton.onclick = (e) => {
      if (e.isTrusted) connectionDialog();
    };
    this.context.append(this.workspaceButton, this.streamButton);
    this.foot.append(
      this.questions.node,
      this.queue.node,
      this.note,
      this.commandAnchor,
      compose,
      this.context,
    );
    this.node.append(this.head, this.empty, this.body, this.foot);
    this.input.rows = 1;
    const remember = () => {
      if (this.loaded) this.draft.position = [this.input.selectionStart, this.input.selectionEnd];
    };
    const syncInput = () => {
      this.recalled = undefined;
      remember();
      if (this.id) {
        this.draft.text = this.input.value;
        const clearNote = !!this.draft.note && !this.draft.uncertain;
        if (clearNote) this.draft.note = undefined;
        this.backup();
        if (clearNote) this.update();
        else this.updateInput();
        this.grow();
      }
    };
    this.input.addEventListener("compositionstart", () => {
      this.editing = true;
      this.suggestion.update();
    });
    const finishComposition = () => {
      if (!this.editing) return;
      this.editing = false;
      syncInput();
      if ((this.recheck || this.questions.blocking()) && !this.disposed && this.index >= 0)
        this.update();
      if (this.stale) void this.refresh(true);
    };
    this.input.addEventListener("compositionend", finishComposition);
    this.input.onblur = () => {
      finishComposition();
      remember();
      void flushChat(this.draft);
    };
    this.input.onselect = remember;
    this.input.oninput = syncInput;
    this.input.addEventListener("beforeinput", (e) => {
      if (this.recheck && !e.isComposing) e.preventDefault();
      else preventCompositionBreak(e, this.editing);
    }, true);
    const guardTransfer = (e: Event) => {
      if (this.recheck) e.preventDefault();
    };
    this.node.addEventListener("paste", guardTransfer, true);
    this.node.addEventListener("drop", guardTransfer, true);
    this.input.onkeydown = (e) => {
      if (this.recheck) return;
      if (this.commands.keydown(e) || this.editing || e.isComposing || e.keyCode === 229) return;
      const steer = (e.metaKey || e.ctrlKey) && e.key === "Enter";
      if (e.isTrusted && !e.altKey && (e.key === "Escape" || steer) && !menuOpen()) {
        if (
          e.key === "Escape" &&
          this.turnKey &&
          !this.reply.active() &&
          !zoomed &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.shiftKey
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) void this.interrupt(true);
          return;
        }
        if (steer) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            if (e.shiftKey || (!this.input.value.trim() && !this.attachments.items().length))
              void this.steerHead();
            else void this.submit(true);
          }
          return;
        }
      }
      if (this.suggestion.keydown(e, menuOpen)) return;
      if (
        (e.key === "ArrowUp" || e.key === "ArrowDown") &&
        !e.shiftKey &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !this.attachments.items().length &&
        (this.recalled || (!this.input.value && e.key === "ArrowUp")) &&
        visualEdge(this.input, e.key === "ArrowUp" ? "start" : "end")
      ) {
        const items = this.recalled?.items ?? recallItems(this.entries);
        if (items.length) {
          e.preventDefault();
          const index = Math.min(
            items.length - 1,
            (this.recalled?.index ?? -1) + (e.key === "ArrowUp" ? 1 : -1),
          );
          this.input.value = items[index] ?? "";
          this.draft.skills = undefined;
          this.input.setSelectionRange(this.input.value.length, this.input.value.length);
          this.commands.reset();
          this.input.dispatchEvent(new InputEvent("input"));
          if (index >= 0) this.recalled = { items, index };
          return;
        }
      }
      if (e.key !== "Enter" || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      if (e.isTrusted && !e.repeat) void this.submit();
    };
    this.send.onclick = (e) => {
      if (e.isTrusted && e.detail < 2) void this.submit();
    };
    this.stop.onclick = (e) => {
      if (e.isTrusted && e.detail < 2) void this.interrupt();
    };
    this.update();
  }
  grow() {
    if (nativeInputSizing) return;
    this.input.style.height = "auto";
    this.input.style.height = this.input.scrollHeight + "px";
  }
  refreshSuggestion() {
    const allowed =
      this.id &&
      this.live &&
      online &&
      !this.stale &&
      !this.disposed &&
      !this.editing &&
      !this.changingOption &&
      this.questions.node.hidden &&
      !this.queue.editing() &&
      !this.queueView?.cards.length &&
      !this.queueView?.pause &&
      !this.attachments.items().length &&
      !this.draft.uncertain &&
      !sending.has(this.id) &&
      this.observedState === "done" &&
      this.promptSuggestion?.id !== this.submittedSuggestion;
    this.suggestion.update(allowed ? this.promptSuggestion : undefined);
  }
  private resumeFollowing() {
    this.requestEarlier = false;
    // A short pane still needs its automatic prefix even after a trip to the bottom.
    if (this.expandedHistory === "reading" || (!this.expandedHistory && this.olderRequest)) {
      this.expandedHistory = "returned";
      this.triedFill = false;
    }
    this.cancelOlder();
    this.following = true;
  }
  private followLatest() {
    this.resumeFollowing();
    this.clearUnread();
    this.end();
  }
  end() {
    if (this.following && !this.disposed && !this.readingPress) {
      const { scrollTop, scrollHeight, clientHeight } = this.stream;
      if (scrollHeight - clientHeight - scrollTop > 0.5) this.stream.scrollTop = scrollHeight;
      this.previousTop = this.stream.scrollTop;
      if (!this.bottom.hidden) this.bottom.hidden = true;
    }
  }
  private away() {
    return !this.following || document.hidden || this.node.hidden || active !== this.index;
  }
  readIfFollowing() {
    if (!this.readingPress && this.unreadFrom !== undefined && !this.away())
      this.clearUnread();
  }
  // Removing the divider at pointerdown can clamp scrollTop and move a link
  // out from under the pointer. Let the browser complete or cancel the click.
  private holdDivider(pointerId: number) {
    this.readingPress?.abort();
    const press = new AbortController();
    this.readingPress = press;
    const capture = { capture: true, signal: press.signal };
    const finish = (event: Event) => {
      if (event instanceof PointerEvent && event.pointerId !== pointerId) return;
      press.abort();
      requestAnimationFrame(() => {
        if (this.readingPress !== press) return;
        this.readingPress = undefined;
        this.readIfFollowing();
        this.end();
      });
    };
    window.addEventListener("pointerup", finish, capture);
    window.addEventListener("pointercancel", finish, capture);
    window.addEventListener("dragend", finish, capture);
    window.addEventListener("blur", finish, { signal: press.signal });
    // A release outside the webview may not come back to this document.
    document.addEventListener("visibilitychange", finish, capture);
    window.addEventListener("pointerdown", finish, capture);
    window.addEventListener("pointermove", (event) => {
      if (!event.buttons) finish(event);
    }, capture);
  }
  private cancelReadingPress() {
    this.readingPress?.abort();
    this.readingPress = undefined;
  }
  private markUnread(index: number) {
    const first = this.unreadFrom === undefined;
    this.unreadFrom = index;
    if (!first) return;
    this.bottom.classList.add("has-unread");
    this.bottom.replaceChildren(icon("down"), document.createTextNode("새 메시지"));
    if (!this.following) this.bottom.hidden = false;
  }
  clearUnread() {
    this.cancelReadingPress();
    this.unreadFrom = undefined;
    this.updateIndicator();
    this.bottom.classList.remove("has-unread");
    this.bottom.replaceChildren(icon("down"));
    const divider = this.stream.querySelector(".unread");
    if (divider) {
      this.observer.unobserve(divider);
      divider.remove();
      if (this.following) this.previousTop = this.stream.scrollTop;
    }
  }
  rememberDraft() {
    if (!this.loaded) return;
    this.draft.position = [this.input.selectionStart, this.input.selectionEnd];
    if (!this.node.hidden)
      this.draft.scroll = {
        following: this.following,
        top: this.stream.scrollTop,
        firstItem: this.historyStart ? this.entries[this.historyStart].itemId : undefined,
      };
  }
  restoreDraft(next: Draft) {
    if (this.draft !== next) this.rememberDraft();
    if (hasDraft(this.draft) && !hasDraft(next) && !next.note)
      next.note = "대화가 바뀌어 이전 초안을 분리했어요.";
    this.restoring = true;
    this.backupWarning = "";
    this.draft = next;
    this.input.value = next.text;
    if (next.position) this.input.setSelectionRange(...next.position);
    if (wantFocus?.cell === this) {
      const selected = this.input.selectionStart !== this.input.selectionEnd;
      // A shortcut waiting on the transcript will place the caret after the selected text.
      if (this.loaded || next.note || next.uncertain || (selected && wantFocus.from !== this.stream))
        cancelFocus();
    }
    this.commands.reset();
    this.attachments.reset(next.files);
    if (next.reply) this.reply.set(next.reply.author, next.reply.text);
    else this.reply.clear();
    this.restoring = false;
    this.following = next.scroll?.following ?? true;
    this.previousTop = next.scroll?.top ?? 0;
    this.grow();
  }
  /** Its pane on screen, or -1 behind another tab. */
  moveTo(index: number) {
    this.index = index;
    if (index < 0) {
      this.cancelReadingPress();
      delete this.node.dataset.slot;
      delete this.node.dataset.number;
    } else {
      this.node.dataset.slot = String(index);
      this.node.dataset.number = String(index + 1);
      // Before the dividers, and not where switching tabs left it in the DOM.
      this.node.style.setProperty("reading-order", String(index - MAX_PANES));
    }
  }
  /** Has no chat, or one that was closed in Orca. The pane then offers "세션 선택" in its middle. */
  vacant() {
    return !this.id || (!!lastList && !known(this.id));
  }
  /** A message or an answer is on its way, or the queue is being emptied. That ends with the Cell. */
  delivering() {
    return (!!this.id && sending.has(this.id)) || this.questions.busy() || this.queue.removing();
  }
  /** In the middle of something that would be lost with this Cell. */
  busy() {
    return (
      this.delivering() ||
      this.editing ||
      this.changingOption ||
      this.steering ||
      this.stopping ||
      this.slash.busy() ||
      this.queue.editing() ||
      !!this.node.querySelector("[data-opening-file]")
    );
  }
  pauseHistory() {
    this.historyPaused = true;
    this.finder.rest();
    clearAgentLoads(this.stream);
    this.requestEarlier = false;
    if (this.olderRequest && this.following) this.triedFill = false;
    this.cancelOlder();
  }
  // Resume only after the worker has revalidated the displayed conversation.
  private resumeHistory() {
    if (!this.historyPaused) return;
    this.historyPaused = false;
    resumeAgentLoads(this.stream);
    this.finder.wake();
    if (this.following) this.scheduleHistoryLayout();
  }
  /** Goes behind another tab with everything in place. It neither reads nor reports until then. */
  rest() {
    this.pauseHistory();
    this.rememberDraft();
    void flushChat(this.draft);
    this.cancelDrag();
    this.commands.close();
    if (wantFocus?.cell === this) cancelFocus();
    this.moveTo(-1);
    this.node.hidden = true;
    this.node.classList.remove("selected", "zoomed", "steady");
  }
  dispose() {
    this.cancelReadingPress();
    window.clearTimeout(this.recheck?.timer);
    this.rememberDraft();
    this.readPending = undefined;
    void flushChat(this.draft);
    this.slash.dispose();
    this.commands.dispose();
    this.finder.dispose();
    this.workerDock.dispose();
    clearAgentLoads(this.stream);
    this.cancelOlder();
    this.options.dispose();
    this.attachments.dispose();
    this.queue.dispose();
    this.questions.dispose();
    this.cancelDrag();
    if (wantFocus?.cell === this) cancelFocus();
    this.disposed = true;
    cancelAnimationFrame(this.historyFrame);
    this.observer.disconnect();
    this.strip.dispose();
    this.node.remove();
  }
  updateTabs() {
    if (this.index < 0) return;
    const tabs = tabsOf(board, this.index);
    const many = tabs.length > 1;
    this.head.classList.toggle("many", many);
    const unused = many || (board.slots.length === 1 && !this.id);
    if (this.remove.hidden !== unused) this.remove.hidden = unused;
    if (this.add.disabled === writeable()) this.add.disabled = !writeable();
    this.strip.update(tabs.map(tabRow), tabs.indexOf(this.id!), this.index, writeable());
    const vacant = this.vacant();
    const hideFind = !this.id || !known(this.id);
    if (this.add.hidden !== vacant || this.finder.button.hidden !== hideFind) {
      this.add.hidden = vacant;
      this.finder.button.hidden = hideFind;
      this.strip.fit();
    }
  }
  updateIndicator() {
    const row = this.id && lookup.get(this.id);
    if (!row) {
      this.change.removeAttribute("aria-description");
      return;
    }
    const state = paneStatus(row, this.stale ? undefined : this.observation, this.unreadFrom);
    if (this.indicator.dataset.state === state && this.change.ariaDescription) return;
    this.indicator.dataset.state = state;
    this.indicator.title = state === "finished" ? "미확인 완료" : statusLabel(state);
    this.change.ariaDescription = this.indicator.title;
  }
  update() {
    const id = this.id;
    const s = !this.recheck && id && lookup.get(id);
    const info = id ? nameOf(id) : "세션 선택";
    const label =
      info + "\n" + (s ? subtitle(s) + " · 가장자리로 끌어 분할, 가운데에서 위치 교환" : "");
    this.updateTabs();
    this.updateIndicator();
    if (label !== this.lastLabel) {
      this.lastLabel = label;
      showKey(this.change, "change-session", id ? label + "\n세션 바꾸기" : info);
      this.change.setAttribute("aria-label", id ? info + " · 세션 바꾸기" : info);
      this.change.replaceChildren(
        ...(s ? [this.indicator] : []),
        el("span", "clip", info),
        icon("swap"),
      );
      this.input.setAttribute("aria-label", info + " 메시지 입력");
      this.where.textContent = s ? subtitle(s) : "";
      this.where.title = label;
      this.workspaceLabel.textContent = s
        ? [s.project, s.workspace]
            .filter((name, i, parts) => name && parts.indexOf(name) === i)
            .join(" · ")
        : "";
      this.workspaceButton.title = this.workspaceLabel.textContent + " · 원본 채팅 열기";
    }
    const working = s && (this.observedState ?? s.state) === "working";
    const state =
      s && !this.loaded && !this.stale
        ? "불러오는 중…"
        : s &&
            (this.observedState ?? s.state) !== "done" &&
            (this.observedState ?? s.state) !== "idle"
          ? statusLabel(this.observedState ?? s.state)
          : "";
    if (this.state.textContent !== state) this.state.textContent = state;
    const liveTitle = this.live ? "실시간 응답 연결됨" : "저장된 대화 자동 갱신";
    if (this.state.title !== liveTitle) {
      this.state.title = liveTitle;
      this.streamButton.setAttribute("aria-pressed", String(this.live));
      this.streamButton.title = liveTitle + " · 연결 설정";
      this.streamButton.setAttribute("aria-label", this.streamButton.title);
    }
    this.workspaceButton.disabled = !this.queueView?.key || !online;
    const hideRecent = this.index !== board.slots.indexOf(null) || !online || !sessions.length;
    if (this.recentButton.hidden !== hideRecent) this.recentButton.hidden = hideRecent;
    this.recentButton.disabled = !writeable();
    const mode = working ? "queued" : "send";
    if (this.send.dataset.mode !== mode) {
      this.send.dataset.mode = mode;
      this.send.title = working ? "대기열에 추가 (Enter)" : "전송 (Enter) · 줄바꿈 (Shift+Enter)";
      this.send.setAttribute("aria-label", working ? "대기열에 추가" : "메시지 전송");
      this.send.replaceChildren(icon("send"));
    }
    this.change.disabled =
      this.remove.disabled =
      this.pick.disabled =
        !writeable() || !!(id && sending.has(id));
    const vacant = this.vacant();
    const localOnly = !!this.recheck?.timer && this.editing && writeable() && (partial || !vacant);
    const empty = vacant || !!this.recheck;
    if (this.empty.hidden === empty) this.empty.hidden = !empty;
    if (this.body.hidden !== empty) this.body.hidden = empty;
    this.foot.classList.toggle("local-preedit", localOnly);
    const hideFooter = !s && !localOnly;
    if (this.foot.hidden !== hideFooter) this.foot.hidden = hideFooter;
    const blocked = !s || doc.readOnly || !this.loaded || !!(id && sending.has(id));
    this.questions.update(
      this.question,
      !blocked && online && valid && !this.stale && !!this.scope,
      !this.editing && document.activeElement === this.input && !this.input.value,
    );
    // A blocking question can appear between two keystrokes of one syllable.
    const blocking = this.questions.blocking();
    const finishHere = blocking && this.editing && !blocked;
    this.compose.hidden = blocking && !finishHere;
    const disabled = blocked || blocking;
    this.input.disabled = disabled && !localOnly && !finishHere;
    if (disabled || !online || this.stale) this.commands.close();
    this.reply.setDisabled(disabled);
    if (s && this.draft.pick && s.agent !== this.draft.pick.pickedFromAgent) {
      this.draft.pick = undefined;
      this.commands.reset();
      this.backup();
    }
    if (s && this.settings && this.settings.agent !== s.agent) {
      this.settings = undefined;
      ++this.optionRevision;
      this.optionsRead = 0;
    }
    if (this.context.hidden !== !this.settings) this.context.hidden = !this.settings;
    if (this.where.hidden !== !!this.settings) this.where.hidden = !!this.settings;
    const hideState = !!this.settings && !this.stale;
    if (this.state.hidden !== hideState) this.state.hidden = hideState;
    const queuedAgent = this.queueView?.cards.find(
      (card) => card.targetAgent && s && card.targetAgent !== s.agent,
    )?.targetAgent;
    this.options.update(
      this.settings && id && s
        ? {
            id,
            scope: this.scope ?? "",
            settings: this.settings,
            pick: this.draft.pick,
            queuedAgent,
            working: !!working,
            writable:
              !this.input.disabled && online && !this.stale && !this.changingOption && !!this.scope,
          }
        : undefined,
      !!this.queueView?.key && online && !!s,
    );
    this.attachments.setDisabled(
      disabled || !this.queueView?.key || !!this.stale || !online,
    );
    this.stop.disabled = disabled || !online || !!this.stale || this.stopping;
    this.updateInput();
    if (wantFocus?.cell === this) finishFocus();
    this.note.replaceChildren();
    const warning =
      this.stale ||
      (this.draft.uncertain && this.draft.note) ||
      this.backupWarning ||
      this.fileNotice ||
      this.draft.note ||
      (this.queueOffline && this.draft.scope
        ? "대화 연결을 확인 중이에요. 초안은 그대로 유지돼요."
        : this.queueOffline
          ? "기본 대화 모드 · 대기열 연결 중"
          : "") ||
      (this.queueView?.cards.length ? "" : this.draft.turn?.notice) ||
      "";
    if (this.note.hidden !== !warning) this.note.hidden = !warning;
    this.note.classList.toggle("error", !!this.stale || !!this.draft.uncertain);
    if (warning) this.note.textContent = warning;
    if (id && this.draft.uncertain) {
      const acknowledge = button("기록 확인함", "ack");
      acknowledge.onclick = () => {
        this.draft.uncertain = false;
        this.backup();
        this.draft.note = undefined;
        this.update();
      };
      this.note.append(acknowledge);
    }
  }
  private updateInput() {
    const working = (this.observedState ?? (this.id && lookup.get(this.id)?.state)) === "working";
    const hasContent = !!this.input.value.trim() || this.attachments.items().length > 0;
    this.refreshSuggestion();
    const disabled =
      !!this.recheck ||
      this.questions.blocking() ||
      this.input.value.length > TEXT_LIMIT ||
      this.changingOption ||
      this.input.disabled ||
      !online ||
      !!this.stale ||
      !hasContent ||
      sendRoute(this.draft, this.queueView?.key) === "blocked" ||
      !!this.draft.uncertain;
    if (disabled !== this.send.disabled) this.send.disabled = disabled;
    const hideStop = !working || !this.turnKey || hasContent || !!this.draft.uncertain;
    if (hideStop !== this.stop.hidden) this.stop.hidden = hideStop;
    const hideSend = !hideStop || !!this.draft.uncertain;
    if (hideSend !== this.send.hidden) this.send.hidden = hideSend;
  }
  async queueAction(
    action: QueueAction,
    card: QueueCard,
    editId: string,
    text?: string,
    files?: Attachment[],
    move?: QueueMove,
    refs?: SkillRef[],
  ): Promise<{ leaseMs?: number }> {
    const id = this.id;
    const key = this.queueKeys.get(editId) ?? this.queueView?.key;
    if (!id || !key) throw Error("unavailable");
    if (
      action !== "release" &&
      (this.disposed ||
        doc.readOnly ||
        !valid ||
        !online ||
        this.queueOffline ||
        this.stale ||
        !lookup.has(id))
    )
      throw Error("unavailable");
    if (action === "acquire") this.queueKeys.set(editId, key);
    try {
      const execute = (attachments?: (number | string)[]) =>
        orca.plugin.request(
          "grid.queue",
          {
            id,
            key,
            action,
            editId,
            messageId: card.id,
            fingerprint: card.fingerprint,
            ...(move ? { move } : {}),
            ...(attachments !== undefined ? { attachments } : {}),
            ...(refs?.length ? { skillRefs: refs } : {}),
            ...(action === "sendAll" ? { batchKey: card.batchKey } : {}),
            ...(action === "resume" ? { batchKey: card.pauseKey } : {}),
            ...(text === undefined ? {} : { text }),
          },
          { timeoutMs: 30000 },
        );
      if (!files) return await execute();
      let renewed = 0;
      return await withUploads(id, files, execute, async () => {
        if (this.disposed || !online || key !== this.queueView?.key || doc.readOnly || !valid)
          throw Error("session changed");
        if (Date.now() - renewed > 25000) {
          await this.queueAction("renew", card, editId);
          renewed = Date.now();
        }
      });
    } finally {
      if (action === "release") this.queueKeys.delete(editId);
      if (!this.disposed && action !== "acquire" && action !== "renew") {
        this.queueRevision++;
        this.version = undefined;
        void this.refresh(true);
      }
    }
  }
  private acceptsReply(patch: ReplyAppend) {
    return (
      !this.disposed &&
      !this.node.hidden &&
      !document.hidden &&
      !this.stale &&
      online &&
      this.id === patch.id &&
      lookup.has(patch.id) &&
      this.live &&
      !!this.liveRevision &&
      !!this.scope &&
      (patch.role === "assistant" || patch.role === "reasoning" || patch.role === "tool-output") &&
      typeof patch.itemId === "string" &&
      !!patch.itemId &&
      typeof patch.text === "string" &&
      typeof patch.from === "string" &&
      !!patch.from &&
      typeof patch.to === "string" &&
      !!patch.to &&
      patch.from !== patch.to
    );
  }
  holdOpening(token: string) {
    if (!token || typeof token !== "string" || token.length > 64) return false;
    if (this.live && !this.stale && this.openingToken === token) return true;
    if (!this.readPending) return false;
    if (this.readPending === "queued") return true;
    if (this.pendingOpening && this.pendingOpening !== token) this.again = true;
    this.pendingOpening = token;
    return true;
  }
  holdReply(patch: ReplyAppend) {
    const pending = this.readPending;
    if (!pending) return false;
    if (pending === "queued" || this.again) return true;
    const last = pending.at(-1);
    if (
      !this.acceptsReply(patch) ||
      this.editing ||
      (last && last.to !== patch.from) ||
      pending.some((part) => part.from === patch.to) ||
      pending.length >= 8 ||
      pending.reduce((n, part) => n + part.text.length, patch.text.length) > 100000
    )
      this.again = true;
    else pending.push(patch);
    return true;
  }
  private finishRead(scope?: string, received?: string, openingToken?: string) {
    if (received) this.openingToken = openingToken;
    if (this.pendingOpening && (!received || openingToken !== this.pendingOpening)) this.again = true;
    this.pendingOpening = undefined;
    const pending = this.readPending;
    this.readPending = undefined;
    if (!pending || pending === "queued" || !pending.length || this.disposed || this.again) return;
    if (!received || this.scope !== scope || this.editing || !this.live) {
      this.again = true;
      return;
    }
    if (pending.at(-1)?.to === received) return;
    const start = pending.findIndex((patch) => patch.from === received);
    if (start < 0) {
      this.again = true;
      return;
    }
    const top = this.following ? undefined : this.stream.scrollTop;
    for (let i = start; i < pending.length; i++) {
      if (!this.appendReply(pending[i])) {
        this.again = true;
        break;
      }
    }
    if (top === undefined) this.end();
    else this.stream.scrollTop = top;
  }
  appendReply(patch: ReplyAppend) {
    if (this.readPending || !this.acceptsReply(patch) || this.liveRevision !== patch.from)
      return false;
    const index = this.entries.findIndex((entry) => entry.itemId === patch.itemId);
    const item = this.entries[index];
    if (!item) return false;
    let next: Entry;
    if (patch.role === "tool-output") {
      const tool = appendToolOutput(item, patch);
      if (!tool || this.entries.some((row, i) => i !== index && row.itemId === patch.itemId))
        return false;
      next = tool;
    } else {
      if (
        item.kind !== "message" ||
        item.role !== patch.role ||
        item.shortened ||
        !item.text ||
        item.text.length !== patch.offset ||
        patch.offset + patch.text.length > 100000
      )
        return false;
      next = { ...item, text: item.text + patch.text };
    }
    this.liveRevision = patch.to;
    if (!patch.text) return true;
    // A normal poll still verifies the complete page, even if an event was lost.
    this.version = undefined;
    this.entries[index] = next;
    const firstUnread = this.unreadFrom === undefined && this.away();
    if (firstUnread) {
      this.markUnread(index);
      this.updateIndicator();
      this.historyStart = Math.min(this.historyStart, index);
    }
    if (!appendTranscript(this.stream, item, next) || firstUnread) this.renderHistory();
    else this.finder.update();
    return true;
  }
  private matchesTurn(patch: ShellRun | ActivityUpdate) {
    return (
      !this.disposed && !this.node.hidden && !this.body.hidden && this.loaded && online &&
      !this.readPending && !this.recheck && !this.stale && this.live && !this.question &&
      !this.expandedHistory && !this.requestEarlier && !this.olderRequest &&
      !this.queueView?.cards.length && !!this.id && this.id === patch.id &&
      !!this.scope && this.scope === patch.scope && !!this.ownerToken &&
      this.ownerToken === patch.ownerToken && lookup.get(this.id)?.ownerToken === patch.ownerToken &&
      !!this.liveRevision && this.liveRevision === patch.from &&
      !!this.renderState.activeTurn && this.renderState.activeTurn === patch.activeTurn
    );
  }
  applyActivity(patch: ActivityUpdate) {
    if (
      !this.matchesTurn(patch) || this.renderState.state !== "working" ||
      this.queueView?.pause || this.promptSuggestion ||
      typeof patch.to !== "string" || !patch.to || patch.to === patch.from ||
      typeof patch.text !== "string" || patch.text.length > 256 || patch.text.includes("\0") ||
      !updateActivity(this.stream, patch)
    ) return false;
    this.renderState.activity = patch.text;
    this.liveRevision = patch.to;
    this.version = undefined;
    return true;
  }
  stageRun(run: ShellRun) {
    if (!this.matchesTurn(run) || !this.canTrimHistory()) return false;
    const next = applyShellRun(this.entries, run);
    if (!next) return false;
    if (this.away()) {
      const index = firstNew(this.entries, next, this.unreadFrom);
      if (index !== undefined) this.markUnread(index);
      else if (this.unreadFrom !== undefined) this.clearUnread();
      this.updateIndicator();
    }
    if (run.drop) {
      this.older = undefined;
      this.shifted = true;
      this.renderState.truncated = true;
    }
    this.historyStart = Math.max(0, this.historyStart - run.drop);
    this.entries = next;
    this.liveRevision = run.to;
    // Do not extend the poll deadline. A lost final update still needs repair.
    this.version = undefined;
    return true;
  }
  private async refreshOptions(id: string, first = false) {
    if (this.node.hidden || this.changingOption || this.options.picking() || this.slash.busy())
      return;
    const every = this.settings && !frameBudget.canPoll() ? 30_000 : 8000;
    if (Date.now() - this.optionsRead <= every) return;
    this.optionsRead = Date.now();
    const generation = ++this.optionRevision;
    const { ownerToken, scope } = this;
    const current = () =>
      !this.disposed && generation === this.optionRevision && this.id === id &&
      this.scope === scope && this.ownerToken === ownerToken && lookup.get(id)?.ownerToken === ownerToken;
    const visible = () => current() && !this.node.hidden && !muted && !suspended();
    try {
      const grouped = first && ownerToken && scope && active !== this.index &&
        cells.filter((c) => c.id && !c.node.hidden).length >= 6
        ? await initialOptions(id, ownerToken, scope, visible)
        : undefined;
      if (!visible()) throw { code: "cancelled" };
      if (grouped === null) return;
      const settings = grouped ?? await readWithRetry(async () => {
        await requestSlot(visible);
        if (!visible()) throw { code: "cancelled" };
        return orca.plugin.request("grid.options", {
          id, action: "get", ownerToken, scope,
        });
      });
      if (!visible()) throw { code: "cancelled" };
      if (this.settings?.version === settings?.version) return;
      this.settings = settings;
    } catch (error) {
      if (!current()) return;
      if (errorCode(error) === "cancelled" || errorCode(error) === "rate_limited") {
        this.optionsRead = 0;
        return;
      }
      if (!this.settings) return;
      this.settings = undefined;
    }
    this.update();
  }
  async refresh(force = false) {
    const id = this.id;
    const s = id && lookup.get(id);
    if (!id || !s || this.disposed || !online || this.node.hidden || muted || suspended()) return;
    if (this.loaded && !this.recheck) void this.refreshOptions(id);
    if (this.readPending) {
      this.again = this.again || force;
      return;
    }
    const stamp = sessionStamp(s);
    const age = Date.now() - this.lastRead;
    if (
      !force &&
      this.loaded &&
      stamp === this.stamp &&
      age <
        (this.question?.pending
          ? 800
          : this.queueView?.pause && this.queueView.cards.length
            ? 350
            : this.live
              ? frameBudget.canPoll()
                ? 5000
                : 12500
              : s.state === "working" ||
                  this.observedState === "working" ||
                  this.queueView?.cards.length
                ? 440
                : this.queueOffline
                  ? 5000
                  : 12500)
    )
      return;
    if (!force && this.stale && age < 6500) return;
    this.readPending = "queued";
    const scope = this.scope;
    const wasReady = this.loaded && !this.stale;
    let received: string | undefined;
    let openingToken: string | undefined;
    let redraw = true;
    const revision = this.queueRevision;
    try {
      const data = await readWithRetry(async () => {
        const current = () =>
          !this.disposed && !this.node.hidden && !muted && !suspended() &&
          lookup.has(id) && revision === this.queueRevision;
        // Do not spend a slot fetching a snapshot just before the returning
        // pane renews its stream. A missing host must still allow offline reads.
        while (this.live && wakingLease && current()) await wakingLease.ready;
        await requestSlot(current);
        if (!current()) throw { code: "cancelled" };
        // The queued read already covers all stream notifications seen before dispatch.
        this.again = false;
        this.readPending = [];
        const trim = this.trimOnRead();
        return orca.plugin.request(
          "grid.read",
          {
            id,
            limit: 100,
            ...(this.version && !trim ? { ifVersion: this.version } : {}),
            ...(!this.loaded || trim || this.shifted
              ? { retainHistory: false }
              : this.olderRequest || this.expandedHistory
                ? { retainHistory: true }
                : {}),
          },
          { timeoutMs: 30000 },
        );
      });
      if (this.disposed || this.node.hidden || data.id !== this.id || !lookup.has(id) || muted || suspended()) return;
      if (revision !== this.queueRevision) {
        this.again = true;
        return;
      }
      const checking = this.recheck;
      if (!data.unchanged && data.ownerToken !== s.ownerToken) {
        // Another panel can advance the worker's inventory before our next poll.
        this.retireOwner(s, false);
        this.stale = describeError({ code: "conflict" });
        this.lastRead = Date.now();
        if (!checking && !listFlight) void poll(true, "inventory");
        return;
      }
      if (checking) {
        if (
          data.unchanged ||
          (!data.scope && (this.scope || this.draft.scope)) ||
          (this.draftKey && !data.draftKey) ||
          (this.scope && data.scope === this.scope && this.draftKey !== data.draftKey)
        ) {
          this.input.blur();
          throw { code: "unavailable" };
        }
        // A new agent may keep the same canonical conversation. Only the same input owner
        // can keep an active composition after the worker has revalidated this chat.
        if (
          data.scope !== this.scope ||
          checking.agent !== s.agent ||
          checking.workspaceId !== s.workspaceId
        ) this.input.blur();
      }
      this.lastRead = Date.now();
      this.stamp = stamp;
      openingToken = data.openingToken;
      redraw = !data.unchanged || !!this.stale;
      this.stale = "";
      if (data.unchanged) {
        this.liveRevision = data.liveRevision;
        if (this.version && this.version === data.version) received = data.liveRevision;
        this.resumeHistory();
        return;
      }
      const nextDraft = draftFor.prepare(id, data.scope);
      const first =
        !this.loaded ||
        this.draft !== nextDraft ||
        (!!data.scope && !!data.draftKey && !doc.readOnly && chatRecovery(nextDraft) === "new");
      if (first && !this.editing && data.scope && data.draftKey && !doc.readOnly) {
        await restoreChat(nextDraft, JSON.stringify([storageKey, id, data.draftKey]));
        if (
          this.disposed || this.node.hidden || muted || suspended() ||
          revision !== this.queueRevision || !lookup.has(id) ||
          draftFor.prepare(id, data.scope) !== nextDraft
        ) {
          this.version = undefined;
          this.again = true;
          return;
        }
      }
      if (first && this.editing) {
        this.stale = "대화가 바뀌었어요. 입력 조합을 마치면 새 대화를 불러와요.";
        this.version = undefined;
        return;
      }
      if (!data.scope && !nextDraft.scope) {
        const prior = cliOwners.get(nextDraft);
        if (hasDraft(nextDraft) && (checking || (prior && prior !== data.ownerToken))) {
          nextDraft.uncertain = true;
          nextDraft.note = "대화 연결이 바뀌었어요. 이전에 쓴 글과 보낼 대화를 확인하세요. ";
        }
        if (data.ownerToken) cliOwners.set(nextDraft, data.ownerToken);
      }
      if (this.scope !== data.scope) {
        if (this.loaded) {
          ++this.optionRevision;
          this.settings = undefined;
          this.optionsRead = 0;
        }
        this.fileNotice = "";
        this.unreadFrom = undefined;
        this.recalled = undefined;
      }
      if (this.scope !== data.scope || this.historyKey !== data.historyKey) {
        this.expandedHistory = undefined;
        this.triedFill = false;
        this.cancelOlder();
        this.historyKey = data.historyKey;
      }
      if (first) {
        this.clearUnread();
        this.restoreDraft(draftFor(id, data.scope));
      }
      if (checking) {
        window.clearTimeout(checking.timer);
        this.recheck = undefined;
      }
      this.ownerToken = data.ownerToken;
      this.draftKey = data.draftKey;
      this.scope = data.scope;
      if (data.scope) void filesPane.resume(id, data.scope);
      if (this.expandedHistory === "returned" && this.canTrimHistory())
        this.expandedHistory = undefined;
      if (this.expandedHistory || this.olderRequest) {
        const firstId = data.entries[0]?.itemId;
        const overlap = firstId ? this.entries.findIndex((row) => row.itemId === firstId) : -1;
        if (overlap < 0) {
          this.expandedHistory = undefined;
          this.cancelOlder();
        } else if (overlap > 0) {
          if (typeof this.expandedHistory === "object")
            this.expandedHistory.firstMessage = data.entries.find((e) => e.kind === "message")?.itemId;
          // A child step can return after its parent was kept across a trim.
          // Its latest marker owns the feed token, just as in the worker.
          const current = new Set(data.entries.map((row) => row.itemId));
          const prefix = this.entries.slice(0, overlap).filter((row) => !current.has(row.itemId));
          data.entries = prefix.concat(data.entries);
        }
      }
      if (!this.expandedHistory && !this.olderRequest) {
        this.older = data.older;
        this.shifted = false;
      }
      const restore = this.keepPosition(first ? "draft" : "refresh");

      if (!first && this.away()) {
        const index = firstNew(this.entries, data.entries, this.unreadFrom);
        if (index !== undefined) this.markUnread(index);
        else if (this.unreadFrom !== undefined) this.clearUnread();
      }
      if (first && this.following && this.finder.bar.hidden) {
        this.historyStart = recentHistoryStart(data.entries, data.activeTurn);
      } else if (first || this.historyStart) {
        const firstShown = first
          ? this.draft.scroll?.firstItem
          : this.entries[this.historyStart].itemId;
        const next = firstShown ? data.entries.findIndex((row) => row.itemId === firstShown) : 0;
        this.historyStart = this.finder.bar.hidden
          ? recentHistoryStart(data.entries, data.activeTurn, Math.min(next, this.unreadFrom ?? next))
          : 0;
      }
      this.entries = data.entries;
      this.live = !!data.live;
      this.promptSuggestion = data.promptSuggestion;
      // CLI-only history cannot tell us whether the native question has closed.
      if (data.scope) closeQuestions(id, data.question);
      this.question = data.question;
      this.turnKey = data.turnKey;
      this.observation = data.state ? { state: data.state, stamp } : undefined;
      this.queueOffline = !data.queue;
      this.queueView = data.queue;
      this.queue.update(
        this.queueView?.cards ?? [],
        !!data.queue && valid && !doc.readOnly,
        this.queueView?.pause,
        (data.state ?? s.state) === "working",
      );
      this.version = data.version;
      this.liveRevision = data.liveRevision;
      this.loaded = true;
      this.renderState = {
        state: data.state ?? s.state,
        activeTurn: data.activeTurn,
        truncated: data.truncated && !this.expandedHistory,
        startedAt: data.startedAt,
        activity: data.activity,
      };
      this.renderHistory();
      this.resumeHistory();
      this.workerDock.update(data.workers ?? [], data.scope);
      if (restore) restore();
      else this.scheduleHistoryLayout();
      if (first || checking) {
        void this.refreshOptions(id, first && !checking);
        if (cells.every((c) => !c.id || c.node.hidden || c.loaded))
          void flushInitialOptions();
      }
      received = data.liveRevision;
    } catch (e) {
      if (this.disposed || muted || suspended()) return;
      if (revision !== this.queueRevision) {
        this.again = true;
        return;
      }
      this.lastRead = Date.now();
      if (errorCode(e) === "cancelled" || (errorCode(e) === "rate_limited" && this.loaded)) return;
      if (errorCode(e) === "conflict" && !this.stale) this.again = true;
      this.stale = describeError(e);
      this.queue.update(
        this.queueView?.cards ?? [],
        false,
        this.queueView?.pause,
        s.state === "working",
      );
      this.version = undefined;
      announce();
    } finally {
      this.finishRead(scope, received, openingToken);
      if (!this.disposed) {
        if (!this.stale && this.draft.turn) void followTurn(id, this.draft);
        if (scope !== this.scope || wasReady !== (this.loaded && !this.stale)) quiet.update();
        if (redraw) {
          this.update();
          if (!this.stale) announce();
        }
        if (this.requestEarlier) {
          const retry = this.shifted && this.again && scope === this.scope && !suspended();
          if (!retry) {
            this.requestEarlier = false;
            if (scope !== this.scope || this.node.hidden || suspended() || muted) {
              this.finishOlder(false);
            } else if (this.shifted || this.stale) {
              this.finishOlder(true);
            } else if (this.older) void this.fetchOlder();
            else this.finishOlder(false);
          }
        }
        if (this.again) {
          this.again = false;
          void this.refresh(true);
        }
      }
    }
  }
  renderHistory(stagedRun = false) {
    const entries = this.historyStart ? this.entries.slice(this.historyStart) : this.entries;
    renderTranscript(this.stream, entries, {
      ...this.renderState,
      stagedRun,
      ownerToken: this.ownerToken,
      observer: this.observer,
      context: this.id && this.scope ? { id: this.id, scope: this.scope } : undefined,
      onReply:
        doc.readOnly || !this.queueView?.key || !this.scope
          ? undefined
          : (author, text, row) => {
              if (
                this.disposed ||
                this.input.disabled ||
                !this.id ||
                !online ||
                this.stale ||
                !valid
              )
                return;
              this.reply.set(author, text, row);
              this.input.focus({ preventScroll: true });
            },
      unreadFrom: this.unreadFrom === undefined ? undefined : this.unreadFrom - this.historyStart,
      older: !!this.older || this.shifted || this.historyStart > 0,
    });
    this.finder.update();
  }
  // Reordering reused nodes can change margins without resizing any observed box.
  private scheduleHistoryLayout() {
    if (this.historyFrame) return;
    this.historyFrame = requestAnimationFrame(() => {
      this.historyFrame = 0;
      this.layoutHistory();
    });
  }
  private layoutHistory() {
    if (this.disposed || this.node.hidden || this.historyPaused || !this.loaded) return;
    const stream = this.stream;
    if (this.historyStart && stream.clientHeight && stream.scrollHeight < stream.clientHeight + 600)
      this.showLoadedHistory();
    else this.end();
    if (!this.following || this.olderRequest || this.historyStart || this.expandedHistory || !this.older)
      return;
    if (stream.scrollHeight > stream.clientHeight) this.triedFill = false;
    else if (!this.triedFill && this.canFillHistory()) void this.fetchOlder(true);
  }
  private canFillHistory() {
    const stream = this.stream;
    if (
      this.stale || this.body.hidden || !stream.clientHeight ||
      stream.scrollHeight > stream.clientHeight ||
      !this.entries.some((entry) => entry.agentKey || entry.roster?.length) ||
      !this.canChangeHistory() || !visibleInStage(stream, stage.getBoundingClientRect())
    ) return false;
    // scrollHeight equals clientHeight both on a perfect fit and with unused space.
    let last = stream.lastElementChild;
    while (last?.hasAttribute("hidden")) last = last.previousElementSibling;
    return !!last && stream.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom >
      parseFloat(getComputedStyle(stream).paddingBottom) + 1;
  }
  private trimOnRead() {
    const retained = this.expandedHistory;
    if (!retained || retained === "reading" || !this.canTrimHistory()) return false;
    if (retained === "returned") return true;
    // Release an automatic prefix when the latest window alone covers the viewport.
    const id = retained.firstMessage;
    const row = id && this.stream.querySelector(`:scope > [data-item-id="${CSS.escape(id)}"]`);
    if (
      !row || row.hasAttribute("hidden") ||
      row.getBoundingClientRect().top > this.stream.getBoundingClientRect().top
    ) return false;
    this.expandedHistory = "returned";
    this.triedFill = false;
    return true;
  }
  private canTrimHistory() {
    return !this.olderRequest && this.canChangeHistory();
  }
  private canChangeHistory() {
    if (!this.following || this.readingPress || !this.finder.bar.hidden) return false;
    const focus = document.activeElement;
    if (focus !== this.stream && this.stream.contains(focus)) return false;
    const selection = document.getSelection();
    return !selection || selection.isCollapsed || !selection.containsNode(this.stream, true);
  }
  private cancelOlder() {
    this.olderRequest?.abort();
    this.olderRequest = undefined;
    this.historyStatus.hidden = true;
  }
  private finishOlder(failed: boolean, fill = false) {
    if (failed)
      this.historyStatus.textContent =
        "이전 대화를 불러오지 못했어요. 위로 스크롤하면 다시 시도합니다.";
    this.historyStatus.hidden = !failed;
    if (!fill && this.stream.scrollHeight <= this.stream.clientHeight) this.following = true;
  }

  private showLoadedHistory() {
    if (!this.historyStart) return;
    this.historyStart = 0;
    this.prependHistory();
  }

  private keepPosition(mode: "draft" | "refresh" | "prepend") {
    if (this.following) return;
    const stream = this.stream;
    const top = mode === "draft" ? this.draft.scroll?.top ?? 0 : stream.scrollTop;
    const height = mode === "prepend" ? stream.scrollHeight : 0;
    // An updated message can get a new node. A merged group can disappear altogether.
    // Prefer the first row still in view, including a replacement with the same identity.
    const anchors: { node: Element; offset: number }[] = [];
    if (mode !== "draft") {
      const viewport = stream.getBoundingClientRect();
      const capture = (parent: Element) => {
        for (const node of parent.children) {
          const box = node.getBoundingClientRect();
          if (box.top >= viewport.bottom) break;
          if (box.bottom <= viewport.top + 1) continue;
          // Once the group heading scrolls away, keep the visible worker in place.
          if (box.top < viewport.top && node.matches(".agent-cluster[open]")) {
            const members = node.querySelector(".agent-members");
            if (members && members.getBoundingClientRect().top <= viewport.top + 1) {
              capture(members);
              continue;
            }
          }
          anchors.push({ node, offset: box.top - viewport.top });
        }
      };
      capture(stream);
    }
    return () => {
      const edge = stream.getBoundingClientRect().top;
      let target = height ? top + stream.scrollHeight - height : top;
      for (const { node, offset } of anchors) {
        let row: Element | null = node;
        if (!stream.contains(node)) {
          const id = node.getAttribute("data-item-id");
          const agent = node.getAttribute("data-agent");
          if (id) row = stream.querySelector(`:scope > [data-item-id="${CSS.escape(id)}"]`);
          else if (agent) row = stream.querySelector(`[data-agent="${CSS.escape(agent)}"]`);
          else continue;
        }
        const box = row?.getBoundingClientRect();
        if (!box?.height) continue;
        target = stream.scrollTop + box.top - edge - offset;
        break;
      }
      stream.scrollTop = target;
      this.previousTop = stream.scrollTop;
      this.bottom.hidden =
        this.unreadFrom === undefined &&
        stream.scrollHeight - stream.scrollTop - stream.clientHeight < 48;
    };
  }

  private prependHistory(entries?: Entry[]) {
    const restore = this.keepPosition("prepend");
    if (entries) {
      if (!this.following) this.expandedHistory = "reading";
      this.entries = [...entries, ...this.entries];
      this.renderState.truncated = false;
      if (this.unreadFrom !== undefined) this.unreadFrom += entries.length;
    }
    this.renderHistory();
    if (restore) restore();
    else this.end();
  }

  async fetchOlder(fill = false) {
    if (this.historyStart) {
      this.following = false;
      this.showLoadedHistory();
      return;
    }
    const id = this.id,
      scope = this.scope;
    if (
      !id ||
      !scope ||
      (!this.older && !this.shifted) ||
      this.olderRequest ||
      this.disposed ||
      this.node.hidden ||
      !online ||
      suspended() ||
      muted
    )
      return;
    if (this.requestEarlier) return;
    if (!fill) {
      this.following = false;
      this.historyStatus.textContent = "이전 대화 불러오는 중…";
      this.historyStatus.hidden = false;
    }
    if (this.shifted) {
      this.requestEarlier = true;
      if (!this.readPending) void this.refresh(true);
      return;
    }
    const controller = new AbortController();
    this.olderRequest = controller;
    const active = () =>
      !controller.signal.aborted &&
      !this.disposed &&
      !this.node.hidden &&
      !suspended() &&
      !muted &&
      this.scope === scope &&
      this.id === id &&
      (!fill || (online && this.following && !this.stale && !this.body.hidden));
    let failed = false;
    const seen = new Set<string>();
    try {
      // Some pages consist entirely of bookkeeping or records already displayed.
      // Limit background work to two pages per short viewport. A gesture can continue.
      while (active() && this.older && seen.size < (fill ? 2 : 8)) {
        const token: string = this.older;
        if (seen.has(token)) {
          this.older = undefined;
          break;
        }
        seen.add(token);
        const read = async (): Promise<OlderPage | undefined> => {
          await requestSlot(active);
          if (!active() || (fill && !this.canFillHistory())) return;
          if (fill) this.triedFill = true;
          return orca.plugin.request("grid.older", { id, token }, { signal: controller.signal });
        };
        const result = fill ? await read() : await readWithRetry(read);
        if (!result || result.id !== id || result.scope !== scope || !active()) return;
        if (fill && !this.canFillHistory()) return;
        const ids = new Set(this.entries.map((entry) => entry.itemId));
        const rows = result.entries.filter(({ itemId }) => {
          if (!itemId || ids.has(itemId)) return false;
          ids.add(itemId);
          return true;
        });
        this.older = result.older && !seen.has(result.older) ? result.older : undefined;
        // Keep the advanced cursor across refreshes even if both pages were duplicates.
        if (fill && !this.expandedHistory)
          this.expandedHistory = { firstMessage: this.entries.find((e) => e.kind === "message")?.itemId };
        if (rows.length) {
          this.prependHistory(rows);
          if (!fill || this.stream.scrollHeight > this.stream.clientHeight) break;
        }
        if (!this.older || (!fill && this.following)) break;
      }
    } catch {
      failed = active() && !!this.older && seen.has(this.older);
    } finally {
      if (this.olderRequest === controller) {
        this.olderRequest = undefined;
        this.finishOlder(failed, fill);
      }
    }
  }
  steering = false;
  async steerHead() {
    const head = this.queueView?.cards[0];
    if (
      !head?.sendable ||
      head.status ||
      this.queueView?.pause ||
      this.queue.editing() ||
      this.steering ||
      this.input.disabled ||
      this.queue.node.querySelector("[aria-busy=true]")
    )
      return;
    this.steering = true;
    try {
      await this.queueAction("send", head, newId());
    } catch (e) {
      if (!this.disposed) {
        this.draft.note = describeError(e);
        this.update();
      }
    } finally {
      this.steering = false;
    }
  }
  async interrupt(shortcut = false) {
    const id = this.id,
      turnKey = this.turnKey;
    if (
      !id ||
      !turnKey ||
      (!shortcut && this.stop.hidden) ||
      this.stop.disabled ||
      doc.readOnly ||
      this.disposed ||
      this.stopping
    )
      return;
    const draft = this.draft;
    this.stopping = true;
    this.update();
    try {
      await orca.plugin.request("grid.stop", { id, turnKey });
    } catch {
      draft.note = "작업 상태가 바뀌었을 수 있어요. 원본 채팅에서 확인하세요.";
    } finally {
      this.stopping = false;
      if (!this.disposed) {
        this.update();
        void this.refresh(true);
      }
    }
  }
  // A lost receipt must leave a recoverable draft that cannot be resent with Enter.
  private async protectDelivery<T extends { accepted: boolean; id?: string }>(
    kind: "command" | "message",
    nonce: string,
    current: () => boolean,
    request: () => Promise<T>,
  ) {
    const owner = this.draft;
    const { text } = owner;
    if (!current() || pendingDelivery.has(owner)) throw { code: "conflict" };
    pendingDelivery.set(owner, { text, nonce });
    let phase: "saving" | "checking" | "sent" | "accepted" = "saving";
    try {
      this.backup(owner);
      await flushChat(owner, true);
      phase = "checking";
      if (!current()) throw { code: "conflict" };
      phase = "sent";
      const response = await request();
      if (!response?.accepted || (kind === "message" && response.id !== this.id)) throw Error();
      phase = "accepted";
      return response;
    } catch (error) {
      if (phase === "saving") {
        if (!this.disposed && owner === this.draft)
          showNote(
            kind === "command"
              ? "초안을 저장하지 못해 명령을 실행하지 않았어요."
              : "초안을 저장하지 못해 전송하지 않았어요.",
          );
        throw { code: "draft_failed" };
      }
      const code = errorCode(error);
      const refused =
        ["invalid_params", "not_permitted", "too_large", "stale_skill"].includes(code || "") ||
        (kind === "command" && code === "conflict");
      if (phase === "sent" && !refused && owner.text === text) {
        owner.uncertain = true;
        owner.note =
          kind === "command"
            ? "명령 결과를 확인할 수 없어요. 원본 채팅을 확인한 후 다시 실행하세요. "
            : "전송 여부가 불확실해요. 기록을 확인한 후 다시 보내세요. ";
      }
      throw error;
    } finally {
      pendingDelivery.delete(owner);
      // A changed command has its own backup. An ambiguous outcome keeps the written marker.
      if ((phase === "checking" || phase === "sent") && !owner.uncertain && owner.text === text)
        this.backup(owner);
    }
  }
  async submit(steer = false, menuSession?: SessionPart) {
    if (this.slash.busy()) return;
    const id = this.id;
    const chat = id && lookup.get(id);
    const owner = this.draft;
    const draft = this.input.value;
    const { files, reply } = owner;
    const key = this.queueView?.key;
    const route = sendRoute(owner, key);
    if (
      !id ||
      this.disposed ||
      this.send.disabled ||
      doc.readOnly ||
      !online ||
      !chat ||
      sending.has(id) ||
      (!draft.trim() && !files.length) ||
      route === "blocked" ||
      pendingDelivery.has(owner) ||
      owner.uncertain
    )
      return;
    let message = draft;
    const sendingChat = { ...chat };
    const sendingAgent = sendingChat.agent;
    const ownerToken = this.ownerToken;
    const queueRevision = this.queueRevision;
    const pick = owner.pick;
    const refs = skillRefs(draft, owner.skills);
    if (refs.length > 16) {
      owner.note = "한 번에 선택한 스킬 파일은 16개까지 보낼 수 있어요.";
      this.update();
      return;
    }
    const current = () =>
      !this.disposed &&
      this.id === id &&
      owner === this.draft &&
      owner.text === draft &&
      owner.pick === pick &&
      owner.files === files &&
      owner.reply === reply &&
      sameOwner(sendingChat, lookup.get(id)) &&
      ownerToken === sendingChat.ownerToken &&
      ownerToken === this.ownerToken &&
      queueRevision === this.queueRevision &&
      key === this.queueView?.key &&
      this.input.value === draft &&
      !this.changingOption &&
      !this.stale &&
      online &&
      writeable();
    if (draft.startsWith("/")) {
      const canRun = () => current() && !sending.has(id);
      const command = await this.slash.submit({
        id,
        key,
        text: draft,
        agent: sendingAgent,
        pickedSkill: !!owner.skills?.some((mark) => mark.at === 0 && draft.startsWith(mark.token)),
        catalog: () => (menuSession ? Promise.resolve(menuSession) : this.commands.session()),
        attached: !!(files.length || owner.reply),
        canRun,
        dispatch: (args) =>
          this.protectDelivery("command", args.nonce, canRun, () =>
            orca.plugin.request("grid.slash", args, { timeoutMs: 110000 }),
          ),
      });
      if (command?.prompt) {
        this.backup(owner);
        message = command.prompt;
      } else if (command) {
        const cell = everyCell().find((c) => c.draft === owner);
        if (command.accepted && owner.text === draft) {
          owner.text = "";
          owner.skills = undefined;
          if (cell && cell.input.value === draft) {
            cell.input.value = "";
            cell.commands.reset();
            cell.input.dispatchEvent(new Event("input"));
          } else this.backup(owner);
        }
        if (command.note && !owner.uncertain) owner.note = command.note;
        cell?.update();
        return;
      }
      if (!canRun()) return;
    }
    if (steer && !key) {
      owner.note = "이 채팅에서 즉시 전달하려면 로컬 연결이 필요해요.";
      this.update();
      return;
    }
    const text = this.reply.value(message);
    const suggestionAtSend = this.promptSuggestion?.id;
    if (text.length > 16000) {
      owner.note = "인용문을 포함한 메시지가 16,000자를 넘어요. 내용을 줄인 뒤 보내세요.";
      this.update();
      return;
    }
    const from = document.activeElement;
    if (from === this.input || from === this.send) wantFocus = { cell: this, from };
    owner.turn = undefined;
    sending.add(id);
    let dispatched = false;
    owner.note = files.length ? "첨부파일 업로드 중…" : "전송 중…";
    controls();
    try {
      const nonce = newId();
      const dispatch = (parts?: (number | string)[]) =>
        this.protectDelivery("message", nonce, current, () => {
          if (!parts) {
            if (pick) throw { code: "invalid_params" };
            dispatched = true;
            return orca.plugin.request(
              "grid.send",
              { id, text, nonce, ...(ownerToken ? { ownerToken } : {}) },
              { timeoutMs: 32000 },
            );
          }
          if (!key || !parts.every((p): p is string => typeof p === "string"))
            throw { code: "invalid_params" };
          const pinCurrent =
            this.options.supportsSwitch() ||
            !!this.queueView?.cards.some((card) => card.targetAgent);
          const selection = deliveredPick(pick, sendingAgent, pinCurrent);
          dispatched = true;
          return orca.plugin.request(
            "grid.sendFiles",
            {
              id,
              text,
              nonce,
              attachments: parts,
              key,
              ...(refs.length ? { skillRefs: refs } : {}),
              ...selection,
              ...(steer && !pick ? { steer: true } : {}),
            },
            { timeoutMs: 32000 },
          );
        });
      const response = files.length
        ? await withUploads(
            id,
            files,
            dispatch,
            async () => {
              if (!current()) throw Error("session changed");
            },
            key ? { nonce, key } : undefined,
          )
        : await dispatch(route === "native" ? [] : undefined);
      owner.text = "";
      owner.skills = undefined;
      owner.files = [];
      owner.reply = undefined;
      owner.note = undefined;
      owner.position = undefined;
      this.backup(owner);
      // The document may have recreated this chat's Cell while the request was in flight.
      const cell = everyCell().find((c) => c.draft === owner);
      if (!cell) return;
      cell.submittedSuggestion = suggestionAtSend;
      if (cell.promptSuggestion?.id === suggestionAtSend) cell.promptSuggestion = undefined;
      cell.reply.clear();
      cell.recalled = undefined;
      if (files.length) cell.attachments.reset([]);
      if (cell.input.value === draft) cell.input.value = "";
      cell.commands.reset();
      const receipt =
        response.delivery === "admitted_queued"
          ? steer && !pick
            ? "전달 요청됨"
            : "대기열에 추가했어요."
          : "전송됨";
      owner.note = receipt;
      if (response.requestId) {
        owner.turn = { requestId: response.requestId };
        void followTurn(id, owner);
      }
      cell.followLatest();
      setTimeout(() => {
        if (owner.note === receipt) {
          owner.note = undefined;
          controls();
        }
      }, 3500);
    } catch (e) {
      const code = errorCode(e);
      if (code === "draft_failed") owner.note = "초안을 저장하지 못해 전송하지 않았어요.";
      else if (!dispatched) owner.note = "전송을 준비하지 못했어요. 초안을 유지했어요.";
      else if (!owner.uncertain) owner.note = describeError(e);
      if (this.index < 0) tabMemory.fail(id);
      if (this.node.hidden) showNote(nameOf(id) + " 채팅 · " + owner.note);
    } finally {
      sending.delete(id);
      controls();
      if (!this.disposed) this.grow();
      if (dispatched && !this.disposed && owner === this.draft) {
        if (!pick) void this.refresh(true);
        else {
          if (listFlight) await listFlight;
          if (!this.disposed && online && lookup.get(id)?.agent === sendingAgent)
            void poll(true, this);
          else void this.refresh(true);
        }
      }
    }
  }
}

// The worker returns a final outcome only once. Keep it with its conversation even if the
// tab goes out of view or its Cell is replaced while the request is in flight.
async function followTurn(id: string, draft: Draft) {
  const turn = draft.turn;
  if (!turn || turn.waiting) return;
  const current = () => cells.find((c) => c.draft === draft && !c.node.hidden && !c.disposed);
  turn.waiting = true;
  try {
    while (!muted && !suspended() && current()) {
      frameBudget.spend();
      const status = await orca.plugin.request(
        "grid.wait",
        { id, requestId: turn.requestId },
        { timeoutMs: 15000 },
      );
      if (draft.turn !== turn || status.id !== id) return;
      if (status.done) {
        draft.turn = undefined;
        if (!draft.uncertain)
          draft.note =
            status.outcome === "success"
              ? undefined
              : status.outcome === "failure"
                ? "작업 실패 · 원본 채팅을 확인하세요."
                : "작업이 취소됐어요.";
        if (!muted && !suspended()) void current()?.refresh(true);
        return;
      }
      turn.notice = status.blockedOn
        ? "원본 채팅에서 응답이 필요해요."
        : status.stage === "queued"
          ? "대기열에서 기다리는 중"
          : "";
      current()?.update();
    }
  } catch (error) {
    // Older hosts and expired receipts fall back to the ordinary snapshot loop.
    if (draft.turn === turn && errorCode(error) !== "rate_limited") draft.turn = undefined;
  } finally {
    turn.waiting = false;
    turn.notice = undefined;
    current()?.update();
  }
}

let visibleKey: string | undefined;
let visibleAt = 0;
const visibleReport = createLatest();
let wakingLease: { ready: Promise<void>; release: () => void } | undefined;
function waitForVisible() {
  let done!: () => void;
  const ready = new Promise<void>((resolve) => (done = resolve));
  function release() {
    if (wakingLease?.release !== release) return;
    clearTimeout(timer);
    wakingLease = undefined;
    done();
  }
  // One reporting interval plus a small margin. Never block on a hung bridge.
  const timer = setTimeout(release, 1250);
  wakingLease = { ready, release };
}
function reportVisible() {
  const ids =
    muted || suspended() ? [] : cells.flatMap((c) => (c.id && !c.node.hidden ? [c.id] : []));
  // The worker lease lasts 30 s, so renew it early. A chat streams only when this arrives before
  // its next read, so call this first and `refresh` after it.
  const key = JSON.stringify(ids);
  const now = performance.now();
  if (key === visibleKey && now - visibleAt < 10000) return;
  if (!ids.length) wakingLease?.release();
  else if (visibleKey === "[]" && cells.some((c) => c.live && !c.node.hidden)) waitForVisible();
  const wake = wakingLease;
  visibleKey = key;
  visibleAt = now;
  const send = async () => {
    try {
      await orca.plugin.request("grid.visible", {
        ids, shellRuns: true, activities: true, openings: true, verify: true,
      });
    } catch (error) {
      // A refusal is no failure: the newest report goes again by itself.
      if (retryAfter(error) !== undefined) throw error;
      if (visibleKey === key && visibleAt === now) {
        visibleKey = undefined;
        wake?.release();
      }
      return;
    }
    if (visibleKey === key && visibleAt === now) wake?.release();
  };
  if (ids.length) visibleReport.send(send);
  else visibleReport.now(send);
}
orca.plugin.on("grid.changed", ({ ids, appends, runs, checks, openings }) => {
  if (muted || suspended() || !Array.isArray(ids)) return;
  const patches = [];
  const follow: Cell[] = [];
  for (const cell of cells) {
    if (!cell.id || cell.node.hidden || !ids.includes(cell.id)) continue;
    const matching = Array.isArray(appends) ? appends.filter((item) => item?.id === cell.id) : [];
    const commands = Array.isArray(runs) ? runs.filter((item) => item?.id === cell.id) : [];
    const check = Array.isArray(checks) && checks.find((item) => item?.id === cell.id);
    if (Array.isArray(openings)) {
      const notices = openings.filter((item) => item?.id === cell.id);
      if (notices.length) {
        if (
          notices.length === 1 && !matching.length && !commands.length && !check &&
          cell.holdOpening(notices[0].token)
        ) continue;
        void cell.refresh(true);
        continue;
      }
    }
    if (check) {
      if (
        !matching.length && !commands.length && check.revision &&
        check.revision === cell.liveRevision && cell.live && !cell.stale
      ) continue;
      void cell.refresh(true);
      continue;
    }
    if (commands.length) {
      if (commands.length === 1 && !matching.length && cell.stageRun(commands[0])) follow.push(cell);
      else void cell.refresh(true);
      continue;
    }
    const patch = matching.length === 1 ? matching[0] : undefined;
    if (patch && patch.role !== "activity" && cell.holdReply(patch)) continue;
    if (patch)
      patches.push({
        cell, patch, top: cell.following || patch.role === "activity" ? undefined : cell.stream.scrollTop,
      });
    else void cell.refresh(true);
  }
  // Reading the selection after a transcript write can force layout.
  // Finish the selection checks for this message before drawing the runs.
  for (const cell of follow) cell.renderHistory(true);
  const scroll = [];
  for (const { cell, patch, top } of patches) {
    if (patch.role === "activity") {
      if (!cell.applyActivity(patch)) void cell.refresh(true);
    } else if (!cell.appendReply(patch)) void cell.refresh(true);
    else if (patch.text) {
      if (top === undefined) follow.push(cell);
      else scroll.push({ cell, top });
    }
  }
  for (const { cell, top } of scroll) cell.stream.scrollTop = top;
  if (follow.length)
    requestAnimationFrame(() => {
      for (const cell of follow) if (!cell.node.hidden) cell.end();
    });
});
function followLayoutChange() {
  for (const cell of cells) if (!cell.node.hidden && cell.loaded) cell.end();
}
function position() {
  toolbar.hidden = false;
  restorePane.hidden = !zoomed;
  addPane.disabled = !canAddPane();
  if (addPane.disabled) {
    clearKey(addPane);
    addPane.title = writeable() ? `칸은 ${MAX_PANES}개까지 만들 수 있어요.` : "읽기 전용입니다.";
  } else if (!addPane.dataset.hint) showKey(addPane, "add-pane");
  const woken: Cell[] = [];
  cells.forEach((cell, i) => {
    const hidden = zoomed && i !== active;
    if (cell.node.hidden !== hidden) {
      cell.node.hidden = hidden;
      if (hidden) {
        cell.pauseHistory();
        cell.node.classList.remove("steady");
      } else woken.push(cell);
    }
    cell.node.classList.toggle("zoomed", zoomed && i === active);
    const single = cells.length === 1;
    if (cell.zoom.hidden !== single) cell.zoom.hidden = single;
    const name = zoomed ? "원래 크기로 복원" : "확대";
    if (cell.zoom.getAttribute("aria-label") === name) return;
    cell.zoom.setAttribute("aria-label", name);
    showKey(cell.zoom, "zoom");
    cell.zoom.replaceChildren(icon(zoomed ? "shrink" : "zoom"));
  });
  const shown = cells.filter((c) => !c.node.hidden);
  quiet.update();
  reportVisible();
  for (const cell of woken) void cell.refresh(true);
  if (!shown.length) return disposeLayout();
  const tree = zoomed ? 0 : boardTree(board);
  const min = minimum(tree);
  root.style.minWidth = min.width + "px";
  root.style.minHeight = min.height + "px";
  const nodes = shown.map((c) => c.node);
  if (!layout?.reuse(nodes, tree)) {
    disposeLayout();
    layout = layoutGrid(
      root,
      nodes,
      tree,
      (next) => {
        if (!writeable() || zoomed) return;
        board = saveTree(board, next);
        persist();
      },
      followLayoutChange,
      {
        active: () => active,
        writable: () => writeable() && !zoomed,
        append: (tree) => {
          if (!canAddPane() || muted || keysBlocked()) return;
          const next = addColumn(board);
          openPane({ ...next, board: saveTree(next.board, tree) }, "add-pane");
        },
      },
    );
  }
  for (const cell of shown) {
    cell.updateTabs();
    cell.strip.fit();
  }
  followLayoutChange();
}
function draw() {
  menuClose?.();
  sessionPicker?.dismiss();
  const open = new Set(allTabs(board));
  const previous = new Set(cells);
  const samePanes = cells.length === board.slots.length;
  const added: Cell[] = [];
  const woken: Cell[] = [];
  let before: Cell | undefined;
  cells = board.slots.map((id, index) => {
    let cell = Array.from(previous).find((c) => c.id === id);
    if (cell) previous.delete(cell);
    else if (id && (cell = resting.get(id))) {
      resting.delete(id);
      woken.push(cell);
    } else {
      cell = new Cell(index, id);
      // Next to its neighbour, so that the Tab key goes through the panes as they are on screen.
      if (before) before.node.after(cell.node);
      else root.prepend(cell.node);
      added.push(cell);
    }
    if (cell.index !== index) cell.moveTo(index);
    return (before = cell);
  });
  for (const cell of previous) {
    const { id } = cell;
    if (!id || !open.has(id)) {
      cell.dispose();
      continue;
    }
    if (sending.has(id) || (cell.observedState ?? lookup.get(id)?.state) === "working")
      tabMemory.leaveWorking(id, lookup.get(id));
    cell.rest();
    resting.set(id, cell);
  }
  const forget = ([id, cell]: [string, Cell]) => {
    resting.delete(id);
    cell.dispose();
  };
  [...resting].filter(([id]) => !open.has(id)).forEach(forget);
  surplus(resting, MAX_RESTING, (c) => c.busy()).forEach(forget);
  tabMemory.show(board.slots.filter((id) => id !== null));
  // A tab takes the place of another, so nothing fades in.
  for (const { id, node } of [...added, ...woken])
    node.classList.toggle("steady", samePanes && !!id);
  position();
  focus(Math.min(active, cells.length - 1));
  controls(lookup);
  for (const cell of woken) cell.update();
  for (const c of added) {
    c.grow();
    void c.refresh();
  }
}
function receiveLayout(next: Board) {
  const selected = cells[active];
  const { id } = selected ?? {};
  const shown = id ? next.slots.indexOf(id) : -1;
  const { activeElement } = document;
  const typing = activeElement?.matches("textarea") && selected?.node.contains(activeElement);
  if (shown < 0 && typing && document.hasFocus()) return false;
  // An open edit or an answer on its way goes with its Cell, so its chat has to stay.
  if (leavingCells(next).some((c) => c.queue.editing() || c.delivering())) return false;
  const index = shown < 0 && id ? paneOf(next, id) : shown;
  if (index < 0) zoomed = false;
  active = index >= 0 ? index : Math.min(active, next.slots.length - 1);
  board = next;
  draw();
  return true;
}

function canReceiveLayout() {
  return (
    valid &&
    !muted &&
    !saving &&
    !saveError &&
    !document.hidden &&
    !menuOpen() &&
    !root.matches(".dragging, .resizing") &&
    !workspace.querySelector(
      "[data-grid-divider]:active, .pane-head button:active, .grid-toolbar :active",
    ) &&
    !everyCell().some((c) => c.editing || c.changingOption)
  );
}

let launcher: { text: string; readOnly: boolean } | undefined;
async function load(text: string) {
  const readOnly = doc.readOnly;
  if (
    valid &&
    launcher?.text === text &&
    launcher.readOnly === readOnly &&
    cells.some((cell) => cell.editing)
  )
    return;
  launcher = { text, readOnly };
  const gen = ++revision;
  sharedLayout?.dispose();
  sharedLayout = undefined;
  saving = false;
  zoomed = false;
  toolbar.hidden = true;
  menuClose?.();
  valid = false;
  sessionPicker?.dismiss();
  disposeLayout();
  everyCell().forEach((c) => c.dispose());
  cells = [];
  resting.clear();
  tabMemory = createTabMemory();
  removals = createHistory();
  passing = "";
  quiet.update();
  saveError = "";
  const seed = parseBoard(text);
  if (!seed) {
    controls();
    return;
  }
  try {
    const key = layoutKey(seed);
    frameBudget.spend(3); // Layout, tabs and focus.
    const [restored, index] = await Promise.all([
      restore(orca.storage, seed),
      orca.storage.get(key + ".focus").catch(() => null),
    ]);
    if (gen !== revision) return;
    storageKey = key;
    savedFocus = typeof index === "number" ? index : undefined;
    board = restored;
    active =
      typeof index === "number" &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < board.slots.length
        ? index
        : 0;
  } catch {
    if (gen !== revision) return;
    saveError = "저장된 배치를 읽지 못했어요. 새로고침 버튼으로 다시 시도하세요.";
    controls();
    return;
  }
  valid = true;
  if (!doc.readOnly) void filesPane.restore(storageKey);
  draw();
  cells[active].node.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (wantFocus?.from === "startup") {
    if (gen === 1 && writeable() && cells[active].id) wantFocus.cell = cells[active];
    else cancelFocus();
  }
  if (!seed.slots.some(Boolean)) {
    sharedLayout = followLayout(
      orca.storage,
      storageKey,
      canReceiveLayout,
      () => board,
      receiveLayout,
    );
    sharedLayout.refresh();
  }
}
const welcome = offerStreamWelcome(
  () =>
    !muted &&
    online &&
    writeable() &&
    !menuOpen() &&
    !document.hidden &&
    board.slots.every((slot) => !slot),
);
function poll(force = false, target?: Cell | "inventory"): Promise<void> {
  if (listFlight && readingChoices && force && target !== "inventory")
    return listFlight.then(() => poll(true, target));
  if (listFlight) return listFlight;
  readingChoices = target === "inventory";
  reportVisible();
  listFlight = (async () => {
    let previous: ReadonlyMap<string, Session> | undefined;
    try {
      const data = await readWithRetry(async () => {
        await requestSlot();
        return orca.plugin.request("grid.list", force ? { fresh: true } : {}, {
          timeoutMs: 16000,
        });
      });
      partial = !!data.partial;
      if (online && (!force || target)) previous = lookup;
      const prior = lookup;
      sessions = data.sessions;
      lookup = new Map(sessions.map((x) => [x.id, x]));
      for (const c of everyCell()) {
        if (!c.id || !c.inventoryChanged(prior.get(c.id), lookup.get(c.id))) continue;
        // A picker refresh normally reads the inventory alone. Rebound panes need a fresh grant.
        if (target && target !== c) void c.refresh(true);
      }
      for (const id of hiddenTabs()) {
        const row = lookup.get(id);
        if (row) tabMemory.observe(id, row);
      }
      settings = listOrder(settings.order, sidebarView, sessions, worktrees);
      sessionPicker?.update(sessions, partial, worktrees, settings);
      if (force || lastTreeRead === -Infinity || sessionPicker || !rail.node.hidden) {
        if (!sessions.length || sessions.some((s) => s.workspaceId))
          void refreshWorktrees(force && !target);
      }
      online = true;
      lastList = Date.now();
      connectionError = "";
    } catch (e) {
      lastList = Date.now();
      if (online && errorCode(e) === "rate_limited") return;
      online = false;
      connectionError = describeError(e);
    } finally {
      if (readingChoices) choicesAfter = performance.now() + 1000;
      readingChoices = false;
      listFlight = undefined;
      controls(previous);
      quiet.update();
    }
    if (target === "inventory") return;
    if (target) void target.refresh(true);
    else for (const c of cells) void c.refresh(force);
    void welcome();
  })();
  return listFlight;
}
sync.onclick = () => {
  if (saveError) {
    if (valid) persist();
    else void load(doc.value);
  }
  void poll(true);
};
registerGridShortcut(showNote);
registerHints(
  frame,
  stage,
  // The file editor keeps some of the keys, so there the hints would promise too much.
  () => !keysBlocked() && !filesPaneFocused(),
  (action) => {
    if (action === "add-pane" || action === "split-right") return canAddPane();
    if (action === "balance" && board.slots.length === 1) return false;
    if (action === "one-row" && flat(boardTree(board))) return false;
    return usable(action);
  },
);
doc.onReplace((value) => void load(value));
function syncVisibility() {
  const hidden = suspended();
  if (muted || hidden === parked) return;
  parked = hidden;
  reportVisible();
  if (parked) {
    for (const cell of cells) cell.pauseHistory();
    if (!frame.inert) updates.fold();
    void flushAll();
  } else if (valid) {
    updates.refresh();
    sharedLayout?.refresh();
    void poll(true);
  }
}
function updateBlockReason() {
  // Grid hides the composer of a chat that left the list, so nothing in it can be sent, cleared or finished.
  // Its text is backed up before the update; attachments and question answers are not. A failed poll keeps the last list.
  const listed = (id: string | null) => !!id && lookup.has(id);
  const cell = everyCell().find((c) => listed(c.id) && (hasDraft(c.draft) || c.input.value));
  const chat = lookup.get(pendingQuestionSession(listed) ?? draftFor.pendingSession(listed) ?? cell?.id ?? "");
  if (chat) return title(chat) + " 채팅에 보내지 않은 내용이 있어요.";
  const edited = everyCell().find((c) => listed(c.id) && c.queue.editing());
  if (edited) return nameOf(edited.id!) + " 채팅에 편집 중인 대기 메시지가 있어요.";
  if (filesPane.hasPendingChanges()) return "편집 중인 파일을 먼저 저장해 주세요.";
  if (
    !canReceiveLayout() ||
    sending.size ||
    everyCell().some((c) => c.delivering()) ||
    cells.some((c) => listed(c.id) && (c.observedState ?? lookup.get(c.id ?? "")?.state) === "working")
  )
    return "진행 중인 작업을 먼저 마쳐 주세요.";
}
const updates = updateNotice({
  frame,
  available: () => !muted && valid && !doc.readOnly && !suspended(),
  blocked: updateBlockReason,
  flush: async () => {
    await Promise.all([filesPane.flush(true), ...Array.from(draftFor.all(), (d) => flushChat(d, true))]);
  },
});
layoutButton.before(updates.trigger);
const releaseChanges = orca.plugin.on("grid.updateChanged", updates.refresh);
function tick() {
  if (muted) return;
  syncVisibility();
  if (!parked && valid) {
    if (!doc.readOnly) updates.check();
    sharedLayout?.resume();
    for (const c of cells) {
      if (c.node.hidden) continue;
      refreshElapsed(c.stream);
      refreshWorkerClocks(c.body);
    }
    if (!listFlight) {
      const every = !online ? 12000 : frameBudget.canPoll() ? 3500 : 7000;
      if (Date.now() - lastList >= every) void poll();
      else for (const c of cells) void c.refresh();
    }
  }
  if (!muted)
    setTimeout(
      tick,
      parked
        ? 4500
        : cells.some(
              (c) =>
                c.id &&
                !c.node.hidden &&
                ((c.observedState ?? lookup.get(c.id)?.state) === "working" ||
                  !!(c.queueView?.pause && c.queueView.cards.length)),
            )
          ? 450
          : 1850,
    );
}
/** Sends what waits, for when the person or the frame goes away. */
async function flushAll() {
  const layout = write.flush();
  focusWrite.flush();
  await Promise.allSettled([
    layout,
    widths.flush(),
    filesPane.flush(),
    ...everyCell().map((c) => flushChat(c.draft)),
  ]);
}
const draftFlush = orca.on?.("editor.flush", flushAll);
window.addEventListener("blur", () => void flushAll());
document.addEventListener("visibilitychange", () => {
  syncVisibility();
  if (!pageHidden()) finishFocus();
});
window.addEventListener("focus", () => {
  if (parked) syncVisibility();
  else sharedLayout?.refresh();
  if (wantFocus) requestAnimationFrame(finishFocus);
});
window.addEventListener(
  "pagehide",
  () => {
    void flushAll();
    draftFlush?.dispose();
    releaseChanges.dispose();
    preference.dispose();
    rail.dispose();
    muted = true;
    sharedLayout?.dispose();
    reportVisible();
    disposeLayout();
    everyCell().forEach((c) => c.dispose());
    filesPane.dispose();
    doc.dispose();
  },
  { once: true },
);
const preference = sessionPreference(
  orca.storage,
  refreshLists,
  () => showNote("세션 정렬 설정을 저장하지 못했어요. 이 창에서는 계속 사용할 수 있어요."),
);
if (!compact.matches && railOpen === true)
  showRail(true, false);
await load(doc.value);
await poll();
void tick();
