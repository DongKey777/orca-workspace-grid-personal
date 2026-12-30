import { element as el } from "./markdown";
import { button, icon, keepFocus } from "./view";
import { keys, openShortcuts } from "./shortcut-hints";
import { readMenuSetting } from "./requests";
import { ariaKeys, gridKeysHeld, matchShortcut, shortcuts, type Action } from "./shortcuts";
import { connectionDialog } from "./connection";
import { readSnapshot, snapshot, type Board } from "./sync";
import { boardTree } from "./board";
import { columns, flat, MAX_PANES, type Tile } from "./tiling";
import { updateTypography } from "./file-editor";
import type { updateNotice } from "./update";
import type { VisibleWorkspaces } from "./visible-workspaces";

type Preset = { name: string; layout: string; active: number };
type MenuOptions = {
  board: Board;
  active: number;
  writable: boolean;
  recent: boolean;
  quiet: VisibleWorkspaces;
  updates: ReturnType<typeof updateNotice>;
  paneCommands: { action: Action; label: string; enabled: boolean; run: () => void }[];
  resize: (count: number) => void;
  fill: () => void;
  append: () => void;
  reset: () => void;
  apply: (board: Board, index: number) => void;
};
const presetsKey = "grid.presets.v1";
const fontKey = "grid.font.v1";
let font = 13;

function setTypography() {
  const css = document.documentElement.style;
  css.setProperty("--chat-size", font + "px");
  css.setProperty("--chat-ui-size", (font === 13 ? 14 : Math.min(20, font)) + "px");
  css.setProperty("--chat-line", Math.round((font * 20) / 13) + "px");
}
export async function appearance() {
  const update = (s: Parameters<typeof updateTypography>[0]) => {
    updateTypography(s);
    if (s.cssFontFamily) document.documentElement.style.setProperty("--code-font", s.cssFontFamily);
    const family = getComputedStyle(document.documentElement)
      .getPropertyValue("--orca-font-sans")
      .trim();
    if (family && !/^["']?Geist["']?(,|$)/i.test(family))
      document.documentElement.style.setProperty("--chat-font", family);
    setTypography();
  };
  if (orca.host?.has?.("editor.readTypography")) {
    orca.on("editor.typography.changed", update);
    void orca.host
      .call("editor.readTypography")
      .then(update)
      .catch(() => {});
  }
  try {
    const size = await orca.storage.get(fontKey);
    if (typeof size === "number" && size >= 12 && size <= 28) font = size;
  } catch {}
  setTypography();
}
function glyph(tree: Tile) {
  const svg = icon("grid");
  const paths = ["M3 4h18v16H3z"];
  function outline(t: Tile, x: number, y: number, w: number, h: number) {
    if (typeof t === "number") return;
    const row = t.axis === "x";
    const sum = t.parts.reduce((total, [weight]) => total + weight, 0);
    let offset = 0;
    for (const [weight, child] of t.parts) {
      if (offset)
        paths.push(
          row
            ? "M" + (x + w * offset) + " " + y + "v" + h
            : "M" + x + " " + (y + h * offset) + "h" + w,
        );
      const size = weight / sum;
      if (row) outline(child, x + w * offset, y, w * size, h);
      else outline(child, x, y + h * offset, w, h * size);
      offset += size;
    }
  }
  outline(tree, 3, 4, 18, 16);
  svg.querySelector("path")!.setAttribute("d", paths.join(" "));
  return svg;
}

export function openLayout(anchor: HTMLButtonElement, options: MenuOptions) {
  const pop = el("section", "layout-menu");
  pop.setAttribute("aria-label", "레이아웃 설정");
  pop.setAttribute("role", "dialog");
  const events = new AbortController(),
    { signal } = events;
  const restoreFocus = keepFocus(anchor);
  const close = (restore = true) => {
    if (signal.aborted) return;
    events.abort();
    pop.remove();
    anchor.setAttribute("aria-expanded", "false");
    if (restore && anchor.isConnected) restoreFocus();
  };
  function place() {
    if (!anchor.isConnected) return close(false);
    const r = anchor.getBoundingClientRect();
    const x = Math.max(5, Math.min(innerWidth - pop.offsetWidth - 5, r.right - pop.offsetWidth));
    const top = r.bottom + 4;
    // Below the button when there is some room, so that a double click does not press an entry.
    const room = innerHeight - top - 5;
    pop.style.maxHeight = room >= 240 ? room + "px" : "";
    pop.style.left = x + "px";
    pop.style.top = Math.max(5, Math.min(innerHeight - pop.offsetHeight - 5, top)) + "px";
  }
  const commands = new Map<Action, HTMLButtonElement>();
  function command(action: Action, enabled: boolean, run: () => void, label = shortcuts[action].label) {
    const item = button(label, "menu-action");
    item.replaceChildren(el("span", "command-label", label), keys(action));
    if (enabled) item.setAttribute("aria-keyshortcuts", ariaKeys(action));
    item.disabled = !enabled;
    item.onclick = () => {
      close();
      run();
    };
    commands.set(action, item);
    return item;
  }
  const pane = el("div", "pane-commands");
  const target = `선택한 ${options.active + 1}번 칸`;
  pane.setAttribute("role", "group");
  pane.setAttribute("aria-label", target);
  pane.append(el("div", "section-title", target));
  for (const { action, label, enabled, run } of options.paneCommands)
    pane.append(command(action, enabled, run, label));
  const allKeys = command("all-shortcuts", true, openShortcuts, "단축키 전체 보기");
  const list = el("div", "layout-list");
  const current = boardTree(options.board);
  for (let n = 1; n <= MAX_PANES; n++) {
    const b = button(n + "분할", "count");
    b.dataset.count = String(n);
    const selected = n === options.board.slots.length;
    b.setAttribute("aria-pressed", String(selected));
    b.replaceChildren(glyph(selected ? current : columns(n)), el("span", "", String(n)));
    b.disabled = !options.writable;
    b.onclick = () => {
      close();
      if (!selected) options.resize(n);
    };
    list.append(b);
  }
  const fill = button("최근 채팅 열기", "menu-action");
  fill.dataset.recent = "";
  fill.prepend(icon("plus"));
  fill.disabled = !options.recent;
  fill.onclick = () => {
    close();
    options.fill();
  };
  const count = options.board.slots.length;
  const append = command("add-pane", options.writable && count < MAX_PANES, options.append);
  append.prepend(icon("split"));
  const rowLayout = command("one-row", options.writable, () => options.resize(count));
  rowLayout.classList.add("row-layout");
  rowLayout.hidden = flat(current);
  rowLayout.prepend(glyph(columns(3)));
  const reset = command("balance", options.writable && count > 1, options.reset);
  reset.prepend(icon("reset"));
  const text = el("div", "text-settings");
  const value = button(font + "px", "font-reset");
  value.title = "기본 크기 복원";
  function size(n: number) {
    font = Math.min(28, Math.max(12, n));
    setTypography();
    value.textContent = font + "px";
    void orca.storage.set(fontKey, font).catch(() => issue("글자 크기를 저장하지 못했어요."));
  }
  value.onclick = () => size(13);
  const minus = button("글자 작게", "font-control");
  minus.textContent = "−";
  minus.onclick = () => size(font - 1);
  const plus = button("글자 크게", "font-control");
  plus.textContent = "+";
  plus.onclick = () => size(font + 1);
  text.append(el("span", "", "글자 크기"), minus, value, plus);
  const presets = el("div", "presets");
  const row = el("form", "preset-edit");
  const input = el("input", "preset-input");
  input.placeholder = "현재 배치 이름";
  input.maxLength = 32;
  input.setAttribute("aria-label", input.placeholder);
  const save = button("저장", "save-preset");
  save.type = "submit";
  save.disabled = true;
  row.append(input, save);
  const message = el("div", "menu-error");
  message.setAttribute("role", "status");
  const issue = (reason: string) => {
    message.textContent = reason;
    place();
  };
  let all: Preset[] | null = null;
  let saving = false;
  async function store(items: Preset[]) {
    if (!all || saving) return;
    saving = true;
    save.disabled = true;
    try {
      await orca.storage.set(presetsKey, JSON.stringify(items));
      all = items;
      input.value = "";
      issue("");
      draw();
    } catch {
      issue("배치 목록을 저장할 수 없어요.");
    } finally {
      saving = false;
      save.disabled = !all || !input.value.trim();
    }
  }
  function draw() {
    presets.replaceChildren();
    for (const [i, item] of (all ?? []).entries()) {
      const saved = readSnapshot(item.layout, true);
      if (!saved) continue;
      const apply = button(item.name, "apply-preset");
      apply.replaceChildren(glyph(boardTree(saved)), el("span", "clip", item.name));
      apply.disabled = !options.writable;
      apply.onclick = () => {
        close();
        options.apply(saved, item.active);
      };
      const del = button(item.name + " 삭제", "remove-preset icon", "close");
      del.onclick = () => {
        if (!all) return;
        if (del.textContent === "삭제") {
          void store(all.filter((_, j) => j !== i));
          return;
        }
        del.textContent = "삭제";
        del.classList.add("error");
        del.onblur = () => {
          del.replaceChildren(icon("close"));
          del.classList.remove("error");
        };
      };
      const line = el("div", "preset-row");
      line.append(apply, del);
      presets.append(line);
    }
    place();
  }
  input.oninput = () => {
    save.disabled = !input.value.trim() || !all || saving;
    issue("");
  };
  row.onsubmit = (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name || !all || saving) return;
    if (all.length >= 12) return issue("저장한 배치가 12개예요. 하나를 지우고 저장하세요.");
    if (all.some((p) => p.name === name)) return issue("이미 사용 중인 이름이에요.");
    void store([...all, { name, layout: snapshot(options.board), active: options.active }]);
  };
  const connection = button("실시간 응답 연결", "menu-action stream-connection");
  connection.prepend(icon("sync"));
  connection.onclick = () => {
    close();
    connectionDialog();
  };
  const releases = el("div", "quiet-settings");
  const realtime = button("실시간 업데이트 알림", "menu-action quiet-switch release-realtime");
  const disclosure = el(
    "div",
    "quiet-help release-disclosure",
    "켜면 Grid를 닫아도 Orca가 실행 중인 동안 Pusher에 연결해요. Pusher는 IP 주소를 볼 수 있어요. 채팅 내용은 보내지 않아요.",
  );
  disclosure.id = "grid-release-help";
  const releaseStatus = el("div", "quiet-help release-status");
  releaseStatus.id = "grid-release-status";
  releaseStatus.setAttribute("role", "status");
  realtime.setAttribute("role", "switch");
  realtime.setAttribute("aria-describedby", disclosure.id + " " + releaseStatus.id);
  realtime.append(el("span", "quiet-track"));
  realtime.onclick = options.updates.toggle;
  const labels = {
    off: "Grid를 열어 둔 동안 정기 확인",
    connecting: "Pusher 연결 중…",
    connected: "Pusher 연결됨",
    fallback: "연결이 끊겨 정기 확인 중이에요.",
  };
  options.updates.listen(signal, (mode, saving, failed) => {
    if (!mode) {
      releases.replaceChildren();
    } else {
      if (!releases.hasChildNodes()) releases.append(realtime, disclosure, releaseStatus);
      realtime.setAttribute("aria-checked", String(mode !== "off"));
      realtime.setAttribute("aria-disabled", String(saving));
      releaseStatus.classList.toggle("error", failed);
      const text = failed ? "업데이트 알림 설정을 변경하지 못했어요." : labels[mode];
      if (releaseStatus.textContent !== text) releaseStatus.textContent = text;
    }
    if (pop.isConnected) place();
  });
  const previewCache = el("div", "quiet-settings");
  const remember = button("이전 이미지 미리보기 보관", "menu-action quiet-switch preview-switch");
  const explanation = el(
    "div",
    "quiet-help",
    "이 Mac에 암호화해 최대 7일간 보관해요. 끄면 보관한 미리보기를 지워요.",
  );
  explanation.id = "grid-preview-help";
  remember.setAttribute("role", "switch");
  remember.setAttribute("aria-describedby", explanation.id);
  remember.append(el("span", "quiet-track"));
  previewCache.append(remember, explanation);
  previewCache.hidden = true;
  async function updatePreviews(enabled?: boolean) {
    remember.setAttribute("aria-disabled", "true");
    try {
      const result = enabled === undefined
        ? await readMenuSetting(signal, () => orca.plugin.request("grid.imageCache", {}))
        : await orca.plugin.request("grid.imageCache", { enabled });
      if (signal.aborted || typeof result?.enabled !== "boolean") return;
      remember.setAttribute("aria-checked", String(result.enabled));
      previewCache.hidden = false;
      if (pop.isConnected) place();
    } catch {
      if (!signal.aborted && enabled !== undefined) issue("이미지 보관 설정을 변경하지 못했어요.");
    } finally {
      remember.removeAttribute("aria-disabled");
    }
  }
  remember.onclick = (event) => {
    if (event.isTrusted && !remember.hasAttribute("aria-disabled"))
      void updatePreviews(remember.getAttribute("aria-checked") !== "true");
  };
  void updatePreviews();
  const quiet = el("div", "quiet-settings");
  const toggle = button("보이는 워크트리 알림 끄기", "menu-action quiet-switch");
  toggle.setAttribute("role", "switch");
  toggle.append(el("span", "quiet-track"));
  const help = el("div", "quiet-help", "기본으로 켜져 있어요. Orca에서 Grid를 보는 동안 칸에 보이는 채팅의 워크트리 알림을 잠시 꺼요. 같은 워크트리의 다른 채팅·터미널·승인 요청과 휴대폰 알림도 꺼져요. 다른 앱으로 가거나 Mac을 3분 동안 쓰지 않으면 다시 켜지고, 돌아와서 Grid가 보이면 다시 꺼져요.");
  help.id = "grid-quiet-help";
  const warning = el("div", "quiet-help error");
  warning.id = "grid-quiet-warning";
  warning.setAttribute("role","status");
  toggle.setAttribute("aria-describedby",help.id+" "+warning.id);
  toggle.onclick = options.quiet.toggle;
  quiet.append(toggle,help,warning);
  options.quiet.listen(signal,(status,saving)=>{
    quiet.hidden = !status;
    if(!status)return;
    if(saving)toggle.setAttribute("aria-disabled","true");
    else toggle.removeAttribute("aria-disabled");
    toggle.setAttribute("aria-checked",String(status.enabled));
    // The live region stays rendered so screen readers announce text that appears in it.
    const text = status.issue === "restore"
      ? "Grid가 끈 알림을 아직 되돌리지 못했어요. 자동으로 다시 시도해요. 계속 보이면 Orca 사이드바에서 워크트리 이름 옆의 음소거 아이콘을 확인하세요."
      : status.issue ? "보이는 채팅의 알림을 끄지 못해 알림이 올 수 있어요. 자동으로 다시 시도해요." : "";
    if (warning.textContent !== text) warning.textContent = text;
    if(pop.isConnected) place();
  });
  pop.append(
    el("div", "section-title", "전체 배치"),
    list,
    append,
    reset,
    rowLayout,
    fill,
    pane,
    allKeys,
    connection,
    quiet,
    previewCache,
    releases,
    text,
    el("div", "section-title", "저장한 배치"),
    presets,
    row,
    message,
    el(
      "div",
      "hints",
      "탭을 끌어 제목 줄에 놓으면 탭으로 추가 · 가장자리는 분할 · 가운데는 위치 교환\n⌥를 누르고 끌면 전체 너비나 높이로 배치",
    ),
  );
  anchor.setAttribute("aria-expanded", "true");
  document.body.append(pop);
  place();
  const first = list.querySelector<HTMLButtonElement>("[aria-pressed=true]:enabled");
  (first ?? pop.querySelector<HTMLButtonElement>("button:enabled"))?.focus({ preventScroll: true });
  void readMenuSetting(signal, () => orca.storage.get(presetsKey))
    .then((raw) => {
      if (signal.aborted) return;
      const data = raw === null ? [] : JSON.parse(String(raw));
      if (
        !Array.isArray(data) ||
        !data.every(
          (x) =>
            x &&
            typeof x.name === "string" &&
            readSnapshot(x.layout, true) &&
            Number.isInteger(x.active),
        )
      )
        throw Error();
      all = data;
      draw();
      save.disabled = !input.value.trim();
    })
    .catch(() => {
      if (!signal.aborted) issue("배치 목록을 읽지 못했어요.");
    });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!pop.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(false);
    },
    { signal, capture: true },
  );
  document.addEventListener(
    "focusin",
    (e) => {
      if (!pop.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(false);
    },
    { signal },
  );
  pop.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      return close();
    }
    if (e.target === input) return;
    // Only the commands shown in this menu may run while it has focus.
    const shortcut = matchShortcut(e);
    if (shortcut && shortcut.action !== "go-neighbor" && e.isTrusted) {
      const item = commands.get(shortcut.action);
      if (!item || item.hidden || item.disabled) return;
      e.preventDefault();
      if (!shortcut.repeat) item.click();
      return;
    }
    if (!gridKeysHeld(e) && /^\d$/.test(e.key))
      list.querySelector<HTMLButtonElement>('[data-count="' + e.key + '"]')?.click();
  };
  window.addEventListener("resize", place, { signal });
  return () => close();
}

export const menuCss = `
.layout-menu{position:fixed;z-index:80;max-height:calc(100vh - 10px);overflow:auto;overscroll-behavior:contain;width:min(294px,calc(100vw - 10px));border:1px solid var(--line);border-radius:10px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 6px 24px #0002,0 1px 3px #0001;font-size:12px;padding:5px;scrollbar-width:thin}
.layout-menu .section-title{padding:5px 8px;color:var(--muted);font-size:11px;font-weight:550}
.pane-commands{border-block:1px solid var(--line);padding-block:3px;margin-block:3px}
.layout-list{display:grid;grid-template-columns:repeat(${MAX_PANES},1fr);gap:3px;margin:0 5px 6px}
@media(max-width:759px){.layout-list{grid-template-columns:repeat(4,1fr)}}
.count{flex-direction:column;gap:1px;color:var(--muted);padding:4px 0;font-size:11px}
.count svg{width:23px;height:23px;stroke-width:1.5}
.count[aria-pressed=true]{color:var(--fg);background:var(--hover);box-shadow:inset 0 0 0 1px var(--line)}
.layout-menu .menu-action,.apply-preset{width:100%;justify-content:flex-start;padding:6px 8px;gap:9px}
.menu-action .command-label{min-width:0;white-space:normal;word-break:keep-all;overflow-wrap:anywhere;text-align:left}
.menu-action .keys{margin-left:auto}
.layout-menu .quiet-switch{white-space:normal;text-align:left}
.quiet-track{margin-left:auto;display:flex;flex:none;width:26px;height:16px;padding:2px;border-radius:999px;background:var(--muted)}
.quiet-track::before{content:"";width:12px;height:12px;border-radius:50%;background:var(--bg)}
.quiet-switch[aria-checked=true] .quiet-track{background:var(--accent);justify-content:flex-end}
.quiet-switch[aria-disabled=true]{opacity:.46;cursor:default}
.quiet-help{padding:0 8px 4px;line-height:16px;font-size:11px;color:var(--muted);text-wrap:pretty}
.quiet-help.error{color:var(--danger)}
.quiet-help.error:empty{padding:0}
.preset-row,.preset-edit,.text-settings{display:flex;gap:4px;align-items:center}
.text-settings{border-block:1px solid var(--line);margin:4px 0;padding:4px 8px}
.text-settings span{flex:1}
.font-control{font-size:15px}
.preset-edit{margin:4px 5px}
.preset-input{flex:1;min-width:0;padding:5px 7px;border:1px solid var(--line);border-radius:6px}
.preset-input:focus{border-color:var(--muted)}
.apply-preset{flex:1;min-width:0}
.save-preset{background:var(--hover)}
.menu-error{font-size:11px;color:var(--danger);padding-inline:6px}
.hints{border-top:1px solid var(--line);padding:7px 7px 3px;white-space:pre-line;font-size:11px;color:var(--muted);line-height:1.7;margin-top:7px}
`;
