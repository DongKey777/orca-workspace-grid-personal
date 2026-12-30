import { copyText } from "./clipboard";
import { element as el } from "./markdown";
import type { ReleaseConnection } from "./protocol";
import { button } from "./view";

const dismissedVersion = "grid.update.dismissed.v1";
const command = "orca plugin update dongkey777.workspace-grid";
const installWindow = 11 * 60_000;
const descriptions = {
  ready: "",
  stale: "최신 버전을 확인하지 못했어요. 잠시 후 다시 확인할게요.",
  waiting: "정식 버전과 설치 태그가 달라 업데이트를 멈췄어요. 잠시 후 다시 시도해 주세요.",
  pending: "설치 상태 확인 중…",
  approval: "추가 권한이 필요해요. 명령을 복사해 터미널에서 확인해 주세요.",
  failed: "업데이트하지 못했어요. 명령을 복사해 터미널에서 원인을 확인해 주세요.",
  unknown: "업데이트 상태를 확인하지 못했어요. 설치된 버전을 확인한 뒤 터미널에서 다시 시도하세요.",
};
type Listener = (mode: ReleaseConnection | undefined, saving: boolean, failed: boolean) => void;
type NoticeOptions = {
  frame: HTMLElement;
  available: () => boolean;
  blocked: () => string | undefined;
  flush: () => Promise<void>;
};

export function updateNotice({ frame, available, blocked, flush }: NoticeOptions) {
  const trigger = button("Grid 업데이트", "icon release-trigger", "release");
  trigger.hidden = true;
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  const bar = el("aside", "grid-update");
  bar.popover = "manual";
  bar.id = "grid-update";
  bar.setAttribute("role", "dialog");
  bar.setAttribute("aria-label", "Grid 업데이트");
  trigger.setAttribute("aria-controls", bar.id);
  const details = el("span");
  details.id = "grid-update-details";
  const message = el("div", "release-message");
  message.setAttribute("role", "status");
  const install = button("업데이트", "apply");
  install.title = "설치할 때 최신 정식 버전을 다시 확인합니다.";
  install.setAttribute("aria-describedby", details.id);
  const copy = button("명령 복사", "copy-command");
  const close = button("이 버전 알림 닫기", "icon", "close");
  bar.append(details, install, copy, close, message);
  bar.hidden = true;
  document.body.append(bar);

  let version = "", current = "";
  let mode: keyof typeof descriptions = "ready";
  let next = 0, checking = false, queued = false;
  let requestedVersion: string | undefined;
  let dismissing = false;
  let connection: ReleaseConnection | undefined;
  let setting: boolean | undefined;
  let settingFailed = false;
  let listener: Listener | undefined;

  function open() {
    if (!bar.hidden) return;
    bar.hidden = false;
    bar.showPopover({ source: trigger });
    trigger.setAttribute("aria-expanded", "true");
  }
  function fold() {
    requestedVersion = undefined;
    if (bar.hidden) return;
    bar.hidePopover();
    bar.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }
  function clear() {
    fold();
    trigger.hidden = true;
    version = current = "";
  }
  trigger.onclick = () => {
    if (!bar.hidden) return fold();
    open();
    (install.hidden ? copy : install).focus({ preventScroll: true });
  };
  trigger.onkeydown = bar.onkeydown = (event) => {
    if (bar.hidden) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && !frame.inert) {
      event.preventDefault();
      fold();
      trigger.focus({ preventScroll: true });
    } else if (event.key === "Enter" && event.repeat) event.preventDefault();
  };
  function outside(event: Event) {
    const target = event.target;
    if (!bar.hidden && !frame.inert && target instanceof Node && !bar.contains(target) && !trigger.contains(target))
      fold();
  }
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("focusin", outside, true);

  function lock(value: boolean) {
    frame.inert = install.disabled = copy.disabled = close.disabled = value;
  }
  function present(state: typeof mode) {
    mode = state;
    trigger.hidden = false;
    trigger.title = version ? "Grid " + version + " 업데이트 안내" : "Grid 업데이트";
    trigger.setAttribute("aria-label", trigger.title);
    details.textContent = current && version ? "Grid " + current + " → " + version : "Grid " + version;
    install.hidden = state === "approval" || state === "unknown" || state === "pending";
    copy.hidden = state !== "approval" && state !== "unknown" && state !== "failed";
    message.textContent = descriptions[state];
  }
  const readOffer = () =>
    orca.plugin.request("grid.update", { action: "check" }, { timeoutMs: 20000 });

  async function confirmInstall(deadline: number, from?: string) {
    present("pending");
    open();
    do {
      const status = await orca.plugin.request("grid.update", { action: "status", current: from }, { timeoutMs: 5000 })
        .catch(() => undefined);
      if (status?.approval) {
        version = status.latest || version;
        if (!version) version = (await readOffer().catch(() => undefined))?.latest ?? "";
        if (version && (await orca.storage.get(dismissedVersion).catch(() => null)) === version) clear();
        else present("approval");
        return;
      }
      if (status?.updated) {
        clear();
        next = 0;
        return;
      }
      if (status?.pendingUntil) deadline = Math.min(deadline, status.pendingUntil);
      if (status && !status.pendingUntil) break;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    } while (Date.now() < deadline);
    present("unknown");
    next = Date.now() + 60_000;
  }

  function failedCheck() {
    if (version && !install.hidden && mode !== "waiting") present("stale");
  }

  async function read() {
    const enabled = setting;
    try {
      const result = enabled === undefined
        ? await readOffer()
        : await orca.plugin.request("grid.update", { action: "realtime", enabled }, { timeoutMs: 20000 });
      if (enabled !== undefined) {
        connection = result.realtime;
        settingFailed = false;
      }
      if (queued || !available()) return;
      connection = result.realtime;
      next = result.until ?? (result.failed ? Date.now() + 60_000 : Infinity);
      if (result.pendingUntil) {
        requestedVersion = undefined;
        current = result.current ?? current;
        version = result.latest ?? version;
        lock(true);
        try { await confirmInstall(Math.min(result.pendingUntil, Date.now() + installWindow)); }
        finally { lock(false); }
        return;
      }
      if (!result.latest) return result.failed ? failedCheck() : clear();
      const dismissed = await orca.storage.get(dismissedVersion);
      if (queued || !available()) return;
      if (dismissed === result.latest) return clear();
      const changed = version !== result.latest;
      version = result.latest;
      current = result.current ?? current;
      if (result.approval) return present("approval");
      if (!changed && (mode === "unknown" || mode === "approval")) return;
      if (result.waiting) return present("waiting");
      if (result.failed) return present("stale");
      if (changed || mode !== "waiting") present("ready");
    } catch {
      next = Date.now() + 60_000;
      if (enabled !== undefined) settingFailed = true;
      else if (!queued) failedCheck();
    } finally {
      if (enabled !== undefined) setting = undefined;
      listener?.(connection, setting !== undefined, settingFailed);
    }
  }

  function check() {
    if (checking || dismissing || frame.inert || !available() || (!queued && Date.now() < next)) return;
    checking = true;
    queued = false;
    void read().finally(() => {
      checking = false;
      if (queued) return check();
      const target = requestedVersion;
      requestedVersion = undefined;
      if (target === version && !bar.hidden && !install.hidden && available()) void apply();
    });
  }
  function refresh() {
    queued = true;
    check();
  }
  close.onclick = (e) => {
    if (!e.isTrusted || frame.inert) return;
    const target = version;
    clear();
    if (!target) return;
    dismissing = true;
    if (checking) queued = true;
    void orca.storage.set(dismissedVersion, target).catch(refresh).finally(() => {
      dismissing = false;
      if (queued) check();
    });
  };
  copy.onclick = (e) => {
    if (!e.isTrusted) return;
    message.textContent = copyText(command)
      ? "터미널에 붙여 넣어 실행해 주세요."
      : "터미널에서 실행해 주세요. " + command;
  };
  install.onclick = (e) => {
    if (!e.isTrusted || frame.inert || !version || install.hidden || bar.hidden || !available()) return;
    if (checking) {
      requestedVersion = version;
      message.textContent = "최신 버전 확인 중…";
    } else void apply();
  };
  async function apply() {
    const reason = blocked();
    if (reason) {
      message.textContent = reason;
      return;
    }
    const focused = bar.contains(document.activeElement);
    lock(true);
    try {
      message.textContent = "작성 중인 내용 확인 중…";
      try {
        await flush();
      } catch {
        message.textContent = "저장하지 못해 업데이트를 멈췄어요. 작성 중인 내용을 확인해 주세요.";
        return;
      }
      const afterSave = blocked();
      if (afterSave) {
        message.textContent = afterSave;
        return;
      }
      message.textContent = "Grid 업데이트 중…";
      const deadline = Date.now() + installWindow;
      const result = await orca.plugin.request("grid.update", { action: "install", version }, { timeoutMs: 110000 })
        .catch(() => undefined);
      if (result?.refresh) {
        present(result.waiting ? "waiting" : "stale");
        queued = true;
        return;
      }
      if (result?.approval) return present("approval");
      if (result?.failed) return present("failed");
      await confirmInstall(deadline, current);
    } finally {
      lock(false);
      if (focused && !bar.hidden && document.activeElement === document.body && available())
        (install.hidden ? copy : install).focus({ preventScroll: true });
      if (queued) check();
    }
  }
  function listen(signal: AbortSignal, draw: Listener) {
    listener = draw;
    signal.addEventListener("abort", () => { if (listener === draw) listener = undefined; }, { once: true });
    draw(connection, setting !== undefined, settingFailed);
  }
  function toggle(event: MouseEvent) {
    if (!event.isTrusted || !available() || !connection || setting !== undefined || frame.inert) return;
    setting = connection === "off";
    settingFailed = false;
    listener?.(connection, true, false);
    refresh();
  }
  return { trigger, check, refresh, fold, listen, toggle };
}
