import { glyph } from "./glyph";
import { element as el } from "./markdown";
import { button } from "./view";
import { gridKeysHeld } from "./shortcuts";
import { createModelPicker, type PickerActions, type PickerContext } from "./model-picker";
type SpeedChoice = { value: string; label: string };

export type SessionOptions = {
  version: string;
  agent: string;
  listingInProgress?: true;
  model?: string;
  effort?: string;
  permission?: string;
  permissionSource?: string;
  interactionMode?: "plan" | "default";
  accountControls?: boolean;
  speed?: {
    key: "serviceTier" | "fastMode";
    choices: SpeedChoice[];
    value?: string;
    cooldown?: boolean;
  };
  models: {
    id: string;
    label: string;
    efforts: { value: string; label: string }[];
    defaultEffort?: string;
  }[];
  fallbackModel?: string;
  reportedEffort?: string;
};
const shield = "M12 2 4 5v7q0 7 8 10 8-3 8-10V5z";
const modes = new Map([
  [
    "ask",
    [
      "승인 요청",
      "M18 11V6a2 2 0 0 0-4 0v5-7a2 2 0 0 0-4 0v7-5a2 2 0 0 0-4 0v8l-1-1a2 2 0 0 0-3 3l4 4q2 2 5 2h4a7 7 0 0 0 7-7V9a2 2 0 0 0-4 0z",
    ],
  ],
  [
    "accept-edits",
    [
      "편집 허용",
      "M12 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l5 5v2 M14 2v6h5 M20 12l2 2-6 6-3 1 1-3z",
    ],
  ],
  ["auto", ["대신 승인", shield + " M8 12l3 3 5-6"]],
  ["full-access", ["전체 액세스", shield + " M12 8v4m0 4h.01"]],
  ["plan", ["계획 모드", "M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"]],
  ["read-only", ["읽기 전용", shield]],
]);
function permissionSummary(options: SessionOptions) {
  switch (options.permission) {
    case "ask":
      return "미리 허용된 작업 외에는 실행 전에 승인을 요청합니다.";
    case "accept-edits":
      return "파일 편집은 허용하고 그 밖의 작업은 승인을 요청합니다.";
    case "auto":
      return "에이전트가 승인 요청을 검토합니다.";
    case "full-access":
      return "파일 편집과 명령 실행에 별도 승인을 요청하지 않습니다.";
    default:
      return "";
  }
}

export function createOptions(actions: PickerActions & { reveal: () => Promise<void> }) {
  const native = createModelPicker(actions);
  const permission = button("권한", "permission-trigger");
  permission.hidden = true;
  permission.setAttribute("aria-haspopup", "dialog");
  let close: ((restore?: boolean) => void) | undefined;
  let current: SessionOptions | undefined;
  let revealable = false;
  function open() {
    if (close) return close();
    if (!current || permission.hidden) return;
    const events = new AbortController();
    const { signal } = events;
    const popup = el("section", "session-options permission-options");
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", "권한");
    const [title, hint] = permission.title.split("\n");
    const go = button("원본 채팅 열기", "option-reveal");
    go.disabled = !revealable;
    go.append(glyph("M14 3h7v7m0-7L10 14m0-9H4v16h15v-7"));
    const notice = el("div", "option-notice");
    notice.setAttribute("role", "status");
    popup.append(
      el("strong", "option-title", title),
      el("p", "", [hint, permissionSummary(current)].filter(Boolean).join(" ")),
      el("p", "", "권한 변경과 도구 승인은 원본 채팅에서 진행하세요."),
      go,
      notice,
    );
    const place = () => {
      const r = permission.getBoundingClientRect();
      popup.style.left = Math.max(6, Math.min(r.left, innerWidth - popup.offsetWidth - 6)) + "px";
      popup.style.top = Math.max(6, r.top - 4 - popup.offsetHeight) + "px";
    };
    const observer = new ResizeObserver(place);
    close = (restore = true) => {
      events.abort();
      observer.disconnect();
      close = undefined;
      popup.remove();
      permission.setAttribute("aria-expanded", "false");
      if (restore && !permission.hidden) permission.focus({ preventScroll: true });
    };
    go.onclick = async (e) => {
      if (!e.isTrusted || !revealable || go.disabled) return;
      go.disabled = true;
      try {
        await actions.reveal();
        if (!signal.aborted) close?.(false);
      } catch {
        go.disabled = !revealable;
        notice.textContent = "원본 채팅을 열 수 없어요.";
      }
    };
    const outside = (e: Event) => {
      if (!popup.contains(e.target as Node) && !permission.contains(e.target as Node))
        close?.(false);
    };
    document.addEventListener("pointerdown", outside, { capture: true, signal });
    document.addEventListener("focusin", outside, { signal });
    window.addEventListener("resize", place, { signal });
    popup.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Escape" && !e.isComposing) close?.();
    };
    document.body.append(popup);
    observer.observe(popup);
    place();
    popup.tabIndex = -1;
    permission.setAttribute("aria-expanded", "true");
    (go.disabled ? popup : go).focus({ preventScroll: true });
  }
  permission.onclick = (e) => {
    if (e.isTrusted) open();
  };
  permission.onkeydown = (e) => {
    if (e.key === "ArrowDown" && !gridKeysHeld(e) && !e.isComposing) {
      e.preventDefault();
      open();
    }
  };

  function update(ctx: PickerContext | undefined, canReveal: boolean) {
    native.update(ctx);
    const data = ctx?.settings;
    if (current?.version === data?.version && canReveal === revealable) return;
    close?.(false);
    current = data;
    revealable = canReveal;
    permission.hidden = !data?.permissionSource && !data?.permission;
    if (!data) return;
    const { agent, permissionSource } = data;
    const agentName = agent === "codex" ? "Codex" : agent === "claude" ? "Claude" : agent;
    const mode = modes.get(data.permission ?? "");
    const permissionName =
      mode?.[0] ?? (permissionSource === "own" ? agentName + " 설정" : "확인할 수 없음");
    const source =
      permissionSource === "own"
        ? agentName + " 권한 설정을 사용합니다."
        : "이 채팅의 권한 설정입니다.";
    permission.hidden = !permissionSource && !data.permission;
    permission.setAttribute("aria-label", "권한 · " + permissionName);
    permission.title = "권한 · " + permissionName + "\n" + source;
    permission.replaceChildren(glyph(mode?.[1] ?? shield));
  }
  return {
    ...native,
    permission,
    update,
    dispose() {
      close?.(false);
      native.dispose();
    },
  };
}
export const optionsCss = `
.compose .permission-trigger{width:28px;height:28px;padding:0;flex:none;color:var(--composer-faint)}
.compose .permission-trigger svg{width:14px;height:14px;stroke-width:2}
.compose .permission-trigger[aria-expanded=true]{background:var(--hover)}
@container(max-width:340px){.compose .permission-trigger{width:26px;height:26px}}
.session-options{position:fixed;z-index:95;display:flex;flex-direction:column;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;max-height:calc(100vh - 12px);width:min(384px,calc(100vw - 12px));padding:0;border-radius:10px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));font:13px/1.5 var(--app-font);border:1px solid var(--line);box-shadow:0 4px 12px #0002,0 1px 3px #0001}
.permission-options{width:min(278px,calc(100vw - 12px));padding:10px;gap:6px}
.permission-options p,.option-description,.option-notice{margin:0;font-size:12px;color:var(--muted);white-space:normal;overflow-wrap:anywhere}
.permission-options p,.option-title{padding:1px 5px}
.option-description,.option-notice{padding:8px 12px}
.option-notice{color:var(--danger)}
.option-notice:empty{display:none}
.option-reveal{justify-content:space-between;min-height:29px;white-space:normal;text-align:left}
.option-reveal svg{height:13px;width:13px;color:var(--muted)}
`;
