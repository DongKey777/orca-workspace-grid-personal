import {
  byPin,
  pinned,
  pinKey,
  readPinned,
  sessionMenu,
  sessionCss,
  workspaceGroup,
} from "./session-actions";
import { glyph } from "./glyph";
import {
  type AgeLabels,
  type StartCreation,
  lineageCss,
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
import { label } from "./picker";
import { statusLabel, type Session, type SessionOrder, type WorkspaceInfo } from "./protocol";
import { sessionOrderMenu } from "./session-order-menu";
import { initialSettings, type ListSettings } from "./session-preference";
import { manualList } from "./session-reorder";
import { orderedTree, sortSidebarChats, type Project } from "./session-tree";
import { showKey } from "./shortcut-hints";
import type { Board } from "./sync";
import { placeNames } from "./tabs";
import { arrange, button, icon, sameSessionLabels, subtitle, title } from "./view";

export function createRail(
  pick: (s: Session, newTab: boolean) => void,
  close: () => void,
  refresh: (id?: string) => Promise<void>,
  sessionFor: (id: string) => Session | undefined,
  removed: { available: () => boolean; restore: () => void },
  changeOrder: (next: SessionOrder) => void,
  create?: StartCreation,
) {
  const node = el("aside", "session-rail");
  node.setAttribute("aria-label", "그리드 세션");
  const header = el("div", "rail-head");
  const target = el("span", "rail-target");
  target.setAttribute("aria-live", "polite");
  const targetText = document.createTextNode("");
  target.append(targetText);
  const collapse = button("세션 목록 접기", "icon", "close");
  showKey(collapse, "session-list");
  collapse.onclick = close;
  const reopenButton = button("방금 뺀 것 되돌리기", "icon rail-reopen");
  showKey(reopenButton, "restore");
  reopenButton.replaceChildren(glyph("M3 12a9 9 0 1 1 3 7M3 5v7h6M12 7v5l4 2"));
  reopenButton.hidden = true;
  reopenButton.onclick = (e) => {
    if (e.isTrusted) removed.restore();
  };
  header.append(icon("grid"), el("span", "", "그리드"), target, reopenButton, collapse);
  const field = el("div", "rail-search");
  const search = el("input");
  search.autocomplete = "off";
  search.spellcheck = false;
  search.placeholder = "세션 검색";
  search.setAttribute("aria-label", "그리드 세션 검색");
  const list = el("div", "rail-list");
  list.id = "grid-rail-list";
  search.setAttribute("aria-controls", list.id);
  let settings = initialSettings;
  const sort = sessionOrderMenu(settings.order, settings.view, changeOrder, "rail");
  const move = manualList(list, changeOrder, notify);
  field.append(icon("search"), search, sort.node);
  const addProject = create && projectButton(create);
  if (addProject) field.append(addProject);
  const notice = el("div", "rail-notice");
  notice.setAttribute("role", "status");
  notice.hidden = true;
  node.append(header, field, list, notice);
  let partial = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function notify(message = "") {
    clearTimeout(timer);
    notice.textContent = message || (partial ? "일부 작업 공간의 세션이 목록에서 빠졌어요." : "");
    notice.hidden = !notice.textContent;
    if (message) timer = setTimeout(() => notify(), 5500);
  }

  let sessions: Session[] = [];
  let worktrees: readonly WorkspaceInfo[] = [];
  let tree: Project[] = [];
  const ages: AgeLabels = new Map();
  function useTree({ order, view }: ListSettings, catalogue: readonly WorkspaceInfo[]) {
    return !!(
      catalogue.length ||
      view.sortBy ||
      view.groupBy ||
      view.projectOrderBy ||
      order.workingFirst ||
      order.sortBy !== "orca" ||
      order.groupBy !== "orca" ||
      order.projectOrderBy !== "orca"
    );
  }
  let grouped = false;
  const collapsed = branchFolds();
  const temporary = new Set<string>();
  let board: Board = { version: 1, slots: [], splits: {} };
  let active = 0;
  let writable = false;
  type Row = ReturnType<typeof makeRow>;
  let rows = new Map<string, Row>();
  let groups = new Map<string, HTMLElement>();
  const visible: Row[] = [];
  const positions = new Map<HTMLButtonElement, number>();
  function show(item: Row) {
    positions.set(item.row, visible.length);
    visible.push(item);
  }
  const empty = el("div", "picker-empty");
  empty.setAttribute("role", "status");
  let sending: ReadonlySet<string> = new Set();
  let dirty = true;
  let loadingPins = true;
  let pinning = Promise.resolve();
  function busy() {
    const id = board.slots[active];
    return !!id && sending.has(id);
  }
  function refreshPins(value: unknown) {
    const next = readPinned(value);
    if (next.size === pinned.size && [...next].every((id) => pinned.has(id))) return;
    pinned.clear();
    for (const id of next) pinned.add(id);
    dirty = true;
    if (!node.hidden) draw();
  }
  void orca.storage
    .get(pinKey)
    .then(refreshPins)
    .catch(() => {})
    .finally(() => {
      loadingPins = false;
    });
  async function setPin(id: string, enabled: boolean, current: () => boolean) {
    if (loadingPins) throw Error("busy");
    const stored = await orca.storage.get(pinKey);
    if (!current()) throw { code: "conflict" };
    const next = readPinned(stored);
    // A queued action or another window may already have applied this menu choice.
    if (next.has(id) === enabled) return refreshPins(stored);
    if (!enabled) next.delete(id);
    else if (next.size >= 128) {
      notify("Grid에 고정한 채팅을 먼저 해제하세요.");
      return;
    } else next.add(id);
    const data = JSON.stringify([...next]);
    await orca.storage.set(pinKey, data);
    refreshPins(data);
  }

  let marked = new Set<string>();
  let markedWritable = false;
  function markSlots(redraw = false) {
    const text = active + 1 + "번 칸";
    if (targetText.data !== text) targetText.data = text;
    const unavailable = !removed.available();
    if (reopenButton.hidden !== unavailable) reopenButton.hidden = unavailable;
    if (reopenButton.disabled !== !writable) reopenButton.disabled = !writable;
    const places = placeNames(board, active);
    function markRow({ id, row, mark, markText, more, add }: Row) {
      const marker = places.get(id) ?? "";
      const unassigned = !marker;
      const current = id === board.slots[active];
      const menuDisabled = !writable || sending.has(id);
      if (row.ariaCurrent !== String(current)) row.ariaCurrent = String(current);
      if (row.disabled !== !writable) row.disabled = !writable;
      if (more.disabled !== menuDisabled) more.disabled = menuDisabled;
      if (add.hidden === unassigned) add.hidden = !unassigned;
      if (add.disabled !== !writable) add.disabled = !writable;
      if (mark.hidden !== unassigned) mark.hidden = unassigned;
      if (markText.data !== marker) markText.data = marker;
    }

    const next = new Set([...sending, ...places.keys()]);
    if (redraw || markedWritable !== writable) visible.forEach(markRow);
    else {
      for (const id of next) marked.add(id);
      for (const id of marked) {
        const item = rows.get(id);
        if (item) markRow(item);
      }
    }
    marked = next;
    markedWritable = writable;
  }

  function makeRow(id: string) {
    const wrap = el("div", "rail-row");
    const row = el("button", "rail-session");
    row.type = "button";
    const mark = el("span", "rail-mark");
    const markText = document.createTextNode("");
    mark.append(markText);
    const indicator = el("span", "dot");
    indicator.setAttribute("role", "img");
    const caption = el("span", "clip");
    row.replaceChildren(indicator, caption, mark);
    const more = button("", "icon rail-more");
    more.replaceChildren(glyph("M5 12h.01M12 12h.01M19 12h.01"));
    more.setAttribute("aria-haspopup", "dialog");
    const add = button("", "icon rail-add", "plus");
    wrap.append(row, add, more);
    function open(newTab: boolean) {
      const s = sessionFor(id);
      if (s && writable) pick(s, newTab);
    }
    row.onclick = (e) => {
      if (!row.disabled) open(e.metaKey);
    };
    add.onclick = () => open(true);
    function menu() {
      const s = sessionFor(id);
      if (!s || !writable || sending.has(id)) return;
      const key = workspaceGroup(s);
      const index = active,
        prior = board.slots[active];
      const canRun = () => {
        const next = sessionFor(id);
        return (
          writable &&
          !sending.has(id) &&
          !!next &&
          next.ownerToken === s.ownerToken &&
          workspaceGroup(next) === key &&
          next.agent === s.agent &&
          next.title === s.title
        );
      };
      sessionMenu(more, s, {
        canRun,
        pin: (enabled) => {
          const write = pinning.then(() => setPin(id, enabled, canRun));
          pinning = write.catch(() => {});
          return write;
        },
        notify,
        refresh: async (created) => {
          const replace = created && index === active && board.slots[active] === prior && !busy();
          await refresh(replace ? created : undefined);
          if (created && !placeNames(board, active).has(created))
            notify("새 채팅을 만들었어요. 세션 목록에서 선택하세요.");
        },
      });
    }
    more.onclick = (e) => {
      if (e.isTrusted) menu();
    };
    row.oncontextmenu = (e) => {
      if (e.isTrusted) {
        e.preventDefault();
        menu();
      }
    };
    return {
      id,
      wrap,
      row,
      mark,
      markText,
      more,
      add,
      indicator,
      caption,
      key: "",
      name: "",
      title: "",
      text: "",
    };
  }

  function updateTitle(item: Row, s: Session) {
    const { more, add, caption } = item;
    const name = title(s);
    item.title = s.title;
    item.text = [name, subtitle(s), item.name, s.id].join(" ").normalize().toLowerCase();
    if (caption.textContent !== name) caption.textContent = name;
    const menuName = name + " 세션 메뉴";
    if (more.title !== menuName) {
      more.title = menuName;
      more.setAttribute("aria-label", menuName);
      add.title = name + " 새 탭으로 열기 (⌘클릭)";
      add.setAttribute("aria-label", name + " 새 탭으로 열기");
    }
  }

  function updateStatus({ indicator, row, name }: Row, session: Session) {
    const state = statusLabel(session.state);
    if (indicator.dataset.state !== session.state) indicator.dataset.state = session.state;
    if (indicator.ariaLabel !== state) {
      indicator.title = state;
      indicator.ariaLabel = state;
    }
    const tooltip = [
      title(session),
      name,
      session.agent,
      state,
      pinned.has(session.id) && "Grid에 고정",
    ]
      .filter(Boolean)
      .join(" · ");
    if (row.title !== tooltip) row.title = tooltip;
  }

  function indexSessions(projected?: Project[]) {
    const nextRows = new Map<string, Row>();
    const nextGroups = new Map<string, HTMLElement>();
    for (const s of sessions) {
      const item = rows.get(s.id) ?? makeRow(s.id);
      const { row, mark } = item;
      const fixed = pinned.has(s.id);
      item.name = label(s);
      item.key = workspaceGroup(s);
      updateTitle(item, s);
      updateStatus(item, s);
      const pin = row.querySelector(".rail-pin");
      if (fixed && !pin)
        row.insertBefore(glyph("M12 17v5M5 17h14l-3-5V5l1-2H7l1 2v7Z", "rail-pin"), mark);
      else if (!fixed) pin?.remove();
      if (!grouped && !nextGroups.has(item.key)) {
        let group = groups.get(item.key);
        if (!group) {
          group = el("section", "rail-group");
          group.append(el("div", "rail-heading clip"));
        }
        nextGroups.set(item.key, group);
      }
      nextRows.set(s.id, item);
    }
    rows = nextRows;
    groups = nextGroups;
    tree = projected ?? (grouped
      ? orderedTree(sessions, null, pinned, worktrees, settings.order, settings.view)
      : []);
    dirty = false;
  }

  function flatSections(terms: string[]) {
    const sections = new Map<HTMLElement, Session[]>();
    for (const s of byPin(sessions, pinned)) {
      const item = rows.get(s.id)!;
      if (!terms.every((term) => item.text.includes(term))) continue;
      const group = groups.get(item.key)!;
      let children = sections.get(group);
      if (!children) {
        const heading = group.firstElementChild as HTMLElement;
        if (heading.title !== item.name) {
          group.ariaLabel = item.name;
          heading.title = item.name;
          heading.textContent = item.name;
        }
        children = [];
        sections.set(group, children);
      }
      children.push(s);
    }
    for (const [group, children] of sections) {
      sortSidebarChats(children, pinned);
      const elements = [group.firstElementChild as HTMLElement];
      for (const s of children) {
        const item = rows.get(s.id)!;
        show(item);
        elements.push(item.wrap);
      }
      arrange(group, elements);
    }
    for (const group of groups.values()) {
      if (!sections.has(group)) arrange(group, [group.firstElementChild as HTMLElement]);
    }
    return [...sections.keys()];
  }

  function projectSections(query: string[]) {
    const folded = query.length ? temporary : collapsed.read(worktrees);
    function toggle(key: string) {
      collapsed.toggle(key, folded, !!query.length);
      draw();
    }
    const sections: HTMLElement[] = [];
    const launch = writable ? create : undefined;
    const targets = launch && projectTargets(worktrees);
    for (const project of tree) {
      const lines = projectLines(project, query, (s) => rows.get(s.id)!.text, folded);
      if (!lines.length) continue;
      const section = el("section", "rail-project");
      if (project.ungrouped && sections.length)
        section.append(el("div", "lineage-other", "다른 세션"));
      sections.push(section);
      if (!project.ungrouped) {
        const heading = button(project.name, "rail-project-heading");
        heading.replaceChildren(
          projectMark(project),
          el("span", "clip", project.name),
          icon("swap"),
        );
        heading.ariaExpanded = String(!folded.has(project.key));
        heading.dataset.key = project.key;
        heading.onclick = () => toggle(project.key);
        section.append(creationHeading(heading, project, launch, targets));
        move.add(heading, "projects", project, tree);
        if (folded.has(project.key)) continue;
      }
      for (const line of lines) {
        const { item, chats, branchKey } = line;
        const card = workspaceCard(line, folded, toggle, "rail", ages, launch);
        card.row.classList.add("rail-group");
        card.row.ariaLabel = line.name;
        card.heading.dataset.key = item.key;
        if (line.count || chats.length || card.emptyChat)
          move.add(card.heading, "workspaces", item, line.parent?.item.branches ?? project.children);
        if (card.badge) card.badge.dataset.key = branchKey;
        section.append(card.row);
        if (!card.expanded) continue;
        for (const chat of chats) {
          const entry = rows.get(chat.id)!;
          show(entry);
          move.add(entry.row, "chats", chat, item.children);
          card.group.append(entry.wrap);
        }
      }
    }
    return sections;
  }

  function draw(reset = false, projected?: Project[]) {
    const focus = document.activeElement;
    const focused = focus instanceof HTMLButtonElement && list.contains(focus) ? focus : null;
    const top = reset ? 0 : list.scrollTop;
    if (dirty) indexSessions(projected);
    const query = terms(search.value);
    move.start(settings.order);
    visible.length = 0;
    positions.clear();
    ages.clear();
    const sections = grouped ? projectSections(query) : flatSections(query);
    if (!sections.length) {
      const message = sessions.length || query.length ? "검색 결과가 없습니다." : "열린 채팅이 없습니다.";
      if (empty.textContent !== message) empty.textContent = message;
    }
    arrange(list, sections.length ? sections : [empty]);
    markSlots(true);
    list.scrollTop = top;
    if (focused && document.activeElement !== focused) {
      const key = focused.dataset.key;
      const next = key
        ? list.querySelector<HTMLButtonElement>(`button[data-key="${CSS.escape(key)}"]`)
        : focused;
      (next && list.contains(next) && !next.disabled ? next : search).focus({
        preventScroll: true,
      });
    }
  }

  search.oninput = () => {
    temporary.clear();
    draw(true);
  };
  node.onkeydown = (e) => {
    if (e.target instanceof HTMLElement && move.keydown(e, e.target)) return;
    if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!search.value) return close();
      search.value = "";
      draw(true);
      search.focus();
      return;
    }
    if (!writable || !visible.length || e.target === collapse) return;
    if (e.key !== "Enter" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const step = e.key === "ArrowUp" ? -1 : 1;
    let index = step < 0 ? visible.length : -1;
    if (e.target !== search) {
      if (e.key === "Enter" || !(e.target instanceof HTMLButtonElement) || e.target.disabled)
        return;
      const current = positions.get(e.target);
      if (current === undefined) return;
      index = current;
    }
    do index += step;
    while (visible[index]?.row.disabled);
    const next = visible[index]?.row;
    if (!next && e.target === search) return;
    e.preventDefault();
    if (e.key === "Enter") {
      if (!e.repeat) next?.click();
    } else (next ?? search).focus();
  };

  function update(
    next: Session[],
    open: Board,
    index: number,
    enabled: boolean,
    incomplete = false,
    inFlight: ReadonlySet<string> = new Set(),
    catalogue = worktrees,
    preferences = settings,
  ) {
    if (incomplete !== partial) {
      partial = incomplete;
      notify();
    }
    sending = inFlight;
    if (addProject) {
      addProject.hidden = !enabled;
      if (enabled !== writable) dirty = true;
    }
    const orderChanged = settings.order !== preferences.order;
    const reset = orderChanged && settings.order.manual === preferences.order.manual;
    if (orderChanged) dirty = true;
    const changed = settings !== preferences;
    if (changed) sort.update(preferences.order, preferences.view);
    settings = preferences;
    const wasGrouped = grouped;
    grouped = useTree(settings, catalogue);
    let projected: Project[] | undefined;
    if (!dirty && (changed || next !== sessions || worktrees !== catalogue)) {
      dirty =
        changed ||
        worktrees !== catalogue ||
        next.length !== sessions.length ||
        next.some(
          (s, i) =>
            !sameSessionLabels(s, sessions[i]) ||
            (grouped && (s.updatedAt !== sessions[i].updatedAt || s.state !== sessions[i].state)),
        );
      if (dirty && wasGrouped && grouped && !node.hidden) {
        projected = orderedTree(next, null, pinned, catalogue, settings.order, settings.view);
        dirty = !sameTreeRows(tree, projected, search.value ? "labels" : "patchTitles");
        if (!dirty) tree = projected;
      }
      if (!dirty) {
        if (!node.hidden) updateAges(ages, catalogue);
        for (let i = 0; i < next.length; i++) {
          const s = next[i];
          if (!projected && sessions[i].state === s.state) continue;
          const item = rows.get(s.id)!;
          if (node.hidden) {
            dirty = true;
            break;
          }
          const renamed = item.title !== s.title;
          if (renamed) updateTitle(item, s);
          if (renamed || item.indicator.dataset.state !== s.state) updateStatus(item, s);
        }
      }
    }
    worktrees = catalogue;
    sessions = next;
    board = open;
    active = index;
    writable = enabled;
    if (node.hidden) return;
    if (dirty) draw(reset, projected);
    else markSlots();
  }
  function closeMenu() {
    move.cancel();
    sort.close();
  }
  function dispose() {
    move.cancel();
    sort.dispose();
  }
  return { node, search, update, closeMenu, dispose };
}

export const railCss =
  lineageCss +
  sessionCss +
  `
.session-rail{display:flex;flex-direction:column;flex:none;width:clamp(180px,23vw,226px);min-height:0;height:100%;border-right:1px solid var(--line);background:var(--orca-sidebar,var(--bg));color:var(--orca-sidebar-foreground,var(--fg))}
.rail-head,.rail-search{display:flex;align-items:center;gap:7px;flex:none;padding:0 8px 0 12px}
.rail-head{height:36px;white-space:nowrap;font-size:12px;font-weight:550;border-bottom:1px solid var(--line)}
.rail-target,.rail-mark,.rail-heading{font-size:11px;color:var(--muted)}
.rail-target,.rail-mark{margin-left:auto;font-weight:400}
.rail-mark{flex:none}
.rail-search{height:34px;color:var(--muted);border-bottom:1px solid var(--line)}
.rail-search .create-project{margin-left:-4px;padding:3px}
.rail-search input{min-width:0;flex:1;color:var(--fg);font-size:12px}
.rail-search:focus-within{color:var(--fg);border-color:var(--muted)}
.rail-list{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:0 5px 8px}
.rail-heading{padding:11px 7px 3px;font-weight:550}
.rail-list{--tree-bg:var(--orca-worktree-sidebar,var(--orca-sidebar,var(--bg)));--tree-fg:var(--orca-worktree-sidebar-foreground,var(--fg));background:var(--tree-bg);color:var(--tree-fg)}
.rail-project+.rail-project{margin-top:6px}
.rail-list:has(.rail-project){scroll-padding-top:34px}
.rail-project-heading{position:sticky;top:0;z-index:1;display:flex;height:34px;width:100%;margin-bottom:3px;padding:0 8px 0 10px;gap:6px;border-radius:6px;font:600 13px/16px var(--app-font);letter-spacing:.01rem;background:var(--tree-bg)}
.project-controls>.rail-project-heading{position:static;z-index:auto}
.rail-project-heading .clip{flex:1;text-align:start}
.rail-project-heading>svg:first-child{width:16px;height:16px;flex:none}
.rail-project-heading>svg:last-child{width:12px;height:12px;opacity:.6}
.rail-project-heading[aria-expanded=true]:not(:hover,:focus-visible)>svg:last-child{visibility:hidden}
.rail-project-heading[aria-expanded=false]>svg:last-child{transform:rotate(-90deg)}
.lineage-chats .rail-session{min-height:24px;font-size:11px;padding:0 4px;gap:4px}
.lineage-chats .rail-mark{font-size:10px}
@container (width < 120px){.lineage-chats .rail-row:is(:hover,:focus-within) .rail-mark{display:none}}
.rail-row{display:flex;align-items:center;position:relative}
.rail-row>.icon{position:absolute;right:2px;opacity:0;pointer-events:none;padding:3px;flex:none}
.rail-row .rail-more svg{stroke-width:4;stroke-linecap:round}
.rail-row:is(:hover,:focus-within)>.icon{opacity:1;pointer-events:auto}
.rail-row:is(:hover,:focus-within) .rail-session{padding-right:24px}
.rail-row .rail-add{right:24px}
.rail-row:has(.rail-add:not([hidden])):is(:hover,:focus-within) .rail-session{padding-right:46px}
.rail-row .rail-pin{width:12px;height:12px;color:var(--muted);flex:none}
.rail-notice{font-size:11px;color:var(--muted);padding:6px 9px;border-top:1px solid var(--line);overflow-wrap:anywhere}
.rail-head .rail-reopen{padding:1px}
@media(max-width:890px){.rail-head:has(.rail-reopen:not([hidden]))>svg{display:none}}
.rail-session .clip{min-width:0}
.rail-session{display:flex;min-width:0;justify-content:flex-start;width:100%;gap:7px;text-align:left;min-height:28px;font-size:13px}
.rail-session[aria-current=true]{background:color-mix(in srgb,var(--fg) 9%,var(--bg));font-weight:500}
.rail-session[aria-current=true] .rail-mark{color:inherit}
`;
