import { glyph } from "./glyph";
import { suggestRepoMonogram } from "./native-picker.mjs";
import { element as el } from "./markdown";
import type { Session, WorkspaceInfo } from "./protocol";
import { workspaceGroup } from "./session-actions";
import type { Project, Worktree } from "./session-tree";
import { icon, sameSessionLabels } from "./view";

export const pickerWidth = 398;
const indent = 25;

// Read Orca's initial folds without changing the native sidebar when Grid is used.
export function branchFolds() {
  const chosen = new Map<string, boolean>();
  return {
    read(catalogue: readonly WorkspaceInfo[]) {
      const folded = new Set<string>();
      for (const w of catalogue) {
        if (w.collapsed) folded.add("branches:" + workspaceGroup(w));
      }
      for (const [key, closed] of chosen) {
        if (closed) folded.add(key);
        else folded.delete(key);
      }
      return folded;
    },
    toggle(key: string, folded: Set<string>, temporary: boolean) {
      if (folded.has(key)) folded.delete(key);
      else folded.add(key);
      if (!temporary) chosen.set(key, folded.has(key));
    },
  };
}

export function ago(ts: number) {
  if (!ts) return "";
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return "지금";
  if (mins < 60) return mins + "분";
  if (mins < 1440) return Math.floor(mins / 60) + "시간";
  return Math.floor(mins / 1440) + "일";
}

export function sameTreeRows(before: Project[], after: Project[], searchByState = false) {
  if (before.length !== after.length) return false;
  const old: Worktree[] = [];
  const next: Worktree[] = [];
  for (let i = 0; i < before.length; i++) {
    const a = before[i],
      b = after[i];
    if (
      a.key !== b.key ||
      a.ungrouped !== b.ungrouped ||
      a.name !== b.name ||
      a.current !== b.current ||
      a.children.length !== b.children.length
    )
      return false;
    old.push(...a.children);
    next.push(...b.children);
  }
  for (let i = 0; i < old.length; i++) {
    const a = old[i],
      b = next[i];
    if (
      a.key !== b.key ||
      a.name !== b.name ||
      a.current !== b.current ||
      a.branches.length !== b.branches.length ||
      a.children.length !== b.children.length ||
      !a.children.every(
        (s, k) =>
          sameSessionLabels(s, b.children[k]) &&
          (!searchByState || s.state === b.children[k].state),
      )
    )
      return false;
    const x = a.info,
      y = b.info;
    if (
      x !== y &&
      (x?.workspaceId !== y?.workspaceId ||
        x?.project !== y?.project ||
        x?.projectId !== y?.projectId ||
        x?.main !== y?.main ||
        x?.unread !== y?.unread ||
        x?.sleeping !== y?.sleeping ||
        x?.collapsed !== y?.collapsed ||
        !!x?.lastActivityAt !== !!y?.lastActivityAt)
    )
      return false;
    old.push(...a.branches);
    next.push(...b.branches);
  }
  return true;
}

export type AgeLabels = Map<string, HTMLElement[]>;
export function updateAges(ages: AgeLabels, worktrees: readonly WorkspaceInfo[]) {
  for (const info of worktrees) {
    const nodes = ages.get(info.workspaceId);
    if (!nodes || !info.lastActivityAt) continue;
    const time = ago(info.lastActivityAt);
    for (const node of nodes) if (node.textContent !== time) node.textContent = time;
  }
}

export function terms(value: string) {
  return value.normalize().toLowerCase().match(/\S+/g) ?? [];
}

type Line = {
  item: Worktree;
  name: string;
  parent?: Line;
  rail?: Line;
  depth: number;
  remaining: string[];
  chats: Session[];
  count: number;
  last: boolean;
  branchKey: string;
};

export function projectLines(
  project: Project,
  query: string[],
  text: (s: Session) => string,
  folded: Set<string>,
) {
  const lines: Line[] = [];
  const pending: { item: Worktree; parent?: Line }[] = [];
  function unmatched(words: string[], label: string) {
    if (!words.length) return words;
    const value = label.normalize().toLowerCase();
    return words.filter((term) => !value.includes(term));
  }
  const words = unmatched(query, project.name);
  for (let i = project.children.length - 1; i >= 0; i--)
    pending.push({ item: project.children[i] });
  while (pending.length) {
    const { item, parent } = pending.pop()!;
    const source = item.info?.project;
    const foreign = parent && source && item.info?.projectId !== parent.item.info?.projectId;
    const name = foreign ? item.name + " · " + source : item.name;
    const remaining = unmatched(parent?.remaining ?? words, name);
    const chats = remaining.length
      ? item.children.filter((s) => remaining.every((term) => text(s).includes(term)))
      : item.children;
    const line: Line = {
      item,
      name,
      parent,
      depth: parent ? parent.depth + 1 : 0,
      remaining,
      chats,
      count: 0,
      last: true,
      branchKey: "branches:" + item.key,
    };
    lines.push(line);
    if (!remaining.length && folded.has(line.branchKey)) {
      line.count = item.branches.length;
      continue;
    }
    for (let i = item.branches.length - 1; i >= 0; i--)
      pending.push({ item: item.branches[i], parent: line });
  }

  // Count only matching subtrees. Walking backwards also finds the last visible sibling.
  const matched = (line: Line) => !line.remaining.length || line.chats.length || line.count;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i],
      parent = line.parent;
    if (!parent || !matched(line)) continue;
    line.last = parent.count++ === 0;
  }
  let hiddenBelow = Infinity;
  return lines.filter((line) => {
    if (!matched(line) || line.depth > hiddenBelow) return false;
    hiddenBelow = folded.has(line.branchKey) ? line.depth : Infinity;
    const parent = line.parent;
    // A deep tree only needs the ancestor strokes that fit on screen.
    line.rail =
      parent && !parent.last && parent.depth * indent < pickerWidth ? parent : parent?.rail;
    return true;
  });
}

export function projectMark({ key, name }: Project) {
  if (key === "working:") {
    const active = icon("activity");
    active.classList.add("lineage-working");
    return active;
  }
  if (key === "pinned:") return glyph("M12 17v5M5 17h14l-3-5V5l1-2H7l1 2v7Z");
  const mark = el("span", "lineage-mark");
  mark.ariaHidden = "true";
  mark.dataset.mark = suggestRepoMonogram(name);
  if (mark.dataset.mark.length > 1 && /[^A-Z0-9]|[WM]/.test(mark.dataset.mark))
    mark.style.fontSize = "8px";
  return mark;
}

function guides(row: HTMLElement, line: Line) {
  if (!line.parent) return;
  row.style.setProperty("--indent", line.depth * indent + "px");
  row.classList.add("lineage-child");
  function stroke(kind: string, css: string) {
    const part = el("span", "lineage-stroke " + css);
    part.dataset.worktreeLineageGuide = kind;
    part.ariaHidden = "true";
    row.append(part);
    return part;
  }
  if (line.last) stroke("branch", "lineage-elbow");
  else {
    stroke("rail", "lineage-vertical");
    stroke("rail", "lineage-tick");
  }
  for (let p = line.rail; p; p = p.rail)
    stroke("rail", "lineage-ancestor").style.setProperty("--ancestor", p.depth * indent + "px");
}

export function workspaceCard(
  line: Line,
  folded: Set<string>,
  toggle: (key: string) => void,
  surface: "picker" | "rail",
  ages: AgeLabels,
) {
  const { item, name, branchKey, count, chats } = line;
  const { info } = item;
  const picker = surface === "picker";
  const row = el("section", "lineage-row");
  const panel = el("div", "lineage-card");
  const childrenOpen = !folded.has(branchKey);
  const expanded = chats.length ? !folded.has(item.key) : childrenOpen;
  const interactive = !!(count || chats.length);
  const heading = el(!picker && interactive ? "button" : "div", "lineage-title");
  if (heading instanceof HTMLButtonElement) heading.type = "button";
  heading.ariaLabel = heading.title = name;
  if (info?.unread) heading.dataset.unread = "";
  heading.append(el("span", "lineage-name clip", name));
  const description = [
    info?.unread && "읽지 않음",
    info?.main && "기본 워크스페이스",
    info?.sleeping && "절전 중",
  ].filter(Boolean);
  if (description.length) heading.ariaDescription = description.join(" · ");
  if (info?.main)
    heading.append(
      glyph(
        "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8 M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
        "lineage-home",
      ),
    );
  const details = el("span", "lineage-details");
  if (info?.sleeping) {
    heading.classList.add("lineage-sleeping");
    details.append(
      glyph(
        "M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401",
      ),
    );
  }
  if (info?.lastActivityAt) {
    const age = el("span", "lineage-age", ago(info.lastActivityAt));
    const nodes = ages.get(info.workspaceId);
    if (nodes) nodes.push(age);
    else ages.set(info.workspaceId, [age]);
    details.append(age);
  }
  if (interactive) {
    const key = chats.length ? item.key : branchKey;
    heading.ariaExpanded = String(expanded);
    heading.onclick = () => toggle(key);
    if (chats.length) {
      const arrow = el("span", "lineage-arrow");
      arrow.append(icon("swap"));
      details.append(arrow);
    }
  }
  heading.append(details);
  panel.append(heading);
  let badge: HTMLButtonElement | undefined;
  if (count) {
    badge = el("button", "lineage-toggle");
    badge.type = "button";
    badge.ariaExpanded = String(childrenOpen);
    badge.ariaLabel = badge.title =
      "하위 워크스페이스 " + count + "개 " + (childrenOpen ? "숨기기" : "표시");
    badge.append(
      glyph(
        "M5 3h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2 M7 11v4a2 2 0 0 0 2 2h4 M15 13h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2",
      ),
      el("span", "", String(count)),
      icon("swap"),
    );
    badge.onclick = () => toggle(branchKey);
    panel.append(badge);
  }
  const group = el("div", "lineage-chats");
  if (chats.length && expanded) panel.append(group);
  if (!count && !chats.length) row.classList.add("lineage-empty");
  guides(row, line);
  row.append(panel);
  return { row, panel, heading, badge, group, expanded };
}

export const lineageCss = `
.picker-list,.rail-list{container-type:inline-size}
.lineage-other{border-top:1px solid var(--line);margin:6px 6px 0;padding:7px 4px 3px;color:var(--muted);font-size:11px;font-weight:550}
.lineage-working{color:var(--success)}
.lineage-mark{flex:none;display:grid;place-items:center;width:16px;height:16px;background:light-dark(#f6dccb,#593824);color:light-dark(#6b3008,#f7d4b7);font:650 10px/1 var(--app-font);border-radius:4px;overflow:hidden}
.lineage-mark::before{content:attr(data-mark)}
.lineage-row{--offset:0px;position:relative;letter-spacing:.01rem;color:var(--tree-fg)}
.lineage-row+.lineage-row:not(.lineage-child){margin-top:6px}
.lineage-child{--offset:min(var(--indent),max(16px,100cqi - 117px));--junction:20px;padding-top:4px}
.lineage-empty{--junction:23px}
.lineage-stroke{--rail:color-mix(in srgb,var(--tree-fg) 22%,transparent);position:absolute;pointer-events:none;left:calc(var(--offset) - 8px);top:0;box-sizing:border-box}
.lineage-ancestor,.lineage-vertical{bottom:0;width:1px;background:var(--rail)}
.lineage-ancestor{left:calc(min(var(--ancestor),var(--offset)) - 8px);width:clamp(0px,calc(var(--offset) - var(--ancestor) - 3px),1px)}
.lineage-tick{top:var(--junction);margin-left:1px;width:12px;height:1px;background:var(--rail)}
.lineage-elbow{height:calc(var(--junction) + 1px);width:13px;border-bottom-left-radius:6px;border-left:1px solid var(--rail);border-bottom:1px solid var(--rail)}
.lineage-card{position:relative;container-type:inline-size;margin-left:calc(var(--offset) + 4px);padding:6px 8px 6px 10px;border:1px solid transparent;border-radius:10px}
.lineage-empty .lineage-card{padding-block:8px}
.lineage-card:hover,.lineage-card:has(>.lineage-title[aria-selected=true]){background:color-mix(in srgb,var(--tree-fg) 4.5%,transparent)}
.lineage-card[data-current]{border-color:var(--orca-worktree-sidebar-active-border,transparent);background:var(--orca-worktree-sidebar-active,light-dark(color-mix(in srgb,var(--tree-fg) 7.5%,var(--tree-bg)),color-mix(in srgb,var(--tree-fg) 9%,var(--tree-bg))))}
.lineage-card .lineage-title{width:100%;display:flex;align-items:center;justify-content:flex-start;text-align:start;gap:8px;padding:0;font:400 13px/20px var(--app-font);letter-spacing:inherit;color:var(--tree-fg)}
.lineage-card .lineage-sleeping{color:color-mix(in oklab,var(--tree-fg) 52%,var(--tree-bg));--muted:color-mix(in oklab,var(--tree-fg) 34%,var(--tree-bg))}
.lineage-card .lineage-title[data-unread]{font-weight:600}
.lineage-card .lineage-title:enabled:hover{background:transparent}
.lineage-title[aria-expanded]{cursor:pointer}
.lineage-title svg{width:12px;height:12px;stroke-width:2}
.lineage-title .lineage-home,.lineage-details{color:var(--muted)}
.lineage-details,.lineage-arrow{display:flex;align-items:center;flex:none}
.lineage-details{margin-left:auto;gap:5px}
.lineage-details:not(:has(.lineage-arrow)){margin-right:6px}
.lineage-age{font-size:10px;color:color-mix(in oklab,var(--muted) 70%,transparent);text-align:right;font-variant-numeric:tabular-nums;min-width:25px;line-height:1}
.lineage-title[aria-expanded=false] .lineage-arrow,.lineage-toggle[aria-expanded=false] svg:last-child{transform:rotate(-90deg)}
.lineage-card .lineage-toggle{display:flex;width:fit-content;align-items:center;margin-top:6px;height:16px;border-radius:4px;padding:0 6px;gap:4px;font:500 10px/10px var(--app-font);font-variant-numeric:tabular-nums;letter-spacing:inherit;color:var(--tree-fg);background:light-dark(color-mix(in srgb,currentColor 8%,transparent),color-mix(in srgb,currentColor 10%,transparent));border:1px solid light-dark(color-mix(in srgb,currentColor 8%,transparent),color-mix(in srgb,currentColor 10%,transparent))}
.lineage-card .lineage-toggle:is(:hover,[data-selected]){background:light-dark(color-mix(in srgb,currentColor 14%,transparent),color-mix(in srgb,currentColor 16%,transparent));color:var(--tree-fg)}
.lineage-card :is(.lineage-toggle[data-selected],.lineage-title[aria-selected=true]):not(:hover){outline:1px solid var(--accent);outline-offset:1px;border-radius:4px}
.lineage-toggle svg{width:10px;height:10px;stroke-width:2}
.lineage-chats{display:flex;flex-direction:column;gap:2px;margin:2px 0 0 -8px}
@container (width < 180px){.lineage-details:has(.lineage-arrow) .lineage-age{display:none}}
@container (width < 145px){.lineage-details>:is(svg,.lineage-age){display:none}.lineage-card .lineage-title{gap:4px}}
`;
