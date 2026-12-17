import { element as el } from "./markdown";
import { button, icon } from "./view";

const dismissedVersion = "grid.update.dismissed.v1";

export function updateNotice(canInstall: () => boolean) {
  const bar = el("aside", "grid-update");
  const message = el("span");
  message.setAttribute("role", "status");
  const install = button("Update", "apply");
  const close = button("이 버전 알림 닫기", "icon", "close");
  bar.append(icon("sync"), message, install, close);
  bar.hidden = true;
  document.body.append(bar);
  let next = 0,
    version = "",
    busy = false;

  async function check() {
    next = Date.now() + 60_000;
    const result = await orca.plugin.request(
      "grid.update",
      { action: "check" },
      { timeoutMs: 20000 },
    );
    next = result.until ?? Infinity;
    version = result.latest ?? "";
    bar.hidden = !version || (await orca.storage.get(dismissedVersion)) === version;
    message.textContent = "Grid " + result.current + " → " + version;
  }

  close.onclick = (e) => {
    if (!e.isTrusted || busy) return;
    bar.hidden = true;
    void orca.storage.set(dismissedVersion, version).catch(() => {});
  };
  install.onclick = async (e) => {
    if (!e.isTrusted || busy || !version || bar.hidden) return;
    if (!canInstall()) {
      message.textContent = "작성 중인 내용과 진행 중인 작업을 먼저 확인해 주세요.";
      return;
    }
    busy = install.disabled = close.disabled = true;
    message.textContent = "Grid 업데이트 중…";
    try {
      const result = await orca.plugin
        .request("grid.update", { action: "install", version }, { timeoutMs: 110000 })
        .catch(() => null);
      if (result?.approval) {
        message.textContent = "Orca에서 업데이트 권한을 승인해 주세요.";
        return;
      }
      // Replacing the worker can interrupt the reply. Recheck, never retry installation.
      await check();
      if (!bar.hidden) message.textContent = "업데이트를 확인하지 못했어요.";
    } catch {
      message.textContent = "업데이트를 확인하지 못했어요.";
    } finally {
      busy = install.disabled = close.disabled = false;
    }
  };
  return () => {
    if (busy || Date.now() < next) return;
    busy = true;
    void check()
      .catch(() => {
        bar.hidden = true;
      })
      .finally(() => {
        busy = false;
      });
  };
}
