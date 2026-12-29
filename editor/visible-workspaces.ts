import type { QuietChat, QuietStatus } from "./protocol";
import { createLatest, readMenuSetting, retryAfter } from "./requests";
import { newId } from "./sync";

type Pane = QuietChat & { stream: HTMLElement };
type Listener = (status: QuietStatus | undefined, saving: boolean) => void;

const RETRY_MS = [2000, 5000, 15000, 30000];

// Orca's webview pins document.hidden to the window; webkitVisibilityState keeps Chromium's real state.
export function pageHidden() {
  return document.hidden || (document as Document & { webkitVisibilityState?: string }).webkitVisibilityState === "hidden";
}

export function visibleInStage(element: HTMLElement, stage: DOMRect) {
  if (!element.isConnected || !element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return false;
  const box = element.getBoundingClientRect();
  const left = Math.max(0, stage.left, box.left), right = Math.min(innerWidth, stage.right, box.right);
  const top = Math.max(0, stage.top, box.top), bottom = Math.min(innerHeight, stage.bottom, box.bottom);
  if (right - left < 1 || bottom - top < 1) return false;
  const exposed = (x:number, y:number) => element.contains(document.elementFromPoint(x,y));
  return exposed((left+right)/2,(top+bottom)/2) ||
    exposed(left+1,top+1) || exposed(right-1,top+1) ||
    exposed(left+1,bottom-1) || exposed(right-1,bottom-1);
}

export function visibleWorkspaces(stage: HTMLElement, panes: () => Pane[]) {
  const frame = newId();
  const life = new AbortController();
  const { signal } = life;
  let status: QuietStatus | undefined;
  let listener: Listener | undefined;
  let saving = false;
  let resync = false;
  let revision = 0;
  let seq = 0;
  let last = "";
  let scheduled = 0;
  let renewing = false;
  let heartbeat: number | undefined;
  let retry: number | undefined;
  let attempt = 0;
  // A chat that becomes visible is reported within about a second, and a run of changes coalesces.
  const latest = createLatest();

  const observed = new Map<HTMLElement, boolean>();
  const intersections = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const stream = entry.target as HTMLElement;
      if (observed.has(stream)) observed.set(stream, entry.isIntersecting);
    }
    update();
  });
  const sizes = new ResizeObserver(update);
  const overlays = new MutationObserver(update);

  function active() {
    return !signal.aborted && !!status?.enabled && !pageHidden();
  }
  // Measure at the start of a frame: the layout this forces is the one the frame needs anyway.
  function update() {
    if (active() && !scheduled) scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      const renew = renewing;
      renewing = false;
      sample(renew);
    });
  }
  function sample(renew = false) {
    if (!active()) return;
    const current = panes();
    for (const stream of observed.keys()) {
      if (current.some(pane => pane.stream === stream)) continue;
      observed.delete(stream);
      intersections.unobserve(stream);
      sizes.unobserve(stream);
    }
    const bounds=stage.getBoundingClientRect();
    const chats: QuietChat[] = [];
    for (const { id, scope, stream } of current) {
      if (!observed.has(stream)) {
        observed.set(stream,false);
        intersections.observe(stream);
        sizes.observe(stream);
      }
      if (observed.get(stream) && visibleInStage(stream, bounds)) chats.push({ id, scope });
    }
    report(chats, renew);
  }
  function report(chats: QuietChat[], renew=false) {
    const focused = document.hasFocus();
    const key = chats.length ? JSON.stringify({focused,chats}) : "";
    if (key === last && (!renew || !key)) return;
    last = key;
    const turn=++seq, generation=revision;
    const current = () => !signal.aborted && turn===seq && generation===revision && !saving && status?.enabled;
    const send = async () => {
      try {
        const value = await orca.plugin.request("grid.quiet",{action:"report",frame,seq:turn,focused,chats});
        if (current()) accept(value);
      } catch (error) {
        // A refusal is no outage: the newest report goes again by itself.
        if (retryAfter(error) !== undefined) throw error;
        if (current()) accept({ enabled:true, issue:key ? "unavailable" : "restore" });
      }
    };
    if (active()) latest.send(send);
    else latest.now(send);
  }
  function reconcile() {
    if (active()) {
      if (heartbeat === undefined) {
        sizes.observe(stage);
        overlays.observe(document.body,{childList:true});
        heartbeat=window.setInterval(()=>{
          if (pageHidden()) return reconcile();
          renewing = true;
          update();
        },3000);
      }
      update();
      return;
    }
    cancelAnimationFrame(scheduled);
    scheduled = 0;
    renewing = false;
    clearInterval(heartbeat);
    heartbeat = undefined;
    intersections.disconnect();
    sizes.disconnect();
    overlays.disconnect();
    observed.clear();
    report([]);
  }
  function accept(next: QuietStatus) {
    if (typeof next?.enabled !== "boolean") return;
    const changed = status?.enabled !== next.enabled;
    if (!changed && status?.issue === next.issue) return;
    status = next;
    listener?.(status,saving);
    if (changed) reconcile();
    plan();
  }
  // Reports refresh the status while chats are shown; otherwise poll until it is known and clean.
  function plan() {
    clearTimeout(retry);
    retry = undefined;
    if (signal.aborted || saving) return;
    if (status && (!status.issue || active() && last)) {
      attempt = 0;
      return;
    }
    retry = window.setTimeout(()=>{attempt++;void refresh();}, RETRY_MS[Math.min(attempt, RETRY_MS.length-1)]);
  }
  async function refresh(menu?: AbortSignal) {
    if (saving) {
      resync = true;
      return;
    }
    const generation=++revision;
    try {
      const read = () => orca.plugin.request("grid.quiet", { action: "status" });
      const next = menu ? await readMenuSetting(menu, read) : await read();
      if (!signal.aborted && generation===revision) accept(next);
    } catch {
      if (!signal.aborted && !menu?.aborted && generation===revision && status)
        accept({...status,issue:"unavailable"});
    }
    if (generation===revision) plan();
  }
  async function toggle(event:MouseEvent) {
    if (!event.isTrusted || signal.aborted || !status || saving) return;
    saving = true;
    revision++;
    listener?.(status,true);
    try {
      const next=await orca.plugin.request("grid.quiet",{action:"set",enabled:!status.enabled});
      if (!signal.aborted) accept(next);
    } catch {
      if (!signal.aborted) accept({...status,issue:status.enabled?"restore":"unavailable"});
    } finally {
      saving = false;
      if (!signal.aborted) {
        listener?.(status,false);
        if (resync) {
          resync = false;
          void refresh();
        } else plan();
      }
    }
  }
  function listen(menu: AbortSignal, draw:Listener) {
    listener = draw;
    menu.addEventListener("abort",()=>{if(listener===draw)listener=undefined;},{once:true});
    draw(status,saving);
    if (!saving) void refresh(menu);
  }
  // A missed visibilitychange must not leave a visible Grid silent.
  function input() {
    if (heartbeat === undefined && active()) reconcile();
  }

  const subscription=orca.storage.onDidChange(({key})=>{
    if(key==="grid.quiet.enabled.v1") void refresh();
  });
  for (const type of ["pointerdown","keydown"])
    window.addEventListener(type,input,{signal,capture:true,passive:true});
  window.addEventListener("focus",reconcile,{signal});
  // Focus may have moved into a nested frame, which keeps hasFocus() true.
  window.addEventListener("blur",()=>setTimeout(update),{signal});
  document.addEventListener("visibilitychange",reconcile,{signal});
  stage.addEventListener("scroll",update,{signal,passive:true});
  window.addEventListener("resize",update,{signal});
  window.addEventListener("pagehide",()=>{
    life.abort();
    clearTimeout(retry);
    listener=undefined;
    subscription.dispose();
    reconcile();
  },{once:true});
  void refresh();
  return {update,listen,toggle};
}

export type VisibleWorkspaces = ReturnType<typeof visibleWorkspaces>;
