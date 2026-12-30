import { glyph } from "./glyph";
import { element as el } from "./markdown";
import { statusLabel, type Session } from "./protocol";
import { transcriptCss } from "./transcript";

const paths = {
  branch:
    "M6 3v12 M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M18 9a9 9 0 0 1-9 9",
  activity: "M2 12h5l3-8 4 16 3-8h5",
  zoom: "M8 4H4v4 M16 4h4v4 M4 16v4h4 M20 16v4h-4",
  shrink: "M4 8h4V4 M20 8h-4V4 M4 16h4v4 M20 16h-4v4",
  panels: "M3 4h18v16H3z M12 4v16 M12 12h9",
  sidebar: "M3 4h18v16H3z M9 4v16",
  split: "M2 4h20v16H2z M10 4v16 M16 9v6 M13 12h6",
  queued: "M4 5h16M4 11h10M4 17h6M17 13v8M13 17h8",
  reset: "M4 4h16v16H4z M12 4v16",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  swap: "m6 9 6 6 6-6",
  close: "M6 6l12 12 M18 6 6 18",
  send: "M12 19V5 M5 12l7-7 7 7",
  release: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 17V7 M8 11l4-4 4 4",
  stop: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z",
  down: "M12 5v14 M5 12l7 7 7-7",
  plus: "M12 5v14M5 12h14",
  sync: "M20 11a8 8 0 1 0-2 6 M20 4v7h-7",
  search: "M19 19l-4-4 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
};
export function icon(key: keyof typeof paths) {
  return glyph(paths[key]);
}
export function button(label: string, css: string, glyph?: keyof typeof paths) {
  const b = el("button", css);
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  if (glyph) b.append(icon(glyph));
  else b.textContent = label;
  return b;
}
export function sameSessionLabels(a: Session, b: Session) {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.project === b.project &&
    a.workspace === b.workspace &&
    a.projectId === b.projectId &&
    a.workspaceId === b.workspaceId &&
    a.disambiguator === b.disambiguator &&
    a.sidebarOrder === b.sidebarOrder &&
    a.agent === b.agent
  );
}
export function title(s: Session) {
  return s.title || s.workspace || s.agent || "채팅";
}
export function subtitle(s: Session) {
  return [s.project, s.workspace, s.agent]
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i)
    .join(" · ");
}
export function dot(state: string) {
  const n = el("span", "dot");
  n.dataset.state = state;
  n.title = statusLabel(state);
  return n;
}

/** Returns a function that puts the focus back where it is now, or on `fallback`. */
export function keepFocus(fallback?: HTMLElement) {
  const before = document.activeElement;
  return () => {
    const usable =
      before instanceof HTMLElement && before !== document.body && before.checkVisibility();
    (usable ? before : fallback)?.focus({ preventScroll: true });
  };
}

/** Puts exactly these children in this order and moves only what is out of place. */
export function arrange(parent: HTMLElement, children: HTMLElement[]) {
  const keep = new Set<Element>(children);
  let child = parent.firstElementChild;
  while (child) {
    const next = child.nextElementSibling;
    if (!keep.has(child)) child.remove();
    child = next;
  }
  child = parent.firstElementChild;
  for (const item of children) {
    if (item === child) child = child.nextElementSibling;
    else parent.insertBefore(item, child);
  }
}

export function style(extras: string) {
  const css = el("style");
  css.textContent =
    `
 @font-face{font-family:"Geist";src:url("./Geist-Variable.woff2") format("woff2");font-weight:100 900;font-style:normal;font-display:swap}
 :root{--app-font:var(--orca-font-sans,"Geist",-apple-system,system-ui,sans-serif);--chat-font:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;--chat-canvas:light-dark(var(--bg),color-mix(in srgb,var(--fg) 5%,var(--bg)));--chat-ui-size:14px;--code-font:var(--orca-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);--chat-size:13px;--chat-line:20px;--code-size:12px;--reader-width:46rem;--bg:var(--orca-background,#fff);--fg:var(--orca-foreground,#252525);--muted:var(--orca-muted-foreground,#737373);--line:var(--orca-border,color-mix(in srgb,var(--fg) 15%,transparent));--hover:var(--orca-accent,color-mix(in srgb,var(--fg) 7%,var(--bg)));--accent:var(--orca-primary,var(--fg));--danger:var(--orca-destructive,#d14a40);--success:light-dark(#188254,#66cd9d)}
 :root.dark{color-scheme:dark} :root.light{color-scheme:light}
 @scope (:root) to ([data-grid-picker]) {
 *{box-sizing:border-box}
 body{margin:0;background:var(--bg);color:var(--fg);font:13px/1.5 var(--app-font);letter-spacing:.01em;-webkit-font-smoothing:antialiased;height:100vh;display:flex;flex-direction:column;overflow:hidden}
 button,input,textarea{font:inherit;color:inherit;background:transparent;border:none;outline:none}
 button{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;padding:4px 7px;gap:5px;white-space:nowrap;user-select:none}
 button:disabled{opacity:.46;cursor:default}
 button:enabled:hover,.result.pointed{background:var(--hover);color:var(--fg)}
 button:focus-visible{outline:1px solid var(--accent);outline-offset:-1px}
 svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
 [hidden]{display:none!important}
 .pane-head,.meta{display:flex;align-items:center;gap:4px}
  .icon{padding:4px;color:var(--muted);flex-shrink:0}
 .recent{color:var(--muted);font-size:12px;white-space:nowrap}
 .status{font-size:12px;color:var(--danger);padding:5px 10px;border-bottom:1px solid var(--line)}
 .grid-update{--width:min(278px,100vw - 12px);position:fixed;position-anchor:--release;inset:auto;top:36px;right:6px;top:min(calc(anchor(bottom,30px) + 6px),100vh - 54px);right:clamp(6px,anchor(right,6px),100vw - var(--width) - 6px);margin:0;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 6px 6px 10px;width:var(--width);max-height:calc(100vh - 42px);overflow:auto;overscroll-behavior:contain;font-size:12px;border:1px solid var(--line);border-radius:9px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 6px 24px #0002,0 1px 3px #0001}
 .grid-update span{flex:1 0 auto;max-width:100%;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
 .release-message{flex-basis:100%;padding:0 4px 3px 0;word-break:keep-all;overflow-wrap:anywhere;color:var(--muted)}
 .release-message:empty{display:none}
 .grid-update .icon{margin-left:auto}
 .grid-update .apply{background:var(--accent);color:var(--orca-primary-foreground,var(--bg));font-weight:500;padding:4px 10px}
 .grid-update .apply:enabled:hover{background:color-mix(in srgb,var(--accent) 88%,var(--bg));color:var(--orca-primary-foreground,var(--bg))}
 .grid-update .apply:focus-visible{outline-offset:2px}
 .grid-frame{display:flex;position:relative;flex:1;min-height:0}
 .grid-workspace{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;container:workspace/inline-size}
 .grid-toolbar{height:32px;flex:none;display:flex;align-items:center;gap:4px;padding:0 7px;border-bottom:1px solid var(--line);background:var(--bg);color:var(--muted);user-select:none}
 .grid-toolbar .icon{height:26px;min-width:26px;gap:1px}
 .grid-toolbar svg{width:17px;height:17px}
 .grid-toolbar .release-trigger,.release-trigger[hidden]+.layout-trigger{margin-left:auto}
 .grid-toolbar .release-trigger{anchor-name:--release;color:var(--success);background:color-mix(in srgb,var(--success) 11%,var(--bg))}
 .grid-toolbar .release-trigger:enabled:hover,.grid-toolbar .release-trigger[aria-expanded=true]{color:var(--success);background:color-mix(in srgb,var(--success) 20%,var(--bg))}
 .release-trigger svg{stroke-width:2}
 .layout-trigger svg+svg{width:12px}
 .grid-toolbar .add-column{margin-left:5px;color:var(--fg);position:relative}
 .add-column::after{content:"";position:absolute;left:-5px;height:15px;border-left:1px solid var(--line)}
 @container workspace (max-width:177px){
  .grid-toolbar{gap:0;padding-inline:2px}
  .grid-toolbar .add-column{margin-left:0}
  .add-column::after,.layout-trigger svg+svg{display:none}
 }
 @container workspace (max-width:111px){.restore-pane{display:none}}
 @container workspace (max-width:133px){.grid-toolbar .icon{min-width:0;padding-inline:0;width:calc((100cqw - 4px)/5)}}
 @container workspace (max-width:111px){.grid-toolbar .icon{width:calc((100cqw - 4px)/4)}}
 .stage{min-height:0;min-width:0;flex:1;overflow:auto;overscroll-behavior-x:contain}
 .stage::-webkit-scrollbar{height:14px;width:12px}
 .stage::-webkit-scrollbar-track{background:color-mix(in srgb,var(--fg) 4%,var(--bg))}
 .stage::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--fg) 40%,var(--bg));border:3px solid transparent;background-clip:padding-box;border-radius:8px}
 .stage::-webkit-scrollbar-thumb:hover{background-color:var(--muted)}
 @media(max-width:759px){.grid-frame .session-rail{position:absolute;inset:0 auto 0 0;z-index:12;max-width:100%;box-shadow:3px 0 14px color-mix(in srgb,var(--fg) 7%,transparent)}}
 .grid{height:100%;position:relative;reading-flow:source-order;--edge-width:7px}
 .column-edge{position:absolute;inset:0 0 0 auto;width:var(--edge-width);z-index:4;cursor:col-resize;touch-action:pan-y;user-select:none}
 .grid-workspace:has(+.file-pane:not([hidden])) .grid{--edge-width:0px}
 .grid.dragging .column-edge{pointer-events:none}
 .column-edge:hover,.column-edge:active{box-shadow:inset -2px 0 #3b82f6}
 .pane[data-column-end]>.body{margin-right:var(--edge-width)}
 .column-preview{position:absolute;inset:0 0 0 auto;pointer-events:none;z-index:9;display:grid;place-items:center;background:rgb(59 130 246/.08);border-left:2px dashed #3b82f6}
 .column-preview.ready{background:rgb(59 130 246/.16);border-left-style:solid}
 .column-preview svg{display:none}
 .column-preview.ready svg{display:block;width:32px;height:32px;padding:6px;border-radius:50%;background:#2563eb;color:white;stroke-width:2}
 [data-grid-divider][data-adjustable]::before{content:"";position:absolute;width:24px;height:44px}
 [data-grid-divider][aria-orientation=horizontal]::before{rotate:90deg}
 .pane{display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;container:pane/size}
 .pane-head{height:36px;flex:none;border-bottom:1px solid var(--line);font-size:12px}
 .choose{min-width:0;padding:4px 8px;color:var(--muted)}
 .choose svg{height:13px;width:13px;color:var(--muted)}
 .clip{white-space:nowrap;overflow:hidden;min-width:0;text-overflow:ellipsis;display:block}
 .dot{display:inline-block;width:7px;height:7px;flex:none;border-radius:50%;background:var(--muted);opacity:.58}
 .dot[data-state=working]{background:var(--success);opacity:1}
 .dot[data-state=waiting],.dot[data-state=blocked]{background:light-dark(#ad6a09,#f4b961);opacity:1}
 .dot[data-state=failed]{background:var(--danger);opacity:1}
 .dot[data-state=finished]{background:light-dark(#266ebb,#83bfff);opacity:1}
 .empty{display:grid;flex:1;place-items:center;color:var(--muted);min-height:0}
 .pick{padding:6px 12px;border:1px solid var(--line);font-size:12px}
 .pane{background:var(--chat-canvas)}
 .pane-head,.empty{background:var(--bg)}
 .body,.foot{font-family:var(--chat-font);letter-spacing:0}
 .body{position:relative;min-height:0;flex:1}
 .transcript{height:100%;overflow:auto;scrollbar-width:thin;overscroll-behavior-y:contain;margin:auto}
 .body>.transcript{overflow-anchor:none}
 .history-status{position:absolute;top:4px;left:50%;transform:translateX(-50%);z-index:1;pointer-events:none;width:max-content;max-width:calc(100% - 24px);padding:3px 9px;border-radius:8px;background:var(--chat-canvas);color:var(--muted);font-size:12px;text-align:center;box-shadow:0 1px 4px #0001}
 .body.searching>.history-status{top:44px}
 .latest{position:absolute;bottom:10px;left:50%;transform:translateX(-50%);border:1px solid var(--line);border-radius:50%;background:var(--bg);box-shadow:0 1px 5px #0001;width:29px;height:29px}
 .foot{flex:none;width:calc(100% - clamp(14px,25% - 56px,24px) - clamp(0px,10% - 47px,8px));margin:0 auto;max-height:calc(100cqh - 46px);overflow-y:auto;scrollbar-width:thin}
 textarea{display:block;resize:none;min-height:22px;width:100%;padding:0;line-height:20px;max-height:min(18vh,140px);overflow-y:auto}
 ::placeholder{color:var(--muted)}
 .meta{font-size:11px;color:var(--muted);margin-top:4px;min-width:0}
 .where{flex:1}
 .chat-context{display:flex;align-items:center;height:28px;gap:4px;color:var(--muted);font-size:12px}
 .chat-context button{padding:4px 6px;min-width:0;gap:5px}
 .chat-context svg{width:13px;height:13px}
 .chat-context .context-workspace{justify-content:flex-start}
 .chat-context .context-stream{margin-left:auto;flex:none}
 .chat-context .context-stream[aria-pressed=true]{color:var(--fg)}
 .foot.local-preedit>:not(.compose),.foot.local-preedit>.compose>:not(.suggestion-field){display:none!important}
 .foot:has(.chat-context:not([hidden])){padding-bottom:2px}
 @container(max-height:429px){.chat-context{display:none}.pane .foot:has(.chat-context:not([hidden])){padding-bottom:6px}}
 .compose :is(.stop,.send){width:32px;height:32px;border-radius:50%;padding:0;flex:none;transition:background-color .15s}
 .compose .send{color:var(--orca-primary-foreground,var(--bg));background:var(--accent)}
 .compose .send:enabled:hover{color:var(--orca-primary-foreground,var(--bg));background:color-mix(in srgb,var(--accent) 90%,transparent)}
 .compose .stop{color:var(--orca-secondary-foreground,var(--fg));background:var(--orca-secondary,var(--hover))}
 .compose .stop:enabled:hover{color:var(--orca-secondary-foreground,var(--fg));background:color-mix(in srgb,var(--orca-secondary,var(--hover)) 80%,transparent)}
 .compose :is(.send,.stop):disabled{color:var(--muted);background:color-mix(in srgb,var(--fg) 12%,transparent);opacity:1}
 .compose .send svg{width:16px;height:16px;stroke-width:2}
 .compose .stop svg{width:14px;height:14px;fill:currentColor;stroke-width:2}
 .note{font-size:11px;padding:0 4px 5px;color:var(--muted);max-height:48px;overflow:auto}
 .error{color:var(--danger)}
 .pane-head{padding:5px 7px;gap:2px;user-select:none}
 .choose{cursor:pointer;touch-action:none;height:26px;border:1px solid transparent;background:color-mix(in srgb,var(--fg) 3.5%,var(--bg));font-weight:500}
 .choose[aria-expanded=true],.selected .choose{background:color-mix(in srgb,var(--fg) 9%,var(--bg));color:var(--fg)}
 .choose:active{cursor:grabbing}
 .pane-head .icon{width:24px;height:24px;opacity:.72}
 .pane-head .icon:hover,.pane-head .icon:focus-visible,.pane-head .icon[aria-expanded=true]{opacity:1}
 .pane-head .maximize{opacity:0}
 .pane-head:hover .maximize,.pane-head:focus-within .maximize,.zoomed .maximize{opacity:1}
 .pane-head .close svg{width:14px;height:14px}
 .empty-inner{display:flex;flex-direction:column;align-items:center;gap:6px}
 .empty .recent{font-size:11px;color:var(--muted)}
 .dot[data-state=working]{animation:pulse 1.65s steps(1,end) infinite}
 @keyframes pulse{
   0%,97.5%,100%{opacity:1}
   2.5%,92.5%{opacity:.989}
   7.5%,87.5%{opacity:.955}
   12.5%,82.5%{opacity:.897}
   17.5%,77.5%{opacity:.817}
   22.5%,72.5%{opacity:.725}
   27.5%,67.5%{opacity:.633}
   32.5%,62.5%{opacity:.553}
   37.5%,57.5%{opacity:.495}
   42.5%,52.5%{opacity:.461}
   47.5%{opacity:.45}
 }
 @media(prefers-reduced-motion:reduce){.dot[data-state=working]{animation:none}}
 @keyframes grid-appear{from{opacity:.72}to{opacity:1}}
 @keyframes grid-reveal{from{opacity:.68;translate:0 -3px}to{opacity:1;translate:0 0}}
 @media(prefers-reduced-motion:no-preference){
  .picker,.layout-menu,.file-menu,.session-options,.find-dock{animation:grid-reveal 115ms cubic-bezier(.2,.8,.2,1)}
  .pane:not(.steady),.session-rail,.file-pane,.grid-drag-tab,[data-grid-drop]{animation:grid-appear 105ms ease-out}
 }
 .status{display:flex;align-items:center;gap:8px;justify-content:center}
 .status.passing{position:absolute;z-index:20;top:44px;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100% - 24px);padding:6px 12px;pointer-events:none;border:1px solid var(--line);border-radius:9px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 4px 16px #0002;word-break:keep-all}
 .foot{max-width:var(--reader-width);padding:8px 0 10px}
 .compose{--composer-faint:light-dark(var(--muted),color-mix(in srgb,var(--muted) 83%,var(--chat-canvas)));background:light-dark(var(--chat-canvas),color-mix(in srgb,var(--fg) 4%,transparent));border:1px solid light-dark(color-mix(in srgb,var(--fg) 11%,transparent),color-mix(in srgb,var(--fg) 9%,transparent));border-radius:14px;box-shadow:0 1px 2px #0000000d;padding:6px;contain:paint}
 .compose textarea{padding:4px 8px;color:color-mix(in srgb,var(--fg) 98%,var(--chat-canvas));font-family:var(--chat-font);font-size:var(--chat-size);line-height:var(--chat-line);min-height:48px;max-height:min(30cqh,calc(8lh + 8px))}
 .compose textarea:not(:placeholder-shown){field-sizing:content}
 .compose textarea::placeholder{color:var(--composer-faint)}
 .compose .meta{gap:6px;font-size:12px;min-height:32px;margin-top:2px;color:var(--composer-faint)}
 .where{font-size:min(var(--chat-size),calc(var(--chat-ui-size)*12/14));text-align:right}
 .note{padding:0 2px 5px;font-size:12px}
 .meta .state{font-size:11px;flex:none}
 .transcript{--min-gutter:calc(var(--step)*3);--max-gutter:calc(var(--step)*9);--gutter:clamp(var(--min-gutter),(100% - 512px)/8 + var(--step)*6.5,var(--max-gutter));max-width:calc(var(--reader-width) + var(--max-gutter)*2);padding:calc(var(--step)*10) calc(var(--gutter) + 5px) calc(var(--step)*8)}
 @media(min-width:640px){.transcript{--min-gutter:calc(var(--step)*4)}}
 .transcript>:is(.reply,.prompt):nth-last-child(n+10){contain-intrinsic-block-size:auto none}
 .pane[data-resize-width] .transcript>:is(.reply,.prompt):nth-last-child(n+10){content-visibility:auto;overflow-clip-margin:calc(var(--step)*8)}
 @container(max-height:540px){.compose textarea{min-height:28px}.foot{padding-block:4px 6px}}
 @container(max-height:330px){.foot:has(.queue[data-editing]) .compose{display:none}}
 .transcript .md-block code,.transcript .reply code,.transcript pre{font-family:var(--code-font)}
 .latest.has-unread{width:auto;gap:5px;padding-inline:10px;white-space:nowrap;border-radius:14px;font-size:12px}
 .ack{font-size:11px;text-decoration:underline}
 @container(max-width:340px){.compose :is(.stop,.send){width:26px;height:26px}.compose .meta{min-height:26px}}
 @container(max-width:300px){.pane-head{padding-inline:5px}.compose{padding-bottom:4px}}
 @container(max-height:265px){.foot{padding-block:2px 5px}.compose{padding:4px 7px}.compose .meta{margin:0}}
 ` +
    transcriptCss +
    extras +
    "}";
  document.head.append(css);
}
