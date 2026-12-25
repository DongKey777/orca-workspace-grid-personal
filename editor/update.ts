import { copyText } from "./clipboard";
import { element as el } from "./markdown";
import { button, icon } from "./view";

const dismissedVersion = "grid.update.dismissed.v1";
const command = "orca plugin update dongkey777.workspace-grid";

export function updateNotice(frame: HTMLElement, blocked: () => string | undefined, flush: () => Promise<void>) {
  const bar = el("aside", "grid-update");
  const message = el("span");
  message.setAttribute("role", "status");
  const install = button("최신 정식 버전으로 업데이트", "apply");
  const copy = button("명령 복사", "copy-command");
  const close = button("이 버전 알림 닫기", "icon", "close");
  copy.hidden = true;
  bar.append(icon("sync"), message, install, copy, close);
  bar.hidden = true;
  document.body.append(bar);
  let next = 0, version = "", current = "", busy = false;

  function lock(value: boolean) {
    frame.inert = install.disabled = close.disabled = value;
  }

  function showApproval() {
    install.hidden = true;
    copy.hidden = false;
    message.textContent = "추가 권한이 필요해요. 명령을 복사해 터미널에서 확인해 주세요.";
  }

  async function confirmInstall(deadline: number, from?: string) {
    bar.hidden = false;
    message.textContent = "설치 상태 확인 중…";
    do {
      const status = await orca.plugin.request("grid.update", { action: "status", current: from }, { timeoutMs: 5000 })
        .catch(() => undefined);
      if (status?.approval) {
        showApproval();
        return;
      }
      if (status?.updated) {
        bar.hidden = true;
        next = 0;
        return;
      }
      if (status?.pendingUntil) deadline = Math.min(deadline, status.pendingUntil);
      if (status && !status.pendingUntil) break;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    } while (Date.now() < deadline);
    message.textContent = "설치 여부를 확인하지 못했어요. Orca에서 설치된 버전을 확인해 주세요.";
    install.hidden = true;
    next = Date.now() + 86_400_000;
  }

  async function check() {
    next = Date.now() + 60_000;
    const result = await orca.plugin.request("grid.update", { action: "check" }, { timeoutMs: 20000 });
    if (result.pendingUntil) {
      lock(true);
      try { await confirmInstall(result.pendingUntil); }
      finally { lock(false); }
      return;
    }
    next = result.until ?? Infinity;
    version = result.latest ?? "";
    current = result.current ?? "";
    install.hidden = false;
    copy.hidden = true;
    bar.hidden = !version || (await orca.storage.get(dismissedVersion)) === version;
    message.textContent = "Grid " + current + " → " + version;
    if (result.approval) showApproval();
  }

  close.onclick = (e) => {
    if (!e.isTrusted || busy) return;
    bar.hidden = true;
    if (version) void orca.storage.set(dismissedVersion, version).catch(() => {});
  };
  copy.onclick = (e) => {
    if (!e.isTrusted) return;
    message.textContent = copyText(command)
      ? "터미널에 붙여 넣어 실행해 주세요."
      : "터미널에서 실행해 주세요: " + command;
  };
  install.onclick = async (e) => {
    if (!e.isTrusted || busy || !version || bar.hidden) return;
    const reason = blocked();
    if (reason) {
      message.textContent = reason;
      return;
    }
    busy = true;
    lock(true);
    try {
      message.textContent = "작성 중인 내용 확인 중…";
      await flush();
      const afterSave = blocked();
      if (afterSave) {
        message.textContent = afterSave;
        return;
      }
      message.textContent = "Grid 업데이트 중…";
      const deadline = Date.now() + 11 * 60_000;
      const result = await orca.plugin.request("grid.update", { action: "install", version }, { timeoutMs: 110000 })
        .catch(() => undefined);
      if (result?.approval) {
        showApproval();
        return;
      }
      if (result?.failed) {
        copy.hidden = false;
        message.textContent = "업데이트하지 못했어요. 명령을 복사해 터미널에서 원인을 확인해 주세요.";
        return;
      }
      await confirmInstall(deadline, current);
    } catch {
      message.textContent = "저장하지 못해 업데이트를 멈췄어요. 작성 중인 내용을 확인해 주세요.";
    } finally {
      lock(false);
      busy = false;
    }
  };
  return () => {
    if (busy || Date.now() < next) return;
    busy = true;
    void check().catch(() => { bar.hidden = true; }).finally(() => { busy = false; });
  };
}
