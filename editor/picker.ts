import { glyph } from "./glyph";
import {
  type AgeLabels,
  type StartCreation,
  ago,
  pickerWidth,
  branchFolds,
  creationHeading,
  projectButton,
  projectLines,
  projectMark,
  projectTargets,
  sameTreeRows,
  terms,
  updateAges,
  workspaceCard,
} from "./lineage";
import { element as el } from "./markdown";
import {
  agentGlyph,
  agentStatusGlyph,
  agentStatusLabel,
  formatAgentTypeLabel,
} from "./native-picker.mjs";
import { statusLabel, type Session, type SessionOrder, type WorkspaceInfo } from "./protocol";
import { pinned } from "./session-actions";
import { sessionOrderMenu } from "./session-order-menu";
import type { ListSettings } from "./session-preference";
import { manualList } from "./session-reorder";
import { orderedTree } from "./session-tree";
import { keys } from "./shortcut-hints";
import { button, icon, keepFocus, sameSessionLabels, title } from "./view";

const collapsed = branchFolds();

export function label(s: Session) {
  const base =
    [s.project, s.workspace].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ") ||
    "기타 작업 공간";
  return s.disambiguator ? base + " · " + s.disambiguator : base;
}

function sessionState(state: string) {
  return agentStatusLabel(state) ?? statusLabel(state);
}

export type AddPaneAction = "add-pane" | "split-right" | "split-down";
export type PickerTarget = {
  /** A newly created pane has its own shortcut, even though it also starts empty. */
  mode: "add" | "change" | "fill" | AddPaneAction;
  current: string | null;
  /** Where every open chat is. */
  places: ReadonlyMap<string, string>;
};
const modes = {
  add: ["새 탭으로 세션 추가", "new-tab"],
  change: ["현재 탭의 세션 바꾸기", "change-session"],
  fill: ["세션 선택", "new-tab"],
  "add-pane": ["새 칸에 세션 선택", "add-pane"],
  "split-right": ["오른쪽 칸에 세션 선택", "split-right"],
  "split-down": ["아래 칸에 세션 선택", "split-down"],
} as const;

function chatRow(s: Session, { places, current }: PickerTarget, pick: (s: Session) => void) {
  const row = el("div", "result compact-agent-row worktree-agent-row-hover");
  const agent = formatAgentTypeLabel(s.agent);
  let name = title(s);
  const location = places.get(s.id) ?? "";
  if (s.id === current) {
    row.dataset.current = "true";
    row.setAttribute("aria-current", "true");
  }
  const line = el("span", "clip picker-content");
  function caption() {
    line.replaceChildren(el("span", "picker-name", name));
    if (agent && agent !== name) line.append(el("span", "picker-agent", " - " + agent));
  }
  caption();
  let session = s;
  row.onclick = () => pick(session);
  let status = agentStatusGlyph(s.state);
  row.append(status, agentGlyph(s.agent), line);
  if (pinned.has(s.id)) row.append(el("span", "picker-open", "고정"));
  if (location) row.append(el("span", "picker-open", location));
  let age: string | undefined;
  const time = el("span", "picker-age");
  function update(next: Session) {
    const text = ago(next.updatedAt);
    const changed = session.state !== next.state;
    const renamed = session.title !== next.title;
    session = next;
    if (!renamed && !changed && text === age) return;
    if (renamed) {
      name = title(next);
      caption();
    }
    if (changed) {
      const fresh = agentStatusGlyph(next.state);
      row.replaceChild(fresh, status);
      status = fresh;
    }
    if (age !== text) {
      age = text;
      time.textContent = text;
      if (!text) time.remove();
      else if (!time.parentNode) row.append(time);
    }
    const details = [pinned.has(s.id) && "고정", agent, sessionState(next.state), text, location]
      .filter(Boolean)
      .join(" · ");
    row.title = name + "\n" + label(next) + " · " + details;
    row.setAttribute("aria-label", name + " · " + details);
  }
  update(s);
  return { row, update };
}

export function picker(
  sessions: Session[],
  destination: PickerTarget,
  pick: (s: Session) => void,
  origin: HTMLElement,
  partial: boolean,
  closed: () => void,
  worktrees: readonly WorkspaceInfo[],
  settings: ListSettings,
  changeOrder: (next: SessionOrder) => void,
  create?: StartCreation,
) {
  const { mode, current, places } = destination;
  const tab = origin.closest(".pane")?.querySelector<HTMLElement>(".choose");
  const anchor = (mode !== "add" && tab) || origin;
  const restoreFocus = keepFocus(origin);
  const box = el("section", "picker");
  const [heading, action] = modes[mode];
  box.setAttribute("aria-label", heading);
  const caption = el("div", "picker-title", heading);
  caption.append(keys(action));
  const header = el("div", "picker-search");
  const input = el("input");
  input.placeholder = "프로젝트, 워크트리, 채팅, 에이전트 검색";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", "세션 검색");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-haspopup", "tree");
  const sort = sessionOrderMenu(settings.order, settings.view, changeOrder, "picker");
  const close = button("닫기", "icon picker-close", "close");
  const list = el("div", "picker-list");
  list.id = "grid-session-options";
  list.setAttribute("role", "tree");
  list.setAttribute("aria-label", "세션 목록");
  input.setAttribute("aria-controls", list.id);
  header.append(icon("search"), input, sort.node, close);
  box.append(caption, header, list);
  const notice = el("div", "picker-partial", "일부 작업 공간의 세션이 목록에서 빠졌어요.");
  notice.hidden = !partial;
  box.append(notice);
  const buildTree = () =>
    orderedTree(sessions, current, pinned, worktrees, settings.order, settings.view);
  let tree = buildTree();
  const rows = new Map<string, ReturnType<typeof chatRow>>();
  const ages: AgeLabels = new Map();
  const searchIndex = new Map<Session, string>();
  function searchText(s: Session) {
    const cached = searchIndex.get(s);
    if (cached !== undefined) return cached;
    const text = [
      label(s),
      title(s),
      s.agent,
      formatAgentTypeLabel(s.agent),
      sessionState(s.state),
      s.id,
    ]
      .join(" ")
      .normalize()
      .toLowerCase();
    searchIndex.set(s, text);
    return text;
  }
  let query: string[] = [];
  const temporary = new Set<string>();
  let cursor = -1;
  let navigated = false;
  const moveNotice = el("div", "picker-partial");
  moveNotice.setAttribute("role", "status");
  const move = manualList(list, (next) => {
    navigated = true;
    changeOrder(next);
  }, (message) => {
    moveNotice.textContent = message;
    box.append(moveNotice);
  });
  const choices: { row: HTMLElement; parent: number; key: string; child?: number; emptyChat?: () => void }[] = [];
  const events = new AbortController();
  const { signal } = events;
  const dismiss = (restore = true) => {
    if (signal.aborted) return;
    events.abort();
    move.cancel();
    sort.dispose();
    closed();
    box.remove();
    origin.setAttribute("aria-expanded", "false");
    if (restore && origin.isConnected) restoreFocus();
  };
  const launch: StartCreation | undefined = create && ((_, intent) => {
    if (signal.aborted || !origin.isConnected) return;
    dismiss(false);
    create(origin, intent);
  });
  if (launch) header.prepend(projectButton(launch));
  function choose(s: Session) {
    if (signal.aborted) return;
    dismiss();
    pick(s);
  }
  function position() {
    if (!anchor.isConnected) return dismiss(false);
    const rect = anchor.getBoundingClientRect();
    const { innerWidth, innerHeight } = window;
    const margin = 6;
    const below = innerHeight - rect.bottom - 4 - margin;
    const above = rect.top - 4 - margin;
    const flip = below < 340 && above > below;
    const height = Math.min(430, Math.max(150, flip ? above : below), innerHeight - 2 * margin);
    const width = Math.min(pickerWidth, innerWidth - 2 * margin);
    box.style.width = width + "px";
    box.style.maxHeight = height + "px";
    box.style.left =
      Math.max(margin, Math.min(Math.round(rect.left), innerWidth - margin - width)) + "px";
    const offset = Math.max(
      margin,
      Math.min(
        Math.round(flip ? innerHeight - rect.top + 4 : rect.bottom + 4),
        innerHeight - height - margin,
      ),
    );
    box.style.top = flip ? "auto" : offset + "px";
    box.style.bottom = flip ? offset + "px" : "auto";
  }
  function highlight(index: number, scroll = false, restoreTop?: number) {
    if (!choices.length) return;
    function selected(row: HTMLElement, on: boolean) {
      if (row instanceof HTMLButtonElement) row.toggleAttribute("data-selected", on);
      else row.ariaSelected = String(on);
    }
    if (choices[cursor]) selected(choices[cursor].row, false);
    cursor = (index + choices.length) % choices.length;
    const row = choices[cursor].row;
    selected(row, true);
    input.setAttribute("aria-activedescendant", row.id);
    if (restoreTop !== undefined) list.scrollTop = restoreTop;
    if (scroll) {
      const bounds = list.getBoundingClientRect();
      const position = row.getBoundingClientRect();
      const inset =
        choices[cursor].parent < 0 ? 0 : parseFloat(getComputedStyle(list).scrollPaddingTop);
      if (position.top < bounds.top + inset) list.scrollTop -= bounds.top + inset - position.top;
      else if (position.bottom > bounds.bottom) list.scrollTop += position.bottom - bounds.bottom;
    }
  }
  function add(row: HTMLElement, parent: number, key: string) {
    const index = choices.length;
    choices.push({ row, parent, key });
    if (parent >= 0) choices[parent].child ??= index;
    row.id = list.id + "-" + index;
    if (!(row instanceof HTMLButtonElement)) {
      row.setAttribute("role", "treeitem");
      row.ariaSelected = "false";
    }
    row.onpointermove = () => {
      if (cursor !== index) {
        navigated = true;
        highlight(index);
      }
    };
    row.onmousedown = (e) => e.preventDefault();
    return index;
  }
  function draw(keep?: string, preserveScroll = false, fromTop = false) {
    const folded = query.length ? temporary : collapsed.read(worktrees);
    const scroll = keep ? list.scrollTop : 0;
    moveNotice.remove();
    move.start(settings.order);
    cursor = -1;
    choices.length = 0;
    rows.clear();
    ages.clear();
    input.removeAttribute("aria-activedescendant");
    const fragment = document.createDocumentFragment();
    list.classList.toggle("has-worktrees", !!worktrees.length);
    let target = -1;
    let firstChat = -1;
    function toggle(key: string) {
      collapsed.toggle(key, folded, !!query.length);
      draw(key);
      input.focus({ preventScroll: true });
    }
    function markCurrent(row: HTMLElement, index: number) {
      row.setAttribute("aria-current", "true");
      row.append(el("span", "picker-open", "현재"));
      if (!query.length && mode !== "add") target = index;
    }
    function groupFor(heading: HTMLElement, group: HTMLElement) {
      group.id = heading.id + "-group";
      group.setAttribute("role", "group");
      heading.setAttribute("aria-owns", group.id);
    }
    const targets = launch && projectTargets(worktrees);
    for (const project of tree) {
      const lines = projectLines(project, query, searchText, folded);
      if (!lines.length) continue;
      const frame = el("div", "picker-project");
      if (project.ungrouped && fragment.childElementCount)
        frame.append(el("div", "lineage-other", "다른 세션"));
      fragment.append(frame);
      let group = frame;
      let projectIndex = -1;
      if (!project.ungrouped) {
        const heading = el("div", "picker-heading");
        const expanded = !folded.has(project.key);
        projectIndex = add(heading, -1, project.key);
        heading.setAttribute("aria-level", "1");
        heading.ariaExpanded = String(expanded);
        heading.ariaLabel = heading.title = project.name;
        heading.append(
          worktrees.length || project.key === "working:"
            ? projectMark(project)
            : glyph(
                "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
                "picker-folder",
              ),
        );
        const arrow = el("span", "picker-chevron");
        arrow.append(icon("swap"));
        heading.append(el("span", "clip", project.name));
        if (!expanded && project.current) markCurrent(heading, projectIndex);
        heading.append(arrow);
        heading.onclick = () => toggle(project.key);
        frame.append(creationHeading(heading, project, launch, targets));
        move.add(heading, "projects", project, tree);
        if (!expanded) continue;
        group = el("div", "picker-group");
        groupFor(heading, group);
        frame.append(group);
      }
      const level = project.ungrouped ? 1 : 2;
      const parents = [projectIndex];
      const badges = new Map<number, number>();
      for (const line of lines) {
        const { depth, item, chats, branchKey } = line;
        const card = workspaceCard(line, folded, toggle, "picker", ages, launch);
        const row = card.heading;
        group.append(card.row);
        row.setAttribute("aria-level", String(depth + level));
        if (!line.count && !chats.length && !card.emptyChat) {
          row.setAttribute("role", "treeitem");
          row.ariaDisabled = "true";
          continue;
        }
        move.add(row, "workspaces", item, line.parent?.item.branches ?? project.children);
        const index = add(row, parents[depth], item.key);
        choices[index].emptyChat = card.emptyChat;
        const parentBadge = badges.get(parents[depth]);
        if (parentBadge !== undefined) choices[parentBadge].child ??= index;
        parents[depth + 1] = index;
        const direct = chats.some((s) => s.id === current);
        if (direct) card.panel.dataset.current = "true";
        if ((direct && !card.expanded) || (!direct && item.current && folded.has(branchKey)))
          markCurrent(row, index);
        if (card.badge) {
          card.badge.tabIndex = -1;
          card.badge.onmousedown = (e) => e.preventDefault();
          if (chats.length) badges.set(index, add(card.badge, index, branchKey));
          else if (keep === branchKey) keep = item.key;
        }
        if (!card.expanded || !chats.length) continue;
        groupFor(row, card.group);
        for (const s of chats) {
          const view = chatRow(s, destination, choose);
          rows.set(s.id, view);
          const chat = view.row;
          chat.setAttribute("aria-level", String(depth + level + 1));
          move.add(chat, "chats", s, item.children);
          const chatIndex = add(chat, index, s.id);
          if (firstChat < 0) firstChat = chatIndex;
          const start = mode === "change" ? s.id === current : target < 0 && !places.has(s.id);
          if (!query.length && start) target = chatIndex;
          card.group.append(chat);
        }
      }
    }
    if (!choices.length) {
      const empty = el(
        "div",
        "picker-empty",
        sessions.length || query.length ? "검색 결과가 없습니다." :
          launch ? "프로젝트를 추가해 새 채팅을 시작하세요." : "Orca에서 채팅을 먼저 시작하세요.",
      );
      empty.setAttribute("role", "status");
      fragment.append(empty);
    }
    list.replaceChildren(fragment);
    const prior = keep ? choices.findIndex((choice) => choice.key === keep) : -1;
    highlight(
      prior >= 0 ? prior : target >= 0 && !fromTop ? target : Math.max(0, firstChat),
      !fromTop && (!preserveScroll || prior < 0),
      fromTop ? 0 : scroll,
    );
  }
  close.onclick = () => dismiss();
  input.oninput = () => {
    temporary.clear();
    query = terms(input.value);
    navigated = false;
    draw(undefined, false, settings.order.workingFirst);
  };
  function update(latest: Session[], incomplete: boolean, catalogue: readonly WorkspaceInfo[], next: ListSettings) {
    if (signal.aborted) return;
    if (notice.hidden !== !incomplete) notice.hidden = !incomplete;
    const changedOrder = settings.order !== next.order;
    if (settings !== next) sort.update(next.order, next.view);
    const unchanged =
      settings === next &&
      catalogue === worktrees &&
      latest.length === sessions.length &&
      latest.every((s, i) => {
        const before = sessions[i];
        return (
          before.state === s.state &&
          before.updatedAt === s.updatedAt &&
          before.ownerToken === s.ownerToken &&
          sameSessionLabels(before, s)
        );
      });
    if (!unchanged) {
      const prior = tree;
      const sameMode = !!worktrees.length === !!catalogue.length;
      sessions = latest;
      worktrees = catalogue;
      settings = next;
      tree = buildTree();
      searchIndex.clear();
      if (changedOrder) {
        const keep = navigated || document.activeElement === input ? choices[cursor]?.key : undefined;
        return draw(keep, false, !keep);
      }
      if (!sameMode || !sameTreeRows(prior, tree, query.length ? "searchByState" : "patchTitles"))
        return draw(choices[cursor]?.key, true);
    }
    updateAges(ages, worktrees);
    for (const s of sessions) rows.get(s.id)?.update(s);
  }
  box.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      dismiss();
      return;
    }
    const choice = choices[cursor];
    if (e.target === input && move.keydown(e, choice?.row)) return;
    if (e.target !== input || !choice || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const expanded = choice.row.getAttribute("aria-expanded");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      navigated = true;
      highlight(cursor + (e.key === "ArrowDown" ? 1 : -1), true);
    } else if (e.key === "Enter" || (e.key === " " && expanded !== null && !input.value)) {
      e.preventDefault();
      if (e.repeat) return;
      if (choice.emptyChat) {
        if (e.isTrusted) choice.emptyChat();
      } else choice.row.click();
    } else if (!input.value && e.key === "ArrowLeft") {
      navigated = true;
      e.preventDefault();
      if (expanded === "true") choice.row.click();
      else if (choice.parent >= 0) highlight(choice.parent, true);
    } else if (!input.value && e.key === "ArrowRight") {
      navigated = true;
      e.preventDefault();
      if (expanded === "false") choice.row.click();
      else if (expanded === "true" && choice.child !== undefined) highlight(choice.child, true);
    }
  };
  function outside(e: Event) {
    const target = e.target;
    if (!(target instanceof Element) || target.closest(".creation-menu")) return;
    if (!box.contains(target) && !origin.contains(target)) dismiss(false);
  }
  for (const type of ["pointerdown", "focusin"])
    document.addEventListener(type, outside, { capture: true, signal });
  window.addEventListener("resize", position, { signal });
  document.addEventListener(
    "scroll",
    (e) => {
      if (e.target instanceof Node && e.target.contains(anchor)) position();
    },
    { capture: true, signal },
  );
  origin.setAttribute("aria-haspopup", "tree");
  origin.setAttribute("aria-expanded", "true");
  document.body.append(box);
  position();
  draw(undefined, false, settings.order.workingFirst);
  input.focus({ preventScroll: true });
  return { dismiss, update };
}

export const pickerCss = `
.picker{--fg:var(--orca-foreground,light-dark(#0a0a0a,#f0f0f0));--muted:var(--orca-muted-foreground,light-dark(#696969,#acacac));--tree-bg:var(--orca-worktree-sidebar,light-dark(#f5f5f5,#2a2a2a));--tree-fg:var(--orca-worktree-sidebar-foreground,var(--fg));--tree-hover:var(--orca-worktree-sidebar-accent,light-dark(#eaeaea,#353535));--tree-focus:light-dark(color-mix(in srgb,var(--tree-fg) 12%,var(--orca-sidebar-accent,var(--tree-bg))),color-mix(in srgb,var(--orca-accent,#404040) 70%,transparent));position:fixed;z-index:90;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--orca-worktree-sidebar-border,var(--line));border-radius:10px;background:var(--tree-bg);color:var(--tree-fg);box-shadow:0 6px 24px #0002,0 1px 3px #0001;font:13px/1.5 var(--app-font);letter-spacing:.01rem}
.picker-title{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;padding:7px 9px 1px 12px;font-size:12px;font-weight:600}
.picker-search{display:flex;align-items:center;gap:7px;flex:none;padding:6px 8px 6px 12px;border-bottom:1px solid var(--line);color:var(--muted)}
.picker-search input{min-width:0;flex:1;height:26px;padding:0;background:transparent;color:var(--fg);border:0;outline:none;font:inherit}
.picker-list{overflow:auto;scroll-padding-top:28px;min-height:0;padding:1px 4px 0;overscroll-behavior:contain;scrollbar-width:thin;user-select:none}
.picker-project+.picker-project{margin-top:4px}
.picker-heading{display:flex;align-items:center;gap:6px;cursor:pointer;line-height:20px;border-radius:8px}
.picker-heading>.clip{flex:1}
:is(.picker-project,.project-controls)>.picker-heading{background:var(--tree-bg);height:28px;padding:0 4px 0 10px;font-weight:600;line-height:16px}
.picker-project>.picker-heading{position:sticky;top:-1px;z-index:1}
.picker-list.has-worktrees{scroll-padding-top:34px}
.has-worktrees .picker-heading{height:34px;margin-bottom:2px}
.has-worktrees .picker-heading[aria-expanded=true]:not(:hover,[aria-selected=true]) .picker-chevron{visibility:hidden}
.picker-heading .picker-folder{width:14px;height:14px;margin:0 1px;stroke-width:2}
.picker-chevron{display:flex;align-items:center;justify-content:center;flex:none;width:20px;height:20px;border-radius:8px;color:color-mix(in srgb,var(--muted) 80%,transparent)}
.picker-chevron svg{width:12px;height:12px;stroke-width:2}
.picker-heading[aria-expanded=false] .picker-chevron svg{transform:rotate(-90deg)}
.picker-heading:hover .picker-chevron,.picker-heading[aria-selected=true] .picker-chevron{background:var(--tree-hover);color:var(--tree-fg)}
.picker-heading[aria-selected=true]{background:var(--tree-hover)}
.picker .result{display:flex;align-items:center;gap:4px;min-width:0;cursor:pointer;padding:0 4px;height:24px;border-radius:6px;color:var(--muted);font-size:11px;line-height:1}
.picker .result:hover{background:var(--tree-hover)}
.picker .result:is([data-current],[aria-selected=true]){background:var(--tree-focus)}
.picker .result[aria-selected=true]:not([data-current]){box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tree-fg) 12%,transparent)}
.picker-name{color:color-mix(in oklab,var(--fg) 80%,transparent)}
.picker .result:is([data-current],[aria-selected=true]) .picker-name{color:var(--fg)}
.picker-content{flex:1}
.picker .result:is([data-current],[aria-selected=true]) .picker-agent{color:color-mix(in oklab,var(--fg) 80%,transparent)}
.picker-open,.picker-age{flex:none;white-space:nowrap;font-size:10px;line-height:14px;font-variant-numeric:tabular-nums}
.picker-age{min-width:24px;text-align:right;color:color-mix(in oklab,var(--muted) 85%,transparent)}
.picker .result:is([data-current],[aria-selected=true]) :is(.picker-open,.picker-age){color:color-mix(in oklab,var(--fg) 80%,transparent)}
@media(max-width:260px){.picker-age{display:none}}
@container (width < 170px){.picker-age,.picker-agent{display:none}.picker .result{gap:2px}}
@container (width < 125px){.picker .result .picker-open{display:none}}
.picker-partial{padding:6px 10px;border-top:1px solid var(--line);font-size:11px;color:var(--muted)}
@media(max-height:240px){.picker-title{display:none}}
@media(max-height:175px){.picker .picker-list{scroll-padding-top:0}.picker-project>.picker-heading{position:static}.picker-search{padding-block:2px}.picker-partial{padding-block:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
.picker-empty{padding:26px 10px;text-align:center;color:var(--muted);font-size:12px}
`;
