import { element as el } from "./markdown";
import { imageStrip, preview, type ImageRef } from "./images";
import { button } from "./view";
import { fileIcon, glyph } from "./glyph";
import { isMarkdown, markdownPreview, pdfViewer, tablePreview } from "./side-file";
import { highlight } from "./syntax";
import { openFileError } from "./file-links";
import {
  assertRasterImagePreviewWithinLimits,
  filePreviewForPath,
  nativeChatAttachmentPreviewKind,
  playableBrowserMediaMimeType,
  RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES,
  textOnlyLabelsCopiedFiles,
} from "./native-file-links.mjs";
import { shouldAttachText, TEXT_LIMIT } from "./composer-input";

export type Attachment =
  | { kind: "stored"; index: number; name: string; key?: string }
  | { kind: "existing"; index: number; ref: ImageRef }
  | { kind: "new"; file: File; pastedText?: true };

const composers = new WeakMap<
  HTMLTextAreaElement,
  {
    queued: boolean;
    unavailable: () => boolean;
    paste: (event: ClipboardEvent) => void;
    drop: (data: DataTransfer) => void;
  }
>();

const MiB = 1024 * 1024;
type OpenCopy = () => Promise<unknown>;
export const draftFiles = new WeakMap<
  HTMLButtonElement,
  { file: File; show: (open?: OpenCopy) => void }
>();
const inlineTypes = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
]);

function imageType(file: File) {
  return inlineTypes.get(file.name.match(/\.([a-z]+)$/i)?.[1].toLowerCase() ?? "");
}

const checkedImages = new WeakMap<File, Promise<boolean>>();
function canPreviewImage(file: File, type: string) {
  const checked = checkedImages.get(file);
  if (checked) return checked;
  const result = file
    .slice(0, RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES)
    .arrayBuffer()
    .then((bytes) => {
      assertRasterImagePreviewWithinLimits(new Uint8Array(bytes), type);
      return true;
    })
    .catch(() => false);
  checkedImages.set(file, result);
  return result;
}

function fileChip(name: string) {
  const chip = button("파일 열기 · " + name, "attachment-file");
  chip.setAttribute("aria-haspopup", "dialog");
  chip.replaceChildren(glyph(fileIcon), el("span", "clip", name));
  return chip;
}

function storedAttachment({ name, key }: Extract<Attachment, { kind: "stored" }>) {
  if (!key) return el("span", "attachment-file clip", name);
  const chip = fileChip(name);
  chip.dataset.attachmentKey = key;
  chip.dataset.attachmentName = name;
  return chip;
}

function draftPreview(file: File, openCopy?: OpenCopy) {
  const view = el("dialog", "attachment-preview");
  view.setAttribute("aria-label", file.name);
  const panel = el("div", "attachment-panel");
  const head = el("header");
  const close = button("닫기", "attachment-preview-close", "close");
  close.autofocus = true;
  close.onclick = () => view.close();
  head.append(glyph(fileIcon), el("span", "clip", file.name), close);
  const body = el("div", "attachment-content");
  panel.append(head, body);
  view.append(panel);
  view.onclick = (e) => {
    if (e.target === view) view.close();
  };
  view.onkeydown = (e) => e.stopPropagation();
  view.onclose = () => view.remove();
  document.body.append(view);
  view.showModal();
  const unavailable = () => {
    const label = el("p", "", "이 파일은 여기서 미리 볼 수 없어요.");
    body.replaceChildren(label);
    if (!openCopy) {
      label.append(" Finder에서 원본을 기본 앱으로 여세요.");
      return;
    }
    const open = button("기본 앱으로 열기", "attachment-open");
    open.textContent = "기본 앱으로 열기";
    const notice = el("span", "", "이 Mac에 저장한 첨부 사본을 엽니다.");
    open.onclick = async (event) => {
      if (!event.isTrusted || !view.open || open.disabled) return;
      open.disabled = true;
      try {
        await openCopy();
        view.close();
      } catch (error) {
        notice.textContent = openFileError(error);
        notice.setAttribute("role", "alert");
      } finally {
        open.disabled = false;
      }
    };
    label.append(open, notice);
  };
  const kind = nativeChatAttachmentPreviewKind(file.name);
  const media = filePreviewForPath(file.name);
  if (media?.kind === "pdf") {
    const viewer = pdfViewer(file, file.name);
    body.append(viewer);
    viewer.focus({ preventScroll: true });
  } else if (media) {
    const mime = playableBrowserMediaMimeType(media.mimeType);
    const url = URL.createObjectURL(file.slice(0, file.size, mime));
    const player = media.kind === "image" ? el("img") : el(media.kind);
    if (player instanceof HTMLImageElement) {
      player.alt = file.name;
      player.draggable = false;
      void canPreviewImage(file, mime).then((allowed) => {
        if (!view.open) return;
        if (allowed) player.src = url;
        else unavailable();
      });
    } else {
      player.controls = true;
      player.preload = "metadata";
      player.src = url;
    }
    player.onerror = unavailable;
    body.append(player);
    view.addEventListener(
      "close",
      () => {
        player.onerror = null;
        if (player instanceof HTMLMediaElement) {
          player.pause();
          player.removeAttribute("src");
          player.load();
        }
        URL.revokeObjectURL(url);
      },
      { once: true },
    );
  } else if (kind === "text" || kind === "csv") {
    body.setAttribute("aria-busy", "true");
    void file
      .slice(0, MiB)
      .arrayBuffer()
      .then((bytes) => {
        if (!view.open) return;
        const clipped = file.size > MiB;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: clipped });
        if (/(?![\t\r\n])\p{Cc}/u.test(text)) return unavailable();
        if (clipped) body.append(el("p", "", "파일의 처음 1MiB만 표시합니다."));
        if (isMarkdown(file.name) && !clipped) {
          body.classList.add("transcript");
          body.append(markdownPreview(text));
        } else if (kind === "csv" && !clipped) {
          body.append(tablePreview(text, /\.tsv$/i.test(file.name) ? "\t" : ","));
        } else {
          const source = el("pre");
          highlight(source, text, file.name.split(".").at(-1) ?? "");
          body.append(source);
        }
      })
      .catch(unavailable)
      .finally(() => body.removeAttribute("aria-busy"));
  } else unavailable();
  return view;
}

function attachmentError(items: Attachment[], imagesOnly: boolean) {
  if (items.length > 64) return "파일은 한 번에 64개까지 첨부할 수 있어요.";
  let images = 0;
  let bytes = 0;
  for (const item of items) {
    if (item.kind === "stored") continue;
    if (item.kind === "existing") {
      images++;
      continue;
    }
    const { file } = item;
    if (
      !file.name.trim() ||
      file.name === "." ||
      file.name === ".." ||
      /[\\/\x00-\x1f\x7f]/.test(file.name)
    )
      return "첨부할 파일 이름을 확인해 주세요.";
    if (new TextEncoder().encode(file.name).length > 200)
      return "파일 이름을 200바이트 이내로 줄인 뒤 다시 첨부하세요.";
    if (imageType(file)) images++;
    else if (imagesOnly) return "PNG, JPEG, GIF, WebP 이미지만 첨부할 수 있어요.";
    if (file.size > 50 * MiB) return "파일 하나의 크기는 50MiB까지 허용됩니다.";
    bytes += file.size;
  }
  if (images > 20) return "이미지는 한 번에 20개까지 첨부할 수 있어요.";
  if (bytes > 64 * MiB) return "한 메시지의 첨부 파일은 합계 64MiB를 넘을 수 없어요.";
}

export function createAttachments(
  input: HTMLTextAreaElement,
  dropZone: HTMLElement,
  onChange: () => void,
  options: { imagesOnly?: boolean } = {},
) {
  const events = new AbortController();
  const { signal } = events;
  const attach = button("파일 첨부", "attachment-trigger", "plus");
  const node = el("div", "attachment-list");
  node.dataset.nativeChatComposerAttachments = "";
  const tiles = el("div", "attachment-tiles");
  const warning = el("div", "attachment-warning");
  warning.setAttribute("role", "alert");
  node.append(tiles, warning);
  node.hidden = true;
  const urls = new Set<string>();
  let selection: Attachment[] = [];
  let dialog: HTMLDialogElement | undefined;
  let picker: HTMLInputElement | undefined;
  function unavailable() {
    return signal.aborted || attach.disabled || input.disabled || input.readOnly;
  }

  const queued = dropZone.classList.contains("queue-compose");
  const limit = queued ? Infinity : TEXT_LIMIT;
  function report(text = "") {
    if (input.value.length > limit)
      text += (text ? " " : "") + "메시지가 16,000자를 넘어요. 줄이거나 파일로 첨부하세요.";
    if (warning.textContent !== text) warning.textContent = text;
    if (warning.hidden !== !text) warning.hidden = !text;
    if (tiles.hidden !== !selection.length) tiles.hidden = !selection.length;
    const hidden = !text && !selection.length;
    if (node.hidden !== hidden) node.hidden = hidden;
  }

  function clear() {
    dialog?.close();
    dialog?.remove();
    dialog = undefined;
    tiles.replaceChildren();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }

  function show(view: HTMLDialogElement | undefined) {
    if (!view) return;
    dialog = view;
    view.addEventListener(
      "close",
      () => {
        if (dialog === view) dialog = undefined;
      },
      { once: true },
    );
  }

  function newAttachment({ file, pastedText }: Extract<Attachment, { kind: "new" }>) {
    const type = imageType(file);
    const chip = fileChip(file.name);
    const bind = (button: HTMLButtonElement, open: (openCopy?: OpenCopy) => void) => {
      const display = (openCopy?: OpenCopy) => {
        if (!dialog?.open && button.isConnected) open(openCopy);
      };
      if (!pastedText) draftFiles.set(button, { file, show: display });
      button.onclick = (event) => {
        if (event.isTrusted && !event.defaultPrevented) display();
      };
    };
    bind(chip, (openCopy) => show(draftPreview(file, openCopy)));
    if (!type) return chip;
    const thumb = button("이미지 보기 · " + file.name, "attachment-thumb");
    thumb.setAttribute("aria-haspopup", "dialog");
    thumb.setAttribute("aria-busy", "true");
    thumb.disabled = true;
    const image = el("img");
    image.alt = file.name;
    image.draggable = false;
    image.onload = () => {
      thumb.classList.add("image-tile");
      thumb.removeAttribute("aria-busy");
      thumb.disabled = false;
    };
    image.onerror = () => thumb.replaceWith(chip);
    void canPreviewImage(file, type).then((allowed) => {
      if (!tiles.contains(thumb)) return;
      if (!allowed) return thumb.replaceWith(chip);
      const url = URL.createObjectURL(file.slice(0, file.size, type));
      urls.add(url);
      image.src = url;
    });
    thumb.replaceChildren(image);
    bind(thumb, () => show(preview(thumb)));
    return thumb;
  }

  function draw() {
    clear();
    report();
    selection.forEach((item, index) => {
      const tile = el("div", "attachment-item");
      const preview =
        item.kind === "existing"
          ? imageStrip([item.ref])
          : item.kind === "stored"
            ? storedAttachment(item)
            : newAttachment(item);
      const remove = button("첨부파일 삭제", "attachment-remove", "close");
      remove.disabled = attach.disabled;
      remove.onclick = () => {
        if (unavailable()) return;
        selection.splice(index, 1);
        draw();
        input.focus({ preventScroll: true });
        onChange();
      };
      tile.append(preview, remove);
      tiles.append(tile);
    });
  }

  function add(files: File[], pastedText?: File): boolean {
    if (unavailable() || !files.length) return false;
    const next: Attachment[] = selection.concat(
      files.map((file) => ({
        kind: "new",
        file,
        ...(file === pastedText ? { pastedText: true as const } : {}),
      })),
    );
    const error = attachmentError(next, !!options.imagesOnly);
    if (error) {
      report(error);
      return false;
    }
    selection = next;
    draw();
    tiles.scrollTop = tiles.scrollHeight;
    input.focus({ preventScroll: true });
    onChange();
    return true;
  }

  function cancelPicker() {
    picker?.remove();
    picker = undefined;
  }
  attach.onclick = (event) => {
    if (!event.isTrusted || unavailable()) return;
    cancelPicker();
    const field = el("input", "attachment-picker");
    picker = field;
    field.type = "file";
    field.hidden = true;
    field.multiple = true;
    if (options.imagesOnly) field.accept = Array.from(new Set(inlineTypes.values())).join(",");
    field.onchange = () => {
      if (picker !== field) return;
      const files = Array.from(field.files ?? []);
      cancelPicker();
      add(files);
    };
    field.oncancel = () => {
      if (picker === field) cancelPicker();
    };
    node.append(field);
    field.click();
  };

  let serial = 0;
  function insert(text: string, inputType: "insertFromPaste" | "insertFromDrop") {
    input.focus({ preventScroll: true });
    input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data: text }));
  }

  function stageText(event: Event, text: string, files: File[] = []) {
    if (!text || event.defaultPrevented || !event.cancelable || input.readOnly || input.disabled)
      return false;
    const retained = input.value.length - (input.selectionEnd - input.selectionStart);
    if (!shouldAttachText(text, retained, limit)) return false;
    event.preventDefault();
    event.stopPropagation();
    // A paste adds a local file without uploading or replacing the current draft.
    const name = "붙여넣은 텍스트" + (serial ? " " + (serial + 1) : "") + ".txt";
    const file = new File([text], name, { type: "text/plain;charset=utf-8" });
    if (add([...files, file], file)) {
      serial++;
      return true;
    }
    // Even a disabled attachment control must not lose the tail of the text.
    // Keep selected draft text too when the expected file could not be staged.
    const at = input.selectionEnd;
    input.setRangeText(text, at, at, "end");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    report(
      files.length
        ? "파일을 첨부할 수 없어 텍스트만 입력창에 넣었어요."
        : "파일을 첨부할 수 없어 입력창에 원문을 넣었어요.",
    );
    return true;
  }

  function paste(event: ClipboardEvent) {
    const data = event.clipboardData;
    if (!data || event.defaultPrevented || input.readOnly || input.disabled) return;
    const files = Array.from(data.files);
    const raw = data.getData("text/plain");
    const names = files.map((file) => file.name);
    const text = textOnlyLabelsCopiedFiles(raw, names) ? "" : raw;
    if (stageText(event, text, files) || (!files.length && (event.target === input || !text)))
      return;
    event.preventDefault();
    event.stopPropagation();
    if (text) insert(text, "insertFromPaste");
    add(files);
  }

  function drop(data: DataTransfer) {
    if (unavailable()) return;
    if (Array.from(data.items).some((item) => item.webkitGetAsEntry?.()?.isDirectory))
      return report("폴더 대신 파일을 선택하세요.");
    add(Array.from(data.files));
  }

  const own = { queued, unavailable, paste, drop };
  composers.set(input, own);
  function destination(target: EventTarget | null) {
    if (!(target instanceof Element)) return;
    if (target === input) return own;
    if (target.closest("input,textarea,[contenteditable=true]")) return;
    const current = document.activeElement;
    if (
      !target.closest(".compose,.queue-compose") &&
      current instanceof HTMLTextAreaElement &&
      dropZone.contains(current)
    )
      return composers.get(current);
    return own;
  }
  dropZone.addEventListener("paste", (event) => destination(event.target)?.paste(event), {
    signal,
  });
  input.addEventListener(
    "beforeinput",
    (event) => {
      if (
        event.isComposing ||
        !event.data ||
        event.data.length <= 1 ||
        !["insertText", "insertFromPaste", "insertFromDrop", "insertReplacementText"].includes(
          event.inputType,
        )
      )
        return;
      stageText(event, event.data);
    },
    { signal },
  );
  input.addEventListener("input", () => report(), { signal });

  const overlay = el("div", "attachment-drop");
  overlay.dataset.nativeChatDropOverlay = "true";
  const banner = el("div");
  const label = el("span");
  banner.append(
    glyph("m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.5-8.5"),
    label,
    el("small", "", "메시지에 파일이 추가됩니다."),
  );
  overlay.append(banner);
  const leave = () => overlay.remove();
  const drag = (event: DragEvent) => {
    const data = event.dataTransfer;
    if (!data) return;
    if (!data.types.includes("Files")) {
      if (
        event.target !== input &&
        destination(event.target) === own &&
        data.types.includes("text/plain") &&
        !input.disabled &&
        !input.readOnly
      ) {
        event.preventDefault();
        data.dropEffect = "copy";
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const receiver = destination(event.target);
    if (!receiver || receiver.unavailable()) {
      data.dropEffect = "none";
      return leave();
    }
    data.dropEffect = "copy";
    if (!overlay.isConnected) {
      const pane = dropZone.closest(".pane") ?? dropZone;
      pane.querySelector(":scope > .attachment-drop")?.remove();
      pane.append(overlay);
    }
    const title = receiver.queued ? "이 메시지에 파일 첨부" : "이 채팅에 파일 첨부";
    if (label.textContent !== title) label.textContent = title;
  };
  document.addEventListener("drop", leave, { capture: true, signal });
  document.addEventListener("dragend", leave, { capture: true, signal });
  dropZone.addEventListener("dragenter", drag, { signal });
  dropZone.addEventListener("dragover", drag, { signal });
  dropZone.addEventListener(
    "dragleave",
    (event) => {
      if (!(event.relatedTarget instanceof Node && dropZone.contains(event.relatedTarget))) leave();
    },
    { signal },
  );
  dropZone.addEventListener(
    "drop",
    (event) => {
      const data = event.dataTransfer;
      if (!data || event.defaultPrevented) return;
      const receiver = destination(event.target);
      if (!data.types.includes("Files")) {
        if (receiver !== own) return;
        const text = data.getData("text/plain");
        if (
          stageText(event, text) ||
          !text ||
          input.disabled ||
          input.readOnly ||
          event.target === input
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        insert(text, "insertFromDrop");
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      receiver?.drop(data);
    },
    { signal },
  );

  return {
    node,
    button: attach,
    items: () => selection.slice(),
    setDisabled(disabled: boolean) {
      if (signal.aborted || attach.disabled === disabled) return;
      attach.disabled = disabled;
      if (disabled) {
        cancelPicker();
        leave();
      }
      tiles
        .querySelectorAll<HTMLButtonElement>(".attachment-remove")
        .forEach((b) => (b.disabled = disabled));
    },
    reset(items: Attachment[]) {
      if (signal.aborted) return;
      cancelPicker();
      leave();
      selection = items.slice();
      draw();
    },
    dispose() {
      composers.delete(input);
      events.abort();
      attach.disabled = true;
      cancelPicker();
      leave();
      clear();
      selection = [];
      node.hidden = true;
    },
  };
}

export const attachmentsCss = `
.attachment-trigger{flex:none;width:32px;height:32px;color:var(--muted);padding:0;border-radius:8px}
.attachment-trigger svg{width:16px;height:16px;stroke-width:2}
.attachment-drop{position:absolute;inset:0;z-index:30;display:grid;place-items:center;background:color-mix(in srgb,var(--chat-canvas) 80%,transparent);pointer-events:none}
.attachment-drop>div{display:flex;flex-direction:column;align-items:center;gap:4px;padding:20px min(32px,6%);border:1px dashed color-mix(in srgb,var(--fg) 30%,transparent);border-radius:12px;background:var(--bg);box-shadow:0 6px 20px #0001;font:500 14px/20px var(--app-font)}
.attachment-drop svg{background:var(--hover);width:36px;height:36px;padding:9px;border-radius:50%;margin-bottom:4px}
.attachment-drop small{color:var(--muted);font:400 12px/16px var(--app-font)}
.attachment-list{min-width:0;overflow-wrap:anywhere}
.attachment-tiles{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:6px 7px 8px 4px;max-height:min(198px,max(72px,30cqh));overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.attachment-item{position:relative;flex:none;max-width:100%}
.attachment-thumb,.attachment-item .image-tile{display:flex;flex:none;align-items:center;height:56px;padding:0;border:1px solid var(--line);border-radius:8px;background:var(--chat-canvas);overflow:hidden}
.attachment-list .attachment-item .image-strip{margin:0}
.attachment-thumb,.attachment-item .image-strip .image-tile{width:56px;height:56px;cursor:zoom-in}
.attachment-thumb:enabled:hover{border-color:var(--accent)}
.attachment-thumb img{width:100%;height:100%;object-fit:cover}
.attachment-file{max-width:min(100%,18rem);gap:4px;padding:0 10px 0 6px;border:1px solid var(--line);border-radius:999px;font:500 12px/16px var(--app-font);background:var(--orca-secondary,var(--hover));color:var(--muted)}
.attachment-file svg{width:12px;height:12px}
.attachment-item .attachment-remove{display:flex;position:absolute;top:-6px;right:-6px;width:16px;height:16px;min-width:0;min-height:0;padding:0;border-radius:50%;border:1px solid var(--line);background:var(--chat-canvas);color:var(--muted);box-shadow:0 1px 2px #0000000d}
.attachment-remove svg{width:12px;height:12px;stroke-width:2}
.attachment-warning{color:var(--danger);font-size:12px;padding:4px 6px}
.attachment-preview{background:transparent;border:none;width:100%;height:100%;max-width:none;max-height:none;padding:0;margin:0}
.attachment-preview[open]{display:grid;place-items:center;color:var(--fg)}
.attachment-preview::backdrop{background:rgb(0 0 0 / 55%)}
.attachment-panel{display:flex;flex-direction:column;height:min(88vh,100vh - 32px);width:min(72rem,100vw - 32px);background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow:hidden;box-shadow:0 10px 40px #0002}
.attachment-panel header{display:flex;align-items:center;flex:none;gap:8px;padding:0 12px 0 14px;height:44px;font-weight:500;border-bottom:1px solid var(--line)}
.attachment-panel header svg{width:16px;height:16px;color:var(--muted)}
.attachment-preview-close{margin-left:auto;padding:6px}
.attachment-content{display:flex;flex:1;min-height:0;flex-direction:column;overflow:auto;overscroll-behavior:contain}
.attachment-content.transcript{max-width:none;margin:0;padding:18px clamp(16px,5%,42px) 42px}
.attachment-content .side-markdown{width:100%;max-width:52rem;margin-inline:auto}
.attachment-content>p{margin:auto;padding:24px;font-size:14px;text-align:center;color:var(--muted)}
.attachment-content .attachment-open{margin:12px auto 6px;padding:5px 12px;border:1px solid var(--line);font-size:13px}
.attachment-content .attachment-open+span{display:block;font-size:12px}
.attachment-content>pre{margin:0;padding:12px 16px;font:13px/1.55 var(--code-font);white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4}
.attachment-content :is(img,audio,video){margin:auto;max-width:100%;max-height:100%;object-fit:contain}
.attachment-content audio{width:min(90%,32rem)}
@container(max-width:340px){.attachment-trigger{width:26px;height:26px}}
`;
