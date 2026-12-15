import { glyph } from "./glyph";
import { element as el } from "./markdown";
import {
  agentGlyph,
  agentStatusGlyph,
  agentStatusLabel,
  formatAgentTypeLabel,
} from "./native-picker.mjs";
import { statusLabel, type Session } from "./protocol";
import { pinned } from "./session-actions";
import { sessionTree, type SessionBranch } from "./session-tree";
import { button, icon, sameSessionLabels, title } from "./view";

const collapsed = new Set<string>();

export function label(s: Session) {
  const base =
    [s.project, s.workspace].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ") ||
    "기타 작업 공간";
  return s.disambiguator ? base + " · " + s.disambiguator : base;
}

function ago(ts: number) {
  if (!ts) return "";
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return "지금";
  if (mins < 60) return mins + "분";
  if (mins < 1440) return Math.floor(mins / 60) + "시간";
  return Math.floor(mins / 1440) + "일";
}

function sessionState(state: string) {
  return agentStatusLabel(state) ?? statusLabel(state);
}

function chatRow(s: Session, selected: (string | null)[], current: string | null) {
  const row = el("div", "result compact-agent-row worktree-agent-row-hover");
  const agent = formatAgentTypeLabel(s.agent);
  const name = title(s);
  const age = ago(s.updatedAt);
  const where = selected.indexOf(s.id);
  const location = s.id === current ? "현재" : where >= 0 ? where + 1 + "번 칸" : "";
  const caption = [pinned.has(s.id) && "고정", agent, sessionState(s.state), age, location]
    .filter(Boolean)
    .join(" · ");
  row.title = name + "\n" + label(s) + " · " + caption;
  row.setAttribute("aria-label", name + " · " + caption);
  row.setAttribute("aria-level", "3");
  if (s.id === current) {
    row.dataset.current = "true";
    row.setAttribute("aria-current", "true");
  }
  const line = el("span", "clip picker-content");
  line.append(el("span", "picker-name", name));
  if (agent && agent !== name) line.append(el("span", "picker-agent", " - " + agent));
  row.append(agentStatusGlyph(s.state), agentGlyph(s.agent), line);
  if (pinned.has(s.id)) row.append(el("span", "picker-open", "고정"));
  if (location) row.append(el("span", "picker-open", location));
  if (age) row.append(el("span", "picker-age", age));
  return row;
}

export function picker(
  sessions: Session[],
  selected: (string | null)[],
  pick: (s: Session) => void,
  origin: HTMLElement,
  partial: boolean,
  closed: () => void,
) {
  const pane = origin.closest<HTMLElement>("[data-slot]");
  const anchor = pane?.querySelector<HTMLElement>(".choose") ?? origin;
  const current = selected[Number(pane?.dataset.slot)];
  const box = el("section", "picker");
  box.setAttribute("aria-label", "세션 선택");
  const header = el("div", "picker-search");
  const input = el("input");
  input.placeholder = "프로젝트, 워크트리, 채팅 또는 에이전트 검색";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", "세션 검색");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-haspopup", "tree");
  const close = button("닫기", "icon", "close");
  const list = el("div", "picker-list");
  list.id = "grid-session-options";
  list.setAttribute("role", "tree");
  list.setAttribute("aria-label", "세션 목록");
  input.setAttribute("aria-controls", list.id);
  header.append(icon("search"), input, close);
  box.append(header, list);
  const notice = el("div", "picker-partial", "일부 작업 공간의 세션이 목록에서 빠졌어요.");
  notice.hidden = !partial;
  box.append(notice);
  let tree: ReturnType<typeof sessionTree>;
  const searchIndex = new Map<Session, string>();
  function indexSessions() {
    tree = sessionTree(sessions, current, pinned);
    searchIndex.clear();
    for (const project of tree) {
      for (const worktree of project.children) {
        for (const s of worktree.children) {
          const text = [
            project.name,
            worktree.name,
            title(s),
            s.agent,
            formatAgentTypeLabel(s.agent),
            sessionState(s.state),
            s.id,
          ];
          searchIndex.set(s, text.join(" ").normalize().toLowerCase());
        }
      }
    }
  }
  let search: { matches: Set<Session>; collapsed: Set<string> } | undefined;
  let cursor = -1;
  const choices: { row: HTMLElement; parent: number; key: string }[] = [];
  const events = new AbortController();
  const { signal } = events;
  const dismiss = (restore = true) => {
    if (signal.aborted) return;
    events.abort();
    closed();
    box.remove();
    origin.setAttribute("aria-expanded", "false");
    if (restore && origin.isConnected) origin.focus({ preventScroll: true });
  };
  function choose(s: Session) {
    if (signal.aborted) return;
    dismiss();
    pick(s);
  }
  function position() {
    if (!anchor.isConnected) return dismiss(false);
    const rect = anchor.getBoundingClientRect();
    const margin = 6;
    const below = window.innerHeight - rect.bottom - 4 - margin;
    const above = rect.top - 4 - margin;
    const flip = below < 340 && above > below;
    const height = Math.min(
      430,
      Math.max(150, flip ? above : below),
      window.innerHeight - 2 * margin,
    );
    const width = Math.min(398, window.innerWidth - 2 * margin);
    box.style.width = width + "px";
    box.style.maxHeight = height + "px";
    box.style.left =
      Math.max(margin, Math.min(Math.round(rect.left), window.innerWidth - margin - width)) + "px";
    const offset = Math.max(
      margin,
      Math.min(
        Math.round(flip ? window.innerHeight - rect.top + 4 : rect.bottom + 4),
        window.innerHeight - height - margin,
      ),
    );
    box.style.top = flip ? "auto" : offset + "px";
    box.style.bottom = flip ? offset + "px" : "auto";
  }
  function highlight(index: number, scroll = false) {
    if (!choices.length) return;
    choices[cursor]?.row.setAttribute("aria-selected", "false");
    cursor = (index + choices.length) % choices.length;
    const row = choices[cursor].row;
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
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
    row.id = list.id + "-" + index;
    row.setAttribute("role", "treeitem");
    row.setAttribute("aria-selected", "false");
    row.onpointermove = () => {
      if (cursor !== index) highlight(index);
    };
    row.onmousedown = (e) => e.preventDefault();
    return index;
  }
  function draw(keep?: string) {
    const folded = search?.collapsed ?? collapsed;
    const scroll = keep ? list.scrollTop : 0;
    cursor = -1;
    choices.length = 0;
    input.removeAttribute("aria-activedescendant");
    const fragment = document.createDocumentFragment();
    let target = -1;
    function branch(item: SessionBranch, root: ParentNode, parent = -1) {
      const project = item.kind === "project";
      const frame = el("div", project ? "picker-project" : "picker-worktree");
      const row = el("div", "picker-heading");
      const expanded = !folded.has(item.key);
      const index = add(row, parent, item.key);
      if (item.key === keep) target = index;
      row.setAttribute("aria-level", project ? "1" : "2");
      row.setAttribute("aria-expanded", String(expanded));
      row.setAttribute("aria-label", item.name);
      row.title = item.name;
      if (item.current) frame.dataset.current = "true";
      if (project)
        row.append(
          glyph(
            "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
            "picker-folder",
          ),
        );
      const arrow = el("span", "picker-chevron");
      arrow.append(icon("swap"));
      row.append(el("span", "clip", item.name));
      if (!expanded && item.current) {
        row.setAttribute("aria-current", "true");
        row.append(el("span", "picker-open", "현재"));
        if (!keep && !search) target = index;
      }
      row.append(arrow);
      row.onclick = () => {
        if (expanded) folded.add(item.key);
        else folded.delete(item.key);
        draw(item.key);
      };
      frame.append(row);
      root.append(frame);
      if (!expanded) return;
      const group = el("div", "picker-group");
      group.id = row.id + "-group";
      group.setAttribute("role", "group");
      row.setAttribute("aria-owns", group.id);
      frame.append(group);
      return { group, index };
    }

    const results = search?.matches;
    for (const project of tree) {
      const worktrees = results
        ? project.children.filter((w) => w.children.some((s) => results.has(s)))
        : project.children;
      if (!worktrees.length) continue;
      const section = branch(project, fragment);
      if (!section) continue;
      for (const worktree of worktrees) {
        const card = branch(worktree, section.group, section.index);
        if (!card) continue;
        for (const s of worktree.children) {
          if (results && !results.has(s)) continue;
          const row = chatRow(s, selected, current);
          const index = add(row, card.index, s.id);
          if (s.id === keep || (!keep && (target < 0 || (!results && s.id === current))))
            target = index;
          row.onclick = () => choose(s);
          card.group.append(row);
        }
      }
    }
    if (!choices.length) {
      const empty = el(
        "div",
        "picker-empty",
        sessions.length ? "검색 결과가 없습니다." : "Orca에서 채팅을 먼저 시작하세요.",
      );
      empty.setAttribute("role", "status");
      fragment.append(empty);
    }
    list.replaceChildren(fragment);
    list.scrollTop = scroll;
    highlight(Math.max(0, target), true);
  }
  close.onclick = () => dismiss();
  function filter(keep?: string) {
    const folded = keep ? search?.collapsed : undefined;
    const query = input.value.normalize().trim().toLowerCase();
    search = undefined;
    if (query) {
      const words = query.split(/\s+/);
      const matches = new Set<Session>();
      for (const [session, text] of searchIndex) {
        if (words.every((word) => text.includes(word))) matches.add(session);
      }
      search = { matches, collapsed: folded ?? new Set() };
    }
    draw(keep);
  }
  input.oninput = () => filter();
  function update(latest: Session[], incomplete: boolean) {
    if (signal.aborted) return;
    notice.hidden = !incomplete;
    if (
      latest.length === sessions.length &&
      latest.every((s, i) => {
        const before = sessions[i];
        return (
          before.state === s.state &&
          before.updatedAt === s.updatedAt &&
          sameSessionLabels(before, s)
        );
      })
    )
      return;
    const selectedKey = choices[cursor]?.key;
    sessions = latest;
    indexSessions();
    filter(selectedKey);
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
    if (e.target !== input || !choice || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const expanded = choice.row.getAttribute("aria-expanded");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      highlight(cursor + (e.key === "ArrowDown" ? 1 : -1), true);
    } else if (e.key === "Enter" || (e.key === " " && expanded !== null && !input.value)) {
      e.preventDefault();
      if (!e.repeat) choice.row.click();
    } else if (!input.value && e.key === "ArrowLeft") {
      e.preventDefault();
      if (expanded === "true") choice.row.click();
      else if (choice.parent >= 0) highlight(choice.parent, true);
    } else if (!input.value && e.key === "ArrowRight") {
      e.preventDefault();
      if (expanded === "false") choice.row.click();
      else if (expanded === "true") highlight(cursor + 1, true);
    }
  };
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!box.contains(e.target as Node) && !origin.contains(e.target as Node)) dismiss(false);
    },
    { capture: true, signal },
  );
  document.addEventListener(
    "focusin",
    (e) => {
      if (!box.contains(e.target as Node) && !origin.contains(e.target as Node)) dismiss(false);
    },
    { capture: true, signal },
  );
  window.addEventListener("resize", position, { signal });
  document.addEventListener(
    "scroll",
    (e) => {
      if (e.target !== list) position();
    },
    { capture: true, signal },
  );
  origin.setAttribute("aria-haspopup", "tree");
  origin.setAttribute("aria-expanded", "true");
  document.body.append(box);
  position();
  indexSessions();
  draw();
  input.focus({ preventScroll: true });
  return { dismiss, update };
}

export const pickerCss = `
.picker{--fg:var(--orca-foreground,light-dark(#0a0a0a,#f0f0f0));--muted:var(--orca-muted-foreground,light-dark(#696969,#acacac));--tree-bg:var(--orca-worktree-sidebar,light-dark(#f5f5f5,#2a2a2a));--tree-fg:var(--orca-worktree-sidebar-foreground,var(--fg));--tree-hover:var(--orca-worktree-sidebar-accent,light-dark(#eaeaea,#353535));--tree-focus:light-dark(color-mix(in srgb,var(--tree-fg) 12%,var(--orca-sidebar-accent,var(--tree-bg))),color-mix(in srgb,var(--orca-accent,#404040) 70%,transparent));position:fixed;z-index:90;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--orca-worktree-sidebar-border,var(--line));border-radius:10px;background:var(--tree-bg);color:var(--tree-fg);box-shadow:0 6px 24px #0002,0 1px 3px #0001;font:13px/1.5 var(--app-font);letter-spacing:.01rem}
.picker-search{display:flex;align-items:center;gap:7px;flex:none;padding:6px 8px 6px 12px;border-bottom:1px solid var(--line);color:var(--muted)}
.picker-search input{min-width:0;flex:1;height:26px;padding:0;background:transparent;color:var(--fg);border:0;outline:none;font:inherit}
.picker-list{overflow:auto;scroll-padding-top:28px;min-height:0;padding:1px 4px 0;overscroll-behavior:contain;scrollbar-width:thin;user-select:none}
.picker-project+.picker-project{margin-top:4px}
.picker-heading{display:flex;align-items:center;gap:6px;cursor:pointer;line-height:20px;border-radius:8px}
.picker-heading>.clip{flex:1}
.picker-project>.picker-heading{position:sticky;top:-1px;z-index:1;background:var(--tree-bg);height:28px;padding:0 4px 0 10px;font-weight:600;line-height:16px}
.picker-heading .picker-folder{width:14px;height:14px;margin:0 1px;stroke-width:2}
.picker-chevron{display:flex;align-items:center;justify-content:center;flex:none;width:20px;height:20px;border-radius:8px;color:color-mix(in srgb,var(--muted) 80%,transparent)}
.picker-chevron svg{width:12px;height:12px;stroke-width:2}
.picker-heading[aria-expanded=false] .picker-chevron svg{transform:rotate(-90deg)}
.picker-heading:hover .picker-chevron,.picker-heading[aria-selected=true] .picker-chevron{background:var(--tree-hover);color:var(--tree-fg)}
.picker-project>.picker-heading[aria-selected=true]{background:var(--tree-hover)}
.picker-worktree{overflow:hidden;margin-left:4px;padding:6px 8px 6px 10px;border:1px solid transparent;border-radius:10px}
.picker-worktree>.picker-heading{margin:-6px -5px -2px;padding:6px 5px 2px}
.picker-worktree:hover,.picker-worktree:has(>.picker-heading[aria-selected=true]){background:color-mix(in srgb,var(--tree-fg) 4.5%,transparent)}
.picker-worktree[data-current]{border-color:var(--orca-worktree-sidebar-active-border,transparent);background:var(--orca-worktree-sidebar-active,light-dark(color-mix(in srgb,var(--tree-fg) 7.5%,var(--tree-bg)),color-mix(in srgb,var(--tree-fg) 9%,var(--tree-bg))))}
.picker-worktree>.picker-group{display:flex;flex-direction:column;gap:2px;margin:2px 0 0 -8px}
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
.picker-partial{padding:6px 10px;border-top:1px solid var(--line);font-size:11px;color:var(--muted)}
@media(max-height:175px){.picker-list{scroll-padding-top:0}.picker-project>.picker-heading{position:static}.picker-search{padding-block:2px}.picker-partial{padding-block:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
.picker-empty{padding:26px 10px;text-align:center;color:var(--muted);font-size:12px}
`;
