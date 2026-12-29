import { imageReference, diagram, formula } from "./md-media";
export { setMarkdownContext, markdownCss } from "./md-media";
import { copyText } from "./clipboard";
import { highlight } from "./syntax";
import { appendPlainText } from "./streaming-text";
import { detectedFiles, fileHref } from "./file-links";

export function webLink(raw: string) {
  if (!/^https?:\/\//i.test(raw) || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    return parsed.hostname && !parsed.username && !parsed.password ? parsed.href : null;
  } catch {
    return null;
  }
}

export function fileButton(label: string, href: string) {
  const button = element("button", "md-link md-file", label);
  button.type = "button";
  button.dataset.fileHref = href;
  button.title = href;
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("role", "link");
  return button;
}

function linkLabel(label: string, url: string) {
  const target = webLink(url);
  const href = !target && fileHref(url, "link");
  if (href) return fileButton(label, href);
  if (!target || !globalThis.orca?.shell?.openExternal) {
    const plain = element("span", "", label);
    plain.title = url;
    return plain;
  }
  const link = element("button", "md-link", label);
  link.type = "button";
  link.title = target;
  link.setAttribute("role", "link");
  link.onclick = async (event) => {
    if (!event.isTrusted) return;
    try {
      await orca.shell?.openExternal(target);
    } catch {
      link.title = "외부 브라우저를 열 수 없습니다. " + target;
      window.getSelection()?.selectAllChildren(link);
    }
  };
  return link;
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function prose(el: HTMLElement, text: string) {
  for (const part of detectedFiles(text))
    el.append(part.href ? fileButton(part.text, part.href) : part.text);
}

function inline(el: HTMLElement, text: string) {
  const patterns =
    /`([^`\n]+)`|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|!?\[([^\]\n]{0,300})\]\(((?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\)){1,4096})\)|\*([^*\n]+)\*|(\bhttps?:\/\/[^\s<>"'\x60]+)|((?<![\\$])(?:\$\$[^$\n]+\$\$|\$(?![\s$])(?:\\.|[^$\\\n])+(?<!\s)\$(?![\d$]))|(?<!\\)\\\([^\n]+?\\\)|(?<!\\)\\\[[^\n]+?\\\])/gi;
  let cursor = 0;
  for (const match of text.matchAll(patterns)) {
    prose(el, text.slice(cursor, match.index));
    const [raw, code, bold, strike, label, url, italic, plain, math] = match;
    if (math) el.append(formula(math));
    else if (plain) {
      const target = plain
        .replace(/[.,;!?\]}。]+$/, "")
        .replace(/\)$/, plain.includes("(") ? ")" : "");
      el.append(linkLabel(target, target), plain.slice(target.length));
    } else if (url !== undefined) {
      const name = label.replace(/^\x60([^\x60]+)\x60$/, "$1");
      const destination = url.trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, "");
      const link = linkLabel(name || destination.split("/").at(-1) || "이미지", destination);
      if (raw.startsWith("!") && link instanceof HTMLButtonElement && link.dataset.fileHref)
        imageReference(link, link.dataset.fileHref);
      el.append(link);
    } else {
      const tag = code ? "code" : bold ? "strong" : strike ? "s" : "em";
      const child = element(tag);
      if (code) {
        const href = fileHref(code, "code");
        child.append(href ? fileButton(code, href) : code);
      } else inline(child, bold || strike || italic);
      el.append(child);
    }
    cursor = match.index! + raw.length;
  }
  prose(el, text.slice(cursor));
}

const copyCodeLabel = "복사";

export function canKeepMarkdown(body: HTMLElement) {
  if (
    !body.firstChild ||
    body.querySelector(
      ".plain-block, .md-formula, [data-markdown-image], .md-link:not(.md-file), [aria-busy]",
    )
  ) return false;
  for (const bar of body.querySelectorAll(".md-bar")) {
    if (
      bar.firstChild?.textContent?.toLowerCase() === "mermaid" ||
      bar.lastChild?.textContent !== copyCodeLabel
    ) return false;
  }
  return true;
}

function codeBlock(text: string, language: string, closed: boolean) {
  const kind = language.toLowerCase();
  if (closed && kind === "math") return { node: formula("$$" + text + "$$", true) };
  const section = element("div", "md-block");
  const bar = element("div", "md-bar");
  const copy = element("button", "", copyCodeLabel);
  copy.type = "button";
  copy.setAttribute("aria-label", "코드 복사");
  const pre = element("pre");
  const code = element("code");
  const update = highlight(code, text, language);
  copy.onmousedown = (e) => e.preventDefault();
  copy.onclick = (e) => {
    if (!e.isTrusted) return;
    if (copyText(code.textContent ?? "")) {
      copy.textContent = "복사됨";
    } else {
      const selection = window.getSelection();
      selection?.selectAllChildren(code);
      copy.textContent = selection ? "선택됨 · 복사 키 사용" : "직접 선택해 주세요";
    }
    setTimeout(() => {
      copy.textContent = copyCodeLabel;
    }, 2000);
  };
  bar.append(element("span", "", language || "코드"), copy);
  pre.append(code);
  section.append(bar, pre);
  if (closed && kind === "mermaid")
    void diagram(section, bar, pre, text).catch(() => {
      /* Keep invalid diagrams in source mode. */
    });
  return { node: section, update: kind === "math" || kind === "mermaid" ? undefined : update };
}

function fenceEnd(lines: string[], index: number, marker: string) {
  while (index < lines.length && !lines[index].trimStart().startsWith(marker)) index++;
  return index;
}

function cells(line: string) {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((s) => s.trim());
}

function tableRow(parent: Element, tag: "th" | "td", line: string) {
  const row = element("tr");
  for (const value of cells(line)) {
    const cell = element(tag);
    inline(cell, value);
    row.append(cell);
  }
  parent.append(row);
}

const maxMarkdownLength = 100000;
const maxLineLength = 10000;
const previewMaxLength = 1024 * 1024;
const previewMaxLines = 16384;
type BlockStart = {
  line: number;
  children: number;
  tail?: { node: Element; children: number; row?: string };
  fence?: { marker: string; update: (text: string) => void };
};
const resumeAt = new WeakMap<HTMLElement, BlockStart>();
const embedded = new WeakMap<HTMLElement, ReadonlyMap<number, HTMLElement>>();

function canExtendParagraph(previous: string, line: string) {
  return line.length <= maxLineLength && /^\s*\p{L}/u.test(previous) && !/[\r\n|$\\]/.test(line);
}

// Replacing a Text node's data can move selection and search ranges. Keep
// those offsets intact while a range is anchored in the growing text.
function growLiteral(text: Text, value: string) {
  const selection = document.getSelection();
  const highlights = globalThis.CSS?.highlights;
  if (
    !selection || selection.anchorNode === text || selection.focusNode === text ||
    (highlights?.size && [...highlights.values()].some((layer) => layer.size))
  ) {
    text.appendData(value.slice(text.length));
  } else {
    text.data = value;
  }
}

export function appendMarkdown(body: HTMLElement, before: string, after: string) {
  const tail = body.lastElementChild;
  // An append cannot make an oversized chat fit the Markdown limits again.
  if (
    tail instanceof HTMLParagraphElement &&
    body.childNodes.length === 1 &&
    !embedded.has(body)
  ) {
    // Keep a selection in a literal paragraph as it crosses the line limit.
    if (
      !tail.className &&
      after.length > maxLineLength &&
      !/[\r\n]/.test(after) &&
      tail.childNodes.length === 1 &&
      tail.firstChild instanceof Text &&
      tail.firstChild.data === before
    ) {
      resumeAt.delete(body);
      tail.className = "plain-block";
    }
    if (tail.className === "plain-block" && appendPlainText(tail, before, after)) return;
  }
  const start = before.lastIndexOf("\n") + 1;
  const previous = before.slice(start);
  const line = after.slice(start);
  if (
    after.length <= maxMarkdownLength &&
    canExtendParagraph(previous, line) &&
    tail instanceof HTMLParagraphElement &&
    !tail.className
  ) {
    const text = tail.lastChild;
    if (
      text instanceof Text &&
      text.length === previous.length &&
      text.data === previous &&
      !/[*/\x60~\[]/.test(line)
    ) {
      text.appendData(after.slice(before.length));
      return;
    }
    if (!tail.querySelector("br")) {
      if (text instanceof Text && !line.includes("/")) {
        const tag = text.previousSibling?.nodeName;
        const suffixStart = previous.length - text.length;
        if (
          (tag === "STRONG" || tag === "EM" || tag === "CODE") &&
          previous[suffixStart - 1] === (tag === "CODE" ? "`" : "*") &&
          !/[~\[]/.test(line) &&
          !/[*\x60]/.test(line.slice(suffixStart)) &&
          previous.endsWith(text.data) &&
          !tail.querySelector("button")
        ) {
          growLiteral(text, line.slice(suffixStart));
          return;
        }
      }
      tail.replaceChildren();
      inline(tail, line);
      return;
    }
  }
  renderBlocks(body, after, resumeAt.get(body) ?? { line: 0, children: 0 });
}

export function markdown(
  el: HTMLElement,
  text: string,
  surface: "chat" | "file" = "chat",
  visuals?: ReadonlyMap<number, HTMLElement>,
) {
  if (visuals) embedded.set(el, visuals);
  else embedded.delete(el);
  renderBlocks(el, text, undefined, surface);
}

function disclosureLine(parent: HTMLElement, line: string) {
  const open = /^<details(\s+open)?\s*>(?:\s*<summary>(.*?)<\/summary>)?$/i.exec(line);
  if (open) {
    const section = element("details");
    section.open = !!open[1];
    parent.append(section);
    if (open[2] !== undefined) {
      const heading = element("summary");
      inline(heading, open[2]);
      section.append(heading);
    }
    return section;
  }
  if (parent instanceof HTMLDetailsElement) {
    if (/^<\/details>$/i.test(line)) return parent.parentElement;
    const summary = /^<summary>(.*?)<\/summary>$/i.exec(line);
    if (summary) {
      const heading = element("summary");
      inline(heading, summary[1]);
      parent.append(heading);
      return parent;
    }
  }
  if (line.startsWith("<!--") && line.endsWith("-->") && line.indexOf("-->") === line.length - 3)
    return parent;
}

function renderBlocks(
  el: HTMLElement,
  text: string,
  start?: BlockStart,
  surface: "chat" | "file" = "chat",
) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const visuals = embedded.get(el);
  const tooLarge =
    surface === "file"
      ? text.length > previewMaxLength || lines.length > previewMaxLines
      : text.length > maxMarkdownLength ||
        lines.length > 1600 ||
        lines.some((line) => line.length > maxLineLength);
  if (tooLarge) {
    resumeAt.delete(el);
    if (start) el.replaceChildren();
    if (!visuals) el.append(element("p", "plain-block", text));
    else {
      let at = 0;
      for (const [line, node] of visuals) {
        if (line >= lines.length) break;
        if (at < line) el.append(element("p", "plain-block", lines.slice(at, line).join("\n")));
        el.append(node);
        at = line + 1;
      }
      if (at < lines.length) el.append(element("p", "plain-block", lines.slice(at).join("\n")));
    }
    return;
  }
  let i = start?.line ?? 0;
  if (start) {
    while (el.childNodes.length > start.children) el.lastChild!.remove();
    if (start.tail) {
      const tail = start.tail;
      if (tail.row !== undefined && tail.row === lines[i] && i + 1 < lines.length) {
        i++;
        start.line = i;
        tail.children = tail.node.childNodes.length;
        tail.row = undefined;
      } else {
        while (tail.node.childNodes.length > tail.children) tail.node.lastChild!.remove();
      }
    }
  }
  if (start?.fence) {
    const end = fenceEnd(lines, i, start.fence.marker);
    start.fence.update(lines.slice(i, end).join("\n"));
    if (end === lines.length) return;
    i = end + 1;
    resumeAt.set(el, { line: i, children: el.childNodes.length });
  }
  let openMath = false;
  const last = lines.length - 1;
  const mutableLine = lines[last - 1]?.includes("|") ? last - 1 : last;
  function rememberTail(node: Element, line: number, canFinish: boolean) {
    if (openMath || surface !== "chat") return;
    resumeAt.set(el, {
      line,
      children: el.childNodes.length,
      tail: { node, children: node.childNodes.length, row: canFinish ? lines[line] : undefined },
    });
  }
  function tableRows(body: Element) {
    while (i < lines.length) {
      const line = lines[i];
      const row =
        line.length <= maxLineLength && line.includes("|") && !/^\s*(?:```|~~~)/.test(line);
      if (i === last) rememberTail(body, i, row);
      if (!row) break;
      tableRow(body, "td", line);
      i++;
    }
  }
  if (start?.tail?.node.localName === "tbody") tableRows(start.tail.node);
  while (i < lines.length) {
    const line = lines[i++];
    const visual = visuals?.get(i - 1);
    if (visual) {
      el.append(visual);
      resumeAt.set(el, { line: i, children: el.childNodes.length });
      continue;
    }
    if (line.length > maxLineLength) {
      el.append(element("p", "plain-block", line));
      continue;
    }
    if (surface === "file" && line.trimStart().startsWith("<")) {
      const parent = disclosureLine(el, line.trim());
      if (parent) {
        el = parent;
        continue;
      }
    }
    if (!line.trim()) {
      if (!openMath && i < lines.length)
        resumeAt.set(el, { line: i, children: el.childNodes.length });
      continue;
    }
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})\s*([^\s]*)/);
    if (fence) {
      const end = fenceEnd(lines, i, fence[1]);
      const closed = end < lines.length;
      const block = codeBlock(lines.slice(i, end).join("\n"), fence[2], closed);
      el.append(block.node);
      if (!openMath && closed) resumeAt.set(el, { line: end + 1, children: el.childNodes.length });
      else if (!openMath && i < end && block.update)
        resumeAt.set(el, {
          line: i,
          children: el.childNodes.length,
          fence: { marker: fence[1], update: block.update },
        });
      i = end + 1;
      continue;
    }
    const mathOpener = /^ {0,3}(\$\$|\\\[)/.exec(line)?.[1];
    if (mathOpener) {
      const closer = mathOpener === "$$" ? "$$" : "\\]";
      let end = i - 1;
      const stop = Math.min(lines.length, end + 150);
      while (end < stop && !lines[end].trimEnd().endsWith(closer)) end++;
      if (end === i - 1 && line.trim() === mathOpener) {
        end++;
        while (end < stop && !lines[end].trimEnd().endsWith(closer)) end++;
      }
      if (end < stop) {
        const raw = lines
          .slice(i - 1, end + 1)
          .join("\n")
          .trim();
        if (!raw.slice(2, -2).includes(closer)) {
          el.append(formula(raw, true));
          i = end + 1;
          continue;
        }
      }
      openMath = true;
    }
    const heading = line.match(/^ {0,3}(#{1,6})\s+(.+)/);
    if (heading) {
      const title = element(("h" + heading[1].length) as "h1" | "h2" | "h3" | "h4" | "h5" | "h6");
      inline(title, heading[2]);
      el.append(title);
      continue;
    }
    if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      el.append(element("hr"));
      continue;
    }
    if (
      line.includes("|") &&
      lines[i]?.includes("|") &&
      lines[i].length <= maxLineLength &&
      cells(lines[i]).every((v) => /^:?-{2,}:?$/.test(v))
    ) {
      const wrap = element("div", "md-table");
      const table = element("table");
      tableRow(table.createTHead(), "th", line);
      wrap.append(table);
      el.append(wrap);
      i++;
      tableRows(table.createTBody());
      continue;
    }
    const list = line.match(/^\s*([-+*]|\d+[.)])\s+(.+)/);
    if (list) {
      const tag = list[1].length === 1 ? "ul" : "ol";
      const prev = el.lastElementChild;
      const group = prev?.localName === tag && lines[i - 2]?.trim() ? prev : element(tag);
      if (group !== prev) {
        if (tag === "ol") group.setAttribute("start", String(parseInt(list[1], 10)));
        el.append(group);
      } else if (i - 1 === mutableLine) rememberTail(group, i - 1, !line.includes("|"));
      const item = element("li");
      inline(item, list[2].replace(/^\[ \] /, "☐ ").replace(/^\[[xX]\] /, "☑ "));
      group.append(item);
      continue;
    }
    const quote = /^\s*>\s?/.test(line);
    const tag = quote ? "blockquote" : "p";
    const body = quote ? line.replace(/^\s*>\s?/, "") : line;
    const prev = el.lastElementChild;
    if (prev instanceof HTMLElement && prev.localName === tag && lines[i - 2]?.trim()) {
      const content = quote ? prev.querySelector("p")! : prev;
      if (i - 1 === mutableLine) rememberTail(content, i - 1, !line.includes("|"));
      content.append(element("br"));
      inline(content, body);
    } else {
      const block = element(tag);
      const content = quote ? element("p") : block;
      if (quote) block.append(content);
      inline(content, body);
      el.append(block);
    }
  }
}
