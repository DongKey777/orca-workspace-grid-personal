import { glyph } from "./glyph";
import { element as el } from "./markdown";
import type { GroupBy, ProjectOrder, SessionOrder, SidebarView, SortBy } from "./protocol";
import { followOrca } from "./session-preference";
import { button, icon } from "./view";

const sorts: Record<SortBy, string> = {
  name: "이름",
  smart: "에이전트 활동",
  recent: "최근",
  repo: "프로젝트",
  manual: "수동",
};

function choices<T extends string>(
  label: string,
  names: Record<T, string>,
  select: (value: T) => void,
  segmented = false,
) {
  const node = el("div", "order-group");
  node.role = "group";
  node.ariaLabel = label;
  const title = el("div", "order-heading", label);
  const source = el("span", "", "Orca 설정");
  title.append(source);
  const list = el("div", segmented ? "order-segments" : "order-list");
  const items = (Object.keys(names) as T[]).map((value) => {
    const item = button(names[value], "");
    item.role = "menuitemradio";
    item.tabIndex = -1;
    if (!segmented) item.prepend(glyph("M4 12l5 5L20 6"));
    if (value === "smart") item.title = "주의가 필요한 에이전트, 가장 최근 활동 순입니다.";
    if (value === "recent" && segmented) item.title = "가장 최근의 워크스페이스 활동";
    if (value === "manual")
      item.title = segmented
        ? "프로젝트를 끌거나 ⌥⇧↑↓로 옮기세요. 순서는 Grid에만 저장돼요."
        : "같은 그룹 안에서 워크스페이스나 채팅을 끌거나 ⌥⇧↑↓로 옮기세요.";
    item.onclick = () => select(value);
    list.append(item);
    return { item, value };
  });
  node.append(title, list);
  return {
    node,
    update(selected: T, inherited: boolean) {
      if (source.hidden !== !inherited) source.hidden = !inherited;
      for (const { item, value } of items) {
        const checked = String(value === selected);
        if (item.ariaChecked !== checked) item.ariaChecked = checked;
      }
    },
  };
}

export function sessionOrderMenu(
  order: SessionOrder,
  view: SidebarView,
  change: (order: SessionOrder) => void,
  variant: "picker" | "rail",
) {
  const node = el("div", "session-order");
  const trigger = button("", "session-order-button");
  const current = el("span");
  trigger.append(glyph("M4 6h9M4 12h6M4 18h3M17 4v16m-4-4 4 4 4-4"), current);
  trigger.ariaHasPopup = "menu";
  trigger.ariaExpanded = "false";
  const menu = el("div", "session-order-menu");
  menu.popover = "auto";
  menu.role = "menu";
  menu.ariaLabel = "세션 정렬";
  trigger.popoverTargetElement = menu;
  node.append(trigger, menu);

  function apply(patch: Partial<SessionOrder>) {
    update({ ...order, ...patch }, view);
    change(order);
  }
  const working = button("작업 중 먼저", "order-working");
  working.title = "작업 중인 채팅을 목록 맨 위에 모아 봐요.";
  working.prepend(icon("activity"));
  working.append(el("span", "order-switch"));
  working.role = "menuitemcheckbox";
  working.tabIndex = -1;
  working.onclick = () => apply({ workingFirst: !order.workingFirst });
  const sort = choices("정렬 기준", sorts, (sortBy) => apply({ sortBy }));
  const group = choices<GroupBy>(
    "그룹화 기준",
    { none: "없음", "workspace-status": "상태", "pr-status": "PR", repo: "프로젝트" },
    (groupBy) => apply({ groupBy }),
    true,
  );
  const projects = choices<ProjectOrder>(
    "프로젝트 순서",
    { manual: "수동", recent: "최근" },
    (projectOrderBy) => apply({ projectOrderBy }),
    true,
  );
  const reset = button("Orca 설정 따르기", "order-reset");
  reset.prepend(icon("sync"));
  reset.append(glyph("M4 12l5 5L20 6"));
  reset.role = "menuitem";
  reset.tabIndex = -1;
  reset.title = "Grid에서 바꾼 순서를 지우고 Orca의 정렬 설정을 따라요.";
  reset.onclick = () => {
    update(followOrca, view);
    change(followOrca);
  };
  menu.append(working, sort.node, group.node, projects.node, reset);

  function update(next: SessionOrder, sidebar: SidebarView) {
    order = next;
    view = sidebar;
    const by = order.sortBy === "orca" ? (view.sortBy ?? "recent") : order.sortBy;
    const groups = order.groupBy === "orca" ? (view.groupBy ?? "repo") : order.groupBy;
    const projectOrder =
      order.projectOrderBy === "orca" ? (view.projectOrderBy ?? "manual") : order.projectOrderBy;
    sort.update(by, order.sortBy === "orca");
    group.update(groups, order.groupBy === "orca");
    projects.update(projectOrder, order.projectOrderBy === "orca");
    if (groups !== "repo" && projects.node.contains(document.activeElement))
      group.node.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    projects.node.hidden = groups !== "repo";
    working.ariaChecked = String(order.workingFirst);
    reset.ariaCurrent = String(
      order.sortBy === "orca" &&
        order.groupBy === "orca" &&
        order.projectOrderBy === "orca" &&
        !order.workingFirst,
    );
    const caption = variant === "rail" && by === "smart" ? "활동" : sorts[by];
    if (current.textContent !== caption) current.textContent = caption;
    trigger.classList.toggle("working-first", order.workingFirst);
    trigger.title = [
      "정렬 기준",
      sorts[by],
      order.sortBy === "orca" && "Orca 설정",
      order.workingFirst && "작업 중 먼저",
    ]
      .filter(Boolean)
      .join(" · ");
    trigger.ariaLabel = trigger.title;
  }
  update(order, view);

  // The popover stays in the picker's DOM for its outside-click and focus guards.
  // Its invoker also anchors it in the top layer, even while the picker moves.
  const isOpen = () => menu.matches(":popover-open");
  function close() {
    if (isOpen()) menu.hidePopover();
  }
  function revealFocus() {
    const item = document.activeElement;
    if (!item || !menu.contains(item)) return;
    const top = menu.getBoundingClientRect().top + menu.clientTop;
    const bottom = top + menu.clientHeight;
    const rect = item.getBoundingClientRect();
    if (rect.top < top) menu.scrollTop -= Math.ceil(top - rect.top);
    else if (rect.bottom > bottom) menu.scrollTop += Math.ceil(rect.bottom - bottom);
  }
  const size = new ResizeObserver(revealFocus);
  function focusItem(item: HTMLElement) {
    item.focus({ preventScroll: true });
    revealFocus();
  }
  function open(first: HTMLElement) {
    menu.showPopover({ source: trigger });
    focusItem(first);
  }
  menu.onbeforetoggle = (event) => {
    const opened = event.newState === "open";
    trigger.ariaExpanded = String(opened);
    if (opened) size.observe(menu);
    else size.disconnect();
  };
  trigger.onclick = (event) => {
    event.preventDefault();
    if (isOpen()) close();
    else open(working);
  };
  node.onpointerdown = node.onclick = (event) => event.stopPropagation();
  menu.onmousedown = (event) => {
    if (!(event.target as Element).closest("button")) event.preventDefault();
  };
  node.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && !node.contains(event.relatedTarget)) close();
  });
  node.onkeydown = (event) => {
    const key = event.key;
    if (key === "Escape" && !isOpen() && !event.repeat) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (key === "Escape" || (key === "Tab" && isOpen())) {
      if (key === "Escape") event.preventDefault();
      close();
      trigger.focus({ preventScroll: true });
      return;
    }
    // Buttons handle unmodified Enter and Space, including activation on Space release.
    const modified = event.metaKey || event.altKey || event.ctrlKey || event.shiftKey;
    if (key === "Enter" || key === " ") {
      if (modified || event.repeat) event.preventDefault();
      return;
    }
    if (modified) return;
    const forward = key === "ArrowDown" || key === "ArrowRight";
    const back = key === "ArrowUp" || key === "ArrowLeft";
    if (!forward && !back && key !== "Home" && key !== "End") return;
    event.preventDefault();
    if (!isOpen()) return open(back || key === "End" ? reset : working);
    if (key === "Home") return focusItem(working);
    if (key === "End") return focusItem(reset);
    const items = Array.from(menu.querySelectorAll("button")).filter((b) => !b.closest("[hidden]"));
    const index = items.indexOf(event.target as HTMLButtonElement);
    focusItem(items[(index + (forward ? 1 : -1) + items.length) % items.length]);
  };
  function dispose() {
    close();
    node.remove();
  }
  return { node, update, close, dispose };
}

export const sessionOrderCss = `
.session-order{display:flex;flex:none}
.session-order-button{height:25px;padding:3px 5px;gap:4px;font:500 12px/1 var(--app-font);color:var(--muted)}
.session-order-button[aria-expanded=true]{background:var(--hover);color:var(--fg)}
.session-order-button.working-first svg,.order-working[aria-checked=true] svg{color:var(--success)}
@media(max-width:260px){.picker-search .session-order-button span{display:none}}
.session-order-menu{--width:min(232px,100vw - 12px);position:fixed;inset:auto;position-area:bottom span-all;position-try-order:most-height;position-try-fallbacks:flip-block;left:clamp(6px,anchor(right) - var(--width),100vw - var(--width) - 6px);width:var(--width);max-height:calc(100% - 10px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;margin:4px 0;padding:5px;border:1px solid var(--line);border-radius:10px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 6px 24px #0002,0 1px 3px #0001;font:13px/1.4 var(--app-font)}
.session-order-menu button{width:100%;height:28px;justify-content:flex-start;gap:8px}
.order-switch{margin-left:auto;padding:2px;width:26px;flex:none;border-radius:8px;background:color-mix(in srgb,var(--fg) 48%,transparent)}
.order-switch::after{content:"";display:block;width:12px;height:12px;border-radius:50%;background:var(--bg);box-shadow:0 1px 2px #0002}
.order-working[aria-checked=true] .order-switch{background:var(--success)}
.order-working[aria-checked=true] .order-switch::after{margin-left:auto}
.order-group,.order-reset{margin-top:5px;border-top:1px solid var(--line)}
.order-heading{display:flex;justify-content:space-between;padding:7px 7px 4px;color:var(--muted);font-size:11px;font-weight:500}
.order-list [aria-checked=false] svg,.order-reset[aria-current=false] svg:last-child{visibility:hidden}
.order-list [aria-checked=true]{font-weight:600}
.order-segments{display:flex;gap:2px;padding:2px;background:color-mix(in srgb,var(--fg) 7%,transparent);border-radius:7px}
.order-segments button{height:24px;flex:1 0 auto;width:auto;justify-content:center;padding:0 5px;border-radius:5px;color:var(--muted);font-size:12px}
.order-segments button[aria-checked=true]{background:var(--bg);color:var(--fg);font-weight:600;box-shadow:0 1px 3px #0002}
.order-reset{color:var(--muted);font-size:12px;border-top-left-radius:0;border-top-right-radius:0}
.order-reset svg:last-child{margin-left:auto}
@media(max-width:220px){.session-order-menu button{gap:4px;padding-inline:3px}.order-segments button{font-size:11px}}
`;
