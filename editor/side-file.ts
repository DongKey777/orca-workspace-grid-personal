import { pdfViewer, pdfViewerCss, fileSurface } from "./pdf-viewer";
export { pdfViewer };
import { readWithRetry, requestSlot } from "./requests";
import { element as el, fileButton, markdown } from "./markdown";
import { fileHref, openFileError } from "./file-links";
import { activateFile, fileRequest, fileShortcut } from "./file-menu";
import {
  detectImageFileSignature,
  filePreviewForPath,
  nativeChatAttachmentPreviewKind,
  playableBrowserMediaMimeType,
} from "./native-file-links.mjs";
import { highlight } from "./syntax";

export type FileSource =
  | { id: string; scope: string; href: string; fromChange?: true; fromMessage?: string }
  | { key: string; name: string };
export type FileOpenHint = { previewMarkdown?: true };
export type FollowFile = (child: FileSource, hint?: FileOpenHint) => void;

// Resolve the same path through a different chat or message and the grant can change.
export function sameFileSource(a: FileSource, b: FileSource) {
  if ("key" in a || "key" in b)
    return "key" in a && "key" in b && a.key === b.key && a.name === b.name;
  return (
    a.id === b.id &&
    a.scope === b.scope &&
    a.href === b.href &&
    a.fromChange === b.fromChange &&
    a.fromMessage === b.fromMessage
  );
}

export type SideFile = {
  path: string;
  relative: string;
  line?: number;
  column?: number;
} & (
  | { kind: "text"; text: string; revision?: string; contentHash?: string }
  | { kind: "image"; mime: string; content: string }
  | { kind: "unsupported"; reason: "private" | "large" | "binary"; pdf?: boolean }
);

export async function loadSideFile(source: FileSource, signal?: AbortSignal): Promise<SideFile> {
  const read = <T>(request: () => Promise<T>) =>
    readWithRetry(() => {
      signal?.throwIfAborted();
      return request();
    });
  if ("key" in source) {
    const kind = nativeChatAttachmentPreviewKind(source.name);
    if (kind === "text" || kind === "csv") {
      try {
        const { text } = await read(() =>
          orca.plugin.request("grid.preview", { key: source.key }, { signal }),
        );
        return { kind: "text", path: source.name, relative: source.name, text };
      } catch (error) {
        if (!["too_large", "not_permitted"].includes((error as { code?: string })?.code ?? ""))
          throw error;
      }
    }
    const page = await read(() =>
      orca.plugin.request(
        "grid.attachmentAction",
        { key: source.key, destination: "side" },
        { signal },
      ),
    );
    if (!("kind" in page)) throw Error("unavailable");
    return page;
  }
  const page = await read(() =>
    orca.plugin.request("grid.openFile", { ...source, destination: "side" }, { signal }),
  );
  if (!("kind" in page)) throw Error("unavailable");
  return page;
}

export function fileName(source: FileSource) {
  if ("key" in source) return source.name;
  const leaf = source.href
    .split("/")
    .at(-1)!
    .replace(/(?:#L[\dLC-]+|:\d+(?::\d+)?)$/i, "");
  try {
    return decodeURIComponent(leaf);
  } catch {
    return leaf;
  }
}

export function documentLink(
  source: FileSource,
  relative: string,
  href: string,
): FileSource | undefined {
  if ("key" in source) return;
  // A document link is never a click on the changed-files list. Keep an absolute
  // parent absolute so its sibling cannot resolve inside a different workspace.
  const { id, scope, fromMessage } = source;
  const origin = fromMessage ? { id, scope, fromMessage } : { id, scope };
  if (/^(?:file:\/\/\/|\/|~\/)/i.test(href)) return { ...origin, href };
  const parts = relative.split("/").slice(0, -1);
  const dir =
    source.fromChange || (fromMessage && /^(?:file:\/\/\/|\/|~\/|\.\.\/)/i.test(source.href))
      ? source.href.split("/").slice(0, -1)
      : parts.map(encodeURIComponent);
  let depth = parts.length;
  while (href.startsWith("../")) {
    if (depth-- === 0 || !dir.length) return;
    dir.pop();
    href = href.slice(3);
  }
  if (!href || /^(?:\/|~|file:)/i.test(href) || !fileHref(href, "link")) return;
  return { ...origin, href: [...dir, href].join("/") };
}

export function isMarkdown(path: string) {
  return /\.(?:md|markdown|mdown|mdx)$/i.test(path);
}

function sourceView(text: string, file: SideFile, jump: boolean) {
  const pre = el("pre", "side-source");
  const body = el("code");
  // One text node per token, rather than one DOM row per line in a large source file.
  const source = text.replace(/\r\n?/g, "\n");
  const lines = source.split("\n");
  const numbers = el(
    "span",
    "side-numbers",
    Array.from({ length: lines.length }, (_, i) => i + 1).join("\n"),
  );
  numbers.setAttribute("aria-hidden", "true");
  highlight(body, source, file.relative.split(".").pop() ?? "");
  pre.append(numbers, body);
  if (file.line) {
    const row = Math.min(file.line, lines.length) - 1;
    const column = Math.min((file.column ?? 1) - 1, lines[row].length);
    const selected = el("span", "side-selected");
    selected.setAttribute("aria-hidden", "true");
    selected.style.top = row + "lh";
    selected.dataset.line = String(row + 1);
    selected.dataset.column = String(column + 1);
    pre.prepend(selected);
    requestAnimationFrame(() => {
      const viewport = pre.parentElement;
      if (!viewport || !pre.isConnected) return;
      if (jump) viewport.scrollTop = selected.offsetTop - viewport.clientHeight / 3;
      // Let the browser measure tabs, surrogate pairs and wide characters.
      let offset = lines.slice(0, row).join("\n").length + (row ? 1 : 0) + column;
      const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const length = node.textContent?.length ?? 0;
        if (offset > length) {
          offset -= length;
          continue;
        }
        const range = document.createRange();
        range.setStart(node, offset);
        range.collapse(true);
        const x = range.getBoundingClientRect().left - pre.getBoundingClientRect().left;
        if (x > 0) {
          const marker = el("span", "side-column");
          marker.style.left = x + "px";
          selected.append(marker);
          if (jump) viewport.scrollLeft = Math.max(0, x - viewport.clientWidth * 0.55);
        }
        break;
      }
    });
  }
  return pre;
}

export function isPreviewable(path: string) {
  return isMarkdown(path) || /\.(?:csv|tsv|svg|ipynb)$/i.test(path);
}

// Keep the table bounded even for a file made entirely of delimiters.
export function delimitedRows(source: string, separator: "," | "\t") {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    clipped = false;
  const text = source.replace(/\r\n?/g, "\n");
  let cells = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === undefined) return null;
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        if (i + 1 < text.length && text[i + 1] !== separator && text[i + 1] !== "\n") return null;
      }
    } else if (c === '"' && !field) quoted = true;
    else if (c === separator || c === "\n" || c === undefined) {
      if (c === undefined && !row.length && !field && text.endsWith("\n")) break;
      if (row.length < 100) row.push(field);
      else clipped = true;
      field = "";
      if (c !== separator) {
        rows.push(row);
        cells += row.length;
        row = [];
        if (cells >= 10000 || rows.length >= 1000) {
          if (i + 1 < text.length) clipped = true;
          break;
        }
      }
    } else field += c;
  }
  return { rows, clipped };
}

export function tablePreview(text: string, separator: "," | "\t") {
  const parsed = delimitedRows(text, separator);
  if (!parsed) return el("div", "side-info", "따옴표를 확인하세요. 소스에서 원문을 볼 수 있어요.");
  const wrap = el("div", "side-table");
  if (parsed.clipped)
    wrap.append(el("div", "side-info", "표의 일부만 표시합니다. 소스에서 전체 내용을 확인하세요."));
  const table = el("table");
  const head = table.createTHead(),
    body = table.createTBody();
  parsed.rows.forEach((row, i) => {
    const tr = (i === 0 ? head : body).insertRow();
    tr.append(el("th", "", String(i + 1)));
    for (const field of row) tr.append(el(i === 0 ? "th" : "td", "", field));
  });
  wrap.append(table);
  return wrap;
}

function svgPreview(file: Extract<SideFile, { kind: "text" }>) {
  // SVG is always an image. Never add file markup or event attributes to the editor DOM.
  const failed = () =>
    el("div", "side-info", "SVG 미리보기를 표시할 수 없어요. 소스에서 내용을 확인하세요.");
  if (
    /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|<\s*(?:script|foreignObject)\b|\bon[a-z]+\s*=|\bhref\s*=\s*["'](?!#)|@import|url\s*\(\s*["']?(?![#'"])/i.test(
      file.text,
    )
  )
    return failed();
  const image = el("img", "side-image");
  image.alt = file.relative;
  image.onerror = () => image.replaceWith(failed());
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(file.text);
  return image;
}

function lines(value: unknown) {
  return typeof value === "string"
    ? value
    : Array.isArray(value) && value.every((s) => typeof s === "string")
      ? value.join("")
      : undefined;
}

// A notebook is a document. Never run a cell, a saved script, an HTML output,
// or a widget. Use the plain-text representation when several are available.
export function notebookCells(text: string) {
  try {
    const raw = JSON.parse(text);
    if (raw?.nbformat !== 4 || !Array.isArray(raw.cells)) return;
    const language =
      typeof raw.metadata?.language_info?.name === "string"
        ? String(raw.metadata.language_info.name).slice(0, 48)
        : "python";
    const cells: { kind: string; source: string; outputs: string[]; execution: string }[] = [];
    for (const cell of raw.cells.slice(0, 200)) {
      const source = lines(cell?.source);
      const kind = cell?.cell_type;
      if (source === undefined || !["markdown", "code", "raw"].includes(kind)) return;
      const outputs: string[] = [];
      if (kind === "code" && Array.isArray(cell.outputs)) {
        for (const output of cell.outputs.slice(0, 20)) {
          outputs.push(
            lines(output?.text) ??
              lines(output?.data?.["text/plain"]) ??
              lines(output?.traceback) ??
              "이 출력은 소스에서 확인하세요.",
          );
        }
        if (cell.outputs.length > 20) outputs.push("나머지 출력은 소스에서 확인하세요.");
      }
      cells.push({
        kind,
        source,
        outputs,
        execution: Number.isSafeInteger(cell.execution_count) ? String(cell.execution_count) : " ",
      });
    }
    return { cells, language, clipped: raw.cells.length > cells.length };
  } catch {
    return;
  }
}

function notebookPreview(text: string, source: FileSource, relative: string, follow: FollowFile) {
  const notebook = notebookCells(text);
  if (!notebook)
    return el("div", "side-info", "노트북 형식을 읽을 수 없어요. 소스에서 내용을 확인하세요.");
  if (!notebook.cells.length) return el("div", "side-info", "빈 노트북입니다.");
  const documentView = el("div", "side-notebook");
  for (const cell of notebook.cells) {
    const row = el("section", "notebook-cell");
    if (cell.kind === "markdown") {
      const copy = el("div", "prose");
      markdown(copy, cell.source);
      for (const button of copy.querySelectorAll<HTMLButtonElement>("button[data-file-href]")) {
        const child = documentLink(source, relative, button.dataset.fileHref!);
        if (!child) {
          button.replaceWith(button.textContent ?? "");
          continue;
        }
        bindDocumentLink(button, child, follow);
      }
      row.append(copy);
    } else {
      const pre = el("pre");
      const code = el("code");
      if (cell.kind === "code") {
        row.append(el("div", "cell-caption", "[" + cell.execution + "]  " + notebook.language));
        highlight(code, cell.source, notebook.language);
      } else code.textContent = cell.source;
      pre.append(code);
      row.append(pre);
      for (const output of cell.outputs) row.append(el("pre", "cell-result", output));
    }
    documentView.append(row);
  }
  if (notebook.clipped)
    documentView.append(el("div", "side-info", "나머지 셀은 소스에서 확인하세요."));
  return documentView;
}

export async function loadFileMedia(source: FileSource, mime: string, signal?: AbortSignal) {
  const target = "key" in source ? { key: source.key } : source;
  let ticket: string | undefined;
  let offset = 0;
  let size = 0;
  const parts: Blob[] = [];
  try {
    do {
      signal?.throwIfAborted();
      await requestSlot(() => !signal?.aborted);
      signal?.throwIfAborted();
      const chunk = await orca.plugin.request(
        "grid.fileMedia",
        ticket ? { ticket, offset } : { source: target },
      );
      if ("cancelled" in chunk) throw Error("cancelled");
      if (
        !/^[a-f0-9]{64}$/.test(chunk.ticket) ||
        chunk.offset !== offset ||
        !Number.isSafeInteger(chunk.size) ||
        chunk.size <= 0 ||
        chunk.size > 50 * 1024 * 1024 ||
        (ticket && (chunk.ticket !== ticket || chunk.size !== size)) ||
        !chunk.content ||
        chunk.content.length > 699052
      )
        throw Error("file_changed");
      ticket = chunk.ticket;
      size = chunk.size;
      signal?.throwIfAborted();
      const raw = atob(chunk.content);
      if (raw.length !== Math.min(512 * 1024, size - offset)) throw Error("file_changed");
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      if (!offset && mime.startsWith("image/"))
        mime = detectImageFileSignature(bytes)?.mimeType ?? mime;
      parts.push(new Blob([bytes]));
      offset += bytes.length;
    } while (offset < size);
    return new Blob(parts, { type: playableBrowserMediaMimeType(mime) });
  } finally {
    if (ticket && offset < size)
      void orca.plugin.request("grid.fileMedia", { ticket, cancel: true }).catch(() => {});
  }
}

function fileFallback(source: FileSource, message: string, browser = false) {
  const wrap = el("div", "side-info file-fallback");
  const issue = el("div", "file-open-issue");
  issue.setAttribute("role", "alert");
  const add = (caption: string, destination: "system" | "browser" | "finder") => {
    const button = el("button", "side-pdf", caption);
    button.type = "button";
    button.onclick = async (event) => {
      if (!event.isTrusted || button.disabled || !wrap.isConnected) return;
      button.disabled = true;
      issue.textContent = "";
      try {
        await fileRequest(source, destination);
      } catch (error) {
        issue.textContent = openFileError(error);
      } finally {
        button.disabled = false;
      }
    };
    wrap.append(button);
  };
  wrap.append(el("span", "", message));
  add("기본 앱으로 열기", "system");
  if (browser && "href" in source) add("Orca 브라우저에서 PDF 열기", "browser");
  add("Finder에서 보기", "finder");
  wrap.append(issue);
  return wrap;
}

function filePreview(file: Extract<SideFile, { kind: "unsupported" }>, source: FileSource) {
  if (file.reason === "private") return el("div", "side-info", messages.private);
  const media = filePreviewForPath(file.relative);
  if (!media || media.mimeType === "image/svg+xml")
    return fileFallback(source, messages[file.reason]);
  return fileSurface("file-media", (root, signal) => {
    root.append(el("div", "side-info", "불러오는 중…"));
    const fail = (error?: unknown) => {
      if (signal.aborted) return;
      const large = (error as { code?: string })?.code === "too_large";
      root.replaceChildren(
        fileFallback(source, large ? messages.large : "파일을 미리 볼 수 없어요.", !!file.pdf),
      );
    };
    void loadFileMedia(source, media.mimeType, signal)
      .then((blob) => {
        if (signal.aborted) return;
        if (media.kind === "pdf") {
          root.addEventListener("grid-preview-failed", () => fail(), { signal, once: true });
          root.replaceChildren(pdfViewer(blob, file.relative));
          return;
        }
        const url = URL.createObjectURL(blob);
        const view = media.kind === "image" ? el("img", "side-image") : el(media.kind);
        if (view instanceof HTMLImageElement) view.alt = file.relative;
        else {
          view.controls = true;
          view.preload = "metadata";
          view.setAttribute("aria-label", file.relative);
          if (view instanceof HTMLVideoElement) view.playsInline = true;
        }
        const release = () => {
          view.onerror = null;
          if (view instanceof HTMLMediaElement) view.pause();
          view.removeAttribute("src");
          if (view instanceof HTMLMediaElement) view.load();
          URL.revokeObjectURL(url);
        };
        signal.addEventListener("abort", release, { once: true });
        view.onerror = () => {
          signal.removeEventListener("abort", release);
          release();
          fail();
        };
        view.src = url;
        root.replaceChildren(view);
      })
      .catch(fail);
  });
}

function bindDocumentLink(button: HTMLButtonElement, child: FileSource, follow: FollowFile) {
  const showError = (error: unknown) => {
    button.title = openFileError(error);
    const line = el("span", "file-link-error", button.title);
    line.setAttribute("role", "alert");
    button.after(line);
    setTimeout(() => line.remove(), 5000);
  };
  const open = (event: MouseEvent | KeyboardEvent) =>
    activateFile(event, button, child, {
      direct: true,
      editor: (_, hint) => follow(child, hint),
      fail: showError,
    });
  button.addEventListener("keydown", (event) => {
    if (fileShortcut(event)) open(event);
  });
  for (const type of ["click", "auxclick", "contextmenu"] as const)
    button.addEventListener(type, open);
}

export const sidePreviewCss =
  pdfViewerCss +
  `
.side-markdown details{margin-block:12px}
.side-markdown details>summary{display:list-item;cursor:pointer;font-weight:550}
.side-markdown details>summary::-webkit-details-marker{display:inline}
.side-markdown details>summary::marker{color:var(--muted)}
.file-pane .side-notebook{padding:14px}
.file-pane .notebook-cell+.notebook-cell{margin-top:16px}
.file-pane .notebook-cell pre{padding:10px 12px;background:var(--code-bg);border:1px solid var(--code-line);border-radius:8px;white-space:pre;overflow:auto;max-height:42vh}
.file-pane .notebook-cell pre.cell-result{border:0;background:none;white-space:pre-wrap;overflow-wrap:anywhere;max-height:28vh}
.file-pane .cell-caption{padding:0 0 5px;color:var(--muted);font:12px var(--code-font);white-space:pre-wrap}
:is(.file-pane,.attachment-preview) .side-table table{font:12px/1.5 var(--code-font);min-width:100%;width:max-content;text-align:left;white-space:pre-wrap}
:is(.file-pane,.attachment-preview) .side-table :is(th,td){max-width:36ch;overflow-wrap:anywhere;vertical-align:top;border-bottom:1px solid var(--line);border-right:1px solid var(--line);padding:5px 10px}
:is(.file-pane,.attachment-preview) .side-table :is(th,td):first-child{position:sticky;left:0;text-align:right;color:var(--muted);min-width:4ch}
:is(.file-pane,.attachment-preview) .side-table th{background:var(--hover);font-weight:500}
:is(.file-pane,.attachment-preview) .side-table thead{position:sticky;top:0;z-index:2}
.file-pane .file-fallback{display:flex;flex-direction:column;align-items:center;gap:8px;min-height:100%;justify-content:center;font-size:13px}
.file-pane .file-open-issue{font-size:12px}
.file-pane .file-link-error{color:var(--danger);font-size:12px;margin-inline-start:6px}
.file-media{display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:0}
.file-media :is(audio,video){width:100%;max-height:100%;object-fit:contain}
.file-media audio{max-width:480px}
.file-pane .side-pdf{border:1px solid var(--line);white-space:normal;padding:6px 10px}
`;

const messages = {
  private: "이 파일은 Grid에서 미리 볼 수 없어요.",
  large: "파일이 커서 미리 볼 수 없어요.",
  binary: "미리보기를 지원하지 않는 파일 형식이에요.",
};

export function renderSideFile(
  file: SideFile,
  formatted: boolean,
  source: FileSource,
  jump: boolean,
  follow: FollowFile,
) {
  if (file.kind === "unsupported") return filePreview(file, source);
  if (file.kind === "image") {
    const image = el("img", "side-image");
    image.alt = file.relative;
    image.src = "data:" + file.mime + ";base64," + file.content;
    image.onerror = () => image.replaceWith(el("div", "side-info", "이미지를 표시할 수 없어요."));
    return image;
  }
  if (!file.text) return el("div", "side-info", "빈 파일입니다.");
  if (!formatted) return sourceView(file.text, file, jump);
  if (/\.ipynb$/i.test(file.relative))
    return notebookPreview(file.text, source, file.relative, follow);
  if (/\.svg$/i.test(file.relative)) return svgPreview(file);
  if (/\.[ct]sv$/i.test(file.relative))
    return tablePreview(file.text, /\.tsv$/i.test(file.relative) ? "\t" : ",");
  return markdownPreview(file.text, { source, relative: file.relative, follow });
}

export function markdownPreview(
  text: string,
  context?: { source: FileSource; relative: string; follow: FollowFile },
) {
  const prose = el("div", "prose side-markdown");
  markdown(prose, text, "file");
  if (!context || "key" in context.source) {
    for (const button of prose.querySelectorAll("button[data-file-href]"))
      button.replaceWith(button.textContent ?? "");
    return prose;
  }
  const { source, relative, follow } = context;
  // A document provides a base directory for parent links. Chat itself does not.
  for (const link of prose.querySelectorAll<HTMLSpanElement>('span[title^="../"]')) {
    if (documentLink(source, relative, link.title))
      link.replaceWith(fileButton(link.textContent ?? link.title, link.title));
  }
  const pictures = new Map<string, { buttons: HTMLButtonElement[]; ref: FileSource }>();
  let remaining = 4;
  for (const button of prose.querySelectorAll<HTMLButtonElement>("button[data-file-href]")) {
    const href = button.dataset.fileHref!;
    const child = documentLink(source, relative, href);
    if (!child) {
      button.replaceWith(button.textContent ?? "");
      continue;
    }
    if (
      remaining > 0 &&
      button.hasAttribute("data-markdown-image") &&
      !/^(?:~|\/|file:)/i.test(href) &&
      /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(href)
    ) {
      remaining--;
      const existing = pictures.get(href);
      if (existing) existing.buttons.push(button);
      else pictures.set(href, { buttons: [button], ref: child });
    }
    button.onclick = null;
    bindDocumentLink(button, child, follow);
  }
  if (pictures.size)
    queueMicrotask(async () => {
      for (const { buttons, ref } of pictures.values()) {
        if (!prose.isConnected) return;
        try {
          const pic = await loadSideFile(ref);
          if (!prose.isConnected || pic.kind !== "image") continue;
          const img = el("img");
          img.src = "data:" + pic.mime + ";base64," + pic.content;
          await img.decode();
          for (const button of buttons) {
            if (!button.isConnected) continue;
            const tile = img.parentNode ? (img.cloneNode() as HTMLImageElement) : img;
            tile.alt = button.textContent ?? "";
            button.classList.add("side-picture");
            button.replaceChildren(tile);
          }
        } catch {
          // Keep the explicit file link when an embedded local image is unavailable.
        }
      }
    });
  return prose;
}
