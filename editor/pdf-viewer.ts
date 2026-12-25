import { element as el } from "./markdown";
import { glyph } from "./glyph";
import { gridKeysHeld } from "./shortcuts";

type Mount = (node: HTMLElement, signal: AbortSignal) => void;

export function fileSurface(className: string, mount: Mount) {
  const tag = "grid-file-surface";
  if (!customElements.get(tag)) {
    customElements.define(
      tag,
      class extends HTMLElement {
        controller?: AbortController;
        mount?: Mount;
        connectedCallback() {
          this.controller = new AbortController();
          this.mount?.(this, this.controller.signal);
        }
        disconnectedCallback() {
          this.controller?.abort();
          this.replaceChildren();
        }
      },
    );
  }
  return Object.assign(document.createElement(tag), { className, mount });
}

type Library = typeof import("./pdf-local.mjs");

function openPdf(lib: Library, data: Uint8Array, signal: AbortSignal) {
  const url = URL.createObjectURL(new Blob([lib.gridPdfWorker], { type: "text/javascript" }));
  const port = new Worker(url);
  const worker = lib.PDFWorker.create({ port });
  const task = lib.getDocument({
    data,
    worker,
    maxImageSize: 32 * 1024 * 1024,
    enableXfa: false,
    useWorkerFetch: false,
    BinaryDataFactory: class {
      async fetch({ kind, filename }: { kind: string; filename: string }) {
        const encoded = lib.gridPdfAssets[kind]?.[filename];
        if (typeof encoded !== "string") throw Error("Unknown PDF asset");
        return Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      }
    },
  });
  signal.addEventListener(
    "abort",
    () => {
      const stop = () => {
        if (worker.destroyed) return;
        worker.destroy();
        port.terminate();
        URL.revokeObjectURL(url);
      };
      const timer = setTimeout(stop, 1000);
      void task
        .destroy()
        .catch(() => {})
        .finally(() => {
          clearTimeout(timer);
          stop();
        });
    },
    { once: true },
  );
  return Promise.race([
    task.promise,
    new Promise<never>((_, reject) => {
      port.onerror = () => reject(Error("PDF worker unavailable"));
    }),
  ]);
}

function controls(
  root: HTMLElement,
  viewer: import("./pdf-local.mjs").PDFViewer,
  events: import("./pdf-local.mjs").EventBus,
  name: string,
  signal: AbortSignal,
) {
  const bar = el("div", "pdf-tools"),
    search = el("div", "pdf-search");
  const input = el("input"),
    matches = el("span", "pdf-count"),
    scale = el("span", "pdf-scale", "100%");
  input.type = "search";
  input.placeholder = "PDF에서 찾기";
  input.setAttribute("aria-label", input.placeholder);
  matches.setAttribute("aria-live", "polite");
  function control(parent: HTMLElement, title: string, icon: string, run: () => void) {
    const b = el("button");
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", title);
    b.append(glyph(icon));
    b.onclick = run;
    parent.append(b);
    return b;
  }
  const min = 0.25,
    max = 5;
  const zoom = (delta: number) => {
    if (!delta) viewer.currentScaleValue = "page-width";
    else
      viewer.currentScale = Math.max(
        min,
        Math.min(max, viewer.currentScale * Math.pow(1.2, delta)),
      );
  };
  const glass = "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6";
  const minus = control(bar, "축소", glass + "M7 10h6", () => zoom(-1));
  control(bar, "너비에 맞춤", "M3 4v6h6M3 10a9 9 0 1 1 1 7", () => zoom(0));
  const plus = control(bar, "확대", glass + "M7 10h6M10 7v6", () => zoom(1));
  bar.append(scale);
  const filename = el("span", "clip", name);
  filename.title = name;
  const show = () => {
    search.hidden = false;
    input.focus({ preventScroll: true });
    input.select();
  };
  const hide = () => {
    search.hidden = true;
    events.dispatch("findbarclose", { source: root });
    root.focus({ preventScroll: true });
  };
  control(bar, "PDF에서 찾기 (⌘F)", glass, show);
  bar.append(filename, el("span", "pdf-caption", "PDF 미리보기"));
  search.hidden = true;
  const find = (again = false, previous = false) => {
    if (!input.value) {
      matches.textContent = "";
      events.dispatch("findbarclose", { source: root });
      return;
    }
    events.dispatch("find", {
      source: root,
      type: again ? "again" : "",
      query: input.value,
      highlightAll: true,
      caseSensitive: false,
      entireWord: false,
      findPrevious: previous,
    });
  };
  input.oninput = () => find();
  search.append(input, matches);
  control(search, "이전 결과", "m6 15 6-6 6 6", () => find(true, true));
  control(search, "다음 결과", "m6 9 6 6 6-6", () => find(true));
  control(search, "찾기 닫기", "M6 6l12 12M18 6 6 18", hide);
  root.append(bar, search);
  for (const type of ["updatefindmatchescount", "updatefindcontrolstate"])
    events.on(type, ({ matchesCount: n }) => {
      matches.textContent = n && input.value ? n.current + " / " + n.total : "";
    });
  events.on("scalechanging", ({ scale: value }) => {
    if (!value) return;
    scale.textContent = Math.round(value * 100) + "%";
    plus.disabled = value >= max;
    minus.disabled = value <= min;
  });
  root.addEventListener(
    "keydown",
    (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "f") show();
      else if (mod && ["=", "+", "-", "0"].includes(e.key))
        zoom(e.key === "0" ? 0 : e.key === "-" ? -1 : 1);
      else if (!search.hidden && e.key === "Escape") hide();
      else if (e.target === input && e.key === "Enter" && !gridKeysHeld(e) && !e.isComposing)
        find(true, e.shiftKey);
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
    { signal },
  );
  root.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1 : -1);
    },
    { signal, passive: false },
  );
}

export function pdfViewer(file: Blob, name: string) {
  return fileSurface("grid-pdf", (root, signal) => {
    root.tabIndex = 0;
    root.setAttribute("aria-label", name);
    const viewport = el("div", "pdf-scroll"),
      pages = el("div", "pdfViewer");
    viewport.append(pages);
    const preview = el("div", "pdf-preview");
    preview.append(viewport);
    root.append(preview);
    const life = new AbortController();
    signal.addEventListener("abort", () => life.abort(), { once: true });
    const fail = (error: unknown) => {
      if (life.signal.aborted) return;
      life.abort();
      const label =
        (error as Error)?.name === "PasswordException"
          ? "암호로 보호된 PDF입니다."
          : "PDF를 불러올 수 없어요.";
      const alert = el("div", "side-info", label);
      alert.setAttribute("role", "alert");
      root.replaceChildren(alert);
      root.dispatchEvent(new Event("grid-preview-failed", { bubbles: true }));
    };
    void (async () => {
      if (file.size > 50 * 1024 * 1024) throw Error("too_large");
      const [lib, buffer] = await Promise.all([import("./pdf-local.mjs"), file.arrayBuffer()]);
      if (signal.aborted) return;
      const doc = await openPdf(lib, new Uint8Array(buffer), life.signal);
      if (signal.aborted) return;
      const eventBus = new lib.EventBus();
      const linkService = new lib.PDFLinkService({ eventBus });
      const findController = new lib.PDFFindController({ eventBus, linkService });
      const viewer = new lib.PDFViewer({
        container: viewport,
        viewer: pages,
        linkService,
        eventBus,
        findController,
        abortSignal: life.signal,
        removePageBorders: true,
        textLayerMode: 1,
        annotationMode: 0,
        maxCanvasPixels: 16 * 1024 * 1024,
      });
      linkService.setViewer(viewer);
      controls(root, viewer, eventBus, name, life.signal);
      let timer: ReturnType<typeof setTimeout>;
      const resize = new ResizeObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (life.signal.aborted) return;
          if (viewer.currentScaleValue === "page-width") viewer.currentScaleValue = "page-width";
          viewer.update();
        }, 150);
      });
      eventBus.on("pagesinit", () => {
        if (life.signal.aborted) return;
        viewer.currentScaleValue = "page-width";
        resize.observe(viewport);
      });
      eventBus.on("pagerendered", ({ error }) => {
        if (error) fail(error);
      });
      life.signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resize.disconnect();
          viewer.setDocument(null);
          linkService.setDocument(null);
          findController.setDocument(null);
        },
        { once: true },
      );
      viewer.setDocument(doc);
      linkService.setDocument(doc);
      findController.setDocument(doc);
    })().catch(fail);
  });
}

export const pdfViewerCss = `
.grid-pdf{isolation:isolate;position:relative;display:flex;flex-direction:column;min-height:0;height:100%;width:100%;color:var(--fg);background:var(--bg);outline:none;container-type:inline-size}
.grid-pdf .pdf-preview{flex:1;min-height:0;position:relative;overflow:hidden}
.grid-pdf .pdf-scroll{position:absolute;inset:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;background:var(--hover)}
.grid-pdf .pdf-tools,.grid-pdf .pdf-search{display:flex;align-items:center;min-height:38px;color:var(--muted);font:12px/16px var(--app-font);gap:4px;padding:6px 12px;border-top:1px solid var(--line)}
.grid-pdf button{padding:0;width:22px;height:22px;flex:none}
.grid-pdf button svg{width:14px;height:14px}
.grid-pdf .pdf-tools .clip{margin-left:8px;flex:1;min-width:0}
.grid-pdf .pdf-scale,.grid-pdf .pdf-count{font-variant-numeric:tabular-nums;white-space:nowrap;margin:0 6px 0 3px}
.grid-pdf .pdf-search:not([hidden]){position:absolute;top:8px;right:8px;z-index:5;background:var(--bg);border:1px solid var(--line);border-radius:7px;box-shadow:0 4px 15px #0002;max-width:calc(100% - 16px)}
.grid-pdf .pdf-search[hidden]{display:none}
.grid-pdf .pdf-search input{width:160px;min-width:30px;background:none;color:inherit;font:inherit;border:none;outline:none}
.grid-pdf .pdfViewer{--scale-factor:1;--page-bg-color:white}
.grid-pdf .pdfViewer .page{--user-unit:1;--total-scale-factor:calc(var(--scale-factor)*var(--user-unit));--scale-round-x:1px;--scale-round-y:1px;direction:ltr;margin:0 auto 10px;position:relative;overflow:visible;background-color:var(--page-bg-color)}
.grid-pdf .pdfViewer .canvasWrapper{overflow:hidden;width:100%;height:100%}
.grid-pdf .pdfViewer canvas{position:absolute;inset:0;margin:0;display:block;width:100%;height:100%;contain:content}
.grid-pdf .textLayer{color-scheme:only light;position:absolute;inset:0;overflow:clip;line-height:1;letter-spacing:normal;word-spacing:normal;text-size-adjust:none;text-align:initial;transform-origin:0 0;--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor)*var(--min-font-size))}
.grid-pdf .textLayer :is(span,br){color:transparent;position:absolute;white-space:pre;cursor:text;transform-origin:0 0;user-select:text;font-size:calc(var(--text-scale-factor)*var(--font-height,0));transform:rotate(var(--rotate,0deg)) scaleX(var(--scale-x,1)) scale(calc(1 / var(--min-font-size)))}
.grid-pdf .textLayer .markedContent{display:contents}
.grid-pdf .textLayer .highlight{background:#ffe35880}
.grid-pdf .textLayer .highlight.appended{position:initial}
.grid-pdf .textLayer .highlight.selected{background:#65a3ff80}
.grid-pdf .textLayer ::selection{background:#5b9aff60}
.grid-pdf .textLayer .endOfContent{display:block;position:absolute;inset:100% 0 0;user-select:none;cursor:default}
@container(max-width:340px){.grid-pdf .pdf-caption{display:none}.grid-pdf .pdf-tools{padding:5px}}
`;
