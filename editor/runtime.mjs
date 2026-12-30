// Generated from editor/main.ts by tools/vendor/editor.mjs.
// Sources SHA-256 2fa015e20a39354fd5cee1eef1051e70b2e895b33c58e4347bffcd86678eca23
// Payload SHA-256 57be597af189919b68d6309132ed6de48ff33bfefaca9de231c1bd2020a74c57
// editor/agent-counts.ts
var agentStates = {
  working: "작업 중",
  idle: "유휴",
  completed: "완료됨",
  failed: "실패",
  stopped: "중지됨",
  unverifiable: "상태 확인 불가"
};
function knownState(value) {
  return value && Object.hasOwn(agentStates, value) ? value : "unverifiable";
}
var breakdownLabels = {
  working: "작업 중",
  completed: "완료",
  failed: "실패",
  stopped: "중지됨",
  idle: "유휴",
  waiting: "대기",
  unverifiable: "상태 확인 불가"
};
function tally(states2) {
  const counts = /* @__PURE__ */ new Map();
  for (const state of states2) counts.set(state, (counts.get(state) ?? 0) + 1);
  const parts = Object.entries(breakdownLabels).flatMap(([key2, label2]) => {
    const total2 = counts.get(key2);
    return total2 ? [total2 + "개 " + label2] : [];
  });
  return { counts, parts, breakdown: ["전체 " + states2.length + "개", ...parts].join(" · ") };
}
function workerBreakdown(workers) {
  if (!workers.length) return "";
  const states2 = workers.map(({ state, membership }) => {
    if (state === "failed" || state === "stopped" || state === "completed") return state;
    if (membership === "settled") return state === "idle" ? "idle" : "unverifiable";
    if (state === "blocked" || state === "waiting") return "waiting";
    return state === "monitoring" ? "working" : knownState(state);
  });
  return tally(states2).breakdown;
}
function agentSummary(states2) {
  const { counts, breakdown, parts } = tally(states2);
  const warning = ["failed", "stopped", "unverifiable"].find(
    (state) => counts.has(state)
  );
  const working = counts.has("working");
  const verdict = working ? "working" : warning ?? (counts.has("idle") ? "idle" : "completed");
  const headline = "하위 에이전트 " + states2.length + "개 " + (working ? "시작" : "실행");
  const count = (state) => counts.get(state) + "개 " + agentStates[state];
  const status2 = verdict === "completed" ? agentStates.completed : count(verdict);
  const alert = working && warning ? " +" + count(warning) : "";
  return { headline, verdict, status: status2 + alert, breakdown, parts };
}
function agentDuration(ms) {
  const total2 = Math.max(0, Math.floor(ms / 1e3));
  const hours = Math.floor(total2 / 3600);
  const minutes = Math.floor(total2 / 60) % 60;
  const seconds = total2 % 60;
  return [hours && hours + "시간", minutes && minutes + "분", (seconds || !total2) && seconds + "초"].filter(Boolean).join(" ");
}

// editor/glyph.ts
var fileIcon = "M14 2H5v20h14V7L14 2zM14 2v6h5M9 12h6M9 16h4";
var replyIcon = "m9 17-5-5 5-5M4 12h10a6 6 0 0 1 6 6v1";
function glyph(d, css = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (css) svg.setAttribute("class", css);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

// editor/file-links.ts
import {
  linkNativeChatFilePaths,
  nativeChatAttachmentPreviewKind,
  routeNativeChatHref
} from "./native-file-links.mjs";
var location = /(?::[1-9]\d*(?::[1-9]\d*)?|#L[1-9]\d*(?:C[1-9]\d*)?(?:-L?[1-9]\d*(?:C[1-9]\d*)?)?)$/i;
var namedFile = /^(?:README|LICENSE|NOTICE|Dockerfile|Containerfile|Makefile|Gemfile|Rakefile|Procfile|Jenkinsfile|CMakeLists\.txt|\.gitignore|\.gitattributes|\.editorconfig)$/i;
var extension = /\.[\p{L}\p{N}][\p{L}\p{N}\p{M}_+-]{0,63}$/u;
var common = /\.(?:mdx?|markdown|txt|rst|[cm]?[tj]sx?|html?|css|scss|jsonc?|jsonl|xml|toml|ya?ml|csv|tsv|ipynb|sql|sh|py|go|rb|rs|kt[s]?|java|swift|vue|svelte|c|h|cpp|hpp|png|jpe?g|webp|gif|svg|pdf|diff|patch|hwpx?|od[tpds]|pages|numbers|rtf|epub)$/i;
function fileHref(raw, source) {
  let href = raw.trim();
  if (source === "link" && href.startsWith("<") && href.endsWith(">")) href = href.slice(1, -1);
  if (!href || href.length > 4096 || /[\\\x00-\x1f\x7f]|%2f/i.test(href)) return;
  href = href.replace(/^sandbox:\/(?!\/)/i, "file:///");
  const uri = /^file:\/\/\/(?!\/)/i.test(href);
  let path = href.replace(location, "");
  const position2 = path !== href;
  if (uri) path = path.slice(7);
  if (/[?#]/.test(path)) return;
  try {
    path = decodeURIComponent(path);
  } catch {
    return;
  }
  if (!path || /[:\\\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]|\/\/|\/$/.test(path) || path.split("/").includes("..") && !(source === "link" && href.startsWith("../") && !path.replace(/^(?:\.\.\/)+/, "").split("/").includes("..")) || path.includes("/agent-session-attachments/"))
    return;
  const leaf = path.split("/").at(-1);
  if (!leaf || leaf === "." || leaf === "~") return;
  if (uri || source === "tool") return href;
  const qualified = path.includes("/");
  if (source !== "link" && !qualified && /\s/.test(path)) return;
  if (source === "link" && (qualified || extension.test(leaf))) return href;
  if (namedFile.test(leaf) || common.test(leaf) || nativeChatAttachmentPreviewKind(leaf) !== "text" || /^(?:[.]?\/|~\/)/.test(path) || qualified && (position2 || extension.test(leaf)))
    return href;
  if (source === "code" && position2 && extension.test(leaf)) return href;
}
function detectedFiles(value) {
  if (!value.includes("/")) return [{ text: value }];
  const tree = { type: "root", children: [{ type: "text", value }] };
  linkNativeChatFilePaths(tree, ({ displayText, pathText }) => {
    if (!fileHref(displayText, "prose")) return false;
    return !/\s/.test(pathText) || extension.test(pathText) || namedFile.test(pathText.split("/").at(-1));
  });
  return tree.children.flatMap((part) => {
    if (part.type !== "link") return part.value ? [{ text: part.value }] : [];
    const text2 = part.children[0].value;
    const route = routeNativeChatHref(part.url);
    const href = route.kind === "file" && fileHref(text2, "prose");
    return [href ? { text: text2, href } : { text: text2 }];
  });
}
function openFileError(error) {
  const { message, code } = error ?? {};
  if (message === "file_unregistered")
    return "파일이 있는 폴더를 Orca 작업 공간에 추가한 뒤 다시 열어 주세요.";
  if (message === "file_outside") return "이 채팅의 작업 공간 밖에 있는 파일이에요.";
  if (message === "file_missing") return "파일을 찾을 수 없어요. 경로를 확인하세요.";
  if (message === "file_open_failed") return "기본 앱에서 파일을 열지 못했어요.";
  if (message === "file_unavailable") return "파일을 열 수 없어요. 위치와 접근 권한을 확인하세요.";
  if (message === "file_unsupported") return "이 파일은 선택한 앱으로 열 수 없어요.";
  if (code === "rate_limited") return "요청이 많아요. 잠시 후 파일을 다시 열어 주세요.";
  if (code === "timeout") return "파일 확인 시간이 초과됐어요. 다시 열어 주세요.";
  if (code === "unavailable") return "Orca에 연결한 뒤 파일을 다시 열어 주세요.";
  if (code === "conflict") return "대화가 바뀌었어요. 파일을 다시 선택하세요.";
  if (code === "not_permitted") return "이 Mac에서 실행 중인 채팅에서만 파일을 열 수 있어요.";
  if (code === "invalid_params") return "파일 경로나 줄 번호를 확인하세요.";
  return "Orca에서 파일을 열지 못했어요.";
}

// editor/md-media.ts
var owners = /* @__PURE__ */ new WeakMap();
function setMarkdownContext(container, chat) {
  if (chat) owners.set(container, chat);
  else owners.delete(container);
}
var rendered = /* @__PURE__ */ new WeakMap();
function canRender(node, kind) {
  if (!node.isConnected) return false;
  const container = node.closest(".prose,.ask-title,.request-body") ?? node;
  const count = rendered.get(container) ?? { math: 0, diagram: 0 };
  rendered.set(container, count);
  return ++count[kind] <= (kind === "math" ? 160 : 12);
}
var pendingLayout = /* @__PURE__ */ new WeakSet();
function resized(node) {
  const frame2 = node.closest(".transcript");
  if (!frame2 || pendingLayout.has(frame2)) return;
  pendingLayout.add(frame2);
  requestAnimationFrame(() => {
    pendingLayout.delete(frame2);
    if (frame2.isConnected) frame2.dispatchEvent(new Event("grid-image-size"));
  });
}
function imageReference(button2, href) {
  button2.dataset.markdownImage = "";
  if (!/\.(?:png|jpe?g|gif|webp|bmp|ico)$/i.test(href) || !fileHref(href, "link")) return;
  button2.title = "이미지 보기 · " + href;
  button2.setAttribute("aria-label", button2.title);
  button2.onclick = async (event) => {
    if (!event.isTrusted || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey)
      return;
    const container = button2.closest(".transcript");
    const owner = container && owners.get(container);
    if (!owner?.scope || !container) return;
    event.preventDefault();
    event.stopPropagation();
    if (button2.hasAttribute("aria-busy")) return;
    const { id, scope } = owner;
    const current = () => button2.isConnected && container.contains(button2) && owners.get(container)?.id === id && owners.get(container)?.scope === scope;
    button2.setAttribute("aria-busy", "true");
    try {
      const fromMessage = button2.closest("[data-message-id]")?.dataset.messageId;
      const result = await orca.plugin.request("grid.openFile", {
        id,
        scope,
        href,
        ...fromMessage ? { fromMessage } : {},
        destination: "side"
      });
      if (!current()) return;
      if (!("kind" in result) || result.kind !== "image") throw Error("unsupported");
      const image = document.createElement("img");
      image.alt = button2.textContent || href.split("/").pop() || "이미지";
      image.src = "data:" + result.mime + ";base64," + result.content;
      await image.decode();
      if (!current()) return;
      button2.replaceChildren(image);
      button2.classList.add("md-picture");
      button2.title = "파일 열기 · " + href;
      button2.setAttribute("aria-label", button2.title);
      button2.onclick = null;
    } catch (error) {
      if (!current()) return;
      button2.title = error?.code ? openFileError(error) : "이 이미지를 미리 볼 수 없어요.";
      button2.setAttribute("aria-label", button2.title);
      button2.append(" · 미리보기 불가");
      button2.onclick = null;
    } finally {
      button2.removeAttribute("aria-busy");
      if (current()) resized(button2);
    }
  };
}
function formulaBody(raw) {
  const bracket = raw.startsWith("\\[");
  const amount = raw.startsWith("$") && !raw.startsWith("$$");
  const length = amount ? 1 : 2;
  const value = raw.slice(length, -length).trim();
  if (!value || value.length > 8192 || bracket && /^[\d\s,]+$/.test(value) || /\\(?:href|url|includegraphics|html(?:Class|Id|Style|Data))\b/.test(value))
    return;
  if (amount && /^\d[\d.,]*[\s!):;?]/.test(value) && (!/[\\^_]/.test(value) || /\b[a-z]{3,}\b/i.test(value.replace(/\\[a-z]+/gi, ""))))
    return;
  return value;
}
function formula(raw, display = false) {
  const node = document.createElement(display ? "div" : "span");
  node.textContent = raw;
  const value = formulaBody(raw);
  if (!value) return node;
  node.className = display ? "md-formula md-display" : "md-formula";
  node.title = raw;
  void import("./md-math.mjs").then(({ render }) => {
    if (!canRender(node, "math")) return;
    const target = document.createElement("span");
    render(value, target, {
      trust: false,
      displayMode: display,
      strict: "ignore",
      throwOnError: true,
      maxSize: 20,
      maxExpand: 1e3,
      output: "mathml"
    });
    const math = target.querySelector("math");
    if (!math) return;
    node.replaceChildren(math);
    resized(node);
  }).catch(() => {
  });
  return node;
}
var graphics = /* @__PURE__ */ new Set([
  "svg",
  "title",
  "desc",
  "defs",
  "marker",
  "g",
  "line",
  "polyline",
  "polygon",
  "path",
  "rect",
  "text",
  "tspan",
  "ellipse",
  "circle",
  "linearGradient",
  "radialGradient",
  "stop",
  "pattern",
  "clipPath",
  "mask",
  "symbol",
  "use",
  "textPath"
]);
function diagramSource(svg) {
  if (svg.length > 2e6 || /<!doctype|<\?xml/i.test(svg)) throw Error("invalid diagram");
  const doc2 = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root2 = doc2.documentElement;
  if (root2.localName !== "svg") throw Error("invalid diagram");
  for (const node of doc2.querySelectorAll("*")) {
    if (!graphics.has(node.localName) || node.namespaceURI !== "http://www.w3.org/2000/svg")
      throw Error("unsupported shape");
    for (const attr of [...node.attributes]) {
      const name2 = attr.localName.toLowerCase();
      const value = attr.value.replace(/url\(#[\w.-]+\)/gi, "");
      if (name2.startsWith("on") || name2 === "src" || name2 === "base" || name2 === "href" && !/^#[\w.-]+$/.test(value) || name2 !== "xmlns" && /(?:url\s*\(|@|\\|\/\*|javascript:|data:|https?:)/i.test(value))
        node.removeAttributeNode(attr);
    }
  }
  const style2 = doc2.createElementNS(root2.namespaceURI, "style");
  style2.textContent = "@media(prefers-color-scheme:dark){svg{--pele-bg:#202123;--pele-fg:#eee;--pele-muted:#bbb;--pele-line:#ccc;--pele-surface:#33363b;--pele-surface-alt:#454950;--pele-border:#888;--pele-accent:#89a3da}}";
  root2.prepend(style2);
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(root2));
}
function expand(image) {
  const dialog = document.createElement("dialog");
  dialog.className = "md-zoom";
  dialog.setAttribute("aria-label", "다이어그램 확대");
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "닫기";
  close.onclick = () => dialog.close();
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  dialog.append(close, image.cloneNode());
  document.body.append(dialog);
  dialog.showModal();
}
async function diagram(section, bar, pre, text2) {
  if (!text2.trim() || text2.length > 5e4) return;
  const engine = await import("./md-diagram.mjs");
  if (!canRender(section, "diagram")) return;
  let source;
  try {
    const output = engine.render(text2, {
      links: false,
      images: false,
      fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, sans-serif",
      maxEdges: 500,
      limit: 5e4,
      outputLimit: 2e6,
      idPrefix: "grid"
    });
    if (!(output.width > 0 && output.height > 0 && output.width <= 16384 && output.height <= 16384 && output.width * output.height <= 32 * 1024 * 1024))
      return;
    source = diagramSource(output.svg);
  } finally {
    engine.forgetTextWidths();
  }
  const image = document.createElement("img");
  image.alt = "Mermaid 다이어그램";
  image.src = source;
  await image.decode();
  if (!section.isConnected) return;
  const picture = document.createElement("button");
  picture.className = "md-diagram";
  picture.type = "button";
  picture.title = "다이어그램 확대";
  picture.append(image);
  picture.onclick = (e) => {
    if (e.isTrusted) expand(image);
  };
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.textContent = "소스 보기";
  toggle.onclick = () => {
    picture.hidden = !picture.hidden;
    pre.hidden = !picture.hidden;
    toggle.textContent = picture.hidden ? "다이어그램 보기" : "소스 보기";
    resized(section);
  };
  pre.hidden = true;
  bar.insertBefore(toggle, bar.lastChild);
  section.append(picture);
  resized(section);
}
var markdownCss = `
.transcript button.md-picture{display:block;max-width:100%;margin:6px 0;overflow:hidden;cursor:zoom-in}
.md-picture img{display:block;max-height:min(370px,50vh);max-width:100%;object-fit:contain}
.transcript [data-markdown-image][aria-busy]{cursor:progress}
.md-formula{display:inline-block;vertical-align:middle;max-width:100%;overflow-x:auto;scrollbar-width:thin}
.md-formula math{font-size:1.11em}
.md-formula.md-display{display:block;padding:4px 0;margin:8px auto;text-align:center}
.transcript .md-bar>span:first-child{margin-right:auto}
.transcript .md-diagram{display:flex;width:100%;background:transparent;cursor:zoom-in;padding:8px}
.md-diagram img{display:block;max-width:100%;height:auto}
.md-zoom{width:calc(100vw - 40px);height:calc(100vh - 40px);padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--bg);color:var(--fg);overflow:auto}
.md-zoom::backdrop{background:#0008}
.md-zoom button{display:block;margin-left:auto}
.md-zoom img{display:block;width:100%;height:calc(100% - 28px);object-fit:contain}
`;

// editor/clipboard.ts
function copyText(text2) {
  let supplied = false;
  const write2 = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.clipboardData) return;
    event.clipboardData.clearData();
    event.clipboardData.setData("text/plain", text2);
    supplied = true;
  };
  document.addEventListener("copy", write2, true);
  try {
    return document.execCommand("copy") && supplied;
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", write2, true);
  }
}

// editor/syntax.ts
var languages = new Set(
  "js jsx ts tsx javascript typescript java kotlin kt scala go golang rs rust c cpp cs csharp swift python py ruby rb php sql bash sh shell zsh json jsonc yaml yml css html xml vue svelte toml dockerfile".split(
    " "
  )
);
var keywords = new Set(
  "abstract and as async await break case catch class const continue data def default do else elif enum export extends false final finally fn for foreach from func function fun if implements import in instanceof interface is lambda let match mut namespace new none null of or package private protected public record return static struct switch this throw throws true try type typeof undefined use val var void when where while with yield select join left inner outer right group by order insert update create table into values not delete set limit having on distinct echo then fi done".split(
    " "
  )
);
var tokens = /(?:\/\/|#|--)[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\\n])*`?|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b|[a-zA-Z_$][\w$]*/g;
function tokenClass(word, next) {
  if (/^(?:\/\/|#|--|\/\*)/.test(word)) return "syntax-comment";
  if (/^["'`]/.test(word)) return "syntax-string";
  if (/^\d/.test(word)) return "syntax-number";
  if (keywords.has(word.toLowerCase())) return "syntax-key";
  if (next === "(" || /^[A-Z]/.test(word)) return "syntax-name";
}
function extendText(node, value) {
  if (!(node instanceof Text) || !value.startsWith(node.data)) return false;
  if (node.length < value.length) node.appendData(value.slice(node.length));
  return true;
}
function highlight(code, source, language) {
  const supported = languages.has(language.toLowerCase());
  let stable;
  function draw2(text2) {
    const enabled = supported && text2.length <= 32e3;
    if (!enabled) stable = void 0;
    let cursor = stable?.offset ?? 0;
    let count = stable?.count ?? 0;
    let node = stable ? stable.span.nextSibling : code.firstChild;
    function discardTail() {
      while (node) {
        const following = node.nextSibling;
        node.remove();
        node = following;
      }
    }
    if (enabled) {
      const lastBreak = text2.lastIndexOf("\n");
      const scan2 = new RegExp(tokens);
      scan2.lastIndex = cursor;
      for (const match of text2.matchAll(scan2)) {
        const word = match[0];
        const offset = match.index;
        const token = tokenClass(word, text2[offset + word.length]);
        if (!token) continue;
        if (++count > 1200) break;
        const gap = text2.slice(cursor, offset);
        const old = node?.nextSibling;
        let span;
        if (node instanceof Text && node.data === gap && old instanceof HTMLSpanElement && old.className === token && extendText(old.firstChild, word)) {
          span = old;
          node = span.nextSibling;
        } else {
          discardTail();
          span = document.createElement("span");
          span.className = token;
          span.textContent = word;
          code.append(gap, span);
        }
        cursor = offset + word.length;
        if (cursor <= lastBreak) stable = { span, offset: cursor, count };
      }
    }
    const rest = text2.slice(cursor);
    if (node?.nextSibling || !extendText(node, rest)) {
      discardTail();
      code.append(rest);
    }
  }
  draw2(source);
  return draw2;
}

// editor/streaming-text.ts
var prefix = /* @__PURE__ */ new WeakMap();
var graphemes;
var minTail = 3072;
var contextual = /\p{Bidi_Control}|[^\p{Script=Common}\p{Script=Inherited}\p{Script=Latin}\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
function lineStart(text2) {
  const value = text2.data;
  let high = value.length - 256;
  let low = Math.max(0, high - 1024);
  const range = document.createRange();
  const top = (at) => {
    range.setStart(text2, at);
    range.setEnd(text2, at + 1);
    return range.getBoundingClientRect().top;
  };
  const y = top(high);
  if (top(low) >= y) return;
  while (low + 1 < high) {
    const mid = low + high >>> 1;
    if (top(mid) < y) low = mid;
    else high = mid;
  }
  if (top(high) - top(low) < 8 || !/^[\p{L}\p{N}]/u.test(value.slice(high, high + 2))) return;
  graphemes ??= new Intl.Segmenter(void 0, { granularity: "grapheme" });
  if (graphemes.segment(value).containing(high)?.index === high) return high;
}
function watchLines(block, first, width) {
  prefix.set(block, first);
  block.dataset.wrapped = "";
  let height;
  const watch = new ResizeObserver(([entry]) => {
    const rect = entry.contentRect;
    height ??= rect.height;
    if (Math.abs(width - rect.width) < 0.01 && height === rect.height) return;
    watch.disconnect();
    requestAnimationFrame(() => {
      if (prefix.get(block) === first) delete block.dataset.wrapped;
    });
  });
  watch.observe(first);
}
function growingTail(block, first, tail, after) {
  const reflow = first && block.dataset.wrapped === void 0;
  if (!block.isConnected || !reflow && tail.length < minTail || block.matches(":active"))
    return tail;
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed && selection.containsNode(block, true)) return tail;
  if (reflow) {
    prefix.delete(block);
    block.textContent = after;
    return;
  }
  if (typeof Intl.Segmenter !== "function" || !first && contextual.test(after) || getComputedStyle(block).direction !== "ltr")
    return tail;
  const width = block.getBoundingClientRect().width;
  const cut = width && lineStart(tail);
  if (!cut) return tail;
  const next = tail.splitText(cut);
  const span = document.createElement("span");
  tail.before(span);
  span.append(tail);
  if (!first) watchLines(block, span, width);
  return next;
}
function appendPlainText(block, before, after) {
  const tail = block.lastChild;
  const first = prefix.get(block);
  if (!(tail instanceof Text) || block.firstChild !== (first ?? tail) || block.textContent !== before)
    return false;
  const suffix = after.slice(before.length);
  if (first && contextual.test(suffix)) delete block.dataset.wrapped;
  growingTail(block, first, tail, after)?.appendData(suffix);
  return true;
}

// editor/markdown.ts
function webLink(raw) {
  if (!/^https?:\/\//i.test(raw) || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    return parsed.hostname && !parsed.username && !parsed.password ? parsed.href : null;
  } catch {
    return null;
  }
}
function fileButton(label2, href) {
  const button2 = element("button", "md-link md-file", label2);
  button2.type = "button";
  button2.dataset.fileHref = href;
  button2.title = href;
  button2.setAttribute("aria-haspopup", "dialog");
  button2.setAttribute("role", "link");
  return button2;
}
function linkLabel(label2, url) {
  const target = webLink(url);
  const href = !target && fileHref(url, "link");
  if (href) return fileButton(label2, href);
  if (!target || !globalThis.orca?.shell?.openExternal) {
    const plain = element("span", "", label2);
    plain.title = url;
    return plain;
  }
  const link = element("button", "md-link", label2);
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
function element(tag3, className = "", text2) {
  const el = document.createElement(tag3);
  if (className) el.className = className;
  if (text2 !== void 0) el.textContent = text2;
  return el;
}
function prose(el, text2) {
  for (const part of detectedFiles(text2))
    el.append(part.href ? fileButton(part.text, part.href) : part.text);
}
function inline(el, text2) {
  const patterns = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|!?\[([^\]\n]{0,300})\]\(((?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\)){1,4096})\)|\*([^*\n]+)\*|(\bhttps?:\/\/[^\s<>"'\x60]+)|((?<![\\$])(?:\$\$[^$\n]+\$\$|\$(?![\s$])(?:\\.|[^$\\\n])+(?<!\s)\$(?![\d$]))|(?<!\\)\\\([^\n]+?\\\)|(?<!\\)\\\[[^\n]+?\\\])/gi;
  let cursor = 0;
  for (const match of text2.matchAll(patterns)) {
    prose(el, text2.slice(cursor, match.index));
    const [raw, code, bold, strike, label2, url, italic, plain, math] = match;
    if (math) el.append(formula(math));
    else if (plain) {
      const target = plain.replace(/[.,;!?\]}。]+$/, "").replace(/\)$/, plain.includes("(") ? ")" : "");
      el.append(linkLabel(target, target), plain.slice(target.length));
    } else if (url !== void 0) {
      const name2 = label2.replace(/^\x60([^\x60]+)\x60$/, "$1");
      const destination = url.trim().replace(/\s+(?:"[^"]*"|'[^']*')$/, "");
      const link = linkLabel(name2 || destination.split("/").at(-1) || "이미지", destination);
      if (raw.startsWith("!") && link instanceof HTMLButtonElement && link.dataset.fileHref)
        imageReference(link, link.dataset.fileHref);
      el.append(link);
    } else {
      const tag3 = code ? "code" : bold ? "strong" : strike ? "s" : "em";
      const child = element(tag3);
      if (code) {
        const href = fileHref(code, "code");
        child.append(href ? fileButton(code, href) : code);
      } else inline(child, bold || strike || italic);
      el.append(child);
    }
    cursor = match.index + raw.length;
  }
  prose(el, text2.slice(cursor));
}
var copyCodeLabel = "복사";
function canKeepMarkdown(body) {
  if (!body.firstChild || body.querySelector(
    ".plain-block, .md-formula, [data-markdown-image], .md-link:not(.md-file), [aria-busy]"
  )) return false;
  for (const bar of body.querySelectorAll(".md-bar")) {
    if (bar.firstChild?.textContent?.toLowerCase() === "mermaid" || bar.lastChild?.textContent !== copyCodeLabel) return false;
  }
  return true;
}
function codeBlock(text2, language, closed) {
  const kind = language.toLowerCase();
  if (closed && kind === "math") return { node: formula("$$" + text2 + "$$", true) };
  const section = element("div", "md-block");
  const bar = element("div", "md-bar");
  const copy2 = element("button", "", copyCodeLabel);
  copy2.type = "button";
  copy2.setAttribute("aria-label", "코드 복사");
  const pre = element("pre");
  const code = element("code");
  const update = highlight(code, text2, language);
  copy2.onmousedown = (e) => e.preventDefault();
  copy2.onclick = (e) => {
    if (!e.isTrusted) return;
    if (copyText(code.textContent ?? "")) {
      copy2.textContent = "복사됨";
    } else {
      const selection = window.getSelection();
      selection?.selectAllChildren(code);
      copy2.textContent = selection ? "선택됨 · 복사 키 사용" : "직접 선택해 주세요";
    }
    setTimeout(() => {
      copy2.textContent = copyCodeLabel;
    }, 2e3);
  };
  bar.append(element("span", "", language || "코드"), copy2);
  pre.append(code);
  section.append(bar, pre);
  if (closed && kind === "mermaid")
    void diagram(section, bar, pre, text2).catch(() => {
    });
  return { node: section, update: kind === "math" || kind === "mermaid" ? void 0 : update };
}
function fenceEnd(lines3, index, marker) {
  while (index < lines3.length && !lines3[index].trimStart().startsWith(marker)) index++;
  return index;
}
function cells(line2) {
  return line2.trim().replace(/^\||\|$/g, "").split("|").map((s) => s.trim());
}
function tableRow(parent2, tag3, line2) {
  const row = element("tr");
  for (const value of cells(line2)) {
    const cell = element(tag3);
    inline(cell, value);
    row.append(cell);
  }
  parent2.append(row);
}
var maxMarkdownLength = 1e5;
var maxLineLength = 1e4;
var previewMaxLength = 1024 * 1024;
var previewMaxLines = 16384;
var resumeAt = /* @__PURE__ */ new WeakMap();
var embedded = /* @__PURE__ */ new WeakMap();
function canExtendParagraph(previous, line2) {
  return line2.length <= maxLineLength && /^\s*\p{L}/u.test(previous) && !/[\r\n|$\\]/.test(line2);
}
function growLiteral(text2, value) {
  const selection = document.getSelection();
  const highlights = globalThis.CSS?.highlights;
  if (!selection || selection.anchorNode === text2 || selection.focusNode === text2 || highlights?.size && [...highlights.values()].some((layer) => layer.size)) {
    text2.appendData(value.slice(text2.length));
  } else {
    text2.data = value;
  }
}
function appendMarkdown(body, before, after) {
  const tail = body.lastElementChild;
  if (tail instanceof HTMLParagraphElement && body.childNodes.length === 1 && !embedded.has(body)) {
    if (!tail.className && after.length > maxLineLength && !/[\r\n]/.test(after) && tail.childNodes.length === 1 && tail.firstChild instanceof Text && tail.firstChild.data === before) {
      resumeAt.delete(body);
      tail.className = "plain-block";
    }
    if (tail.className === "plain-block" && appendPlainText(tail, before, after)) return;
  }
  const start2 = before.lastIndexOf("\n") + 1;
  const previous = before.slice(start2);
  const line2 = after.slice(start2);
  if (after.length <= maxMarkdownLength && canExtendParagraph(previous, line2) && tail instanceof HTMLParagraphElement && !tail.className) {
    const text2 = tail.lastChild;
    if (text2 instanceof Text && text2.length === previous.length && text2.data === previous && !/[*/\x60~\[]/.test(line2)) {
      text2.appendData(after.slice(before.length));
      return;
    }
    if (!tail.querySelector("br")) {
      if (text2 instanceof Text && !line2.includes("/")) {
        const tag3 = text2.previousSibling?.nodeName;
        const suffixStart = previous.length - text2.length;
        if ((tag3 === "STRONG" || tag3 === "EM" || tag3 === "CODE") && previous[suffixStart - 1] === (tag3 === "CODE" ? "`" : "*") && !/[~\[]/.test(line2) && !/[*\x60]/.test(line2.slice(suffixStart)) && previous.endsWith(text2.data) && !tail.querySelector("button")) {
          growLiteral(text2, line2.slice(suffixStart));
          return;
        }
      }
      tail.replaceChildren();
      inline(tail, line2);
      return;
    }
  }
  renderBlocks(body, after, resumeAt.get(body) ?? { line: 0, children: 0 });
}
function markdown(el, text2, surface = "chat", visuals) {
  if (visuals) embedded.set(el, visuals);
  else embedded.delete(el);
  renderBlocks(el, text2, void 0, surface);
}
function disclosureLine(parent2, line2) {
  const open = /^<details(\s+open)?\s*>(?:\s*<summary>(.*?)<\/summary>)?$/i.exec(line2);
  if (open) {
    const section = element("details");
    section.open = !!open[1];
    parent2.append(section);
    if (open[2] !== void 0) {
      const heading = element("summary");
      inline(heading, open[2]);
      section.append(heading);
    }
    return section;
  }
  if (parent2 instanceof HTMLDetailsElement) {
    if (/^<\/details>$/i.test(line2)) return parent2.parentElement;
    const summary2 = /^<summary>(.*?)<\/summary>$/i.exec(line2);
    if (summary2) {
      const heading = element("summary");
      inline(heading, summary2[1]);
      parent2.append(heading);
      return parent2;
    }
  }
  if (line2.startsWith("<!--") && line2.endsWith("-->") && line2.indexOf("-->") === line2.length - 3)
    return parent2;
}
function renderBlocks(el, text2, start2, surface = "chat") {
  const lines3 = text2.replace(/\r\n?/g, "\n").split("\n");
  const visuals = embedded.get(el);
  const tooLarge = surface === "file" ? text2.length > previewMaxLength || lines3.length > previewMaxLines : text2.length > maxMarkdownLength || lines3.length > 1600 || lines3.some((line2) => line2.length > maxLineLength);
  if (tooLarge) {
    resumeAt.delete(el);
    if (start2) el.replaceChildren();
    if (!visuals) el.append(element("p", "plain-block", text2));
    else {
      let at = 0;
      for (const [line2, node] of visuals) {
        if (line2 >= lines3.length) break;
        if (at < line2) el.append(element("p", "plain-block", lines3.slice(at, line2).join("\n")));
        el.append(node);
        at = line2 + 1;
      }
      if (at < lines3.length) el.append(element("p", "plain-block", lines3.slice(at).join("\n")));
    }
    return;
  }
  let i = start2?.line ?? 0;
  if (start2) {
    while (el.childNodes.length > start2.children) el.lastChild.remove();
    if (start2.tail) {
      const tail = start2.tail;
      if (tail.row !== void 0 && tail.row === lines3[i] && i + 1 < lines3.length) {
        i++;
        start2.line = i;
        tail.children = tail.node.childNodes.length;
        tail.row = void 0;
      } else {
        while (tail.node.childNodes.length > tail.children) tail.node.lastChild.remove();
      }
    }
  }
  if (start2?.fence) {
    const end = fenceEnd(lines3, i, start2.fence.marker);
    start2.fence.update(lines3.slice(i, end).join("\n"));
    if (end === lines3.length) return;
    i = end + 1;
    resumeAt.set(el, { line: i, children: el.childNodes.length });
  }
  let openMath = false;
  const last = lines3.length - 1;
  const mutableLine = lines3[last - 1]?.includes("|") ? last - 1 : last;
  function rememberTail(node, line2, canFinish) {
    if (openMath || surface !== "chat") return;
    resumeAt.set(el, {
      line: line2,
      children: el.childNodes.length,
      tail: { node, children: node.childNodes.length, row: canFinish ? lines3[line2] : void 0 }
    });
  }
  function tableRows(body) {
    while (i < lines3.length) {
      const line2 = lines3[i];
      const row = line2.length <= maxLineLength && line2.includes("|") && !/^\s*(?:```|~~~)/.test(line2);
      if (i === last) rememberTail(body, i, row);
      if (!row) break;
      tableRow(body, "td", line2);
      i++;
    }
  }
  if (start2?.tail?.node.localName === "tbody") tableRows(start2.tail.node);
  while (i < lines3.length) {
    const line2 = lines3[i++];
    const visual = visuals?.get(i - 1);
    if (visual) {
      el.append(visual);
      resumeAt.set(el, { line: i, children: el.childNodes.length });
      continue;
    }
    if (line2.length > maxLineLength) {
      el.append(element("p", "plain-block", line2));
      continue;
    }
    if (surface === "file" && line2.trimStart().startsWith("<")) {
      const parent2 = disclosureLine(el, line2.trim());
      if (parent2) {
        el = parent2;
        continue;
      }
    }
    if (!line2.trim()) {
      if (!openMath && i < lines3.length)
        resumeAt.set(el, { line: i, children: el.childNodes.length });
      continue;
    }
    const fence = line2.match(/^ {0,3}(`{3,}|~{3,})\s*([^\s]*)/);
    if (fence) {
      const end = fenceEnd(lines3, i, fence[1]);
      const closed = end < lines3.length;
      const block = codeBlock(lines3.slice(i, end).join("\n"), fence[2], closed);
      el.append(block.node);
      if (!openMath && closed) resumeAt.set(el, { line: end + 1, children: el.childNodes.length });
      else if (!openMath && i < end && block.update)
        resumeAt.set(el, {
          line: i,
          children: el.childNodes.length,
          fence: { marker: fence[1], update: block.update }
        });
      i = end + 1;
      continue;
    }
    const mathOpener = /^ {0,3}(\$\$|\\\[)/.exec(line2)?.[1];
    if (mathOpener) {
      const closer = mathOpener === "$$" ? "$$" : "\\]";
      let end = i - 1;
      const stop = Math.min(lines3.length, end + 150);
      while (end < stop && !lines3[end].trimEnd().endsWith(closer)) end++;
      if (end === i - 1 && line2.trim() === mathOpener) {
        end++;
        while (end < stop && !lines3[end].trimEnd().endsWith(closer)) end++;
      }
      if (end < stop) {
        const raw = lines3.slice(i - 1, end + 1).join("\n").trim();
        if (!raw.slice(2, -2).includes(closer)) {
          el.append(formula(raw, true));
          i = end + 1;
          continue;
        }
      }
      openMath = true;
    }
    const heading = line2.match(/^ {0,3}(#{1,6})\s+(.+)/);
    if (heading) {
      const title2 = element("h" + heading[1].length);
      inline(title2, heading[2]);
      el.append(title2);
      continue;
    }
    if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line2)) {
      el.append(element("hr"));
      continue;
    }
    if (line2.includes("|") && lines3[i]?.includes("|") && lines3[i].length <= maxLineLength && cells(lines3[i]).every((v) => /^:?-{2,}:?$/.test(v))) {
      const wrap = element("div", "md-table");
      const table2 = element("table");
      tableRow(table2.createTHead(), "th", line2);
      wrap.append(table2);
      el.append(wrap);
      i++;
      tableRows(table2.createTBody());
      continue;
    }
    const list = line2.match(/^\s*([-+*]|\d+[.)])\s+(.+)/);
    if (list) {
      const tag4 = list[1].length === 1 ? "ul" : "ol";
      const prev2 = el.lastElementChild;
      const group2 = prev2?.localName === tag4 && lines3[i - 2]?.trim() ? prev2 : element(tag4);
      if (group2 !== prev2) {
        if (tag4 === "ol") group2.setAttribute("start", String(parseInt(list[1], 10)));
        el.append(group2);
      } else if (i - 1 === mutableLine) rememberTail(group2, i - 1, !line2.includes("|"));
      const item = element("li");
      inline(item, list[2].replace(/^\[ \] /, "☐ ").replace(/^\[[xX]\] /, "☑ "));
      group2.append(item);
      continue;
    }
    const quote = /^\s*>\s?/.test(line2);
    const tag3 = quote ? "blockquote" : "p";
    const body = quote ? line2.replace(/^\s*>\s?/, "") : line2;
    const prev = el.lastElementChild;
    if (prev instanceof HTMLElement && prev.localName === tag3 && lines3[i - 2]?.trim()) {
      const content = quote ? prev.querySelector("p") : prev;
      if (i - 1 === mutableLine) rememberTail(content, i - 1, !line2.includes("|"));
      content.append(element("br"));
      inline(content, body);
    } else {
      const block = element(tag3);
      const content = quote ? element("p") : block;
      if (quote) block.append(content);
      inline(content, body);
      el.append(block);
    }
  }
}

// editor/worker-dock.ts
var status = {
  working: "실행 중",
  monitoring: "실행 중",
  waiting: "코디네이터 대기 중",
  blocked: "코디네이터 대기 중",
  idle: "유휴",
  completed: "완료",
  stopped: "예기치 않게 중지됨",
  failed: "실패",
  unverifiable: "상태를 확인할 수 없음"
};
function priority(w) {
  if (w.state === "failed" || w.state === "stopped") return 0;
  if (w.membership === "settled") return 3;
  if (w.state === "working" || w.state === "monitoring") return 1;
  if (w.state === "waiting" || w.state === "blocked" || w.state === "unverifiable") return 2;
  return 3;
}
function workerLabel(workers) {
  const agents = workers.filter((w) => w.kind === "agent").length;
  const tasks = workers.length - agents;
  const failed = workers.filter((w) => priority(w) === 0).length;
  const running = workers.filter((w) => priority(w) === 1).length;
  if (!workers.length) return "";
  if (failed === workers.length) return failed + "개 실패";
  if (!failed && !tasks && running) return running + "개 실행 중";
  return [
    failed && "확인 필요 " + failed + "개",
    agents && "서브에이전트 " + agents + "개",
    tasks && (agents ? "명령 " : "백그라운드 명령 ") + tasks + "개"
  ].filter(Boolean).join(" · ");
}
function changedAt(w) {
  return w.changedAt ?? w.settledAt ?? w.startedAt;
}
function compareWorkers(a, b) {
  if (a.kind !== b.kind) return a.kind === "agent" ? -1 : 1;
  return priority(a) - priority(b) || (changedAt(b) ?? 0) - (changedAt(a) ?? 0) || (a.order ?? Infinity) - (b.order ?? Infinity) || (a.key === b.key ? 0 : a.key < b.key ? -1 : 1);
}
function workerTime(at, now = Date.now()) {
  const minutes = Math.floor((now - at) / 6e4);
  if (minutes < 1) return "지금";
  if (minutes < 60) return minutes + "분";
  if (minutes < 1440) return Math.floor(minutes / 60) + "시간";
  return Math.floor(minutes / 1440) + "일";
}
function refreshWorkerClocks(container) {
  for (const clock2 of container.querySelectorAll(".worker-clock[data-at]")) {
    const text2 = workerTime(Number(clock2.dataset.at));
    if (clock2.textContent !== text2) clock2.textContent = text2;
  }
}
var dockId = 0;
function createWorkerDock(stream) {
  const node = element("div", "worker-dock");
  const pill = element("button");
  const mark = element("span", "worker-mark");
  const title2 = element("span", "clip");
  const card = element("div", "worker-list");
  let scope;
  let workers = [];
  let drawn = "";
  const breakdown = element("div", "worker-breakdown");
  const list = element("div", "worker-rows");
  node.hidden = true;
  node.dataset.workerDockFloat = "";
  pill.type = "button";
  pill.dataset.workerDockPill = "";
  pill.setAttribute("aria-expanded", "false");
  mark.setAttribute("aria-hidden", "true");
  const dots = element("span", "worker-dots");
  for (let i = 0; i < 9; i++) {
    const dot2 = element("span");
    dot2.style.animationDelay = (Math.floor(i / 3) + i % 3) * 2e3 / 7.5 + "ms";
    dots.append(dot2);
  }
  mark.append(dots, glyph("M5 6l6 6-6 6m8 0h7", "worker-terminal"));
  title2.dataset.workerDockPillTitle = "";
  pill.append(mark, title2, glyph("m6 15 6-6 6 6", "worker-arrow"));
  card.id = "worker-list-" + ++dockId;
  card.dataset.workerDockPanel = "";
  card.setAttribute("role", "region");
  card.hidden = true;
  pill.setAttribute("aria-controls", card.id);
  card.append(breakdown, list);
  node.append(pill, card);
  function findAgent(key2) {
    return stream.querySelector(
      'details.agent-log[data-agent="' + CSS.escape(key2) + '"]'
    );
  }
  function reveal(key2) {
    const target = findAgent(key2);
    if (!target) return;
    close();
    let box = target;
    while (box) {
      box.open = true;
      box = box.parentElement?.closest("details") ?? null;
    }
    target.querySelector("summary")?.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center", inline: "nearest" });
  }
  function draw2() {
    const targets = new Set(
      [...stream.querySelectorAll("details.agent-log[data-agent]")].map(
        (e) => e.dataset.agent
      )
    );
    const signature = JSON.stringify(
      workers.map((w) => [
        w.key,
        w.label,
        w.state,
        w.kind,
        w.detail,
        w.membership,
        changedAt(w),
        targets.has(w.key)
      ])
    );
    if (drawn === signature) return;
    drawn = signature;
    const selected = list.contains(document.activeElement) ? document.activeElement.dataset.workerDockRow : void 0;
    const scroll = card.hidden ? 0 : list.scrollTop;
    const mixed = workers.some((w) => w.kind === "agent") && workers.some((w) => w.kind === "task");
    const rows = [];
    let group2;
    for (const worker of workers) {
      const kind = worker.kind === "agent" ? "서브에이전트" : "백그라운드 명령";
      if (mixed && group2 !== worker.kind) {
        const heading = element("div", "worker-heading", kind);
        heading.dataset.workerDockGroupLabel = "";
        rows.push(heading);
        group2 = worker.kind;
      }
      const row = element("button", "worker-row");
      row.type = "button";
      row.dataset.workerDockRow = worker.key;
      row.dataset.state = worker.state;
      row.dataset.kind = worker.kind;
      const running = priority(worker) === 1;
      const state = status[worker.state];
      const indicator = element("span", "worker-indicator");
      indicator.setAttribute("aria-hidden", "true");
      indicator.dataset.level = ["failed", "running", "waiting", "done"][priority(worker)];
      row.append(indicator, element("span", "worker-name clip", worker.label));
      if (!running) row.append(element("span", "worker-state clip", state));
      const at = changedAt(worker);
      if (at !== void 0 && Number.isFinite(new Date(at).getTime())) {
        const time2 = element("time", "worker-clock", workerTime(at));
        time2.dataset.at = String(at);
        time2.title = new Date(at).toLocaleString("ko-KR");
        row.append(time2);
      }
      row.title = [worker.label, state, worker.detail].filter(Boolean).join("\n");
      row.setAttribute(
        "aria-label",
        [mixed && kind, worker.label, state, worker.detail].filter(Boolean).join(" · ")
      );
      row.disabled = worker.kind !== "agent" || !targets.has(worker.key);
      row.onclick = () => reveal(worker.key);
      rows.push(row);
    }
    list.replaceChildren(...rows);
    if (scroll) list.scrollTop = scroll;
    if (selected) {
      const active3 = rows.find(
        (r) => r.dataset.workerDockRow === selected && r.matches("button:enabled")
      );
      (active3 ?? pill).focus({ preventScroll: true });
    }
  }
  function outside(event) {
    if (event.target instanceof Node && !node.contains(event.target)) close();
  }
  function close() {
    if (card.hidden) return;
    card.hidden = true;
    drawn = "";
    list.replaceChildren();
    pill.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("focusin", outside, true);
  }
  function open() {
    draw2();
    card.hidden = false;
    pill.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
  }
  pill.onclick = () => card.hidden ? open() : close();
  node.onkeydown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (event.key === "Escape" && !card.hidden) {
      close();
      pill.focus();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (card.hidden) open();
      const options = [...card.querySelectorAll("button:enabled"), pill];
      const index = options.indexOf(document.activeElement);
      const next = index + (event.key === "ArrowUp" ? -1 : 1);
      options[(next + options.length) % options.length].focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  function update(next, nextScope) {
    const empty = next.length === 0;
    if (empty && node.hidden) return;
    if (scope !== nextScope || empty) close();
    scope = nextScope;
    workers = [...next].sort(compareWorkers);
    if (node.hidden !== empty) {
      node.hidden = empty;
      node.parentElement?.classList.toggle("with-workers", !empty);
    }
    if (empty) {
      title2.textContent = "";
      pill.removeAttribute("aria-label");
      pill.removeAttribute("title");
      breakdown.textContent = "";
      return;
    }
    const first = workers.reduce((best, row) => priority(row) < priority(best) ? row : best);
    title2.textContent = workerLabel(workers);
    mark.dataset.state = ["failed", "working", "waiting", "completed"][priority(first)];
    const agents = workers.some((w) => w.kind === "agent");
    const tasks = workers.some((w) => w.kind === "task");
    const region = agents ? tasks ? "서브에이전트 및 백그라운드 명령" : "서브에이전트" : "백그라운드 명령";
    mark.classList.toggle("commands-only", !agents);
    const counts = workerBreakdown(workers);
    breakdown.hidden = workers.every((w) => priority(w) === 1);
    breakdown.textContent = counts;
    card.setAttribute("aria-label", region);
    card.setAttribute("aria-description", counts);
    pill.setAttribute("aria-label", title2.textContent + ", 최근: " + first.label);
    pill.title = counts;
    if (!card.hidden) draw2();
  }
  return { node, update, dispose: close };
}
var workerDockCss = `
.worker-dock{pointer-events:none;position:absolute;inset:6px 8px 0;display:flex;flex-direction:column-reverse;align-items:center;gap:8px;z-index:2;font-size:12px;line-height:16px}
.worker-dock :is([data-worker-dock-pill],.worker-list){pointer-events:auto;background:light-dark(var(--chat-canvas),color-mix(in srgb,var(--fg) 4%,var(--chat-canvas)));border:1px solid var(--line);border-radius:12px;box-shadow:0 1px 3px #0001,0 1px 2px #0001}
.worker-dock [data-worker-dock-pill]{max-width:100%;min-height:26px;padding:0 10px 0 12px;gap:8px}
.worker-dock [data-worker-dock-pill][aria-expanded=true]{background:var(--hover)}
.worker-dock .worker-arrow{width:12px;height:12px;color:var(--muted)}
.worker-dock [aria-expanded=true] .worker-arrow{transform:rotate(180deg)}
.worker-dock .worker-mark{display:grid;place-items:center;width:12px;height:12px;flex:none}
.worker-dock .worker-dots{display:grid;grid-template-columns:repeat(3,2px);gap:1px;color:var(--orca-agent-working,#c45100)}
.worker-dock .worker-dots>span{background:currentColor;border-radius:1px;height:2px}
@media(prefers-reduced-motion:no-preference){.worker-dock .worker-dots>span{animation:worker-dock-wave 2s ease-in-out both infinite}.worker-dock .worker-arrow{transition:transform .15s}}
@keyframes worker-dock-wave{0%,60%,100%{opacity:.3}25%{opacity:.9}}
.worker-dock .worker-mark:not([data-state=working])>*,.worker-dock .worker-mark:not(.commands-only) .worker-terminal,.worker-dock .commands-only .worker-dots{display:none}
.worker-dock .worker-terminal{width:12px;height:12px;color:var(--orca-agent-working,#c45100)}
.worker-dock .worker-mark:not([data-state=working])::before,.worker-dock .worker-indicator{content:"";width:8px;height:8px;border-radius:50%;background:var(--muted)}
.worker-dock .worker-mark[data-state=waiting]::before,.worker-dock .worker-indicator[data-level=waiting]{background:transparent;border:1.5px solid var(--muted)}
.worker-dock .worker-mark[data-state=completed]::before,.worker-dock .worker-indicator[data-level=done]{background:var(--success)}
.worker-dock .worker-mark[data-state=failed]::before,.worker-dock .worker-indicator[data-level=failed]{background:var(--danger)}
.worker-dock .worker-list{display:flex;flex-direction:column;width:min(100%,36.25rem);max-height:312px;min-height:0;overflow:hidden;padding:6px;box-shadow:0 5px 24px #0002}
.worker-dock .worker-breakdown{padding:5px 8px 7px;border-bottom:1px solid var(--line);line-height:17px;text-wrap:pretty;color:var(--muted);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.worker-dock .worker-rows{overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;min-height:0}
.worker-dock .worker-heading{padding:4px 8px 4px 32px;color:var(--muted)}
.worker-dock .worker-heading:not(:first-child){border-top:1px solid var(--line);padding-top:8px;margin-top:4px}
.worker-dock .worker-row{width:100%;display:grid;grid-template-columns:12px minmax(0,1fr) auto;gap:0 10px;text-align:left;padding:6px 8px 6px 10px;align-items:center}
.worker-dock .worker-row:has(.worker-state){padding-block:8px}
.worker-dock .worker-row:disabled{opacity:1;cursor:default}
.worker-dock .worker-indicator{justify-self:center}
.worker-dock .worker-indicator[data-level=running]{width:10px;height:10px;color:var(--orca-agent-working,#c45100);background:none;border:1.5px solid color-mix(in srgb,currentColor 23%,transparent);border-right-color:currentColor}
@media(prefers-reduced-motion:no-preference){.worker-dock .worker-indicator[data-level=running]{animation:worker-spin 1s linear infinite}}
@keyframes worker-spin{to{transform:rotate(360deg)}}
.worker-dock .worker-name{font-size:13px;line-height:20px;font-weight:500}
.worker-dock .worker-row[data-kind=task] .worker-name{font:12px/20px var(--code-font)}
.worker-dock .worker-clock,.worker-dock .worker-state{font-size:11px;color:var(--muted);line-height:16px}
.worker-dock .worker-state{grid-row:2;grid-column:2/-1}
.worker-dock .worker-clock{grid-row:1;grid-column:3;font-variant-numeric:tabular-nums}
.worker-dock .worker-row[data-state=failed] .worker-state,.worker-dock .worker-row[data-state=stopped] .worker-state{color:var(--danger)}
.body.with-workers>.latest{bottom:36px}
.body.with-workers>.transcript{padding-bottom:calc(var(--step)*8 + 26px)}
`;

// editor/shell-run.ts
var runFields = /* @__PURE__ */ new Set([
  "id",
  "scope",
  "ownerToken",
  "activeTurn",
  "from",
  "to",
  "first",
  "count",
  "drop",
  "revision",
  "rows"
]);
var rowFields = /* @__PURE__ */ new Set([
  "kind",
  "name",
  "itemId",
  "turn",
  "state",
  "sequence",
  "revision",
  "detail",
  "output"
]);
var primary = /* @__PURE__ */ new Set(["message", "tool", "error", "approval", "question"]);
function only(value, fields2) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return false;
  for (const field of Reflect.ownKeys(value)) {
    if (typeof field !== "string" || !fields2.has(field)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor?.enumerable || !("value" in descriptor)) return false;
  }
  return true;
}
function identifier(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 512 && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
}
function text(value, limit) {
  return value === void 0 || typeof value === "string" && value.length <= limit && !value.includes("\0");
}
function shell(row, turn, state) {
  return only(row, rowFields) && row.kind === "tool" && row.name === "shell" && row.turn === turn && row.state === state && identifier(row.itemId) && Number.isSafeInteger(row.sequence) && row.revision !== void 0 && Number.isSafeInteger(row.revision) && row.revision >= 1 && text(row.detail, 6e3) && text(row.output, 12e3);
}
function applyShellRun(entries, run) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 100 || !only(run, runFields) || !identifier(run.id) || !identifier(run.ownerToken) || !identifier(run.scope) || !identifier(run.activeTurn) || !identifier(run.from) || !identifier(run.to) || run.from === run.to || run.count !== entries.length || run.first !== entries[0]?.itemId || !Array.isArray(run.rows) || run.rows.length < 2 || run.rows.length > 33 || run.drop !== Math.max(0, entries.length + run.rows.length - 1 - 100))
    return;
  const ids = /* @__PURE__ */ new Set();
  const next = [];
  let sequence = -1;
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i];
    if (!row || !primary.has(row.kind) || row.agentKey || row.pending || !identifier(row.itemId) || ids.has(row.itemId) || row.sequence === void 0 || !Number.isSafeInteger(row.sequence) || row.sequence <= sequence)
      return;
    ids.add(row.itemId);
    sequence = row.sequence;
    if (i >= run.drop && i < entries.length - 1) next.push(row);
  }
  const tip = entries[entries.length - 1];
  if (!shell(tip, run.activeTurn, "running") || tip.revision !== run.revision) return;
  for (let i = 0; i < run.rows.length; i++) {
    const row = run.rows[i];
    const state = i === run.rows.length - 1 ? "running" : "completed";
    if (!shell(row, run.activeTurn, state) || row.sequence !== sequence + i) return;
    if (i === 0) {
      if (row.itemId !== tip.itemId || row.detail !== tip.detail || row.revision <= run.revision || tip.output && !row.output)
        return;
    } else {
      if (ids.has(row.itemId)) return;
      ids.add(row.itemId);
    }
    next.push({ ...row });
  }
  return next;
}

// editor/requests.ts
var LIMIT = 120;
var WINDOW = 1e4;
var READS = 92;
var SPARE = 12;
var SAVE_RESERVE = 6;
var pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function windowOf(limit) {
  const times = new Float64Array(limit).fill(-Infinity);
  let oldest = 0;
  return {
    wait(at, count = 1) {
      return Math.max(0, times[(oldest + count - 1) % limit] + WINDOW - at);
    },
    add(at, count = 1) {
      for (let i = 0; i < count && times[oldest] + WINDOW <= at; i++) {
        times[oldest] = at;
        oldest = (oldest + 1) % limit;
      }
    }
  };
}
function createBudget(now = () => performance.now(), sleep = pause) {
  const interval = 134;
  const burst = 24;
  const sent = windowOf(LIMIT);
  const calls = windowOf(LIMIT);
  const reads = windowOf(READS);
  let pace = -Infinity;
  let pending = Promise.resolve();
  function record(at, count) {
    sent.add(at, count);
    calls.add(at, count);
  }
  function chargeRead(time2) {
    reads.add(time2);
    pace = Math.max(pace, time2 - (burst - 1) * interval) + interval;
  }
  function readWait(time2, until) {
    return Math.max(
      pace - time2,
      reads.wait(time2),
      calls.wait(time2, SPARE + SAVE_RESERVE + 1),
      Math.min(sent.wait(time2, SPARE + SAVE_RESERVE + 1), until - time2)
    );
  }
  const acquire = async (until, current) => {
    while (!current || current()) {
      const time2 = now();
      const wait = readWait(time2, until);
      if (wait > 0) {
        await sleep(wait);
        continue;
      }
      record(time2, 1);
      chargeRead(time2);
      return;
    }
  };
  const spend = (count = 1) => record(now(), count);
  function limiter(burst2, interval2, spare = SPARE) {
    let spent = 0;
    return (count = 1, keep = 0) => {
      const at = now();
      const next = Math.max(spent, at) + count * interval2;
      const wait = Math.max(
        next + (keep - burst2) * interval2 - at,
        sent.wait(at, count + spare + keep)
      );
      if (wait > 0) return wait;
      spent = next;
      record(at, count);
      return 0;
    };
  }
  function createLatest2(rate = limiter(2, 1200, LIMIT - READS)) {
    let newest;
    let timer;
    let generation = 0;
    let refusals = 0;
    function flush() {
      const report = newest;
      if (!report) return;
      clearTimeout(timer);
      timer = void 0;
      newest = void 0;
      spend();
      void report().catch(() => {
      });
    }
    function run() {
      timer = void 0;
      if (!newest) return;
      const wait = rate();
      if (wait) {
        timer = setTimeout(run, wait);
        return;
      }
      const report = newest;
      const ticket = generation;
      newest = void 0;
      void report().catch((error) => {
        const again = retryAfter(error);
        if (again === void 0 || ticket !== generation || ++refusals > 2) return;
        newest = report;
        timer = setTimeout(run, again);
      });
    }
    return {
      send(report) {
        generation++;
        newest = report;
        refusals = 0;
        if (timer === void 0) run();
      },
      /** Sends what waits at once, for when the frame goes away. */
      flush,
      /** Replaces what waits and sends it at once. */
      now(report) {
        generation++;
        newest = report;
        flush();
      }
    };
  }
  function requestSeries() {
    const until = now() + 1e3;
    return (current) => pending = pending.then(() => acquire(until, current));
  }
  const draft = limiter(2, 1200, SPARE + SAVE_RESERVE);
  return {
    draftSlot(sending2) {
      const at = now();
      const keep = sending2 ? 0 : 1;
      if (reads.wait(at, 1 + keep) || calls.wait(at, SPARE + SAVE_RESERVE + 1 + keep) || draft(1, keep))
        return requestSeries()();
      chargeRead(at);
      return Promise.resolve();
    },
    requestSeries,
    requestSlot(current) {
      return requestSeries()(current);
    },
    // A congested queue already combines edits while the autosave waits for admission.
    canBatchDraft: () => readWait(now(), Infinity) === 0,
    canPoll: () => !sent.wait(now(), LIMIT - READS + 1),
    key: () => sent.add(now(), 2),
    spend,
    limiter,
    createLatest: createLatest2
  };
}
var frameBudget = createBudget();
var { requestSlot, createLatest } = frameBudget;
function errorCode(error) {
  const failure = error;
  if (failure?.code === "action_failed" && failure.message === "stale_skill") return "stale_skill";
  return failure?.code;
}
function retryAfter(error) {
  if (errorCode(error) !== "rate_limited") return;
  const hint = error.retryAfterMs;
  return typeof hint === "number" && Number.isFinite(hint) ? Math.max(0, Math.min(1e4, hint)) + 30 : 0;
}
async function readWithRetry(run, wait = pause) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const code = errorCode(error);
      const message = error?.message;
      if (message === "file_missing" || message === "image_unavailable") throw error;
      const again = retryAfter(error);
      const limited = again !== void 0;
      if (attempt >= (limited ? 2 : 1) || !limited && code !== "unavailable" && code !== "action_failed" && code !== "timeout")
        throw error;
      await wait(Math.max(again ?? 0, limited ? 450 * 2 ** attempt : 300));
    }
  }
}
function readMenuSetting(menu, read2) {
  const open = () => !menu.aborted;
  return readWithRetry(async () => {
    await requestSlot(open);
    if (!open()) throw { code: "cancelled" };
    return read2();
  });
}

// editor/shortcuts.ts
var table = {
  "new-tab": {
    label: "새 탭으로 세션 추가",
    short: "새 탭",
    key: "N",
    codes: ["KeyN"],
    edits: true
  },
  "previous-tab": {
    label: "이전 탭",
    short: "탭 이동",
    key: ",",
    codes: ["Comma"],
    edits: true
  },
  "next-tab": {
    label: "다음 탭",
    key: ".",
    codes: ["Period"],
    edits: true
  },
  "remove-tab": {
    label: "현재 탭 빼기",
    short: "탭 빼기",
    key: "-",
    codes: ["Minus", "NumpadSubtract"],
    edits: true,
    chatOnly: true
  },
  restore: {
    label: "방금 뺀 것 되돌리기",
    short: "되돌리기",
    key: "Z",
    codes: ["KeyZ"],
    edits: true
  },
  "change-session": {
    label: "현재 탭의 세션 바꾸기",
    key: "K",
    codes: ["KeyK"],
    old: ["⌃⌥KeyK"],
    edits: true
  },
  "add-pane": {
    label: "오른쪽 끝에 칸 추가",
    short: "새 칸",
    key: "O",
    codes: ["KeyO"],
    old: ["⌘⌥⇧KeyN"],
    edits: true
  },
  balance: {
    label: "균등하게 나누기",
    short: "균등 분할",
    key: "U",
    codes: ["KeyU"],
    old: ["⌘⌥Digit0", "⌘⌥Numpad0"],
    edits: true,
    chatOnly: true
  },
  "one-row": {
    label: "한 줄로 펼치기",
    short: "한 줄로",
    key: "Y",
    codes: ["KeyY"],
    old: ["⌘⌥⇧Digit0", "⌘⌥⇧Numpad0"],
    edits: true,
    chatOnly: true
  },
  "split-right": {
    label: "오른쪽으로 나누기",
    short: "오른쪽 분할",
    key: "S",
    codes: ["KeyS"],
    edits: true
  },
  "split-down": {
    label: "아래로 나누기",
    key: "S",
    codes: ["KeyS"],
    shift: true,
    edits: true
  },
  "go-pane": {
    label: "1–8번 칸으로 이동",
    short: "칸 이동",
    key: "1–8",
    codes: ["Digit", "Numpad"].flatMap((row) => Array.from("12345678", (n) => row + n)),
    chatOnly: true
  },
  "remove-pane": {
    label: "칸 전체 빼기",
    short: "칸 닫기",
    key: "J",
    codes: ["KeyJ"],
    old: ["⌘⌥⇧Minus", "⌘⌥⇧NumpadSubtract"],
    edits: true,
    chatOnly: true
  },
  zoom: {
    label: "칸 확대 / 복원",
    short: "확대",
    key: "↩",
    codes: ["Enter", "NumpadEnter"],
    old: ["⌃⌥Enter"]
  },
  "session-list": {
    label: "세션 목록",
    key: "E",
    codes: ["KeyE"],
    old: ["⌃⌥KeyB"]
  },
  "layout-menu": {
    label: "분할 및 배치",
    key: "L",
    codes: ["KeyL"],
    old: ["⌃⌥KeyL"]
  },
  "all-shortcuts": {
    label: "단축키 전체",
    short: "전체 보기",
    key: "/",
    codes: ["Slash"]
  },
  // grid-shortcut.ts handles this one, so there is no code to match here.
  "toggle-grid": {
    label: "Grid 열기 / 돌아가기",
    key: "G",
    codes: []
  }
};
var shortcuts = table;
var actions = Object.keys(table);
var sheetGroups = [
  [
    "탭",
    [["new-tab"], ["previous-tab", "next-tab"], ["remove-tab"], ["restore"], ["change-session"]]
  ],
  ["칸", [["split-right"], ["split-down"], ["go-pane"], ["remove-pane"], ["zoom"]]],
  ["전체 배치", [["add-pane"], ["balance"], ["one-row"], ["layout-menu"]]],
  ["보기", [["session-list"], ["all-shortcuts"], ["toggle-grid"]]]
];
var holdLine = [
  ["new-tab"],
  ["add-pane"],
  ["remove-pane"],
  ["previous-tab", "next-tab"],
  ["remove-tab"],
  ["split-right"],
  ["balance"],
  ["one-row"],
  ["go-pane"],
  ["restore"],
  ["all-shortcuts"]
];
function matchShortcut(event, claimed = event.defaultPrevented) {
  if (claimed || !gridKeysHeld(event)) return;
  const { code, repeat } = event;
  const held = (event.metaKey ? "⌘" : "") + (event.ctrlKey ? "⌃" : "") + (event.altKey ? "⌥" : "") + (event.shiftKey ? "⇧" : "");
  if (held === "⌃⌥" && code.startsWith("Arrow"))
    return { action: "go-neighbor", code, repeat: false };
  const chord = held + code;
  const action2 = actions.find((name2) => {
    const { codes, shift, old } = shortcuts[name2];
    return held === (shift ? "⌘⌥⇧" : "⌘⌥") && codes.includes(code) || old?.includes(chord);
  });
  return action2 && { action: action2, code, repeat };
}
function gridKeysHeld({
  metaKey,
  ctrlKey,
  altKey
}) {
  return altKey && (metaKey || ctrlKey);
}
var heldCaps = ["⌘", "⌥"];
function keyCaps(action2) {
  const { shift, key: key2 } = shortcuts[action2];
  return [...heldCaps, ...shift ? ["⇧"] : [], key2];
}
function hintKey(action2) {
  return keyCaps(action2).slice(heldCaps.length).join("");
}
function keyText(action2) {
  return keyCaps(action2).join("");
}
function tooltip(label2, action2) {
  return label2 + " (" + keyText(action2) + ")";
}
function ariaKeys(...names) {
  return names.flatMap((name2) => {
    const { key: key2, shift } = shortcuts[name2];
    const keys2 = name2 === "go-pane" ? Array.from("12345678") : [key2 === "↩" ? "Enter" : key2];
    return keys2.map((k) => "Meta+Alt+" + (shift ? "Shift+" : "") + k);
  }).join(" ");
}

// editor/pdf-viewer.ts
function fileSurface(className, mount) {
  const tag3 = "grid-file-surface";
  if (!customElements.get(tag3)) {
    customElements.define(
      tag3,
      class extends HTMLElement {
        controller;
        mount;
        connectedCallback() {
          this.controller = new AbortController();
          this.mount?.(this, this.controller.signal);
        }
        disconnectedCallback() {
          this.controller?.abort();
          this.replaceChildren();
        }
      }
    );
  }
  return Object.assign(document.createElement(tag3), { className, mount });
}
function openPdf(lib, data, signal) {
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
      async fetch({ kind, filename }) {
        const encoded = lib.gridPdfAssets[kind]?.[filename];
        if (typeof encoded !== "string") throw Error("Unknown PDF asset");
        return Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      }
    }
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
      const timer = setTimeout(stop, 1e3);
      void task.destroy().catch(() => {
      }).finally(() => {
        clearTimeout(timer);
        stop();
      });
    },
    { once: true }
  );
  return Promise.race([
    task.promise,
    new Promise((_, reject) => {
      port.onerror = () => reject(Error("PDF worker unavailable"));
    })
  ]);
}
function controls(root2, viewer, events, name2, signal) {
  const bar = element("div", "pdf-tools"), search = element("div", "pdf-search");
  const input = element("input"), matches = element("span", "pdf-count"), scale = element("span", "pdf-scale", "100%");
  input.type = "search";
  input.placeholder = "PDF에서 찾기";
  input.setAttribute("aria-label", input.placeholder);
  matches.setAttribute("aria-live", "polite");
  function control(parent2, title2, icon2, run) {
    const b = element("button");
    b.type = "button";
    b.title = title2;
    b.setAttribute("aria-label", title2);
    b.append(glyph(icon2));
    b.onclick = run;
    parent2.append(b);
    return b;
  }
  const min = 0.25, max = 5;
  const zoom = (delta) => {
    if (!delta) viewer.currentScaleValue = "page-width";
    else
      viewer.currentScale = Math.max(
        min,
        Math.min(max, viewer.currentScale * Math.pow(1.2, delta))
      );
  };
  const glass = "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6";
  const minus = control(bar, "축소", glass + "M7 10h6", () => zoom(-1));
  control(bar, "너비에 맞춤", "M3 4v6h6M3 10a9 9 0 1 1 1 7", () => zoom(0));
  const plus = control(bar, "확대", glass + "M7 10h6M10 7v6", () => zoom(1));
  bar.append(scale);
  const filename = element("span", "clip", name2);
  filename.title = name2;
  const show = () => {
    search.hidden = false;
    input.focus({ preventScroll: true });
    input.select();
  };
  const hide = () => {
    search.hidden = true;
    events.dispatch("findbarclose", { source: root2 });
    root2.focus({ preventScroll: true });
  };
  control(bar, "PDF에서 찾기 (⌘F)", glass, show);
  bar.append(filename, element("span", "pdf-caption", "PDF 미리보기"));
  search.hidden = true;
  const find = (again = false, previous = false) => {
    if (!input.value) {
      matches.textContent = "";
      events.dispatch("findbarclose", { source: root2 });
      return;
    }
    events.dispatch("find", {
      source: root2,
      type: again ? "again" : "",
      query: input.value,
      highlightAll: true,
      caseSensitive: false,
      entireWord: false,
      findPrevious: previous
    });
  };
  input.oninput = () => find();
  search.append(input, matches);
  control(search, "이전 결과", "m6 15 6-6 6 6", () => find(true, true));
  control(search, "다음 결과", "m6 9 6 6 6-6", () => find(true));
  control(search, "찾기 닫기", "M6 6l12 12M18 6 6 18", hide);
  root2.append(bar, search);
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
  root2.addEventListener(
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
    { signal }
  );
  root2.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1 : -1);
    },
    { signal, passive: false }
  );
}
function pdfViewer(file, name2) {
  return fileSurface("grid-pdf", (root2, signal) => {
    root2.tabIndex = 0;
    root2.setAttribute("aria-label", name2);
    const viewport = element("div", "pdf-scroll"), pages = element("div", "pdfViewer");
    viewport.append(pages);
    const preview2 = element("div", "pdf-preview");
    preview2.append(viewport);
    root2.append(preview2);
    const life = new AbortController();
    signal.addEventListener("abort", () => life.abort(), { once: true });
    const fail2 = (error) => {
      if (life.signal.aborted) return;
      life.abort();
      const label2 = error?.name === "PasswordException" ? "암호로 보호된 PDF입니다." : "PDF를 불러올 수 없어요.";
      const alert = element("div", "side-info", label2);
      alert.setAttribute("role", "alert");
      root2.replaceChildren(alert);
      root2.dispatchEvent(new Event("grid-preview-failed", { bubbles: true }));
    };
    void (async () => {
      if (file.size > 50 * 1024 * 1024) throw Error("too_large");
      const [lib, buffer] = await Promise.all([import("./pdf-local.mjs"), file.arrayBuffer()]);
      if (signal.aborted) return;
      const doc2 = await openPdf(lib, new Uint8Array(buffer), life.signal);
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
        maxCanvasPixels: 16 * 1024 * 1024
      });
      linkService.setViewer(viewer);
      controls(root2, viewer, eventBus, name2, life.signal);
      let timer;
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
        if (error) fail2(error);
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
        { once: true }
      );
      viewer.setDocument(doc2);
      linkService.setDocument(doc2);
      findController.setDocument(doc2);
    })().catch(fail2);
  });
}
var pdfViewerCss = `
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

// editor/attachment-image.ts
import {
  assertRasterImagePreviewWithinLimits,
  detectImageFileSignature,
  RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES,
  sanitizeAgentSessionAttachmentName
} from "./native-file-links.mjs";
var inlineTypes = /* @__PURE__ */ new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"]
]);
var inlineImageAccept = Array.from(new Set(inlineTypes.values())).join(",");
function imageType(file) {
  return inlineTypes.get(file.name.match(/\.([a-z]+)$/i)?.[1].toLowerCase() ?? "");
}
var checkedImages = /* @__PURE__ */ new WeakMap();
function checkImage(file, type) {
  const checked = checkedImages.get(file);
  if (checked) return checked;
  const result = file.slice(0, RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES).arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    const valid4 = assertRasterImagePreviewWithinLimits(bytes, type);
    const signature = valid4 && imageType(file) && detectImageFileSignature(bytes);
    if (!signature || signature.mimeType === type) return { mimeType: type, name: file.name };
    const name2 = file.name.slice(0, file.name.lastIndexOf(".") + 1) + signature.extension;
    return { mimeType: signature.mimeType, name: sanitizeAgentSessionAttachmentName(name2) };
  }).catch(() => void 0);
  checkedImages.set(file, result);
  return result;
}

// editor/upload.ts
var chunkSize = 36 * 1024;
var ticketBudget = 224;
var waiting = /* @__PURE__ */ new Set();
var reserved = 0;
var lastProgress = 0;
function releaseSpace(count) {
  reserved -= count;
  waiting.values().next().value?.();
}
async function reserveSpace(count, check4) {
  if (count > ticketBudget) throw Object.assign(Error("too_large"), { code: "too_large" });
  if (!waiting.size && reserved + count <= ticketBudget) {
    reserved += count;
    return;
  }
  const busy = () => Object.assign(Error("rate_limited"), { code: "rate_limited" });
  if (waiting.size >= 16) throw busy();
  const started = performance.now();
  let resume;
  const wake = () => resume();
  waiting.add(wake);
  try {
    do {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5e3);
        resume = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      await check4();
      const time2 = performance.now();
      if (time2 - Math.max(started, lastProgress) >= 6e4 || time2 - started >= 45 * 6e4)
        throw busy();
    } while (waiting.values().next().value !== wake || reserved + count > ticketBudget);
    reserved += count;
  } finally {
    waiting.delete(wake);
    waiting.values().next().value?.();
  }
}
function base64(chunk) {
  const bytes = new Uint8Array(chunk);
  let data = "";
  for (let i = 0; i < bytes.length; i += 4096)
    data += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(data);
}
function release(id, token) {
  return requestSlot().then(() => orca.plugin.request("grid.upload", { id, action: "abort", token })).catch(() => {
  });
}
async function stage(id, file, check4, previous, delivery) {
  const type = imageType(file);
  const image = type ? await checkImage(file, type) : void 0;
  await requestSlot();
  await check4();
  const { token } = await orca.plugin.request("grid.upload", {
    id,
    action: "start",
    size: file.size,
    name: image?.name ?? file.name,
    ...previous ? { previous } : {},
    ...delivery ? { delivery } : {}
  });
  if (!token) throw Error("upload unavailable");
  try {
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      await check4();
      const chunk = await file.slice(offset, offset + chunkSize).arrayBuffer();
      await requestSlot();
      await check4();
      const reply = await orca.plugin.request("grid.upload", {
        id,
        action: "append",
        token,
        offset,
        content: base64(chunk)
      });
      if (reply.received !== offset + chunk.byteLength) throw Error("upload incomplete");
      if (waiting.size) lastProgress = performance.now();
    }
    await requestSlot();
    await check4();
    const done = await orca.plugin.request("grid.upload", { id, action: "commit", token });
    if (done.token !== token) throw Error("wrong upload");
    if (waiting.size) lastProgress = performance.now();
    return token;
  } catch (error) {
    if (!previous) await release(id, token);
    throw error;
  }
}
var draftOpenLifetime = 4 * 6e4;
var draftOpenCopies = /* @__PURE__ */ new WeakMap();
async function openDraftCopy({ id, scope, draft }, destination, check4) {
  await check4();
  let saved = draftOpenCopies.get(draft);
  if (!saved || saved.id !== id || saved.scope !== scope || saved.expires <= Date.now()) {
    const token = await stage(id, draft, check4);
    saved = { id, scope, token, expires: Date.now() + draftOpenLifetime };
    draftOpenCopies.set(draft, saved);
  }
  await check4();
  try {
    return await orca.plugin.request("grid.draftAction", {
      id,
      scope,
      token: saved.token,
      destination
    });
  } catch (error) {
    if (draftOpenCopies.get(draft) === saved && ["not_permitted", "conflict"].includes(error?.code))
      draftOpenCopies.delete(draft);
    throw error;
  }
}
async function withUploads(id, files, submit, check4, delivery) {
  let previous;
  const parts = [];
  const selected = files.slice();
  const count = selected.reduce((sum, item) => sum + Number(item.kind === "new"), 0);
  if (count) await reserveSpace(count, check4);
  try {
    if (count) await check4();
    for (const item of selected) {
      if (item.kind === "stored") {
        parts.push("file:" + item.index);
        continue;
      }
      if (item.kind === "existing") {
        parts.push(item.index);
        continue;
      }
      const { file } = item;
      previous = await stage(id, file, check4, previous, delivery);
      parts.push(previous);
    }
    await check4();
    const result = await submit(parts);
    if (delivery) previous = void 0;
    return result;
  } finally {
    if (previous) void release(id, previous).finally(() => releaseSpace(count));
    else if (count) releaseSpace(count);
  }
}

// editor/file-menu.ts
function markdownPreviewGesture(event) {
  return (event.type === "click" || event.type === "keydown") && event.altKey && event.metaKey && !event.shiftKey;
}
function fileShortcut(event) {
  return event.isTrusted && !event.repeat && !event.isComposing && event.key === "Enter" && (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey);
}
var key = "grid.fileClick.v1";
var copy = "M9 9h12v12H9zM15 6V3H3v12h3";
var settings = "M10 2h4l.6 2.6 2 .9L19 4.3l2.2 3.4-2 2V14l2 2.2-2.2 3.5-2.5-1.3-1.9 1L14 22h-4l-.6-2.6-2-.9L5 19.7l-2.2-3.5 2-2.2V9.7l-2-2L5 4.3l2.5 1.2 1.9-.9ZM15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0";
var external = "M14 3h7v7m0-7L10 14m0-9H4a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6";
var check = "M20 6 9 17l-5-5";
var closeCurrent;
var clickMode = "actions";
async function loadFilePreference() {
  const mode = await orca.storage.get(key).catch(() => null);
  if (mode === "open" || mode === "none") clickMode = mode;
}
function action(label2, run, path) {
  const button2 = element("button", path ? "file-icon" : "file-action");
  button2.type = "button";
  button2.title = label2;
  button2.setAttribute("aria-label", label2);
  button2.append(path ? glyph(path) : element("span", "clip", label2));
  button2.onclick = (event) => {
    if (event.isTrusted) run();
  };
  return button2;
}
function fileRequest(source, destination) {
  return "key" in source ? orca.plugin.request("grid.attachmentAction", { key: source.key, destination }) : orca.plugin.request("grid.openFile", { ...source, destination });
}
function activateFile(event, anchor, source, {
  editor,
  fail: fail2,
  direct = false,
  currentLink = () => anchor.isConnected ? anchor : void 0
}) {
  if (!event.isTrusted || "button" in event && event.type === "auxclick" && event.button !== 1)
    return;
  event.preventDefault();
  event.stopPropagation();
  const name2 = "draft" in source ? source.draft.name : fileName(source);
  const html = /\.html?$/i.test(name2);
  const externalAction = (destination) => {
    if (!("draft" in source)) return fileRequest(source, destination);
    return openDraftCopy(source, destination, async () => {
      if (!currentLink()) throw Error("conflict");
    });
  };
  const open = async (destination) => {
    const link = currentLink();
    if (!link || link.hasAttribute("data-opening-file")) return;
    if (destination === "editor") {
      if ("draft" in source) return editor(link, { openCopy: () => externalAction("system") });
      return editor(link, markdownPreviewGesture(event) ? { previewMarkdown: true } : {});
    }
    link.dataset.openingFile = "";
    link.setAttribute("aria-busy", "true");
    try {
      await externalAction(destination);
    } catch (error) {
      if (!currentLink()) return;
      if (destination === "system" && error?.message === "file_open_failed") {
        fail2(error);
        const current = currentLink();
        if (current && (!html || "draft" in source)) editor(current, {});
        else if (current) await externalAction("browser").catch(fail2);
        return;
      }
      fail2(error);
    } finally {
      delete link.dataset.openingFile;
      link.removeAttribute("aria-busy");
    }
  };
  fileMenu(event, anchor, {
    html,
    currentLink,
    direct,
    attachment: "key" in source || "draft" in source,
    draft: "draft" in source,
    open,
    fail: fail2,
    info: async () => {
      if ("draft" in source) return { path: name2, system: true, html };
      const result = await readWithRetry(() => fileRequest(source, "info"));
      if (!("system" in result) || !currentLink()) throw Error("unavailable");
      return result;
    }
  });
}
function fileMenu(event, anchor, options) {
  closeCurrent?.();
  const forced = event.type === "contextmenu";
  const direct = options.direct || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || "button" in event && event.button === 1;
  const primary2 = options.html ? "browser" : "editor";
  const alternate = "system";
  if (!forced && !direct && clickMode === "none") {
    if (options.attachment) options.open("editor");
    return;
  }
  if (!forced && (direct || clickMode === "open")) {
    options.open(event.shiftKey ? alternate : primary2);
    return;
  }
  const rect = anchor.getBoundingClientRect();
  const keyboard = !("clientX" in event) || event.detail === 0 && !forced;
  const x = keyboard ? rect.left : event.clientX;
  const y = keyboard ? rect.bottom : event.clientY;
  const menu = element("div", "file-menu");
  menu.dataset.linkActionPopover = "";
  menu.setAttribute("role", "dialog");
  menu.setAttribute("aria-label", "파일 작업");
  const life = new AbortController();
  const { signal } = life;
  const close = (restore3 = false) => {
    if (signal.aborted) return;
    life.abort();
    menu.remove();
    closeCurrent = void 0;
    anchor.removeAttribute("aria-expanded");
    if (restore3) options.currentLink()?.focus({ preventScroll: true });
  };
  closeCurrent = () => close();
  const current = () => !signal.aborted && !!options.currentLink()?.getClientRects().length;
  const place = () => {
    const { offsetHeight: h, offsetWidth: w } = menu;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(y - h - 6 >= 8 ? y - h - 6 : y + 6, innerHeight - h - 8)) + "px";
  };
  const outside = (e) => {
    if (!(e.target instanceof Node && menu.contains(e.target))) close();
  };
  document.addEventListener("pointerdown", outside, { capture: true, signal });
  document.addEventListener(
    "scroll",
    (e) => {
      if (!(e.target instanceof Node) || !e.target.contains(anchor)) return;
      const link = options.currentLink();
      const now = link?.getBoundingClientRect();
      if (!now || Math.abs(now.left - rect.left) > 1 || Math.abs(now.top - rect.top) > 1) close();
    },
    { capture: true, signal }
  );
  window.addEventListener("blur", closeCurrent, { signal });
  window.addEventListener("resize", closeCurrent, { signal });
  document.addEventListener("visibilitychange", closeCurrent, { signal });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      }
      const buttons = Array.from(menu.querySelectorAll("button:enabled"));
      const i = buttons.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Tab") {
        if (!buttons.length) return;
        const backwards = e.key === "ArrowUp" || e.shiftKey;
        const next = i < 0 ? backwards ? buttons.length - 1 : 0 : i + (backwards ? -1 : 1);
        e.preventDefault();
        e.stopPropagation();
        buttons[(next + buttons.length) % buttons.length]?.focus({ preventScroll: true });
      }
    },
    { capture: true, signal }
  );
  anchor.setAttribute("aria-expanded", "true");
  anchor.setAttribute("aria-busy", "true");
  signal.addEventListener("abort", () => anchor.removeAttribute("aria-busy"), { once: true });
  void options.info().then((info) => {
    if (!current()) return close();
    anchor.removeAttribute("aria-busy");
    const head = element("div", "file-menu-head");
    const label2 = element("span", "", info.path);
    label2.title = info.path;
    label2.dataset.terminalLinkDestination = "";
    const copyLabel = options.draft ? "파일 이름 복사" : "파일 경로 복사";
    const copyBtn = action(
      copyLabel,
      () => {
        if (copyText(info.path)) {
          copyBtn.replaceChildren(glyph(check));
          copyBtn.setAttribute("aria-label", "복사됨");
          setTimeout(() => {
            copyBtn.replaceChildren(glyph(copy));
            copyBtn.setAttribute("aria-label", copyLabel);
          }, 1600);
        } else window.getSelection()?.selectAllChildren(label2);
      },
      copy
    );
    const gear = action(
      "파일 링크 설정",
      () => {
        menu.replaceChildren(element("div", "file-menu-head", "Grid에서 파일 링크 클릭"));
        for (const [value, title2] of [
          ["actions", "동작 메뉴 표시"],
          ["open", "바로 열기"],
          ["none", "⌘클릭으로만 열기"]
        ]) {
          const choice = action(title2, () => {
            close(true);
            void orca.storage.set(key, value).then(() => {
              clickMode = value;
            }).catch(options.fail);
          });
          if (clickMode === value) choice.append(glyph(check));
          menu.append(choice);
        }
        menu.append(element("small", "", "오른쪽 클릭으로 메뉴 열기"));
        place();
        menu.querySelector("button")?.focus({ preventScroll: true });
      },
      settings
    );
    head.append(label2, copyBtn, gear);
    menu.append(head);
    const add = (title2, destination, keys2) => {
      const button2 = action(title2, () => {
        const valid4 = current();
        close(true);
        if (valid4) options.open(destination);
      });
      button2.dataset.destination = destination;
      if (destination === "finder" || destination === "system" && options.html)
        button2.prepend(glyph(external));
      if (destination === "browser")
        button2.prepend(
          glyph("M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M2 12h20M12 2Q4 12 12 22Q20 12 12 2")
        );
      if (keys2.length) {
        const group2 = element("span", "file-keys");
        for (const k of keys2) group2.append(element("kbd", "", k));
        button2.append(group2);
      }
      menu.append(button2);
    };
    add(options.html ? "Orca 브라우저" : "파일 열기", primary2, ["⌘", "Click"]);
    if (info.system)
      add(options.html ? "시스템 브라우저" : "기본 앱으로 열기", alternate, ["⇧", "⌘", "Click"]);
    add("Finder에서 보기", "finder", []);
    if (options.draft)
      menu.append(element("small", "", "외부 앱과 Finder에서는 Orca에 저장한 첨부 사본을 열어요."));
    document.body.append(menu);
    place();
    if (keyboard)
      menu.querySelector(".file-action")?.focus({ preventScroll: true });
  }).catch((error) => {
    const show = current();
    close();
    if (show) options.fail(error);
  });
}
var fileMenuCss = `
.file-menu{position:fixed;z-index:1000;box-sizing:border-box;width:max-content;min-width:min(208px,calc(100vw - 16px));max-width:min(336px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto;padding:4px;border:1px solid color-mix(in srgb,var(--fg) 14%,transparent);border-radius:8px;background:color-mix(in srgb,var(--bg) 82%,transparent);backdrop-filter:blur(18px);color:var(--fg);box-shadow:0 16px 36px #0000003d,inset 0 1px #ffffff24;letter-spacing:.16px}
.file-menu-head{display:flex;align-items:center;gap:4px;overflow:hidden;border-bottom:1px solid var(--line);margin-bottom:2px;padding:2px 6px;color:var(--muted);font:12px/16px "SF Mono",SFMono-Regular,Menlo,var(--code-font)}
.file-menu-head>span{flex:1;min-width:0;word-break:break-all;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;user-select:text}
.file-menu .file-icon{width:24px;height:24px;flex:none;padding:0;border-radius:8px}
.file-menu svg{width:14px;height:14px;stroke-width:2}.file-menu .file-icon svg{width:12px;height:12px}.file-menu button{letter-spacing:inherit}
.file-menu .file-action{height:32px;width:100%;justify-content:flex-start;gap:6px;padding:0 6px;border-radius:8px;font:400 13px/20px var(--app-font)}
.file-menu .clip{flex:1;text-align:left}
.file-keys{display:flex;gap:4px}
.file-keys kbd{font:500 11px/17px var(--app-font);padding:0 4px;min-width:20px;border-radius:4px;border:1px solid color-mix(in srgb,var(--fg) 9%,transparent);color:var(--muted);background:color-mix(in srgb,var(--hover) 65%,transparent);box-shadow:0 1px 3px #0000001a,0 1px 2px -1px #0000001a}
.file-menu small{display:block;padding:3px 6px;color:var(--muted)}
`;

// editor/side-file.ts
import {
  detectImageFileSignature as detectImageFileSignature2,
  filePreviewForPath,
  nativeChatAttachmentPreviewKind as nativeChatAttachmentPreviewKind2,
  playableBrowserMediaMimeType
} from "./native-file-links.mjs";
function sameFileSource(a, b) {
  if ("key" in a || "key" in b)
    return "key" in a && "key" in b && a.key === b.key && a.name === b.name;
  return a.id === b.id && a.scope === b.scope && a.href === b.href && a.fromChange === b.fromChange && a.fromMessage === b.fromMessage;
}
async function loadSideFile(source, signal) {
  const read2 = (request2) => readWithRetry(() => {
    signal?.throwIfAborted();
    return request2();
  });
  if ("key" in source) {
    const kind = nativeChatAttachmentPreviewKind2(source.name);
    if (kind === "text" || kind === "csv") {
      try {
        const { text: text2 } = await read2(
          () => orca.plugin.request("grid.preview", { key: source.key }, { signal })
        );
        return { kind: "text", path: source.name, relative: source.name, text: text2 };
      } catch (error) {
        if (!["too_large", "not_permitted"].includes(error?.code ?? ""))
          throw error;
      }
    }
    const page2 = await read2(
      () => orca.plugin.request(
        "grid.attachmentAction",
        { key: source.key, destination: "side" },
        { signal }
      )
    );
    if (!("kind" in page2)) throw Error("unavailable");
    return page2;
  }
  const page = await read2(
    () => orca.plugin.request("grid.openFile", { ...source, destination: "side" }, { signal })
  );
  if (!("kind" in page)) throw Error("unavailable");
  return page;
}
function fileName(source) {
  if ("key" in source) return source.name;
  const leaf = source.href.split("/").at(-1).replace(/(?:#L[\dLC-]+|:\d+(?::\d+)?)$/i, "");
  try {
    return decodeURIComponent(leaf);
  } catch {
    return leaf;
  }
}
function documentLink(source, relative, href) {
  if ("key" in source) return;
  const { id, scope, fromMessage } = source;
  const origin = fromMessage ? { id, scope, fromMessage } : { id, scope };
  if (/^(?:file:\/\/\/|\/|~\/)/i.test(href)) return { ...origin, href };
  const parts = relative.split("/").slice(0, -1);
  const dir = source.fromChange || fromMessage && /^(?:file:\/\/\/|\/|~\/|\.\.\/)/i.test(source.href) ? source.href.split("/").slice(0, -1) : parts.map(encodeURIComponent);
  let depth = parts.length;
  while (href.startsWith("../")) {
    if (depth-- === 0 || !dir.length) return;
    dir.pop();
    href = href.slice(3);
  }
  if (!href || /^(?:\/|~|file:)/i.test(href) || !fileHref(href, "link")) return;
  return { ...origin, href: [...dir, href].join("/") };
}
function isMarkdown(path) {
  return /\.(?:md|markdown|mdown|mdx)$/i.test(path);
}
function sourceView(text2, file, jump) {
  const pre = element("pre", "side-source");
  const body = element("code");
  const source = text2.replace(/\r\n?/g, "\n");
  const lines3 = source.split("\n");
  const numbers = element(
    "span",
    "side-numbers",
    Array.from({ length: lines3.length }, (_, i) => i + 1).join("\n")
  );
  numbers.setAttribute("aria-hidden", "true");
  highlight(body, source, file.relative.split(".").pop() ?? "");
  pre.append(numbers, body);
  if (file.line) {
    const row = Math.min(file.line, lines3.length) - 1;
    const column = Math.min((file.column ?? 1) - 1, lines3[row].length);
    const selected = element("span", "side-selected");
    selected.setAttribute("aria-hidden", "true");
    selected.style.top = row + "lh";
    selected.dataset.line = String(row + 1);
    selected.dataset.column = String(column + 1);
    pre.prepend(selected);
    requestAnimationFrame(() => {
      const viewport = pre.parentElement;
      if (!viewport || !pre.isConnected) return;
      if (jump) viewport.scrollTop = selected.offsetTop - viewport.clientHeight / 3;
      let offset = lines3.slice(0, row).join("\n").length + (row ? 1 : 0) + column;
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
          const marker = element("span", "side-column");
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
function isPreviewable(path) {
  return isMarkdown(path) || /\.(?:csv|tsv|svg|ipynb)$/i.test(path);
}
function delimitedRows(source, separator) {
  const rows = [];
  let row = [], field = "", quoted = false, clipped = false;
  const text2 = source.replace(/\r\n?/g, "\n");
  let cells3 = 0;
  for (let i = 0; i <= text2.length; i++) {
    const c = text2[i];
    if (quoted) {
      if (c === void 0) return null;
      if (c !== '"') field += c;
      else if (text2[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        if (i + 1 < text2.length && text2[i + 1] !== separator && text2[i + 1] !== "\n") return null;
      }
    } else if (c === '"' && !field) quoted = true;
    else if (c === separator || c === "\n" || c === void 0) {
      if (c === void 0 && !row.length && !field && text2.endsWith("\n")) break;
      if (row.length < 100) row.push(field);
      else clipped = true;
      field = "";
      if (c !== separator) {
        rows.push(row);
        cells3 += row.length;
        row = [];
        if (cells3 >= 1e4 || rows.length >= 1e3) {
          if (i + 1 < text2.length) clipped = true;
          break;
        }
      }
    } else field += c;
  }
  return { rows, clipped };
}
function tablePreview(text2, separator) {
  const parsed = delimitedRows(text2, separator);
  if (!parsed) return element("div", "side-info", "따옴표를 확인하세요. 소스에서 원문을 볼 수 있어요.");
  const wrap = element("div", "side-table");
  if (parsed.clipped)
    wrap.append(element("div", "side-info", "표의 일부만 표시합니다. 소스에서 전체 내용을 확인하세요."));
  const table2 = element("table");
  const head = table2.createTHead(), body = table2.createTBody();
  parsed.rows.forEach((row, i) => {
    const tr = (i === 0 ? head : body).insertRow();
    tr.append(element("th", "", String(i + 1)));
    for (const field of row) tr.append(element(i === 0 ? "th" : "td", "", field));
  });
  wrap.append(table2);
  return wrap;
}
function svgPreview(file) {
  const failed = () => element("div", "side-info", "SVG 미리보기를 표시할 수 없어요. 소스에서 내용을 확인하세요.");
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|<\s*(?:script|foreignObject)\b|\bon[a-z]+\s*=|\bhref\s*=\s*["'](?!#)|@import|url\s*\(\s*["']?(?![#'"])/i.test(
    file.text
  ))
    return failed();
  const image = element("img", "side-image");
  image.alt = file.relative;
  image.onerror = () => image.replaceWith(failed());
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(file.text);
  return image;
}
function lines(value) {
  return typeof value === "string" ? value : Array.isArray(value) && value.every((s) => typeof s === "string") ? value.join("") : void 0;
}
function notebookCells(text2) {
  try {
    const raw = JSON.parse(text2);
    if (raw?.nbformat !== 4 || !Array.isArray(raw.cells)) return;
    const language = typeof raw.metadata?.language_info?.name === "string" ? String(raw.metadata.language_info.name).slice(0, 48) : "python";
    const cells3 = [];
    for (const cell of raw.cells.slice(0, 200)) {
      const source = lines(cell?.source);
      const kind = cell?.cell_type;
      if (source === void 0 || !["markdown", "code", "raw"].includes(kind)) return;
      const outputs = [];
      if (kind === "code" && Array.isArray(cell.outputs)) {
        for (const output of cell.outputs.slice(0, 20)) {
          outputs.push(
            lines(output?.text) ?? lines(output?.data?.["text/plain"]) ?? lines(output?.traceback) ?? "이 출력은 소스에서 확인하세요."
          );
        }
        if (cell.outputs.length > 20) outputs.push("나머지 출력은 소스에서 확인하세요.");
      }
      cells3.push({
        kind,
        source,
        outputs,
        execution: Number.isSafeInteger(cell.execution_count) ? String(cell.execution_count) : " "
      });
    }
    return { cells: cells3, language, clipped: raw.cells.length > cells3.length };
  } catch {
    return;
  }
}
function notebookPreview(text2, source, relative, follow) {
  const notebook = notebookCells(text2);
  if (!notebook)
    return element("div", "side-info", "노트북 형식을 읽을 수 없어요. 소스에서 내용을 확인하세요.");
  if (!notebook.cells.length) return element("div", "side-info", "빈 노트북입니다.");
  const documentView = element("div", "side-notebook");
  for (const cell of notebook.cells) {
    const row = element("section", "notebook-cell");
    if (cell.kind === "markdown") {
      const copy2 = element("div", "prose");
      markdown(copy2, cell.source);
      for (const button2 of copy2.querySelectorAll("button[data-file-href]")) {
        const child = documentLink(source, relative, button2.dataset.fileHref);
        if (!child) {
          button2.replaceWith(button2.textContent ?? "");
          continue;
        }
        bindDocumentLink(button2, child, follow);
      }
      row.append(copy2);
    } else {
      const pre = element("pre");
      const code = element("code");
      if (cell.kind === "code") {
        row.append(element("div", "cell-caption", "[" + cell.execution + "]  " + notebook.language));
        highlight(code, cell.source, notebook.language);
      } else code.textContent = cell.source;
      pre.append(code);
      row.append(pre);
      for (const output of cell.outputs) row.append(element("pre", "cell-result", output));
    }
    documentView.append(row);
  }
  if (notebook.clipped)
    documentView.append(element("div", "side-info", "나머지 셀은 소스에서 확인하세요."));
  return documentView;
}
async function loadFileMedia(source, mime, signal) {
  const target = "key" in source ? { key: source.key } : source;
  let ticket;
  let offset = 0;
  let size = 0;
  const parts = [];
  try {
    do {
      signal?.throwIfAborted();
      await requestSlot(() => !signal?.aborted);
      signal?.throwIfAborted();
      const chunk = await orca.plugin.request(
        "grid.fileMedia",
        ticket ? { ticket, offset } : { source: target }
      );
      if ("cancelled" in chunk) throw Error("cancelled");
      if (!/^[a-f0-9]{64}$/.test(chunk.ticket) || chunk.offset !== offset || !Number.isSafeInteger(chunk.size) || chunk.size <= 0 || chunk.size > 50 * 1024 * 1024 || ticket && (chunk.ticket !== ticket || chunk.size !== size) || !chunk.content || chunk.content.length > 699052)
        throw Error("file_changed");
      ticket = chunk.ticket;
      size = chunk.size;
      signal?.throwIfAborted();
      const raw = atob(chunk.content);
      if (raw.length !== Math.min(512 * 1024, size - offset)) throw Error("file_changed");
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      if (!offset && mime.startsWith("image/"))
        mime = detectImageFileSignature2(bytes)?.mimeType ?? mime;
      parts.push(new Blob([bytes]));
      offset += bytes.length;
    } while (offset < size);
    return new Blob(parts, { type: playableBrowserMediaMimeType(mime) });
  } finally {
    if (ticket && offset < size)
      void orca.plugin.request("grid.fileMedia", { ticket, cancel: true }).catch(() => {
      });
  }
}
function fileFallback(source, message, browser = false) {
  const wrap = element("div", "side-info file-fallback");
  const issue = element("div", "file-open-issue");
  issue.setAttribute("role", "alert");
  const add = (caption, destination) => {
    const button2 = element("button", "side-pdf", caption);
    button2.type = "button";
    button2.onclick = async (event) => {
      if (!event.isTrusted || button2.disabled || !wrap.isConnected) return;
      button2.disabled = true;
      issue.textContent = "";
      try {
        await fileRequest(source, destination);
      } catch (error) {
        issue.textContent = openFileError(error);
      } finally {
        button2.disabled = false;
      }
    };
    wrap.append(button2);
  };
  wrap.append(element("span", "", message));
  add("기본 앱으로 열기", "system");
  if (browser && "href" in source) add("Orca 브라우저에서 PDF 열기", "browser");
  add("Finder에서 보기", "finder");
  wrap.append(issue);
  return wrap;
}
function filePreview(file, source) {
  if (file.reason === "private") return element("div", "side-info", messages.private);
  const media = filePreviewForPath(file.relative);
  if (!media || media.mimeType === "image/svg+xml")
    return fileFallback(source, messages[file.reason]);
  return fileSurface("file-media", (root2, signal) => {
    root2.append(element("div", "side-info", "불러오는 중…"));
    const fail2 = (error) => {
      if (signal.aborted) return;
      const large = error?.code === "too_large";
      root2.replaceChildren(
        fileFallback(source, large ? messages.large : "파일을 미리 볼 수 없어요.", !!file.pdf)
      );
    };
    void loadFileMedia(source, media.mimeType, signal).then((blob) => {
      if (signal.aborted) return;
      if (media.kind === "pdf") {
        root2.addEventListener("grid-preview-failed", () => fail2(), { signal, once: true });
        root2.replaceChildren(pdfViewer(blob, file.relative));
        return;
      }
      const url = URL.createObjectURL(blob);
      const view = media.kind === "image" ? element("img", "side-image") : element(media.kind);
      if (view instanceof HTMLImageElement) view.alt = file.relative;
      else {
        view.controls = true;
        view.preload = "metadata";
        view.setAttribute("aria-label", file.relative);
        if (view instanceof HTMLVideoElement) view.playsInline = true;
      }
      const release2 = () => {
        view.onerror = null;
        if (view instanceof HTMLMediaElement) view.pause();
        view.removeAttribute("src");
        if (view instanceof HTMLMediaElement) view.load();
        URL.revokeObjectURL(url);
      };
      signal.addEventListener("abort", release2, { once: true });
      view.onerror = () => {
        signal.removeEventListener("abort", release2);
        release2();
        fail2();
      };
      view.src = url;
      root2.replaceChildren(view);
    }).catch(fail2);
  });
}
function bindDocumentLink(button2, child, follow) {
  const showError = (error) => {
    button2.title = openFileError(error);
    const line2 = element("span", "file-link-error", button2.title);
    line2.setAttribute("role", "alert");
    button2.after(line2);
    setTimeout(() => line2.remove(), 5e3);
  };
  const open = (event) => activateFile(event, button2, child, {
    direct: true,
    editor: (_, hint) => follow(child, hint),
    fail: showError
  });
  button2.addEventListener("keydown", (event) => {
    if (fileShortcut(event)) open(event);
  });
  for (const type of ["click", "auxclick", "contextmenu"])
    button2.addEventListener(type, open);
}
var sidePreviewCss = pdfViewerCss + `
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
var messages = {
  private: "이 파일은 Grid에서 미리 볼 수 없어요.",
  large: "파일이 커서 미리 볼 수 없어요.",
  binary: "미리보기를 지원하지 않는 파일 형식이에요."
};
function renderSideFile(file, formatted, source, jump, follow) {
  if (file.kind === "unsupported") return filePreview(file, source);
  if (file.kind === "image") {
    const image = element("img", "side-image");
    image.alt = file.relative;
    image.src = "data:" + file.mime + ";base64," + file.content;
    image.onerror = () => image.replaceWith(element("div", "side-info", "이미지를 표시할 수 없어요."));
    return image;
  }
  if (!file.text) return element("div", "side-info", "빈 파일입니다.");
  if (!formatted) return sourceView(file.text, file, jump);
  if (/\.ipynb$/i.test(file.relative))
    return notebookPreview(file.text, source, file.relative, follow);
  if (/\.svg$/i.test(file.relative)) return svgPreview(file);
  if (/\.[ct]sv$/i.test(file.relative))
    return tablePreview(file.text, /\.tsv$/i.test(file.relative) ? "	" : ",");
  return markdownPreview(file.text, { source, relative: file.relative, follow });
}
function markdownPreview(text2, context) {
  const prose2 = element("div", "prose side-markdown");
  markdown(prose2, text2, "file");
  if (!context || "key" in context.source) {
    for (const button2 of prose2.querySelectorAll("button[data-file-href]"))
      button2.replaceWith(button2.textContent ?? "");
    return prose2;
  }
  const { source, relative, follow } = context;
  for (const link of prose2.querySelectorAll('span[title^="../"]')) {
    if (documentLink(source, relative, link.title))
      link.replaceWith(fileButton(link.textContent ?? link.title, link.title));
  }
  const pictures = /* @__PURE__ */ new Map();
  let remaining = 4;
  for (const button2 of prose2.querySelectorAll("button[data-file-href]")) {
    const href = button2.dataset.fileHref;
    const child = documentLink(source, relative, href);
    if (!child) {
      button2.replaceWith(button2.textContent ?? "");
      continue;
    }
    if (remaining > 0 && button2.hasAttribute("data-markdown-image") && !/^(?:~|\/|file:)/i.test(href) && /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(href)) {
      remaining--;
      const existing = pictures.get(href);
      if (existing) existing.buttons.push(button2);
      else pictures.set(href, { buttons: [button2], ref: child });
    }
    button2.onclick = null;
    bindDocumentLink(button2, child, follow);
  }
  if (pictures.size)
    queueMicrotask(async () => {
      for (const { buttons, ref } of pictures.values()) {
        if (!prose2.isConnected) return;
        try {
          const pic = await loadSideFile(ref);
          if (!prose2.isConnected || pic.kind !== "image") continue;
          const img = element("img");
          img.src = "data:" + pic.mime + ";base64," + pic.content;
          await img.decode();
          for (const button2 of buttons) {
            if (!button2.isConnected) continue;
            const tile = img.parentNode ? img.cloneNode() : img;
            tile.alt = button2.textContent ?? "";
            button2.classList.add("side-picture");
            button2.replaceChildren(tile);
          }
        } catch {
        }
      }
    });
  return prose2;
}

// editor/tiling.ts
var MAX_PANES = 8;
function validWeight(weight) {
  return typeof weight === "number" && weight >= Number.EPSILON && weight <= 1 / Number.EPSILON;
}
function isList(value) {
  return Array.isArray(value) && value.length <= MAX_PANES && Object.keys(value).length === value.length;
}
function isGroupRecord(node) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return false;
  const keys2 = Object.keys(node);
  return keys2.length === 2 && keys2.includes("axis") && keys2.includes("parts");
}
function readTile(value, count) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_PANES) return;
  let slot = 0;
  function read2(node, parent2, depth = 0) {
    if (typeof node === "number") return Object.is(node, slot) && slot < count ? slot++ : void 0;
    if (depth >= count - 1 || !isGroupRecord(node)) return;
    const { axis, parts } = node;
    if (axis !== "x" && axis !== "y" || axis === parent2 || !isList(parts) || parts.length < 2 || parts.length > count)
      return;
    const children = [];
    for (const part of parts) {
      if (!isList(part) || part.length !== 2 || !validWeight(part[0])) return;
      const child = read2(part[1], axis, depth + 1);
      if (child === void 0) return;
      children.push([part[0], child]);
    }
    return { axis, parts: children };
  }
  const tile = read2(value);
  return slot === count ? tile : void 0;
}
function columns(n, weights2) {
  if (!Number.isInteger(n) || n <= 1) return 0;
  const widths2 = weights2?.length === n && weights2.every(validWeight) ? weights2 : void 0;
  return {
    axis: "x",
    parts: Array.from({ length: Math.min(n, MAX_PANES) }, (_, i) => [widths2?.[i] ?? 1, i])
  };
}
function flat(tile) {
  return typeof tile === "number" || tile.axis === "x" && tile.parts.every(([, child]) => typeof child === "number");
}
function leaves(tile) {
  return typeof tile === "number" ? [tile] : tile.parts.flatMap(([, child]) => leaves(child));
}
function equalize(tile) {
  if (typeof tile === "number") return tile;
  return { axis: tile.axis, parts: tile.parts.map(([, child]) => [1, equalize(child)]) };
}
function total(parts) {
  return parts.reduce((sum, [weight]) => sum + weight, 0);
}
function normalizeParts(parts) {
  if (parts.every(([w]) => validWeight(w))) return parts;
  const sum = total(parts);
  return parts.map(([w, child]) => [Math.max(Number.EPSILON, w / sum), child]);
}
function group(axis, parts) {
  if (parts.length === 1) return parts[0][1];
  const children = parts.flatMap((part) => {
    const [weight, tile] = part;
    if (typeof tile === "number" || tile.axis !== axis) return [part];
    const scale = weight / total(tile.parts);
    return tile.parts.map(([w, child]) => [scale * w, child]);
  });
  return { axis, parts: normalizeParts(children) };
}
function rewrite(tile, edit) {
  const next = edit(tile);
  if (next !== tile || typeof tile === "number") return next;
  return group(
    tile.axis,
    tile.parts.map(([w, child]) => [w, rewrite(child, edit)])
  );
}
function renumber(tile) {
  let slot = 0;
  return rewrite(tile, (node) => typeof node === "number" ? slot++ : node);
}
function parent(tile, id) {
  if (typeof tile === "number") return;
  for (const [, child] of tile.parts) {
    if (child === id) return tile;
    const found = parent(child, id);
    if (found) return found;
  }
}
function sameWeight(left, right) {
  return Math.abs(left - right) <= right * 1e-12;
}
function uniform(parts) {
  return parts.every(([w]) => sameWeight(w, parts[0][0]));
}
function successor(root2, from) {
  const strip = parent(root2, from);
  if (!strip) return;
  const index = strip.parts.findIndex(([, child]) => child === from);
  let tile = strip.parts[index ? index - 1 : 1][1];
  while (typeof tile !== "number") {
    const last = index > 0 && tile.axis === strip.axis;
    tile = tile.parts[last ? tile.parts.length - 1 : 0][1];
  }
  return tile;
}
function removeTile(root2, from) {
  if (root2 === from) return null;
  const strip = parent(root2, from);
  if (!strip) return root2;
  const parts = strip.parts.slice();
  const index = parts.findIndex(([, child]) => child === from);
  const [[removed]] = parts.splice(index, 1);
  const appendedColumn = strip === root2 && strip.axis === "x" && index === parts.length && sameWeight(removed, total(parts) / parts.length);
  if (!appendedColumn && !uniform(strip.parts)) {
    const recipient = Math.max(0, index - 1);
    const [weight, child] = parts[recipient];
    parts[recipient] = [weight + removed, child];
  }
  return rewrite(root2, (node) => node === strip ? group(strip.axis, parts) : node);
}
function outerTile(root2, id, axis, after) {
  const parts = typeof root2 !== "number" && root2.axis === axis ? root2.parts : [[1, root2]];
  const added = [total(parts) / parts.length, id];
  return group(axis, after ? [...parts, added] : [added, ...parts]);
}
function appendTile(root2, id) {
  const ids = leaves(root2);
  if (ids.length >= MAX_PANES || ids.includes(id)) return root2;
  return outerTile(root2, id, "x", true);
}
function beside(root2, id, target, axis, after, keepEqual) {
  const strip = keepEqual ? parent(root2, target) : void 0;
  if (strip?.axis === axis && uniform(strip.parts)) {
    const parts = strip.parts.slice();
    const index = parts.findIndex(([, child]) => child === target);
    parts.splice(index + Number(after), 0, [parts[index][0], id]);
    return rewrite(root2, (node) => node === strip ? { axis, parts } : node);
  }
  const pair = {
    axis,
    parts: [
      [1, after ? target : id],
      [1, after ? id : target]
    ]
  };
  return rewrite(root2, (node) => node === target ? pair : node);
}
function insertTile(root2, id, { target, zone, outer }) {
  const ids = leaves(root2);
  if (zone === "center" || ids.length >= MAX_PANES || ids.includes(id) || !ids.includes(target))
    return root2;
  const axis = zone === "left" || zone === "right" ? "x" : "y";
  const after = zone === "right" || zone === "down";
  return outer ? outerTile(root2, id, axis, after) : beside(root2, id, target, axis, after, true);
}
function moveTile(root2, from, { target, zone, outer }) {
  const source = parent(root2, from);
  const destination = parent(root2, target);
  if (!source || !destination || from === target && (!outer || zone === "center")) return root2;
  if (zone === "center") {
    return rewrite(root2, (node) => node === from ? target : node === target ? from : node);
  }
  const axis = zone === "left" || zone === "right" ? "x" : "y";
  const after = zone === "right" || zone === "down";
  if (source.axis === axis && source === (outer ? root2 : destination)) {
    const order = source.parts.map(([, child]) => child);
    const index = order.indexOf(from);
    order.splice(index, 1);
    const at = outer ? after ? order.length : 0 : order.indexOf(target) + Number(after);
    if (index === at) return root2;
    order.splice(at, 0, from);
    const parts = source.parts.map(([weight], i) => [weight, order[i]]);
    return rewrite(root2, (node) => node === source ? { axis, parts } : node);
  }
  const rest = removeTile(root2, from);
  if (rest === null) return root2;
  if (outer) return outerTile(rest, from, axis, after);
  return beside(rest, from, target, axis, after, source === destination);
}

// editor/geometry.ts
var epsilon = 1e-8;
function minimum(tile) {
  if (typeof tile === "number") return { width: 190, height: 185 };
  const sizes = tile.parts.map(([, child]) => minimum(child));
  const width = sizes.map((size) => size.width);
  const height = sizes.map((size) => size.height);
  return {
    width: tile.axis === "x" ? width.reduce((a, b) => a + b) : Math.max(...width),
    height: tile.axis === "y" ? height.reduce((a, b) => a + b) : Math.max(...height)
  };
}
function pixelsPerWeight(parts, minima, extent) {
  const flexible = parts.map(([weight], i) => ({ weight, min: minima[i] }));
  while (flexible.length) {
    const scale = extent / flexible.reduce((sum, part) => sum + part.weight, 0);
    const index = flexible.findIndex(({ weight, min }) => weight * scale < min);
    if (index < 0) return scale;
    const [fixed] = flexible.splice(index, 1);
    extent -= fixed.min;
  }
  return 0;
}
function pullColumn(root2, width, distance) {
  const id = leaves(root2).length;
  if (id >= MAX_PANES) return;
  const parts = typeof root2 !== "number" && root2.axis === "x" ? root2.parts.slice() : [[1, root2]];
  const minima = parts.map(([, child]) => minimum(child).width);
  const min = minimum(id).width;
  const available2 = width - minima.reduce((sum, value) => sum + value, 0);
  if (available2 <= min) return { tree: appendTile(root2, id), width: min };
  const scale = pixelsPerWeight(parts, minima, width);
  const size = Math.max(min, Math.min(distance, available2));
  let remaining = size;
  for (let i = parts.length - 1; i >= 0 && remaining > epsilon; i--) {
    const [weight, child] = parts[i];
    const extent = weight * scale;
    if (extent <= minima[i]) continue;
    const take = Math.min(remaining, extent - minima[i]);
    parts[i] = [(extent - take) / scale, child];
    remaining -= take;
  }
  parts.push([size / scale, id]);
  return { tree: { axis: "x", parts: normalizeParts(parts) }, width: size };
}
function geometry(root2, width, height) {
  const boxes = [];
  const dividers = [];
  function place(tile, box, rebuild) {
    if (typeof tile === "number") {
      boxes[tile] = box;
      return;
    }
    const { axis, parts } = tile;
    const alongX = axis === "x";
    const size = alongX ? "width" : "height";
    const minima = parts.map(([, child]) => minimum(child)[size]);
    const scale = pixelsPerWeight(parts, minima, box[size]);
    const edges = [box[axis]];
    parts.forEach(([weight], i) => edges.push(edges[i] + Math.max(minima[i], weight * scale)));
    edges[parts.length] = box[axis] + box[size];
    const slack = Math.max(0, box[size] - minima.reduce((sum, value) => sum + value, 0));
    const length = (index) => edges[index + 1] - edges[index];
    let minimumEdge = box[axis];
    parts.forEach(([weight, child], i) => {
      minimumEdge += minima[i];
      const start2 = edges[i], at = edges[i + 1];
      if (i + 1 < parts.length) {
        const pairSpan = edges[i + 2] - start2;
        const min2 = minimumEdge, max = min2 + slack;
        dividers.push({
          axis,
          start: box[axis],
          end: box[axis] + box[size],
          pairSpan,
          at,
          min: min2,
          max,
          cross: alongX ? box.y : box.x,
          span: alongX ? box.height : box.width,
          resize(position2) {
            const next = parts.slice();
            if (position2 === "equal") {
              const [other, sibling] = parts[i + 1];
              if (weight === other) return root2;
              const largerMin = Math.max(minima[i], minima[i + 1]);
              const available2 = Math.min(pairSpan / 2, pairSpan - largerMin) / scale;
              const fixed = pairSpan - minima[i] - minima[i + 1] < epsilon;
              const equal = fixed ? Math.min((weight + other) / 2, available2) : available2;
              next[i] = [equal, child];
              next[i + 1] = [equal, sibling];
            } else {
              const delta = Math.max(min2, Math.min(position2, max)) - at;
              const distance = Math.abs(delta);
              if (distance <= epsilon) return root2;
              const step = delta > 0 ? 1 : -1;
              const grow = delta > 0 ? i : i + 1;
              let moved = 0;
              for (let j = grow + step; j >= 0 && j < parts.length; j += step) {
                const extent = length(j);
                const take = Math.min(distance - moved, extent - minima[j]);
                if (take <= epsilon) continue;
                next[j] = [(extent - take) / scale, parts[j][1]];
                moved += take;
                if (distance - moved <= epsilon) break;
              }
              if (!moved) return root2;
              next[grow] = [(length(grow) + moved) / scale, parts[grow][1]];
            }
            return rebuild({ axis, parts: normalizeParts(next) });
          }
        });
      }
      place(child, { ...box, [axis]: start2, [size]: at - start2 }, (next) => {
        const updated = parts.slice();
        updated[i] = [weight, next];
        return rebuild({ axis, parts: updated });
      });
    });
  }
  const min = minimum(root2);
  place(
    root2,
    {
      x: 0,
      y: 0,
      width: Math.max(width, min.width),
      height: Math.max(height, min.height)
    },
    (next) => next
  );
  return { boxes, dividers };
}
function neighbor(boxes, index, direction) {
  const source = boxes[index];
  if (!source || boxes.length < 2) return index;
  const horizontal = direction === "ArrowLeft" || direction === "ArrowRight";
  const forward = direction === "ArrowRight" || direction === "ArrowDown";
  const along = horizontal ? "x" : "y";
  const length = horizontal ? "width" : "height";
  const across = horizontal ? "y" : "x";
  const span = horizontal ? "height" : "width";
  const edge = source[along] + (forward ? source[length] : 0);
  const start2 = source[across], end = start2 + source[span];
  function touching(at) {
    let best = index;
    let overlap = 0, distance = Infinity;
    boxes.forEach((box, i) => {
      const near = box[along] + (forward ? 0 : box[length]);
      if (i === index || Math.abs(near - at) > epsilon) return;
      const low = box[across], high = low + box[span];
      const shared = Math.min(end, high) - Math.max(start2, low);
      if (shared < epsilon) return;
      const delta = Math.abs(start2 + end - low - high);
      if (shared > overlap + epsilon || Math.abs(shared - overlap) < epsilon && delta <= distance + epsilon) {
        best = i;
        overlap = shared;
        distance = delta;
      }
    });
    return best;
  }
  const next = touching(edge);
  if (next !== index || !horizontal) return next;
  return touching(forward ? 0 : Math.max(...boxes.map((box) => box.x + box.width)));
}

// editor/layout.ts
var legacyRows = [[], [1], [2], [3], [2, 2], [3, 2], [3, 3]];
var epsilon2 = 1e-8;
function boundaries(count) {
  const rows = legacyRows[count] ?? [];
  const cuts = rows.flatMap(
    (width) => Array.from({ length: width - 1 }, (_, i) => ({
      initial: (i + 1) * 100 / width,
      first: i === 0
    }))
  );
  if (rows.length === 2) {
    cuts.push({ first: true, initial: 50 });
  }
  return cuts;
}
function validSplits(count, input, minPercent = 15) {
  const cuts = boundaries(count);
  const fits2 = (width) => width > 0 && width + epsilon2 >= minPercent;
  if (!Array.isArray(input) || input.length !== cuts.length || !cuts.every(
    ({ first }, i) => Number.isFinite(input[i]) && fits2(input[i]) && fits2(100 - input[i]) && (first || fits2(input[i] - input[i - 1]))
  )) {
    return cuts.map((cut) => cut.initial);
  }
  return [...input];
}
function sameShape(a, b) {
  if (typeof a === "number" || typeof b === "number") return typeof a === typeof b;
  return a.axis === b.axis && a.parts.length === b.parts.length && a.parts.every(([, child], i) => sameShape(child, b.parts[i][1]));
}
var columnThreshold = 56;
function layoutGrid(root2, cells3, tile, commit, settled, { active: active3, writable, append }) {
  const doc2 = root2.ownerDocument;
  const win = doc2.defaultView ?? window;
  const project = () => {
    const width = root2.clientWidth, height = root2.clientHeight;
    return { width, height, ...geometry(tile, width, height) };
  };
  let view = project();
  let painted;
  let drag;
  let frame2 = 0;
  const stage3 = root2.parentElement;
  const edge = doc2.createElement("div");
  edge.className = "column-edge";
  edge.title = "왼쪽으로 끌어 새 칸 추가";
  edge.setAttribute("aria-hidden", "true");
  const column = doc2.createElement("div");
  column.className = "column-preview";
  column.setAttribute("aria-hidden", "true");
  column.append(glyph("M5 12h14 M12 5v14"));
  function pointer(index, client) {
    const rect = root2.getBoundingClientRect();
    if (index === "edge") return (rect.right - client) * view.width / rect.width;
    return view.dividers[index].axis === "y" ? (client - rect.top) * view.height / rect.height : (client - rect.left) * view.width / rect.width;
  }
  function newColumn(distance) {
    if (distance < columnThreshold || !writable() || !edge.offsetWidth) return;
    return pullColumn(tile, view.width, distance);
  }
  function bindDrag(h, i, horizontal) {
    const coordinate = (e) => horizontal ? e.clientY : e.clientX;
    h.onpointerdown = (e) => {
      if (drag || !e.isPrimary || e.button !== 0 || !writable() || root2.matches(".dragging")) return;
      const divider = i === "edge" ? void 0 : view.dividers[i];
      if (divider && divider.max - divider.min < epsilon2) return;
      e.preventDefault();
      const client = coordinate(e);
      const offset = pointer(i, client) - (divider?.at ?? 0);
      if (!Number.isFinite(offset)) return;
      h.setPointerCapture(e.pointerId);
      const listeners2 = new AbortController();
      drag = { index: i, id: e.pointerId, client, offset, listeners: listeners2 };
      root2.classList.add("resizing");
      const { signal } = listeners2;
      win.addEventListener("blur", cancel, { signal });
      doc2.addEventListener("visibilitychange", cancel, { signal });
      win.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape" || event.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          cancel();
        },
        { signal, capture: true }
      );
      if (i === "edge") {
        stage3.addEventListener("scroll", cancel, { signal });
        win.addEventListener("resize", cancel, { signal });
      } else handles[i].highlight();
    };
    h.onpointermove = (e) => {
      if (drag?.id !== e.pointerId || drag.index !== i) return;
      drag.client = coordinate(e);
      if (!frame2)
        frame2 = win.requestAnimationFrame(() => {
          frame2 = 0;
          paint();
        });
    };
    h.onpointerup = (e) => {
      if (drag?.id !== e.pointerId || drag.index !== i) return;
      const at = pointer(i, coordinate(e)) - drag.offset;
      if (!Number.isFinite(at)) return cancel();
      release2();
      if (i === "edge") {
        const next = newColumn(at);
        if (next) append(next.tree);
      } else {
        save(i, at);
        settled();
      }
    };
    h.onlostpointercapture = h.onpointercancel = (e) => {
      if (drag?.id === e.pointerId && drag.index === i) cancel();
    };
  }
  bindDrag(edge, "edge", false);
  root2.append(edge);
  const handles = view.dividers.map(({ axis }, i) => {
    const horizontal = axis === "y";
    const h = doc2.createElement("div");
    h.dataset.gridDivider = String(i + 1);
    h.tabIndex = 0;
    h.setAttribute("role", "separator");
    h.setAttribute("aria-label", (horizontal ? "행 높이 조절 " : "열 너비 조절 ") + (i + 1));
    h.setAttribute("aria-orientation", horizontal ? "horizontal" : "vertical");
    const instructions = `드래그 또는 방향키로 가까운 칸부터 조절 · Shift로 크게 조절
더블클릭으로 두 칸 균등 분할 · ${keyText("balance")}으로 전체 균등 분할`;
    const limit = horizontal ? "이 열의 모든 칸이 최소 높이입니다." : "이 행의 모든 칸이 최소 너비입니다.";
    function availability(fixed) {
      const canEdit = writable();
      h.toggleAttribute("data-adjustable", canEdit && !fixed);
      if (!canEdit) {
        h.title = "읽기 전용입니다.";
        h.setAttribute("aria-disabled", "true");
        h.style.cursor = "default";
        return;
      }
      h.title = fixed ? limit + " 공간을 넓히거나 더블클릭으로 비율을 초기화하세요." : instructions;
      if (fixed) h.setAttribute("aria-valuetext", limit);
      else h.removeAttribute("aria-valuetext");
      h.style.cursor = fixed ? "not-allowed" : horizontal ? "row-resize" : "col-resize";
      h.style.touchAction = fixed ? "auto" : "none";
    }
    h.style.cssText = "position:absolute;z-index:5;user-select:none;display:grid;place-items:center;outline:none;" + (horizontal ? "height:8px;transform:translateY(-50%)" : "width:8px;transform:translateX(-50%)");
    const line2 = doc2.createElement("span");
    line2.style.cssText = "pointer-events:none;" + (horizontal ? "height:1px;width:100%" : "width:1px;height:100%");
    h.append(line2);
    function highlight2() {
      const lit = h.matches(":hover, :focus-visible") || drag?.index === i;
      h.style.background = lit ? "var(--hover)" : "transparent";
      line2.style.background = lit ? "var(--accent)" : "var(--line)";
    }
    h.onpointerenter = h.onpointerleave = h.onfocus = h.onblur = highlight2;
    bindDrag(h, i, horizontal);
    h.ondblclick = () => {
      if (!drag) save(i, "equal");
    };
    h.onkeydown = (e) => {
      if (drag || !writable() || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const { at, pairSpan, min, max } = view.dividers[i];
      const step = pairSpan * (e.shiftKey ? 0.1 : 0.02);
      let value;
      if (e.key === "Home") value = min;
      else if (e.key === "End") value = max;
      else if (e.key === (horizontal ? "ArrowUp" : "ArrowLeft")) value = at - step;
      else if (e.key === (horizontal ? "ArrowDown" : "ArrowRight")) value = at + step;
      else return;
      e.preventDefault();
      e.stopPropagation();
      save(i, value);
    };
    root2.append(h);
    highlight2();
    return { h, highlight: highlight2, availability };
  });
  function release2() {
    if (!drag) return;
    const { index, id, listeners: listeners2 } = drag;
    drag = void 0;
    listeners2.abort();
    if (frame2) win.cancelAnimationFrame(frame2);
    frame2 = 0;
    root2.classList.remove("resizing");
    if (index === "edge") {
      column.remove();
      if (edge.hasPointerCapture(id)) edge.releasePointerCapture(id);
      return;
    }
    for (const cell of cells3) cell.removeAttribute("data-resize-width");
    const { h, highlight: highlight2 } = handles[index];
    if (h.hasPointerCapture(id)) h.releasePointerCapture(id);
    highlight2();
  }
  function cancel() {
    release2();
    paint();
    settled();
  }
  function save(index, at) {
    if (!writable()) return paint();
    const next = view.dividers[index].resize(at);
    if (next === tile) return paint();
    tile = next;
    view = { ...view, ...geometry(tile, view.width, view.height) };
    paint();
    commit(next);
  }
  function paint() {
    let next = view;
    if (drag) {
      const { index, client, offset } = drag;
      const at = pointer(index, client) - offset;
      if (!Number.isFinite(at)) return cancel();
      if (index === "edge") {
        if (at < 6) return column.remove();
        const plan = newColumn(at);
        column.classList.toggle("ready", !!plan);
        column.style.width = (plan?.width ?? at) + "px";
        if (!column.isConnected) root2.append(column);
        return;
      }
      const preview2 = view.dividers[index].resize(at);
      if (preview2 !== tile) next = geometry(preview2, view.width, view.height);
    }
    if (next === painted) return;
    edge.hidden = !writable() || cells3.length >= MAX_PANES;
    next.boxes.forEach(({ x, y, width, height }, i) => {
      const before = painted?.boxes[i];
      const style2 = cells3[i].style;
      if (!before) {
        style2.position = "absolute";
        const atEnd = Math.abs(x + width - view.width) < epsilon2;
        cells3[i].toggleAttribute("data-column-end", !edge.hidden && atEnd);
      }
      if (before?.x !== x) style2.left = x + "px";
      if (before?.y !== y) style2.top = y + "px";
      if (before?.width !== width) {
        if (drag) cells3[i].toggleAttribute("data-resize-width", true);
        style2.width = width + "px";
      }
      if (before?.height !== height) style2.height = height + "px";
    });
    next.dividers.forEach(({ axis, start: start2, end, at, cross, span, min, max }, i) => {
      const before = painted?.dividers[i];
      const { h } = handles[i];
      const fixed = max - min < epsilon2;
      if (!before || before.max - before.min < epsilon2 !== fixed) handles[i].availability(fixed);
      if (before?.at !== at) h.style[axis === "x" ? "left" : "top"] = at + "px";
      if (before?.cross !== cross) h.style[axis === "x" ? "top" : "left"] = cross + "px";
      if (before?.span !== span) h.style[axis === "x" ? "height" : "width"] = span + "px";
      const rangeChanged = before?.start !== start2 || before.end !== end;
      const percent = (name2, value) => {
        const text2 = String(Math.round((value - start2) * 100 / (end - start2)));
        if (h.getAttribute(name2) !== text2) h.setAttribute(name2, text2);
      };
      if (rangeChanged || before.min !== min) percent("aria-valuemin", min);
      if (rangeChanged || before.max !== max) percent("aria-valuemax", max);
      if (rangeChanged || before.at !== at) percent("aria-valuenow", at);
    });
    painted = next;
  }
  function refresh() {
    view = project();
    paint();
  }
  paint();
  let viewport = stage3.clientWidth;
  const observer = new ResizeObserver(() => {
    if (drag?.index === "edge") cancel();
    const index = cells3.length === 1 ? 0 : active3();
    const selected = view.boxes[index];
    const left = stage3.scrollLeft;
    const wasVisible = selected.x < left + viewport && selected.x + selected.width > left;
    const before = viewport;
    viewport = stage3.clientWidth;
    refresh();
    if (!viewport || viewport === before || !wasVisible || viewport >= view.width) return;
    const { x, width } = view.boxes[index];
    if (x < left) stage3.scrollLeft = x;
    else if (x + width > left + viewport) stage3.scrollLeft = Math.min(x, x + width - viewport);
  });
  observer.observe(stage3);
  observer.observe(root2);
  return {
    reuse(next, tree) {
      if (drag || next.length !== cells3.length || !sameShape(tile, tree)) return false;
      if (next.some((node, i) => node !== cells3[i])) painted = void 0;
      cells3 = next;
      tile = tree;
      refresh();
      return true;
    },
    dispose() {
      release2();
      observer.disconnect();
      edge.remove();
      for (const { h } of handles) h.remove();
    }
  };
}

// editor/board.ts
function weights(cuts) {
  return [...cuts, 100].map((right, i) => right - (cuts[i - 1] ?? 0));
}
function boardTree(board2) {
  if (board2.tree !== void 0) return board2.tree;
  const count = board2.slots.length;
  const cuts = count <= 3 ? board2.splits[count] : void 0;
  return columns(count, cuts && weights(cuts));
}
function saveTree(board2, tree) {
  const count = board2.slots.length;
  if (count > 3 || !flat(tree) || typeof tree === "number") return { ...board2, tree };
  const splits = { ...board2.splits };
  const sum = tree.parts.reduce((a, [w]) => a + w, 0);
  let prefix2 = 0;
  splits[count] = tree.parts.slice(0, -1).map(([w]) => (prefix2 += w) * 100 / sum);
  return { ...board2, splits, tree };
}
function selectColumns(board2, count, keep, remembered) {
  const slots = board2.slots.slice();
  const current = boardTree(board2);
  const widths2 = typeof current !== "number" && flat(current) ? current.parts.map(([width]) => width) : [];
  while (slots.length < count) slots.push(null);
  while (slots.length > count) {
    let index = slots.lastIndexOf(null);
    if (index < 0) index = slots.length - 1 === keep ? slots.length - 2 : slots.length - 1;
    if (index < keep) keep--;
    slots.splice(index, 1);
    widths2.splice(index, 1);
  }
  const next = { ...board2, slots, tree: void 0 };
  if (count === 1) return next;
  if (remembered) return { ...next, tree: remembered };
  if (!widths2.length || count <= 3 && board2.splits[count]) return next;
  let tree = columns(widths2.length, widths2);
  for (let i = widths2.length; i < count; i++) tree = appendTile(tree, i);
  return { ...next, tree };
}
function balance(board2) {
  const tree = boardTree(board2);
  if (!flat(tree)) return { ...board2, tree: equalize(tree) };
  const splits = { ...board2.splits };
  delete splits[board2.slots.length];
  return { ...board2, splits, tree: void 0 };
}
function addColumn(board2, slot = null) {
  const n = board2.slots.length;
  const current = boardTree(board2);
  const restoreWidths = flat(current) && n < 3 && board2.splits[n + 1];
  const useDefault = board2.tree === void 0 && (n > 3 || !board2.splits[n]);
  const tree = restoreWidths || useDefault ? void 0 : appendTile(current, n);
  return { board: { ...board2, slots: [...board2.slots, slot], tree }, active: n };
}
function insertAt(board2, drop, slot) {
  const n = board2.slots.length;
  if (n >= MAX_PANES) return;
  const current = boardTree(board2);
  if (flat(current) && drop.target === n - 1 && drop.zone === "right")
    return addColumn(board2, slot);
  const grown = insertTile(current, n, drop);
  if (grown === current) return;
  const order = leaves(grown);
  const slots = order.map((id) => id === n ? slot : board2.slots[id]);
  return { board: { ...board2, slots, tree: renumber(grown) }, active: order.indexOf(n) };
}
function insertPane(board2, pane, axis, slot) {
  const zone = axis === "x" ? "right" : "down";
  return insertAt(board2, { target: pane, zone }, slot) ?? { board: board2, active: pane };
}
function closePane(board2, index, active3) {
  const current = boardTree(board2);
  const rest = removeTile(current, index);
  if (rest === null) return { board: { ...board2, slots: [null], tree: void 0 }, active: 0 };
  const next = active3 === index ? successor(current, index) : active3;
  const order = leaves(rest);
  const slots = order.map((id) => board2.slots[id]);
  const tree = flat(current) && (board2.tree === void 0 || slots.length <= 3 && board2.splits[slots.length]) ? void 0 : renumber(rest);
  return { board: { ...board2, slots, tree }, active: order.indexOf(next) };
}
function movePane(board2, from, drop) {
  const current = boardTree(board2);
  const moved = moveTile(current, from, drop);
  if (moved === current) return;
  const order = leaves(moved);
  const slots = order.map((id) => board2.slots[id]);
  const next = { ...board2, slots, tree: renumber(moved) };
  return { board: next, active: order.indexOf(from) };
}

// editor/tabs.ts
var MAX_TABS = 64;
function reconcile(slots, groups) {
  const shown = new Set(slots.filter((id) => id !== null));
  const seen = /* @__PURE__ */ new Set();
  let room = MAX_TABS - shown.size;
  const kept = [];
  for (const group2 of groups ?? []) {
    const ids = [...new Set(group2)].filter((id) => !seen.has(id));
    const front = ids.find((id) => shown.has(id));
    if (front === void 0) continue;
    const tabs = ids.filter((id) => id === front || !shown.has(id) && room-- > 0);
    if (tabs.length < 2) continue;
    for (const id of tabs) seen.add(id);
    kept.push(tabs);
  }
  return kept.length ? kept : void 0;
}
function normalize({ groups, ...board2 }) {
  const kept = reconcile(board2.slots, groups);
  return kept ? { ...board2, groups: kept } : board2;
}
function tabsOf({ slots, groups }, pane) {
  const shown = slots[pane];
  if (!shown) return [];
  return groups?.find((group2) => group2.includes(shown)) ?? [shown];
}
function allTabs(board2) {
  return board2.slots.flatMap((_, pane) => tabsOf(board2, pane));
}
function paneOf(board2, id) {
  return board2.slots.findIndex((_, pane) => tabsOf(board2, pane).includes(id));
}
function placeNames(board2, active3) {
  const names = /* @__PURE__ */ new Map();
  board2.slots.forEach((shown, pane) => {
    for (const id of tabsOf(board2, pane)) {
      const place = pane + 1 + "번 칸";
      names.set(id, id !== shown ? place + " 탭" : pane === active3 ? "현재" : place);
    }
  });
  return names;
}
function withTabs(board2, pane, tabs, shown) {
  const old = board2.slots[pane];
  const slots = board2.slots.slice();
  slots[pane] = shown;
  const groups = board2.groups?.slice() ?? [];
  const index = groups.findIndex((group2) => old !== null && group2.includes(old));
  if (index < 0) groups.push(tabs);
  else groups[index] = tabs;
  return normalize({ ...board2, slots, groups });
}
function addTab(board2, pane, id, at) {
  const open = allTabs(board2);
  if (open.includes(id) || open.length >= MAX_TABS) return;
  const tabs = tabsOf(board2, pane).slice();
  tabs.splice(at ?? tabs.indexOf(board2.slots[pane]) + 1, 0, id);
  return withTabs(board2, pane, tabs, id);
}
function showTab(board2, pane, id) {
  const tabs = tabsOf(board2, pane);
  return tabs.includes(id) ? withTabs(board2, pane, tabs.slice(), id) : board2;
}
function replaceTab(board2, pane, id) {
  const old = board2.slots[pane];
  if (old === null) return addTab(board2, pane, id);
  if (paneOf(board2, id) >= 0) return;
  const tabs = tabsOf(board2, pane).map((tab) => tab === old ? id : tab);
  return withTabs(board2, pane, tabs, id);
}
function removeTab(board2, pane, id, next) {
  const tabs = tabsOf(board2, pane);
  const index = tabs.indexOf(id);
  if (index < 0) return board2;
  const rest = tabs.filter((tab) => tab !== id);
  let shown = board2.slots[pane];
  if (shown === id)
    shown = next && rest.includes(next) ? next : rest[Math.max(0, index - 1)] ?? null;
  return withTabs(board2, pane, rest, shown);
}
function moveTab(board2, id, pane, at, next) {
  const from = paneOf(board2, id);
  if (from < 0) return { board: board2, active: pane };
  const source = tabsOf(board2, from);
  if (from === pane) {
    const tabs = source.filter((tab) => tab !== id);
    tabs.splice(at - Number(at > source.indexOf(id)), 0, id);
    return { board: withTabs(board2, pane, tabs, board2.slots[pane]), active: pane };
  }
  const moved = addTab(removeTab(board2, from, id, next), pane, id, at);
  return source.length > 1 ? { board: moved, active: pane } : closePane(moved, from, pane);
}
function joinPane(board2, from, pane, at) {
  const moving = tabsOf(board2, from);
  if (from === pane || !moving.length) return;
  const tabs = tabsOf(board2, pane).slice();
  tabs.splice(at, 0, ...moving);
  const joined = withTabs(withTabs(board2, from, [], null), pane, tabs, board2.slots[from]);
  return closePane(joined, from, pane);
}
function swapTabs(board2, id, pane, next) {
  const from = paneOf(board2, id);
  if (from < 0 || from === pane) return { board: board2, active: pane };
  const other = board2.slots[pane];
  if (other === null)
    return { board: addTab(removeTab(board2, from, id, next), pane, id), active: pane };
  const trade = (tab) => tab === id ? other : tab === other ? id : tab;
  const slots = board2.slots.map((slot) => slot && trade(slot));
  const groups = board2.groups?.map((group2) => group2.map(trade));
  return { board: normalize({ ...board2, slots, groups }), active: pane };
}
function splitOut(board2, id, drop, next) {
  const from = paneOf(board2, id);
  if (from < 0) return;
  if (tabsOf(board2, from).length === 1) return movePane(board2, from, drop);
  return insertAt(removeTab(board2, from, id, next), drop, id);
}
function applyDrop({ board: board2, from, id, next }, drop) {
  let placed;
  if (drop.zone === "strip")
    placed = id ? moveTab(board2, id, drop.target, drop.at, next) : joinPane(board2, from, drop.target, drop.at);
  else if (!id) placed = movePane(board2, from, drop);
  else if (drop.zone === "center") placed = swapTabs(board2, id, drop.target, next);
  else placed = splitOut(board2, id, drop, next);
  if (placed && layoutOf(normalize(placed.board)) !== layoutOf(board2)) return placed;
}
var layoutOf = (board2) => JSON.stringify([board2.slots, boardTree(board2), board2.groups ?? []]);
function putBack({ board: board2, active: active3 }, { before, after, removed }, known2) {
  const open = (id) => paneOf(board2, id) >= 0;
  const missing = removed.filter((id) => known2(id) && !open(id));
  if (missing.length === removed.length && layoutOf(board2) === after) return before;
  const placed = missing.slice(0, MAX_TABS - allTabs(board2).length);
  for (const id of placed) {
    const tabs = tabsOf(before.board, paneOf(before.board, id));
    const index = tabs.indexOf(id);
    const left = tabs.slice(0, index).reverse().find(open);
    const neighbour = left ?? tabs.slice(index + 1).find(open);
    if (!neighbour && board2.slots[active3] !== null && board2.slots.length < MAX_PANES) {
      ({ board: board2, active: active3 } = insertPane(board2, active3, "x", id));
      continue;
    }
    const pane = neighbour ? paneOf(board2, neighbour) : active3;
    const shown = board2.slots[pane];
    const at = neighbour ? tabsOf(board2, pane).indexOf(neighbour) + Number(neighbour === left) : void 0;
    board2 = addTab(board2, pane, id, at);
    if (shown && !before.board.slots.includes(id)) board2 = showTab(board2, pane, shown);
  }
  if (!placed.length) return;
  const current = before.board.slots[before.active];
  const focus2 = current && placed.includes(current) ? current : placed[placed.length - 1];
  return { board: board2, active: paneOf(board2, focus2) };
}
function createHistory(limit = 32) {
  const removals2 = [];
  return {
    record(before, next) {
      const board2 = normalize(next);
      const left = new Set(allTabs(board2));
      const removed = allTabs(before.board).filter((id) => !left.has(id));
      if (!removed.length) return;
      removals2.unshift({ before, after: layoutOf(board2), removed });
      removals2.length = Math.min(removals2.length, limit);
    },
    restore(current, known2) {
      for (const [index, removal] of removals2.entries()) {
        const next = putBack(current, removal, known2);
        if (!next) continue;
        const open = new Set(allTabs(next.board));
        const left = removal.removed.filter((id) => known2(id) && !open.has(id));
        if (left.length) removals2[index] = { before: removal.before, removed: left };
        else removals2.splice(index, 1);
        return next;
      }
    },
    available: (current, known2) => removals2.some((removal) => !!putBack(current, removal, known2))
  };
}

// editor/sync.ts
var uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = 64 | bytes[6] & 15;
  bytes[8] = 128 | bytes[8] & 63;
  return Array.from(
    bytes,
    (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")
  ).join("");
}
function parseBoard(text2) {
  if (!text2.trim()) return { version: 1, slots: [null, null, null], splits: {} };
  return parseLayout(text2, 1);
}
function previousGrid(count, cuts, preset) {
  if (count < 4 || count >= legacyRows.length) return;
  const defaults = validSplits(count, void 0);
  if (!preset && (!cuts || defaults.every((v, i) => Math.abs(cuts[i] - v) < 1e-8))) return;
  const values = cuts ?? defaults;
  const heights = weights(values.slice(-1));
  let slot = 0, offset = 0;
  const parts = legacyRows[count].map((length, i) => {
    const spans = weights(values.slice(offset, offset + length - 1));
    offset += length - 1;
    return [heights[i], { axis: "x", parts: spans.map((w) => [w, slot++]) }];
  });
  return { axis: "y", parts };
}
function parseLayout(text2, version2, preset = false) {
  if (text2.length > 8192) return null;
  try {
    const record = JSON.parse(text2);
    if (record.version !== version2 || Object.keys(record).some((k) => !["version", "slots", "splits", "tree"].includes(k)))
      return null;
    const slots = record.slots;
    if (!Array.isArray(slots) || slots.length < 1 || slots.length > MAX_PANES || slots.some(
      (s) => s !== null && (typeof s !== "string" || (version2 === 1 ? !uuid.test(s) : !isChatId(s)))
    ))
      return null;
    const active3 = slots.filter(Boolean);
    if (new Set(active3).size !== active3.length) return null;
    const splits = {};
    for (const [key2, value] of Object.entries(record.splits ?? {})) {
      if (!/^[2-6]$/.test(key2)) return null;
      const count = Number(key2);
      const savedColumnWidths = version2 === 2 && count <= 3;
      splits[key2] = validSplits(count, value, savedColumnWidths ? 0 : void 0);
    }
    const tree = record.tree === void 0 ? previousGrid(slots.length, splits[slots.length], preset) : readTile(record.tree, slots.length);
    if (record.tree !== void 0 && tree === void 0) return null;
    return { version: 1, slots, splits, ...tree === void 0 ? {} : { tree } };
  } catch {
    return null;
  }
}
function start() {
  if (!orca.document) throw Error("Workspace Grid needs a custom editor");
  return orca.document.session();
}
var sessionId = /^[A-Za-z0-9_-]{8,128}$/;
function isChatId(value) {
  return typeof value === "string" && sessionId.test(value) && !value.startsWith("term_");
}
function layoutKey(seed) {
  return "grid.layout.v2." + (seed.slots.some(Boolean) ? seed.slots.map((ref) => ref ?? "_").join(".") : "default");
}
function readSnapshot(raw, preset = false) {
  return typeof raw === "string" ? parseLayout(raw, 2, preset) : null;
}
function snapshot(board2) {
  const tree = board2.tree ?? (board2.slots.length >= 4 ? boardTree(board2) : void 0);
  return JSON.stringify({ version: 2, slots: board2.slots, splits: board2.splits, tree });
}
var tabsKey = (key2) => key2 + ".tabs";
function tabsValue(groups) {
  return JSON.stringify({ version: 1, groups: groups ?? [] });
}
var noTabs = tabsValue(void 0);
function readTabs(raw) {
  if (typeof raw !== "string" || raw.length > 16384) return;
  try {
    const { version: version2, groups } = JSON.parse(raw);
    const valid4 = (group2) => Array.isArray(group2) && group2.every(isChatId);
    if (version2 === 1 && Array.isArray(groups) && groups.every(valid4)) return groups;
  } catch {
  }
}
var links = /* @__PURE__ */ new WeakMap();
function linkOf(store2, budget) {
  let link = links.get(store2);
  if (!link)
    links.set(
      store2,
      link = {
        known: /* @__PURE__ */ new Map(),
        unseen: /* @__PURE__ */ new Map(),
        hold: budget.limiter(16, 1e3),
        spend: budget.spend,
        writes: 0
      }
    );
  return link;
}
function learn({ known: known2, unseen }, key2, raw, tabs) {
  unseen.delete(key2);
  unseen.delete(tabsKey(key2));
  known2.set(key2, String(raw));
  if (readTabs(tabs)) known2.set(tabsKey(key2), String(tabs));
  else known2.delete(tabsKey(key2));
}
function read(store2, name2, link) {
  let attempt = 0;
  return readWithRetry(() => {
    if (attempt++) link.spend();
    return store2.get(name2);
  });
}
function followLayout(store2, key2, ready, current, apply, budget = frameBudget) {
  const link = linkOf(store2, budget);
  const names = [key2, tabsKey(key2)];
  const changed = /* @__PURE__ */ new Set();
  let eager = 0;
  let checked = -Infinity;
  let reading = false, disposed = false, generation = 0;
  async function flush() {
    if (!changed.size || reading || disposed || !ready()) return;
    const wanted = names.filter((name2) => changed.has(name2) || !link.known.has(name2));
    const now = performance.now();
    const peerChange = wanted.some((name2) => link.unseen.has(name2));
    if (now < eager && (peerChange || budget.canPoll())) link.spend(wanted.length);
    else if (link.hold(wanted.length, SAVE_RESERVE)) return;
    eager = Math.min(eager, now + 1e3);
    reading = true;
    const request2 = generation;
    const written = link.writes;
    const value = (name2) => wanted.includes(name2) ? read(store2, name2, link) : Promise.resolve(link.known.get(name2) ?? null);
    try {
      const [raw, tabs] = await Promise.all([value(key2), value(tabsKey(key2))]);
      if (disposed || request2 !== generation || written !== link.writes || !ready()) return;
      for (const name2 of wanted) changed.delete(name2);
      const layout2 = readSnapshot(raw);
      if (!layout2) return;
      const board2 = current();
      const next = normalize({ ...layout2, groups: readTabs(tabs) });
      const same = raw === snapshot(board2) && tabsValue(next.groups) === tabsValue(board2.groups);
      if (same || apply(next)) {
        learn(link, key2, raw, tabs);
        checked = performance.now();
      } else for (const name2 of wanted) changed.add(name2);
    } finally {
      reading = false;
      if (request2 !== generation || written !== link.writes) resume();
    }
  }
  function resume() {
    void flush().catch(() => {
    });
  }
  function hear(...keys2) {
    generation++;
    for (const name2 of keys2) changed.add(name2);
    resume();
  }
  function refresh() {
    if (!changed.size && performance.now() - checked < 1e3) return;
    eager = Infinity;
    hear(...changed.size ? changed : names);
  }
  const subscription = store2.onDidChange((change) => {
    if (!names.includes(change.key)) return;
    link.unseen.set(change.key, /* @__PURE__ */ Symbol());
    hear(change.key);
  });
  return {
    refresh,
    resume,
    dispose() {
      disposed = true;
      subscription.dispose();
    }
  };
}
async function restore(store2, seed, budget = frameBudget) {
  const key2 = layoutKey(seed);
  const link = linkOf(store2, budget);
  const [raw, tabs] = await Promise.all([
    read(store2, key2, link),
    read(store2, tabsKey(key2), link)
  ]);
  if (raw !== null) {
    const parsed = readSnapshot(raw);
    if (!parsed) throw Error("Invalid saved layout");
    learn(link, key2, raw, tabs);
    return normalize({ ...parsed, groups: readTabs(tabs) });
  }
  const seen = /* @__PURE__ */ new Set();
  const slots = [];
  for (const ref of seed.slots) {
    if (ref) link.spend();
    const id = ref && await read(store2, "grid.slot." + ref, link);
    if (isChatId(id) && !seen.has(id)) {
      seen.add(id);
      slots.push(id);
    } else slots.push(null);
  }
  return { ...seed, slots };
}
var later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function createWriter(store2, budget = frameBudget) {
  const link = linkOf(store2, budget);
  const { known: known2, hold, unseen } = link;
  const newest = /* @__PURE__ */ new Map();
  const running = /* @__PURE__ */ new Map();
  const waiting4 = /* @__PURE__ */ new Map();
  function changes2(key2) {
    const { layout: layout2, tabs } = newest.get(key2);
    const list = [];
    if (tabs !== (known2.get(tabsKey(key2)) ?? noTabs)) list.push([tabsKey(key2), tabs]);
    if (layout2 !== known2.get(key2)) list.push([key2, layout2]);
    return list;
  }
  async function latestBoard(key2) {
    link.spend(2);
    const [raw, tabs] = await Promise.all([
      read(store2, key2, link),
      read(store2, tabsKey(key2), link)
    ]);
    const board2 = readSnapshot(raw);
    return board2 && normalize({ ...board2, groups: readTabs(tabs) });
  }
  async function mergePanes(key2, save) {
    const prior = readSnapshot(known2.get(key2));
    const next = readSnapshot(save.layout);
    if (!prior || !next || prior.slots.length !== next.slots.length) return save;
    if (snapshot({ ...prior, slots: next.slots }) !== save.layout) return save;
    const before = normalize({ ...prior, groups: readTabs(known2.get(tabsKey(key2))) });
    const local = normalize({ ...next, groups: readTabs(save.tabs) });
    const peer = await latestBoard(key2);
    if (!peer || peer.slots.length !== local.slots.length) return save;
    const panes = local.slots.map((id, i) => {
      const sameTabs = JSON.stringify(tabsOf(before, i)) === JSON.stringify(tabsOf(local, i));
      return id === before.slots[i] && sameTabs ? peer : local;
    });
    const slots = panes.map((board2, i) => board2.slots[i]);
    const groups = panes.map((board2, i) => tabsOf(board2, i).slice());
    const ids = groups.flat();
    if (ids.length > MAX_TABS || new Set(ids).size !== ids.length) return save;
    return {
      layout: snapshot({ ...peer, slots }),
      tabs: tabsValue(groups.filter((group2) => group2.length > 1))
    };
  }
  async function switchOnLatest(key2, { layout: layout2, tabs }) {
    const before = readSnapshot(known2.get(key2));
    const next = readSnapshot(layout2);
    if (!before || !next) return layout2;
    const ids = next.slots.flatMap((id, i) => id && id !== before.slots[i] ? [id] : []);
    function replay(board3) {
      for (const id of ids) {
        const pane = paneOf(board3, id);
        if (pane >= 0) board3 = showTab(board3, pane, id);
      }
      return snapshot(board3);
    }
    if (!ids.length || replay({ ...before, groups: readTabs(tabs) }) !== layout2) {
      const merged = (await mergePanes(key2, { layout: layout2, tabs })).layout;
      const shown = readSnapshot(merged).slots;
      const local = { ...next, groups: readTabs(tabs) };
      const moved = before.slots.some((id) => id && paneOf(local, id) < 0 && shown.includes(id));
      return moved ? layout2 : merged;
    }
    const board2 = await latestBoard(key2);
    if (!board2) return;
    const updated = replay(board2);
    if (updated !== snapshot(board2)) return updated;
  }
  async function put(name2, value, current) {
    for (let attempt = 0; ; attempt++) {
      try {
        await store2.set(name2, value);
        return true;
      } catch (error) {
        const again = retryAfter(error);
        if (again === void 0 || attempt >= 9) throw error;
        await later(again || 1e3);
        if (!current()) return false;
        link.spend();
      }
    }
  }
  function start2(key2) {
    link.writes++;
    const save = newest.get(key2);
    const list = changes2(key2);
    const tabs = tabsKey(key2);
    const peerChange = unseen.has(key2) || unseen.has(tabs);
    const merged = peerChange && list.some(([name2]) => name2 === tabs) ? mergePanes(key2, save) : void 0;
    const writes = list.map(async ([name2, value]) => {
      const other = name2 === key2 ? tabs : key2;
      const version2 = unseen.get(name2);
      const paired = unseen.get(other);
      const current = () => newest.get(key2) === save && unseen.get(name2) === version2 && (list.length > 1 || unseen.get(other) === paired);
      let outgoing = value;
      if (merged) outgoing = (await merged)[name2 === key2 ? "layout" : "tabs"];
      else if (list.length === 1 && name2 === key2 && (version2 || paired))
        outgoing = await switchOnLatest(key2, save);
      if (outgoing === void 0 || !current()) return;
      const previous = known2.get(name2);
      known2.set(name2, "");
      if (await put(name2, outgoing, current)) {
        known2.set(name2, value);
        if (value === outgoing) unseen.delete(name2);
      } else if (known2.get(name2) === "") {
        if (previous === void 0) known2.delete(name2);
        else known2.set(name2, previous);
      }
    });
    const done = Promise.allSettled(writes).then((results) => {
      for (const result of results) if (result.status === "rejected") throw result.reason;
    });
    running.set(key2, done);
    const release2 = () => {
      if (running.get(key2) === done) running.delete(key2);
    };
    done.then(release2, release2);
    return done;
  }
  function write2(key2, board2) {
    newest.set(key2, { layout: snapshot(board2), tabs: tabsValue(board2.groups) });
    const queued = waiting4.get(key2);
    if (queued) return queued.done;
    const before = running.get(key2);
    if (!before && !hold(changes2(key2).length)) return start2(key2);
    let send = () => {
    };
    const done = new Promise((resolve) => {
      send = () => {
        waiting4.delete(key2);
        resolve(start2(key2));
      };
    });
    const next = { done, send };
    waiting4.set(key2, next);
    void (async () => {
      await before?.catch(() => {
      });
      while (waiting4.get(key2) === next) {
        const wait = hold(changes2(key2).length);
        if (wait) await later(wait);
        else send();
      }
    })();
    return done;
  }
  function flush() {
    for (const [key2, { send }] of waiting4) {
      link.spend(changes2(key2).length);
      send();
    }
    return Promise.allSettled(running.values());
  }
  return Object.assign(write2, { flush });
}

// editor/file-edit.ts
function savedText(text2, { revision: revision2, contentHash }) {
  if (!revision2) throw Error("missing receipt");
  return { text: text2, revision: revision2, ...contentHash ? { contentHash } : {} };
}
function snapshot2(file) {
  return file.kind === "text" && file.revision ? savedText(file.text.replace(/\r\n/g, "\n"), file) : void 0;
}
var chunkSize2 = 36 * 1024;
async function writeText(source, revision2, text2) {
  if (text2.length > 512 * 1024) throw { code: "too_large" };
  const bytes = new TextEncoder().encode(text2);
  if (bytes.length > 512 * 1024) throw { code: "too_large" };
  if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== text2)
    throw { code: "invalid_params" };
  const nonce = newId();
  for (let offset = 0; offset <= bytes.length; offset += chunkSize2) {
    const chunk = bytes.slice(offset, offset + chunkSize2);
    await requestSlot();
    const response = await orca.plugin.request("grid.saveFile", {
      ...source,
      revision: revision2,
      nonce,
      offset,
      size: bytes.length,
      content: base64(chunk.buffer)
    });
    if (response.received !== offset + chunk.length) throw Error("invalid receipt");
    if (response.received === bytes.length) return savedText(text2, response);
  }
  throw Error("missing receipt");
}
function saveError(reason) {
  switch (reason?.code) {
    case "conflict":
      return "원본 파일이나 채팅이 바뀌어 저장하지 못했어요.";
    case "too_large":
      return "파일이 커서 저장할 수 없어요. 줄바꿈과 BOM을 포함해 작업 공간 파일은 최대 512 KiB, 외부 아티팩트는 최대 256 KiB입니다.";
    case "not_permitted":
      return "이 파일에 쓸 수 없어요. 파일과 작업 공간의 권한을 확인하세요.";
    case "invalid_params":
      return "파일에 저장할 수 없는 문자가 있어요.";
    default:
      return "저장 결과를 확인하지 못했어요. 편집한 내용은 이 탭에 남아 있어요.";
  }
}
var WorkingCopy = class {
  constructor(source, path, base, notify, io = { write: writeText, read: loadSideFile }) {
    this.source = source;
    this.path = path;
    this.base = base;
    this.notify = notify;
    this.io = io;
    this.text = base.text;
  }
  source;
  path;
  base;
  notify;
  io;
  text;
  error = "";
  conflict;
  pending;
  requested;
  get dirty() {
    return this.text !== this.base.text;
  }
  get canSave() {
    return !this.conflict && this.text !== (this.requested ?? this.base.text);
  }
  update(text2) {
    if (this.text === text2) return;
    this.text = text2;
    this.notify();
  }
  restore(text2, sameOriginal2) {
    if (this.pending || this.dirty || text2 === this.base.text) return;
    if (!sameOriginal2) this.conflict = this.base;
    this.update(text2);
  }
  // The caller checks that the new grant belongs to this physical file.
  // Adopt its source and revision together, never during a save.
  observeDisk(fresh, source = this.source) {
    if (this.pending) return "busy";
    if (!this.dirty && fresh.text !== this.text) return "reload";
    this.source = source;
    if (fresh.text === this.text) {
      const changed2 = this.dirty || this.conflict || this.error;
      this.base = fresh;
      this.conflict = void 0;
      this.error = "";
      if (changed2) this.notify();
      return "unchanged";
    }
    if (!this.conflict && fresh.text === this.base.text) {
      this.base = fresh;
      return "unchanged";
    }
    const changed = this.conflict?.revision !== fresh.revision;
    this.conflict = fresh;
    if (changed) this.notify();
    return "conflict";
  }
  save(overwrite = false) {
    if (this.pending) {
      if (this.canSave && !overwrite) {
        this.requested = this.text;
        this.notify();
      }
      return this.pending;
    }
    if (!this.dirty && !overwrite) return Promise.resolve(true);
    if (this.conflict && !overwrite) return Promise.resolve(false);
    const revision2 = overwrite ? this.conflict?.revision : this.base.revision;
    if (!revision2) return Promise.resolve(false);
    this.error = "";
    const sent = this.text;
    this.requested = sent;
    this.pending = Promise.resolve().then(() => this.drain(sent, revision2));
    this.notify();
    return this.pending;
  }
  async drain(sent, revision2) {
    try {
      for (; ; ) {
        this.base = await this.io.write(this.source, revision2, sent);
        this.conflict = void 0;
        if (this.requested === void 0 || this.requested === sent) return !this.dirty;
        sent = this.requested;
        revision2 = this.base.revision;
        this.notify();
      }
    } catch (err) {
      this.error = saveError(err);
      if (err?.code === "conflict") {
        this.conflict = void 0;
        const disk = await this.io.read(this.source).catch(() => void 0);
        const fresh = disk && disk.path === this.path && snapshot2(disk);
        if (fresh && fresh.text === sent) {
          this.base = fresh;
          this.error = "";
          return !this.dirty;
        }
        if (fresh) this.conflict = fresh;
      }
      return false;
    } finally {
      this.pending = void 0;
      this.requested = void 0;
      this.notify();
    }
  }
};
function confirmFile(title2, message, action2, discard) {
  return new Promise((resolve) => {
    const prompt = document.createElement("dialog");
    prompt.className = "file-confirm";
    prompt.setAttribute("aria-label", title2);
    const heading = document.createElement("strong");
    heading.textContent = title2;
    const description = document.createElement("p");
    description.textContent = message;
    const buttons = document.createElement("div");
    const button2 = (label2, value) => {
      const node = document.createElement("button");
      node.type = "button";
      node.textContent = label2;
      node.dataset.action = value;
      node.onclick = (e) => {
        if (e.isTrusted) prompt.close(value);
      };
      return node;
    };
    buttons.append(button2("취소", "cancel"));
    if (discard) buttons.append(button2(discard, "discard"));
    buttons.append(button2(action2, "ok"));
    prompt.append(heading, description, buttons);
    prompt.onclose = () => {
      prompt.remove();
      resolve(
        prompt.returnValue === "ok" ? "ok" : prompt.returnValue === "discard" ? "discard" : "cancel"
      );
    };
    document.body.append(prompt);
    prompt.showModal();
  });
}

// editor/slash.ts
import {
  isStructuredAgentSessionHostCommand,
  parseAgentSessionInteractionCommand
} from "./native-commands.mjs";
function slashMatch(text2, agent, catalog) {
  const parsed = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text2.trimEnd());
  if (!parsed) return;
  const name2 = parsed[1].toLowerCase();
  const argument = parsed[2]?.trim() ?? "";
  const mode = catalog?.modes && parseAgentSessionInteractionCommand(agent, text2);
  if (mode) return { name: mode.mode, argument: "", prompt: mode.prompt || void 0 };
  if (name2 === "resume" || catalog?.commands.some((c) => c.name === name2 && c.orcaOwned) && (name2 === "usage" || name2 === "fork" || name2 === "side" || name2 === "btw"))
    return { name: name2, argument, original: true };
  if (!isStructuredAgentSessionHostCommand(text2, !!catalog?.goals, agent, [], !!catalog?.mcpPanel))
    return;
  if (name2 === "mcp") return { name: name2, argument, original: true };
  if (name2 === "clear" || name2 === "new" || name2 === "compact" || name2 === "goal" || name2 === "model" || name2 === "effort")
    return { name: name2, argument };
}
function refused(note) {
  return { accepted: false, note };
}
function createSlash(input, reveal, showModel, refresh, settings4, change) {
  const life = new AbortController();
  const { signal } = life;
  async function original(name2, canRun) {
    const ok = await confirmFile(
      "원본 채팅 열기",
      "/" + name2 + " 명령은 원본 Orca에서 사용할 수 있어요. 현재 입력은 Grid에 남아요.",
      "원본 채팅 열기"
    );
    if (ok !== "ok" || signal.aborted || !canRun()) return { accepted: false };
    try {
      await reveal();
      return { accepted: false };
    } catch {
      return refused("원본 채팅을 열 수 없어요.");
    }
  }
  let pending = false;
  async function submit({
    id,
    key: key2,
    agent,
    text: text2,
    attached,
    pickedSkill,
    catalog,
    canRun,
    dispatch
  }) {
    if (pickedSkill || !text2.startsWith("/")) return;
    if (pending || signal.aborted || !canRun()) return { accepted: false };
    let command2 = slashMatch(text2, agent);
    if (!command2 && /^\/(?:goal|plan|default|fork|usage|mcp|side|btw)(?:\s|$)/i.test(text2)) {
      pending = true;
      try {
        const session = await catalog().catch(() => void 0);
        if (signal.aborted || !canRun()) return { accepted: false };
        if (!session) return refused("이 채팅의 명령을 확인할 수 없어요. 잠시 후 다시 시도하세요.");
        command2 = slashMatch(text2, agent, session);
      } finally {
        pending = false;
      }
    }
    if (!command2) return;
    if (attached && (command2.original || !command2.prompt))
      return refused("명령을 실행하려면 첨부와 인용을 먼저 제거하세요.");
    if (!key2) return refused("채팅에 다시 연결한 뒤 명령을 실행하세요.");
    if (command2.original) return original(command2.name, canRun);
    const { name: name2, argument } = command2;
    if (argument && (name2 === "clear" || name2 === "new"))
      return refused("/" + name2 + " 뒤에는 다른 내용을 입력할 수 없어요.");
    if (name2 === "goal" && !argument)
      return refused("목표를 입력하거나 /goal pause, /goal resume, /goal clear를 사용하세요.");
    if (name2 === "goal" && (argument.length > 4e3 || /[\r\n\u2028\u2029]/.test(argument)))
      return refused("목표는 한 줄에 4,000자 이내로 입력하세요.");
    pending = true;
    try {
      if (name2 === "model" || name2 === "effort") {
        const data = await settings4(signal, !!argument);
        if (signal.aborted || !canRun()) return { accepted: false };
        if (!data) return await original(name2, canRun);
        if (!argument) {
          showModel(name2);
          return { accepted: true };
        }
        if (!data.models.length)
          return refused("모델 목록을 불러오지 못했어요. /model로 다시 시도하세요.");
        const model = data.models.find((m) => m.id === data.model);
        const query = argument.toLowerCase();
        const value = name2 === "model" ? data.models.find(
          (m) => m.id.toLowerCase() === query || m.label.toLowerCase() === query
        )?.id : model?.efforts.find(
          (e) => e.value.toLowerCase() === query || e.label.toLowerCase() === query
        )?.value;
        if (!value) return refused("지원하지 않는 값이에요. /" + name2 + "으로 목록을 확인하세요.");
        await change(name2, value, data.version);
        return { accepted: true };
      }
      const goalClear = name2 === "goal" && argument.toLowerCase() === "clear";
      const confirmed = goalClear || name2 === "clear" || name2 === "new";
      if (confirmed) {
        const label2 = input.getAttribute("aria-label")?.replace(/ 메시지 입력$/, "") ?? "이 대화";
        const ok = await confirmFile(
          goalClear ? "목표를 지울까요?" : "대화 컨텍스트를 초기화할까요?",
          goalClear ? "‘" + label2 + "’의 현재 목표를 지웁니다." : "‘" + label2 + "’에서 다음 메시지부터 이전 대화 내용을 사용하지 않습니다.",
          goalClear ? "목표 지우기" : "초기화"
        );
        if (ok !== "ok" || signal.aborted || !canRun()) return { accepted: false };
      }
      const result = await dispatch({ id, key: key2, nonce: newId(), command: name2, argument, confirmed });
      if (!result.accepted) return refused("명령을 실행하지 못했어요.");
      if (command2.prompt) return { accepted: true, prompt: command2.prompt };
      refresh();
      return { accepted: true, note: result.queued ? "대기열에 추가했어요." : void 0 };
    } catch (err) {
      const code = err?.code;
      if (signal.aborted || !canRun()) return { accepted: false };
      if (name2 === "model" || name2 === "effort")
        return refused("모델 설정을 확인할 수 없어요. /model로 다시 확인하세요.");
      if (code === "draft_failed") return refused("초안을 저장하지 못해 명령을 실행하지 않았어요.");
      if (code === "not_permitted") return await original(name2, canRun);
      if (code === "conflict")
        return refused("채팅 상태가 바뀌었거나 작업 중이에요. 원본 채팅을 확인하세요.");
      if (code === "invalid_params" || code === "too_large")
        return refused("명령과 입력 내용을 확인하세요.");
      return refused("명령 처리 결과를 확인할 수 없어요. 원본 채팅을 확인하세요.");
    } finally {
      pending = false;
    }
  }
  return { submit, busy: () => pending, dispose: () => life.abort() };
}

// editor/command-data.ts
function isSkillFileId(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

// editor/catalog-pages.ts
var digest = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function validate(page, part) {
  if (page?.part !== part || page.cursor !== void 0 && !digest(page.cursor))
    throw Error("conflict");
  if (page.part === "scan") {
    if (!Array.isArray(page.skills) || !page.skills.every((row) => typeof row?.name === "string" && isSkillFileId(row.skillFilePath)))
      throw Error("conflict");
    return;
  }
  if (typeof page.goals !== "boolean" || typeof page.modes !== "boolean" || typeof page.mcpPanel !== "boolean" || page.sideUnavailable !== void 0 && page.sideUnavailable !== true || page.commandsPending !== void 0 && typeof page.commandsPending !== "boolean" || !Array.isArray(page.commands) || !page.commands.every((row) => typeof row?.name === "string") || page.sessionSkills !== void 0 && (!Array.isArray(page.sessionSkills) || !page.sessionSkills.every(
    (row) => typeof row?.name === "string" && (row.path === void 0 || isSkillFileId(row.path))
  )))
    throw Error("conflict");
}
async function readCatalog(input, signal) {
  let merged;
  let request2 = input;
  const seen = /* @__PURE__ */ new Set();
  for (; ; ) {
    signal.throwIfAborted();
    await requestSlot();
    signal.throwIfAborted();
    const page = await orca.plugin.request("grid.catalog", request2, { signal, timeoutMs: 25e3 });
    signal.throwIfAborted();
    validate(page, input.part);
    const { cursor, ...data } = page;
    if (!merged) merged = data;
    else if (merged.part === "scan" && data.part === "scan") {
      merged.skills.push(...data.skills);
    } else if (merged.part === "session" && data.part === "session") {
      if (merged.goals !== data.goals || merged.modes !== data.modes || merged.mcpPanel !== data.mcpPanel || merged.sideUnavailable !== data.sideUnavailable || merged.commandsPending !== data.commandsPending || !!merged.sessionSkills !== !!data.sessionSkills)
        throw Error("conflict");
      merged.commands.push(...data.commands);
      if (data.sessionSkills) merged.sessionSkills?.push(...data.sessionSkills);
    } else throw Error("conflict");
    if (!cursor) return merged;
    if (seen.has(cursor) || seen.size >= 128) throw Error("conflict");
    seen.add(cursor);
    request2 = { ...input, cursor };
  }
}

// editor/command-menu.ts
import {
  applyPickerSuggestion,
  deriveComposerAutocomplete,
  editReplacesTriggerToken,
  expandCompactSkillDiscovery,
  getNativeChatAgentProfile,
  isSkillPickerTriggered,
  nativeChatPickerCommands,
  preferredNativeChatPickerIndex,
  prepareQueuedMessageEditText,
  startAgentSessionCommandMenuQuery
} from "./native-commands.mjs";
import { mountSlashMenu } from "./native-picker.mjs";

// editor/skill-marks.ts
function skillMarkFits(text2, { at, token, name: name2 }) {
  return Number.isSafeInteger(at) && at >= 0 && (token === "$" + name2 || token === "/" + name2 && (!at || /\s/.test(text2[at - 1]))) && text2.startsWith(token, at) && !/[\w:-]/.test(text2.charAt(at + token.length));
}
function editedSkillMarks(marks, previous, text2, caret, selection) {
  if (!marks.length || previous === text2 && selection?.[0] === selection?.[1]) return marks;
  const delta = text2.length - previous.length;
  const from = Math.min(selection?.[0] ?? caret, caret, caret - delta);
  const to = Math.max(selection?.[1] ?? 0, caret - delta);
  const result = [];
  for (let mark of marks) {
    if (mark.at >= to) {
      if (delta) mark = { ...mark, at: mark.at + delta };
    } else if (mark.at + mark.token.length > from) continue;
    if (skillMarkFits(text2, mark)) result.push(mark);
  }
  return result.length === marks.length && result.every((mark, i) => mark === marks[i]) ? marks : result;
}

// editor/command-menu.ts
var slashOnly = { skillPrefix: "/" };
function commandFilter(target, session, scan2, error) {
  const agent = target.pickedAgent ?? target.agent;
  const profile = getNativeChatAgentProfile(agent) ?? (session ? null : slashOnly);
  const skills = expandCompactSkillDiscovery([], session && scan2 ? scan2.skills : []);
  const errorKind = session === null ? "host" : session ? error : void 0;
  const status2 = errorKind ? "error" : session && scan2 ? "ready" : "loading";
  const commands = nativeChatPickerCommands(agent, session?.commands ?? [], skills);
  const reports = new Map(session?.sessionSkills?.map((item) => [item.path, item]));
  const accepts = target.editing && session ? prepareQueuedMessageEditText(
    target.agent,
    session.commands,
    session.goals,
    session.modes,
    session.mcpPanel
  ) : void 0;
  return (text2, caret) => {
    const view = deriveComposerAutocomplete(
      text2,
      caret,
      commands,
      skills,
      profile,
      { skills, status: status2, errorKind },
      null,
      session?.sessionSkills,
      accepts && ((name2) => accepts("/" + name2))
    );
    if (view.mode !== "slash") return;
    for (const item of view.items) {
      if (item.kind !== "skill" || !item.path) continue;
      const report = reports.get(item.path);
      if (item.location) item.location = report?.locationLabel;
      if (report?.unavailableReason) item.unavailableReason = report.unavailableReason;
    }
    if (session === void 0 || session?.commandsPending) view.skillsChecking = true;
    return view;
  };
}
function pickAction({ view, target, session, navigated }, item, action2) {
  if (!session) return "ignore";
  if (item.kind === "skill") return item.unavailableReason ? "ignore" : "complete";
  if (!view.dispatchable || target.editing) return "complete";
  if (item.orcaOwned && (item.name === "side" || item.name === "btw"))
    return session.sideUnavailable ? "ignore" : "complete";
  if (action2 === "Tab" || item.name === "goal" && (session.goals || item.builtin))
    return "complete";
  if (action2 === "pointer") {
    const panel = item.orcaOwned && ["resume", "usage", "mcp", "fork", "plan", "default"].includes(item.name);
    return panel ? "dispatch" : "complete";
  }
  if ((view.skillsChecking || view.skillStatus === "loading") && !navigated && item.name !== view.query.toLowerCase())
    return "ignore";
  return "dispatch";
}
function sameTarget(a, b) {
  return a.id === b?.id && a.scope === b.scope && a.agent === b.agent && a.pickedAgent === b.pickedAgent && a.editing === b.editing;
}
function catalogTarget({ id, scope, agent, pickedAgent }) {
  return { id, scope, agent, ...pickedAgent && { pickedAgent } };
}
async function readSession(target, signal) {
  const result = await readCatalog({ ...catalogTarget(target), part: "session" }, signal);
  if (result.part !== "session") throw Error("Invalid command catalog");
  return result;
}
var nextMenu = 0;
function createCommandMenu(input, anchor, callbacks) {
  const life = new AbortController();
  const { signal } = life;
  const listbox = "native-chat-picker-grid-" + ++nextMenu;
  let popup;
  let manual;
  let composing = false;
  let dismissed;
  let previous = input.value;
  let caret = input.selectionStart;
  let selection;
  function close() {
    if (!popup) return;
    const old = popup;
    popup = void 0;
    old.query?.dispose();
    old.controller.abort();
    old.picker.dispose();
    input.removeAttribute("aria-controls");
    input.removeAttribute("aria-activedescendant");
  }
  function reset() {
    close();
    manual?.abort();
    previous = input.value;
    caret = input.selectionStart;
    selection = void 0;
    dismissed = void 0;
    composing = false;
  }
  async function session() {
    const target = callbacks.target();
    if (!target || signal.aborted) return;
    const active3 = popup && sameTarget(popup.target, target) ? popup : void 0;
    if (active3?.session) return active3.session;
    manual?.abort();
    const request2 = new AbortController();
    manual = request2;
    try {
      const answer = await (active3?.pending ?? readSession(target, request2.signal));
      if (!request2.signal.aborted && sameTarget(target, callbacks.target())) return answer;
    } catch {
      return void 0;
    }
  }
  function paint(menu) {
    menu.picker.update(menu.view, menu.active, listbox);
    input.setAttribute("aria-controls", listbox);
    if (menu.view.items.length)
      input.setAttribute("aria-activedescendant", listbox + "-option-" + menu.active);
    else input.removeAttribute("aria-activedescendant");
  }
  function refresh(menu) {
    if (popup !== menu) return;
    if (!sameTarget(menu.target, callbacks.target())) return close();
    menu.filter = commandFilter(menu.target, menu.session, menu.scan, menu.error);
    update();
  }
  async function scan2(menu, refreshScan = false) {
    const { signal: signal2 } = menu.controller;
    try {
      const result = await readCatalog(
        {
          ...catalogTarget(menu.target),
          part: "scan",
          ...refreshScan && { refresh: true }
        },
        signal2
      );
      if (result.part !== "scan") throw Error("Invalid skill catalog");
      menu.scan = result;
    } catch (error) {
      if (signal2.aborted) return;
      menu.error = errorCode(error) === "timeout" ? "timeout" : "host";
    }
    refresh(menu);
  }
  function open(target, filter, view) {
    const menu = {
      target,
      filter,
      view,
      active: 0,
      controller: new AbortController(),
      picker: mountSlashMenu(anchor, {
        choose: (index) => {
          if (popup === menu) choose2(menu, index, "pointer");
        },
        retry: () => {
          if (popup !== menu) return;
          if (menu.session === null) {
            menu.session = void 0;
            menu.query?.invalidate();
          } else if (menu.error) {
            menu.error = void 0;
            void scan2(menu, true);
          }
          refresh(menu);
        }
      })
    };
    popup = menu;
    menu.query = startAgentSessionCommandMenuQuery(
      () => {
        menu.pending = readSession(target, menu.controller.signal);
        return menu.pending.finally(() => {
          menu.pending = void 0;
        });
      },
      (answer) => {
        menu.session = answer;
        refresh(menu);
      },
      () => {
        menu.session = null;
        refresh(menu);
      }
    );
    if (getNativeChatAgentProfile(target.pickedAgent ?? target.agent)) void scan2(menu);
    return menu;
  }
  function ready() {
    return !signal.aborted && !input.disabled && !input.readOnly && document.activeElement === input && input.selectionStart === input.selectionEnd;
  }
  function update() {
    const moved = caret !== input.selectionStart || previous !== input.value;
    caret = input.selectionStart === input.selectionEnd ? input.selectionStart : -1;
    previous = input.value;
    if (!ready()) return close();
    const target = callbacks.target();
    if (!target) return close();
    if (popup && !sameTarget(popup.target, target)) close();
    const profile = getNativeChatAgentProfile(target.pickedAgent ?? target.agent);
    if (!popup && !isSkillPickerTriggered(previous.slice(0, caret), profile ?? slashOnly)) {
      dismissed = void 0;
      return;
    }
    const filter = popup?.filter ?? commandFilter(target);
    const view = filter(previous, caret);
    if (!view) {
      dismissed = moved ? void 0 : popup?.view.triggerKey;
      return close();
    }
    if (view.triggerKey === dismissed) return close();
    dismissed = void 0;
    const menu = popup ?? open(target, filter, view);
    menu.view = view;
    const pinned2 = !moved && menu.navigated ? view.items.findIndex((item) => item.id === menu.navigated) : -1;
    if (pinned2 < 0) menu.navigated = void 0;
    menu.active = pinned2 < 0 ? preferredNativeChatPickerIndex(view.items, view.query) : pinned2;
    paint(menu);
  }
  function choose2(menu, index, action2) {
    const item = menu.view.items[index];
    if (!item || !menu.session || composing) return;
    const intent = pickAction(menu, item, action2);
    if (intent === "ignore") return;
    if (!ready() || previous !== input.value || caret !== input.selectionStart || !sameTarget(menu.target, callbacks.target()))
      return close();
    const result = applyPickerSuggestion(previous, caret, item);
    if (!result.insertedToken) return;
    const at = result.caret - result.insertedToken.length - 1;
    const marks = editedSkillMarks(callbacks.marks(), previous, result.draft, result.caret, [
      at,
      result.replacedEnd
    ]);
    if (item.kind === "skill") {
      const mark = {
        name: item.name,
        token: item.token,
        at,
        ...item.path && { file: item.path }
      };
      callbacks.setMarks([...marks, mark].sort((a, b) => a.at - b.at));
    } else callbacks.setMarks(marks);
    close();
    selection = void 0;
    dismissed = void 0;
    const bare = intent === "dispatch" && result.draft.trimEnd() === item.token;
    const draft = bare ? item.token : result.draft;
    previous = draft;
    caret = bare ? draft.length : result.caret;
    input.value = draft;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (intent === "dispatch" && (action2 !== "pointer" || bare) && input.value === draft && sameTarget(menu.target, callbacks.target()))
      callbacks.dispatch?.(menu.session);
  }
  function keydown(e) {
    if (composing || e.isComposing || e.keyCode === 229) return true;
    if (!popup || gridKeysHeld(e)) return false;
    const pick = !e.shiftKey && (e.key === "Tab" || e.key === "Enter");
    if (!ready() || !sameTarget(popup.target, callbacks.target())) {
      close();
      if (pick) e.preventDefault();
      return pick;
    }
    if (previous !== input.value || caret !== input.selectionStart) update();
    const menu = popup;
    if (!menu) return false;
    const count = menu.view.items.length;
    if (e.key === "Escape") {
      dismissed = menu.view.triggerKey;
      close();
    } else if (count && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      menu.active = (menu.active + (e.key === "ArrowDown" ? 1 : -1) + count) % count;
      menu.navigated = menu.view.items[menu.active].id;
      paint(menu);
    } else if (pick) {
      if (!count && menu.view.skillStatus === "ready" && !menu.view.skillsChecking) return false;
      if (count && e.isTrusted && !e.repeat)
        choose2(menu, menu.active, e.key === "Enter" ? "Enter" : "Tab");
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  function beforeInput() {
    selection = [input.selectionStart, input.selectionEnd];
  }
  function onInput() {
    if (!selection && previous === input.value && caret === input.selectionStart) return;
    const marks = callbacks.marks();
    const next = editedSkillMarks(marks, previous, input.value, input.selectionStart, selection);
    if (next !== marks) callbacks.setMarks(next);
    if (dismissed && (editReplacesTriggerToken(previous, input.value, dismissed) || selection?.[0] === 0 && selection[1] === previous.length))
      dismissed = void 0;
    selection = void 0;
    update();
  }
  function selectionChanged() {
    if (previous === input.value && (caret !== input.selectionStart || input.selectionEnd !== caret))
      update();
  }
  function composition(e) {
    composing = e.type === "compositionstart";
    if (e.type === "blur") close();
  }
  input.addEventListener("beforeinput", beforeInput, { signal });
  input.addEventListener("input", onInput, { capture: true, signal });
  input.addEventListener("selectionchange", selectionChanged, { signal });
  input.addEventListener("compositionstart", composition, { signal });
  input.addEventListener("compositionend", composition, { signal });
  input.addEventListener("focus", update, { signal });
  input.addEventListener("blur", composition, { signal });
  document.addEventListener("visibilitychange", close, { signal });
  return {
    keydown,
    session,
    close,
    reset,
    dispose() {
      life.abort();
      reset();
    }
  };
}

// editor/protocol.ts
function describeError(e) {
  switch (errorCode(e)) {
    case "stale_skill":
      return "선택한 스킬을 이 채팅에서 찾지 못했어요. /를 눌러 다시 선택하세요.";
    case "not_permitted":
      return "이 채팅을 찾을 수 없어요. 세션 목록을 확인하세요.";
    case "too_large":
      return "내용이 너무 커서 처리하지 못했어요.";
    case "timeout":
      return "Orca 응답 시간이 초과됐어요.";
    case "rate_limited":
      return "요청이 많아 잠시 후 다시 확인합니다.";
    case "conflict":
      return "세션이 바뀌었어요. 대상을 다시 확인하세요.";
    case "unavailable":
      return "Orca에 연결할 수 없어요. 앱이 실행 중인지 확인하세요.";
    case "capability_denied":
      return "이 작업에 필요한 플러그인 권한이 없어요.";
    case "cancelled":
      return "요청이 취소됐어요.";
    case "invalid_params":
      return "요청 내용을 확인하세요.";
    default:
      return "요청을 처리하지 못했어요. 잠시 후 다시 시도하세요.";
  }
}
var statusLabel = (s) => ({
  working: "작업 중",
  blocked: "확인 필요",
  waiting: "응답 대기",
  done: "완료",
  failed: "실패",
  idle: "대기",
  // Only Grid says this, about a tab that was out of sight.
  finished: "작업이 끝났어요"
})[s] || "상태 확인 중";
function recent(sessions2, slots) {
  const selected = new Set(slots);
  const key2 = (s) => s.projectId || s.project || s.workspaceId || s.workspace || s.id;
  const projects = new Set(sessions2.filter((s) => selected.has(s.id)).map(key2));
  const preferred = [];
  const rest = [];
  const count = slots.filter((id) => id === null).length;
  for (const session of sessions2) {
    if (selected.has(session.id)) continue;
    selected.add(session.id);
    const project = key2(session);
    if (projects.has(project)) rest.push(session);
    else {
      preferred.push(session);
      projects.add(project);
    }
    if (preferred.length === count) break;
  }
  return preferred.concat(rest).slice(0, count);
}

// editor/command-preview.ts
var shell2 = /^\s*(?:[\w./:\\-]+[\\/])?(?:ba|da|fi|k|z)?sh(?:\.exe)?\s+-[a-zA-Z]*c\s+(?=['"])/;
function script(command2) {
  const prefix2 = shell2.exec(command2);
  if (!prefix2) return command2;
  const word = command2.slice(prefix2[0].length).trimEnd();
  let quote = "";
  let text2 = "";
  for (let i = 0; i < word.length; i++) {
    const char = word[i];
    if (char === quote) quote = "";
    else if (!quote && (char === '"' || char === "'")) quote = char;
    else if (char === "\\" && quote !== "'") {
      const next = word[++i];
      if (next === void 0) return command2;
      if (next === "\n") continue;
      if (quote && !/[$`"\\]/.test(next)) text2 += "\\";
      text2 += next;
    } else if (quote || /[\w@%+=:,./\]-]/.test(char)) text2 += char;
    else return command2;
  }
  return quote ? command2 : text2;
}
function commandPreview(command2) {
  const line2 = script(command2).replace(/\s+/g, " ").trim();
  if (line2.length <= 80) return line2;
  const end = /[\uD800-\uDBFF]/.test(line2[78]) ? 78 : 79;
  return line2.slice(0, end) + "…";
}

// editor/attachment-preview.ts
function attachmentCard(file) {
  const { name: name2, key: key2 } = file;
  const card = key2 ? element("button", "attachment-card") : element("div", "attachment-card");
  const icon2 = element("span", "attachment-type");
  icon2.append(glyph(fileIcon));
  const label2 = element("span", "attachment-label");
  const type = name2.match(/\.([a-z0-9]{1,12})$/i)?.[1].toUpperCase() ?? "파일";
  label2.append(element("span", "clip", name2), element("span", "clip", type));
  card.append(icon2, label2);
  if (card instanceof HTMLButtonElement) {
    card.type = "button";
    card.title = "파일 열기 · " + name2;
    card.setAttribute("aria-label", card.title);
    card.setAttribute("aria-haspopup", "dialog");
    card.dataset.attachmentKey = key2;
    card.dataset.attachmentName = name2;
  } else {
    card.title = name2;
    card.setAttribute("aria-disabled", "true");
  }
  return card;
}
var previewStyles = `
.attachment-card{display:flex;width:fit-content;max-width:min(18rem,100%);min-width:0;align-items:center;gap:10px;border:1px solid var(--code-line,var(--line));border-radius:8px;padding:8px 10px;text-align:left;color:var(--quiet,var(--muted));font-size:12px;line-height:16px}
.attachment-type{display:grid;place-items:center;flex:none;width:32px;height:32px;background:var(--code-bg,var(--hover));border-radius:6px}
.attachment-type svg{width:16px;height:16px}
.attachment-card+.attachment-card,.attachment-card+.prose{margin-top:calc(var(--step)*2)}
.attachment-label{display:grid;min-width:0;gap:1px}
.attachment-label>:first-child{font-size:14px;line-height:20px;color:var(--text,var(--fg))}
`;

// editor/images.ts
var load;
function setImageLoader(loader) {
  load = loader;
}
function raster(source) {
  const type = /^data:image\/(png|jpeg|jpg|gif|webp|avif|bmp);base64,/i.exec(source);
  if (!type) return false;
  const head = atob(source.slice(type[0].length, type[0].length + 32));
  switch (type[1].toLowerCase()) {
    case "png":
      return head.startsWith("PNG\r\n\n");
    case "jpeg":
    case "jpg":
      return head.startsWith("ÿØÿ");
    case "gif":
      return /^GIF8[79]a/.test(head);
    case "webp":
      return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
    case "avif":
      return /^ftypavi[fs]/.test(head.slice(4));
    case "bmp":
      return head.startsWith("BM");
  }
  return false;
}
function preview(opener) {
  const parent2 = opener.closest(".transcript,.attachment-tiles") ?? opener.parentElement;
  const images = Array.from(parent2.querySelectorAll(".image-tile img"));
  let index = images.findIndex((img) => opener.contains(img));
  if (index < 0) return;
  const dialog = element("dialog", "image-viewer");
  const pane = element("div", "image-viewport");
  const picture = element("img");
  picture.draggable = false;
  pane.append(picture);
  const bar = element("div", "image-toolbar");
  const caption = element("span", "image-caption clip");
  caption.setAttribute("aria-live", "polite");
  const controls3 = element("div", "image-controls");
  const counter = element("span");
  function action2(label2, path, run) {
    const b = element("button");
    b.type = "button";
    b.title = label2;
    b.setAttribute("aria-label", label2);
    b.append(glyph(path));
    b.onclick = run;
    controls3.append(b);
    return b;
  }
  const prev = action2("이전 이미지", "m15 6-6 6 6 6", () => show(index - 1));
  const next = action2("다음 이미지", "m9 6 6 6-6 6", () => show(index + 1));
  controls3.append(counter);
  prev.hidden = next.hidden = counter.hidden = images.length < 2;
  const magnifier = "M17 17l4 4M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M7 10h6";
  const minus = action2("축소", magnifier, () => zoom(scale / 1.25));
  const plus = action2("확대", magnifier + "M10 7v6", () => zoom(scale * 1.25));
  const fit = action2("화면에 맞추기", "M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6", () => zoom(1));
  const close = action2("닫기", "M6 6l12 12M18 6 6 18", () => dialog.close());
  close.autofocus = true;
  bar.append(caption, controls3);
  dialog.append(pane, bar);
  let scale = 1;
  function zoom(value) {
    const active3 = document.activeElement;
    const item = images[index];
    const ratio = Math.min(
      1,
      pane.clientWidth / item.naturalWidth,
      pane.clientHeight / item.naturalHeight
    );
    const x = (pane.scrollLeft + pane.clientWidth / 2) / pane.scrollWidth;
    const y = (pane.scrollTop + pane.clientHeight / 2) / pane.scrollHeight;
    scale = Math.max(0.25, Math.min(16, value));
    picture.style.width = item.naturalWidth * ratio * scale + "px";
    picture.style.height = item.naturalHeight * ratio * scale + "px";
    picture.style.cursor = scale > 1 ? "grab" : "zoom-in";
    minus.disabled = scale <= 0.25;
    plus.disabled = scale >= 16;
    fit.disabled = scale === 1;
    if (active3 instanceof HTMLButtonElement && active3.disabled && controls3.contains(active3))
      (fit.disabled ? plus : fit).focus({ preventScroll: true });
    pane.scrollLeft = (scale === 1 ? 0.5 : x) * pane.scrollWidth - pane.clientWidth / 2;
    pane.scrollTop = (scale === 1 ? 0.5 : y) * pane.scrollHeight - pane.clientHeight / 2;
  }
  function show(i) {
    if (!images[i]) return;
    index = i;
    const img = images[i];
    picture.src = img.src;
    picture.alt = img.alt;
    caption.textContent = img.alt;
    counter.textContent = i + 1 + " / " + images.length;
    dialog.setAttribute("aria-label", img.alt + " " + counter.textContent);
    const active3 = document.activeElement;
    prev.disabled = i === 0;
    next.disabled = i === images.length - 1;
    if (active3 === prev && prev.disabled) next.focus({ preventScroll: true });
    if (active3 === next && next.disabled) prev.focus({ preventScroll: true });
    zoom(1);
  }
  let drag;
  picture.onpointerdown = (e) => {
    if (e.button !== 0 || scale <= 1) return;
    picture.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX + pane.scrollLeft, y: e.clientY + pane.scrollTop };
  };
  picture.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    pane.scrollTo(drag.x - e.clientX, drag.y - e.clientY);
  };
  picture.onlostpointercapture = () => {
    drag = void 0;
  };
  picture.ondblclick = () => zoom(scale === 1 ? 2 : 1);
  pane.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoom(scale * Math.exp(-Math.min(100, Math.max(-100, e.deltaY)) / 150));
    },
    { passive: false }
  );
  pane.onclick = (e) => {
    if (e.target === pane) dialog.close();
  };
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") dialog.close();
    else if (e.altKey || e.metaKey || e.ctrlKey) return;
    else if (e.key === "ArrowLeft") show(index - 1);
    else if (e.key === "ArrowRight") show(index + 1);
    else if (e.key === "+" || e.key === "=") zoom(scale * 1.25);
    else if (e.key === "-") zoom(scale / 1.25);
    else if (e.key === "0") zoom(1);
    else return;
    e.preventDefault();
  };
  const size = new ResizeObserver(() => zoom(scale));
  dialog.onclose = () => {
    size.disconnect();
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  show(index);
  size.observe(pane);
  return dialog;
}
function imageIssue(error) {
  const issue = error;
  if (issue?.message === "image_unavailable") return "원본 읽기 실패";
  if (issue?.message === "image_interrupted") return "전송 중단";
  if (issue?.code === "too_large") return "크기 초과";
  if (issue?.code === "not_permitted") return "접근 제한";
  if (issue?.code === "rate_limited") return "요청 제한";
  if (issue?.code === "timeout") return "응답 지연";
  return "열기 실패";
}
function join(group2) {
  group2.readers++;
  return () => {
    if (--group2.readers === 0) group2.controller.abort();
  };
}
async function decodeTile(loader, ref, signal, fresh) {
  const src = await loader(ref, signal, fresh);
  signal.throwIfAborted();
  if (!raster(src)) throw Error("image format");
  const img = element("img");
  img.draggable = false;
  img.decoding = "async";
  img.src = src;
  await img.decode();
  return img;
}
var tag = "workspace-grid-images";
var strips = /* @__PURE__ */ new WeakMap();
function attach(strip) {
  const tiles = strips.get(strip);
  const pending = /* @__PURE__ */ new Map();
  let dialog;
  let disposed = false;
  function unload(tile) {
    if (!tile.release && tile.button.disabled) return;
    tile.release?.();
    tile.release = void 0;
    const b = tile.button;
    b.disabled = true;
    b.onclick = null;
    delete b.dataset.attachmentKey;
    delete b.dataset.attachmentName;
    b.replaceChildren();
    b.removeAttribute("aria-busy");
    b.removeAttribute("title");
    b.setAttribute("aria-label", tile.ref.alt || "이미지");
  }
  function showIssue(tile, reason) {
    const { button: b, ref } = tile;
    const label2 = ref.alt || "이미지";
    b.removeAttribute("aria-busy");
    b.disabled = false;
    b.title = label2 + " · " + reason + " · 다시 시도";
    b.setAttribute("aria-label", b.title);
    b.replaceChildren(
      element("span", "clip", label2),
      element("span", "clip", reason),
      element("span", "image-retry", "다시 시도")
    );
    b.onclick = () => {
      tile.failure = void 0;
      unload(tile);
      void read2(tile, true);
    };
  }
  async function read2(tile, fresh = false) {
    if (!load || disposed || !strip.isConnected || document.hidden || tile.release) return;
    if (tile.failure && performance.now() < tile.failure.until)
      return showIssue(tile, tile.failure.text);
    tile.failure = void 0;
    const { button: b, ref } = tile;
    let transfer = pending.get(ref.key);
    if (fresh || !transfer || transfer.group.controller.signal.aborted) {
      const controller = new AbortController();
      transfer = {
        group: { controller, readers: 0 },
        image: decodeTile(load, ref, controller.signal, fresh)
      };
      pending.set(ref.key, transfer);
    }
    const release2 = tile.release = join(transfer.group);
    const label2 = ref.alt || "이미지";
    b.disabled = true;
    b.setAttribute("aria-busy", "true");
    b.replaceChildren(
      glyph("M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M15 9h.01"),
      element("span", "clip", label2)
    );
    try {
      const original = await transfer.image;
      if (tile.release !== release2 || !b.isConnected) return;
      const img = original.parentNode ? original.cloneNode() : original;
      img.alt = label2;
      b.replaceChildren(img);
      b.title = label2;
      b.setAttribute("aria-label", "이미지 보기 · " + label2);
      if (ref.fileName) {
        b.dataset.attachmentKey = "image:" + ref.key;
        b.dataset.attachmentName = ref.fileName;
      }
      b.onclick = (event) => {
        if (!event.isTrusted || ref.fileName && event.shiftKey) return;
        event.stopPropagation();
        const current = dialog = preview(b);
        current?.addEventListener(
          "close",
          () => {
            if (dialog === current) dialog = void 0;
          },
          { once: true }
        );
      };
      b.dispatchEvent(new Event("grid-image-size", { bubbles: true }));
    } catch (error) {
      if (tile.release !== release2 || !b.isConnected) return;
      const expired = typeof error === "object" && error !== null && "message" in error && error.message === "image_reference_expired";
      const text2 = expired ? "대화 갱신 필요" : imageIssue(error);
      tile.failure = { text: text2, until: performance.now() + 15e3 };
      showIssue(tile, text2);
      if (fresh && expired) b.dispatchEvent(new Event("grid-image-expired", { bubbles: true }));
      return;
    } finally {
      if (pending.get(ref.key) === transfer) pending.delete(ref.key);
    }
    b.removeAttribute("aria-busy");
    b.disabled = false;
  }
  const observer = new IntersectionObserver((entries) => {
    if (disposed) return;
    for (const entry of entries) {
      const tile = tiles.find((t) => t.button === entry.target);
      if (!tile) continue;
      if (entry.isIntersecting && !document.hidden) void read2(tile);
      else unload(tile);
    }
  });
  function watch() {
    observer.disconnect();
    for (const tile of tiles) {
      if (document.hidden) unload(tile);
      else observer.observe(tile.button);
    }
  }
  document.addEventListener("visibilitychange", watch);
  watch();
  return () => {
    disposed = true;
    observer.disconnect();
    document.removeEventListener("visibilitychange", watch);
    tiles.forEach(unload);
    dialog?.close();
  };
}
function imageStrip(refs, role) {
  if (!customElements.get(tag))
    customElements.define(
      tag,
      class extends HTMLElement {
        release;
        connectedCallback() {
          this.release = attach(this);
        }
        disconnectedCallback() {
          this.release?.();
          this.release = void 0;
        }
      }
    );
  const strip = document.createElement(tag);
  strip.className = "image-strip" + (role === "tool" ? " tool-images" : "");
  strips.set(
    strip,
    refs.map((ref) => {
      const button2 = element("button", "image-tile");
      button2.type = "button";
      button2.disabled = true;
      button2.setAttribute("aria-label", ref.alt || "이미지");
      strip.append(button2);
      return { ref, button: button2 };
    })
  );
  return strip;
}
var imagesCss = `
.image-strip{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.image-strip:has(+ :not(:empty)){margin-bottom:8px}
.transcript .tool-images{margin-block:4px 0}
.image-strip .image-tile{flex:none;max-width:100%;width:80px;height:80px;border:1px solid var(--line);border-radius:8px;padding:0;overflow:hidden;background:var(--chat-canvas);color:var(--muted);cursor:zoom-in;flex-direction:column;gap:4px;font-size:12px}
.image-tile:enabled:hover{border-color:var(--orca-ring,var(--accent))}
.image-strip .image-tile:enabled:not(:has(img)){cursor:pointer}
.image-strip .image-tile:disabled{opacity:1;cursor:default}
.image-tile span{max-width:94%;line-height:16px}
.image-tile .image-retry{color:var(--fg);font-weight:500}
.image-tile img{width:100%;height:100%;object-fit:cover}
.image-viewer{position:fixed;margin:0;inset:0;width:100%;height:100%;max-width:none;max-height:none;border:0;padding:0;background:transparent;overflow:hidden;color:var(--fg)}
.image-viewer::backdrop{background:rgb(0 0 0 / 80%)}
.image-viewport{position:absolute;inset:0;display:flex;overflow:auto;overscroll-behavior:contain}
.image-viewport img{flex:none;margin:auto;user-select:none;touch-action:none}
.image-toolbar{pointer-events:none;position:absolute;inset:12px 12px auto;display:flex;flex-wrap:wrap;align-items:start;gap:8px}
.image-controls,.image-caption{pointer-events:auto;border:1px solid var(--line);border-radius:8px;background:var(--bg);box-shadow:0 1px 2px #0001}
.image-caption{margin-right:auto;padding:4px 8px;max-width:100%;font-size:14px}
.image-controls{display:flex;align-items:center;gap:2px;padding:2px;margin-left:auto;flex-wrap:wrap}
.image-controls button{width:30px;height:30px;padding:0}
.image-controls span{padding-inline:6px;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
`;

// editor/reply.ts
var mine = "> Replying to my earlier message:";
function parseReply(text2) {
  if (!text2.startsWith("> Replying to ")) return null;
  const header2 = text2.split(/\r?\n/, 1)[0];
  const label2 = /^> Replying to the earlier message from (.+):$/.exec(header2)?.[1];
  if (!label2 && header2 !== mine) return null;
  const lines3 = [];
  let start2 = text2.indexOf("\n") + 1;
  while (start2 && text2[start2] === ">") {
    const end = text2.indexOf("\n", start2);
    const line2 = text2.slice(start2, end < 0 ? text2.length : end);
    lines3.push(line2.replace(/^>\s?/, "").replace(/\r$/, ""));
    start2 = end < 0 ? text2.length : end + 1;
  }
  if (!lines3.length) return null;
  return {
    author: label2 ? "assistant" : "user",
    label: label2 ?? null,
    excerpt: lines3.join("\n").trim(),
    rest: text2.slice(start2).replace(/^\r?\n/, "")
  };
}
function replyExcerpt(text2) {
  const words = (parseReply(text2)?.rest ?? text2).split(/\r?\n/).filter((line2) => !/^\s*(```|~~~)/.test(line2)).map((line2) => line2.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+)/, "")).join("\n").trim();
  const chars = Array.from(words);
  return chars.length > 500 ? chars.slice(0, 499).join("").trimEnd() + "…" : words;
}
function quoteReply(text2, quote) {
  const header2 = quote.author === "user" ? mine : `> Replying to the earlier message from ${quote.label}:`;
  const lines3 = quote.excerpt.split(/\r?\n/).map((line2) => line2.trim() ? "> " + line2 : ">");
  return [header2, ...lines3, ...text2.trim() ? ["", text2] : []].join("\n");
}
function replyChip(quote) {
  const node = element("div", "reply-chip");
  const label2 = quote.author === "user" ? "내 메시지에 답장함" : quote.label + "에게 답장함";
  node.title = quote.excerpt;
  node.append(
    glyph(replyIcon),
    element("span", "clip", label2),
    "·",
    element("span", "clip", quote.excerpt.split("\n", 1)[0])
  );
  return node;
}
function createReply(getAgent, onChange) {
  const node = element("div", "reply-strip");
  const name2 = element("span", "clip reply-name");
  const snippet = element("span", "clip");
  const jump = element("button", "reply-jump");
  const close = element("button", "reply-cancel");
  let target = null;
  let source;
  node.hidden = true;
  node.setAttribute("role", "group");
  node.setAttribute("aria-live", "polite");
  close.type = jump.type = "button";
  close.title = "답장 취소";
  close.setAttribute("aria-label", close.title);
  close.append(glyph("M6 6l12 12M18 6 6 18"));
  jump.title = "원본 메시지 보기";
  jump.onclick = () => {
    if (!source?.isConnected && source?.dataset.messageId) {
      source = node.closest(".pane")?.querySelector(
        '[data-message-id="' + CSS.escape(source.dataset.messageId) + '"]'
      ) ?? void 0;
    }
    if (source?.isConnected) source.scrollIntoView({ block: "center", inline: "nearest" });
    else node.replaceChildren(glyph(replyIcon), name2, snippet, close);
  };
  function clear() {
    if (!target) return;
    target = null;
    source = void 0;
    node.hidden = true;
    node.replaceChildren();
    onChange();
  }
  close.onclick = () => {
    const input = node.closest(".compose")?.querySelector("textarea");
    clear();
    input?.focus({ preventScroll: true });
  };
  function set(author, text2, original) {
    const label2 = author === "assistant" ? getAgent().replace(/[\r\n]+/g, " ").trim() || "Agent" : null;
    target = { author, text: text2, label: label2, excerpt: replyExcerpt(text2) };
    source = original;
    const who = label2 || "내 메시지";
    const suffix = label2 ? "에게 답장 중" : "에 답장 중";
    name2.replaceChildren(element("strong", "", who), suffix);
    node.setAttribute("aria-label", who + suffix);
    snippet.title = snippet.textContent = target.excerpt.split("\n", 1)[0];
    jump.setAttribute("aria-label", jump.title + " · " + snippet.title);
    jump.replaceChildren(snippet, glyph("M7 17 17 7M7 7h10v10"));
    node.replaceChildren(glyph(replyIcon), name2, source ? jump : snippet, close);
    node.hidden = false;
    onChange();
  }
  return {
    node,
    set,
    clear,
    value: (text2) => target ? quoteReply(text2, target) : text2,
    active: () => !!target,
    setDisabled(disabled) {
      close.disabled = disabled;
    },
    snapshot: () => target && { author: target.author, text: target.text }
  };
}
var replyCss = `
.reply-strip,.reply-chip{display:flex;min-width:0;align-items:center;gap:6px;margin-bottom:6px;font:12px/16px var(--app-font);color:var(--muted)}
.reply-strip{padding:4px 4px 4px 8px;background:var(--hover);border-radius:8px}
.reply-strip svg{width:14px;height:14px;stroke-width:2}
.reply-strip .reply-name{flex:none;max-width:62%}
.reply-strip strong{font-weight:500;color:var(--fg)}
.reply-strip .reply-cancel{margin-left:auto;width:24px;height:24px;flex:none;padding:0}
.reply-strip .reply-jump{min-width:0;flex:1;gap:4px;padding:0;justify-content:flex-start}
.reply-strip .reply-jump:is(:hover,:focus-visible){background:transparent;text-decoration:underline;color:var(--fg)}
.reply-chip{gap:4px}
.transcript .reply-chip svg,.reply-strip .reply-jump svg{width:12px;height:12px}
.reply-chip span:first-of-type{flex:none;max-width:62%}
`;

// editor/responses.ts
function recentHistoryStart(entries, activeTurn, keepFrom = entries.length) {
  if (entries.length < 32 || keepFrom < 12) return 0;
  const first = /* @__PURE__ */ new Map();
  let limit = Math.min(entries.length - 16, keepFrom);
  for (const [index, entry] of entries.entries()) {
    if (entry.turn && !first.has(entry.turn)) first.set(entry.turn, index);
    if (entry.pending || activeTurn && entry.turn === activeTurn) limit = Math.min(limit, index);
  }
  let prompts = 0;
  for (let i = entries.length - 1; i >= 12; i--) {
    const entry = entries[i];
    if (entry.turn) limit = Math.min(limit, first.get(entry.turn));
    if (entry.kind !== "message" || entry.role !== "user") continue;
    if (++prompts >= 3 && i <= limit && entry.itemId) return i;
  }
  return 0;
}
function responseLayout(entries, state, activeTurn) {
  let prompt = -1, frontier = -1;
  const turns = entries.map((row, index) => {
    if (row.kind === "message" && row.role === "user") frontier = prompt = index;
    const owner = row.turn === void 0 ? prompt : row.turn ?? void 0;
    if (owner !== void 0) frontier = owner;
    return owner;
  });
  const current = activeTurn ?? (state === "working" ? frontier : void 0);
  const holders = /* @__PURE__ */ new Map();
  const eligible = /* @__PURE__ */ new Set();
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i];
    if (row.kind !== "message" || row.role !== "assistant") continue;
    const turn = turns[i];
    if (turn === void 0) {
      if (row.text?.trim()) eligible.add(i);
      continue;
    }
    const old = holders.get(turn);
    if (row.text?.trim() || row.images?.length && (old === void 0 || !entries[old].text?.trim()))
      holders.set(turn, i);
  }
  for (const i of holders.values()) eligible.add(i);
  let latest = -1;
  for (const i of eligible) latest = Math.max(latest, i);
  const controls3 = entries.map((row, i) => {
    if (row.kind === "message" && row.role === "user") return "hover";
    if (!eligible.has(i) || current !== void 0 && turns[i] === current) return "none";
    return i === latest ? "latest" : "hover";
  });
  const folds = /* @__PURE__ */ new Map();
  const keepOpen = /* @__PURE__ */ new Set();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const turn = entry.turn;
    if (!turn || turn === current) continue;
    if (entry.settled) folds.set(turn, /* @__PURE__ */ new Set());
    const fold2 = folds.get(turn);
    if (!fold2) continue;
    if (entry.images?.length || entry.pending) {
      keepOpen.add(turn);
      continue;
    }
    const next = entries[i + 1];
    const beforeWork = entry.role === "assistant" && controls3[i] === "none" && next?.turn === turn && (next.kind === "tool" || next.role === "reasoning");
    if (beforeWork || entry.kind === "tool" || entry.role === "reasoning") fold2.add(i);
  }
  for (const turn of keepOpen) folds.get(turn)?.clear();
  return { turns, controls: controls3, folds };
}
var time = { hour: "numeric", minute: "2-digit" };
var dated = { ...time, month: "short", day: "numeric" };
var clock = new Intl.DateTimeFormat("ko-KR", time);
var date = new Intl.DateTimeFormat("ko-KR", dated);
var year = new Intl.DateTimeFormat("ko-KR", { ...dated, year: "numeric" });
var full = new Intl.DateTimeFormat("ko-KR", { dateStyle: "full", timeStyle: "long" });
function messageTime(at, now) {
  const value = new Date(at);
  if (!Number.isFinite(value.getTime())) return;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const display = value.toDateString() === now.toDateString() ? clock.format(value) : value.toDateString() === yesterday.toDateString() ? "어제 " + clock.format(value) : (value.getFullYear() === now.getFullYear() ? date : year).format(value);
  return { display, full: full.format(value), iso: value.toISOString() };
}

// editor/visual.ts
import {
  buildNativeChatVisualDocument,
  createNativeChatVisualHeightGovernor,
  nativeChatVisualPingMessage,
  nativeChatVisualThemeMessage,
  newNativeChatVisualChannel,
  NATIVE_CHAT_VISUAL_PONG_TIMEOUT_MS,
  NATIVE_CHAT_VISUAL_THEME_TOKENS,
  readNativeChatVisualFrameMessage,
  readNativeChatVisualPong
} from "./native-visual.mjs";
async function readDocument(owner, signal) {
  let html = "";
  let total2 = 0;
  let revision2;
  let isolated = false;
  do {
    const offset = html.length;
    const part = await readWithRetry(async () => {
      signal.throwIfAborted();
      await requestSlot();
      signal.throwIfAborted();
      return orca.plugin.request(
        "grid.visual",
        { ...owner, offset, ...revision2 ? { revision: revision2 } : {} },
        { signal, timeoutMs: 16e3 }
      );
    });
    signal.throwIfAborted();
    if (part.offset !== offset || !Number.isSafeInteger(part.total) || part.isolated !== void 0 && part.isolated !== true || part.total > (part.isolated ? 24 * 1024 * 1024 : 512 * 1024) || typeof part.content !== "string" || !part.content || offset + part.content.length > part.total || !/^[a-f0-9]{32}$/.test(part.revision) || offset > 0 && (part.total !== total2 || part.revision !== revision2 || !!part.isolated !== isolated))
      throw Error("conflict");
    total2 = part.total;
    isolated = part.isolated === true;
    revision2 = part.revision;
    html += part.content;
  } while (html.length < total2);
  return { html, isolated };
}
function theme() {
  const root2 = document.documentElement;
  const style2 = getComputedStyle(root2);
  const colorScheme = root2.classList.contains("dark") || style2.colorScheme === "dark" ? "dark" : "light";
  const tokens3 = {};
  const colors = ["#8ec5ff", "#2b7fff", "#155dfc", "#1447e6", "#193cb8"];
  for (const name2 of NATIVE_CHAT_VISUAL_THEME_TOKENS) {
    const value = style2.getPropertyValue("--orca-" + name2.slice(2)).trim();
    if (value) tokens3[name2] = value;
    else if (name2.startsWith("--chart-")) tokens3[name2] = colors[Number(name2.slice(8)) - 1];
  }
  return { colorScheme, tokens: tokens3 };
}
var localPolicy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'"/>`;
function visualPage({ html, isolated }, channel) {
  const document2 = buildNativeChatVisualDocument({
    html,
    channel,
    theme: theme(),
    allowExternalOrigins: !isolated
  });
  return document2.replace('<base href="about:srcdoc">', localPolicy);
}
function showFrame(host, page, signal, failed) {
  const frame2 = document.createElement("iframe");
  frame2.title = host.getAttribute("aria-label");
  frame2.sandbox.add("allow-scripts");
  frame2.referrerPolicy = "no-referrer";
  if (host.style.height === "auto") host.style.height = "";
  frame2.height = host.style.height.replace("px", "") || "160";
  const channel = newNativeChatVisualChannel();
  const governor = createNativeChatVisualHeightGovernor();
  let deferred;
  let timeout;
  let ping = 0;
  function resize(height) {
    window.clearTimeout(deferred);
    const change = governor.decide(height, performance.now());
    if (change.kind === "defer")
      deferred = window.setTimeout(() => resize(height), change.retryInMs);
    if (change.kind !== "apply") return;
    host.style.height = change.height + "px";
    frame2.height = String(change.height);
    host.dispatchEvent(new Event("grid-image-size", { bubbles: true }));
  }
  window.addEventListener(
    "message",
    (event) => {
      if (event.source !== frame2.contentWindow || event.origin !== "null" || !host.isConnected)
        return;
      if (readNativeChatVisualPong(event.data, channel) === ping && ping > 0) {
        window.clearTimeout(timeout);
        host.removeAttribute("aria-busy");
        return;
      }
      const message = readNativeChatVisualFrameMessage(event.data, channel);
      if (message?.kind === "size") resize(message.height);
    },
    { signal }
  );
  const update = () => frame2.contentWindow?.postMessage(nativeChatVisualThemeMessage(theme(), channel), "*");
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "class"]
  });
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      window.clearTimeout(deferred);
      window.clearTimeout(timeout);
      frame2.remove();
    },
    { once: true }
  );
  frame2.addEventListener(
    "load",
    () => {
      window.clearTimeout(timeout);
      frame2.contentWindow?.postMessage(nativeChatVisualPingMessage(++ping, channel), "*");
      timeout = window.setTimeout(failed, NATIVE_CHAT_VISUAL_PONG_TIMEOUT_MS);
      update();
    },
    { signal }
  );
  frame2.srcdoc = visualPage(page, channel);
  host.replaceChildren(frame2);
}
var tag2 = "workspace-grid-visual";
var owners2 = /* @__PURE__ */ new WeakMap();
var offscreen = /* @__PURE__ */ new Set();
function connect(host) {
  let pending;
  const owner = owners2.get(host);
  function release2() {
    offscreen.delete(release2);
    pending?.abort();
    pending = void 0;
  }
  function start2() {
    if (pending || !host.isConnected || document.hidden) return;
    const request2 = new AbortController();
    pending = request2;
    host.setAttribute("aria-busy", "true");
    host.replaceChildren();
    function failed() {
      if (request2.signal.aborted || !host.isConnected) return;
      request2.abort();
      host.removeAttribute("aria-busy");
      host.style.height = "auto";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "시각 자료를 불러오지 못했어요. 다시 시도";
      retry.onclick = () => {
        pending = void 0;
        start2();
      };
      host.replaceChildren(retry);
      host.dispatchEvent(new Event("grid-image-size", { bubbles: true }));
    }
    void readDocument(owner, request2.signal).then((page) => {
      if (!request2.signal.aborted && host.isConnected)
        showFrame(host, page, request2.signal, failed);
    }).catch(failed);
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!host.isConnected) return;
      if (entries.at(-1)?.isIntersecting) {
        offscreen.delete(release2);
        start2();
      } else if (pending && !pending.signal.aborted) {
        offscreen.add(release2);
        if (offscreen.size > 8) offscreen.values().next().value?.();
      }
    },
    { rootMargin: "420px 0px" }
  );
  observer.observe(host);
  const onVisibility = () => {
    if (!document.hidden && !pending) {
      observer.unobserve(host);
      observer.observe(host);
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    release2();
    observer.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
function visualBlocks(context, itemId, visuals) {
  if (!customElements.get(tag2))
    customElements.define(
      tag2,
      class extends HTMLElement {
        release;
        connectedCallback() {
          this.release = connect(this);
        }
        disconnectedCallback() {
          this.release?.();
          this.release = void 0;
        }
      }
    );
  const nodes = /* @__PURE__ */ new Map();
  for (const { line: line2, file, title: title2 } of visuals.slice(0, 8)) {
    const node = document.createElement(tag2);
    owners2.set(node, { ...context, itemId, file });
    node.setAttribute("aria-label", title2 || file);
    node.setAttribute("role", "group");
    nodes.set(line2, node);
  }
  return nodes;
}
var visualCss = `
.prose workspace-grid-visual{display:block;min-width:0;width:100%;margin:12px 0;height:160px}
.prose workspace-grid-visual[aria-busy=true]{border-radius:var(--orca-radius,8px);background:color-mix(in srgb,var(--orca-muted,var(--hover)) 30%,transparent)}
.prose workspace-grid-visual iframe{display:block;width:100%;border:0}
.prose workspace-grid-visual button{color:var(--muted);cursor:pointer;font-size:12px}
.prose workspace-grid-visual button:hover{color:var(--fg)}
`;

// editor/visible-workspaces.ts
var RETRY_MS = [2e3, 5e3, 15e3, 3e4];
function pageHidden() {
  return document.hidden || document.webkitVisibilityState === "hidden";
}
function visibleInStage(element2, stage3) {
  if (!element2.isConnected || !element2.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const box = element2.getBoundingClientRect();
  const left = Math.max(0, stage3.left, box.left), right = Math.min(innerWidth, stage3.right, box.right);
  const top = Math.max(0, stage3.top, box.top), bottom = Math.min(innerHeight, stage3.bottom, box.bottom);
  if (right - left < 1 || bottom - top < 1) return false;
  const exposed = (x, y) => element2.contains(document.elementFromPoint(x, y));
  return exposed((left + right) / 2, (top + bottom) / 2) || exposed(left + 1, top + 1) || exposed(right - 1, top + 1) || exposed(left + 1, bottom - 1) || exposed(right - 1, bottom - 1);
}
function visibleWorkspaces(stage3, panes) {
  const frame2 = newId();
  const life = new AbortController();
  const { signal } = life;
  let status2;
  let listener;
  let saving2 = false;
  let resync = false;
  let revision2 = 0;
  let seq = 0;
  let last = "";
  let scheduled = 0;
  let renewing = false;
  let heartbeat;
  let retry;
  let attempt = 0;
  const latest = createLatest();
  const observed = /* @__PURE__ */ new Map();
  const intersections = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const stream = entry.target;
      if (observed.has(stream)) observed.set(stream, entry.isIntersecting);
    }
    update();
  });
  const sizes = new ResizeObserver(update);
  const overlays = new MutationObserver(update);
  function active3() {
    return !signal.aborted && !!status2?.enabled && !pageHidden();
  }
  function update() {
    if (active3() && !scheduled) scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      const renew = renewing;
      renewing = false;
      sample(renew);
    });
  }
  function sample(renew = false) {
    if (!active3()) return;
    const current = panes();
    for (const stream of observed.keys()) {
      if (current.some((pane) => pane.stream === stream)) continue;
      observed.delete(stream);
      intersections.unobserve(stream);
      sizes.unobserve(stream);
    }
    const bounds = stage3.getBoundingClientRect();
    const chats = [];
    for (const { id, scope, stream } of current) {
      if (!observed.has(stream)) {
        observed.set(stream, false);
        intersections.observe(stream);
        sizes.observe(stream);
      }
      if (observed.get(stream) && visibleInStage(stream, bounds)) chats.push({ id, scope });
    }
    report(chats, renew);
  }
  function report(chats, renew = false) {
    const focused = document.hasFocus();
    const key2 = chats.length ? JSON.stringify({ focused, chats }) : "";
    if (key2 === last && (!renew || !key2)) return;
    last = key2;
    const turn = ++seq, generation = revision2;
    const current = () => !signal.aborted && turn === seq && generation === revision2 && !saving2 && status2?.enabled;
    const send = async () => {
      try {
        const value = await orca.plugin.request("grid.quiet", { action: "report", frame: frame2, seq: turn, focused, chats });
        if (current()) accept(value);
      } catch (error) {
        if (retryAfter(error) !== void 0) throw error;
        if (current()) accept({ enabled: true, issue: key2 ? "unavailable" : "restore" });
      }
    };
    if (active3()) latest.send(send);
    else latest.now(send);
  }
  function reconcile3() {
    if (active3()) {
      if (heartbeat === void 0) {
        sizes.observe(stage3);
        overlays.observe(document.body, { childList: true });
        heartbeat = window.setInterval(() => {
          if (pageHidden()) return reconcile3();
          renewing = true;
          update();
        }, 3e3);
      }
      update();
      return;
    }
    cancelAnimationFrame(scheduled);
    scheduled = 0;
    renewing = false;
    clearInterval(heartbeat);
    heartbeat = void 0;
    intersections.disconnect();
    sizes.disconnect();
    overlays.disconnect();
    observed.clear();
    report([]);
  }
  function accept(next) {
    if (typeof next?.enabled !== "boolean") return;
    const changed = status2?.enabled !== next.enabled;
    if (!changed && status2?.issue === next.issue) return;
    status2 = next;
    listener?.(status2, saving2);
    if (changed) reconcile3();
    plan();
  }
  function plan() {
    clearTimeout(retry);
    retry = void 0;
    if (signal.aborted || saving2) return;
    if (status2 && (!status2.issue || active3() && last)) {
      attempt = 0;
      return;
    }
    retry = window.setTimeout(() => {
      attempt++;
      void refresh();
    }, RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]);
  }
  async function refresh(menu) {
    if (saving2) {
      resync = true;
      return;
    }
    const generation = ++revision2;
    try {
      const read2 = () => orca.plugin.request("grid.quiet", { action: "status" });
      const next = menu ? await readMenuSetting(menu, read2) : await read2();
      if (!signal.aborted && generation === revision2) accept(next);
    } catch {
      if (!signal.aborted && !menu?.aborted && generation === revision2 && status2)
        accept({ ...status2, issue: "unavailable" });
    }
    if (generation === revision2) plan();
  }
  async function toggle(event) {
    if (!event.isTrusted || signal.aborted || !status2 || saving2) return;
    saving2 = true;
    revision2++;
    listener?.(status2, true);
    try {
      const next = await orca.plugin.request("grid.quiet", { action: "set", enabled: !status2.enabled });
      if (!signal.aborted) accept(next);
    } catch {
      if (!signal.aborted) accept({ ...status2, issue: status2.enabled ? "restore" : "unavailable" });
    } finally {
      saving2 = false;
      if (!signal.aborted) {
        listener?.(status2, false);
        if (resync) {
          resync = false;
          void refresh();
        } else plan();
      }
    }
  }
  function listen(menu, draw2) {
    listener = draw2;
    menu.addEventListener("abort", () => {
      if (listener === draw2) listener = void 0;
    }, { once: true });
    draw2(status2, saving2);
    if (!saving2) void refresh(menu);
  }
  function input() {
    if (heartbeat === void 0 && active3()) reconcile3();
  }
  const subscription = orca.storage.onDidChange(({ key: key2 }) => {
    if (key2 === "grid.quiet.enabled.v1") void refresh();
  });
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, input, { signal, capture: true, passive: true });
  window.addEventListener("focus", reconcile3, { signal });
  window.addEventListener("blur", () => setTimeout(update), { signal });
  document.addEventListener("visibilitychange", reconcile3, { signal });
  stage3.addEventListener("scroll", update, { signal, passive: true });
  window.addEventListener("resize", update, { signal });
  window.addEventListener("pagehide", () => {
    life.abort();
    clearTimeout(retry);
    listener = void 0;
    subscription.dispose();
    reconcile3();
  }, { once: true });
  void refresh();
  return { update, listen, toggle };
}

// editor/agent-feed.ts
function available(box) {
  return box.isConnected && !box.closest(".pane[hidden]") && !document.hidden && (!pageHidden() || document.hasFocus());
}
function reconcile2(parent2, nodes) {
  const keep = new Set(nodes);
  for (const child of Array.from(parent2.children))
    if (!keep.has(child)) child.remove();
  nodes.forEach((node, i) => {
    if (node !== parent2.children[i]) parent2.insertBefore(node, parent2.children[i] ?? null);
  });
}
var version = 0;
var feeds = /* @__PURE__ */ new WeakMap();
var AgentFeed = class {
  constructor(box, group2, context, draw2) {
    this.box = box;
    this.group = group2;
    this.context = context;
    this.draw = draw2;
    box.ontoggle = () => this.toggle();
  }
  box;
  group;
  context;
  draw;
  signature;
  steps = /* @__PURE__ */ new Map();
  pages = /* @__PURE__ */ new Map();
  reading;
  search;
  label = "";
  body;
  notice;
  update(group2, label2) {
    if (this.label !== label2) {
      this.label = label2;
      const status2 = this.body?.querySelector(".agent-status");
      if (status2) status2.textContent = label2;
    }
    const signature = JSON.stringify([group2.rows.map((row) => row.agentFeed ?? row), group2.info?.result]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.group = group2;
    this.cancel();
    this.box.dataset.agentPending = String(++version);
    if (!this.open()) {
      this.clearBody();
    } else {
      if (this.body?.firstChild) this.box.dataset.agentStale = "";
      const tokens3 = new Set(group2.rows.map((row) => row.agentFeed));
      for (const token of this.pages.keys()) if (!tokens3.has(token)) this.pages.delete(token);
      void this.load().catch(() => {
      });
    }
  }
  open() {
    return this.box.open && !this.box.parentElement?.closest(".agent-cluster:not([open])");
  }
  cancel() {
    this.reading?.controller.abort();
    this.reading = void 0;
    this.body?.removeAttribute("aria-busy");
    this.notice?.remove();
  }
  toggle() {
    if (this.open()) {
      delete this.box.dataset.agentSearch;
      void this.load().catch(() => {
      });
    } else if (!this.search || this.search.aborted) this.cancel();
  }
  async find(signal) {
    signal.throwIfAborted();
    if (!this.body && !this.box.open) this.box.dataset.agentSearch = "";
    this.search = signal;
    const stop = () => {
      if (this.search === signal && !this.open()) this.cancel();
    };
    signal.addEventListener("abort", stop, { once: true });
    try {
      await this.load();
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", stop);
      if (this.search === signal) this.search = void 0;
    }
  }
  clearBody() {
    this.body?.remove();
    this.body = this.notice = void 0;
    this.steps.clear();
    this.pages.clear();
    delete this.box.dataset.agentSearch;
    delete this.box.dataset.agentStale;
  }
  releaseSearch() {
    this.cancel();
    this.clearBody();
    this.box.dataset.agentPending = String(++version);
  }
  async page(token, offset, signal) {
    if (!this.context?.id || !this.context.scope) throw Error("conflict");
    const current = () => !signal.aborted && available(this.box);
    await requestSlot(current);
    if (!current()) throw Error("cancelled");
    const page = await orca.plugin.request(
      "grid.agentRows",
      { ...this.context, token, offset },
      { signal }
    );
    if (!current()) throw Error("cancelled");
    if (!page.entries.length || page.entries.some(
      (row) => row.kind !== "subagent" || row.agentKey !== this.group.key || !row.itemId || row.agentFeed
    ) || page.next !== void 0 && (!Number.isSafeInteger(page.next) || page.next <= offset)) throw Error("conflict");
    return page;
  }
  async rows(signal, body, notice2) {
    const byId = /* @__PURE__ */ new Map();
    let failed = false;
    function merge2(entry) {
      const id = entry.itemId ?? byId.size;
      const prior = byId.get(id);
      if (!prior || (entry.revision ?? 0) >= (prior.revision ?? 0)) byId.set(id, entry);
    }
    for (const row of this.group.rows) {
      const token = row.agentFeed;
      if (!token) {
        merge2(row);
        continue;
      }
      let page = this.pages.get(token);
      if (!page) {
        page = { entries: [], next: 0 };
        this.pages.set(token, page);
      }
      page.entries.forEach(merge2);
      while (page.next !== void 0) {
        let part;
        try {
          part = await this.page(token, page.next, signal);
        } catch (error) {
          if (signal.aborted || !available(this.box)) throw error;
          failed = true;
          break;
        }
        signal.throwIfAborted();
        page.entries.push(...part.entries);
        page.next = part.next;
        part.entries.forEach(merge2);
        if (page.next !== void 0 && this.open() && byId.size >= this.steps.size)
          this.show(body, byId, notice2);
      }
    }
    return { rows: byId, failed };
  }
  show(body, rows, notice2) {
    const steps = /* @__PURE__ */ new Map();
    const nodes = [];
    const ordered = [...rows];
    if (this.pages.size > 1) ordered.sort(([, a], [, b]) => (a.sequence ?? 0) - (b.sequence ?? 0));
    for (const [id, row] of ordered) {
      const old = this.steps.get(id);
      const node = old && (old.row === row || JSON.stringify(old.row) === JSON.stringify(row)) ? old.node : this.draw(row, this.context);
      const step = { row, node };
      steps.set(id, step);
      nodes.push(step.node);
    }
    this.steps = steps;
    const result = this.group.info?.result;
    if (!notice2 && result && ![...rows.values()].some((row) => row.text === result)) {
      const summary2 = element("div", "agent-step prose");
      markdown(summary2, result);
      nodes.push(summary2);
    }
    nodes.push(notice2 ?? element("span", "agent-status agent-verb", this.label));
    const detail = {};
    if (this.open())
      this.box.dispatchEvent(new CustomEvent("grid-agent-layout", { bubbles: true, detail }));
    reconcile2(body, nodes);
    delete this.box.dataset.agentStale;
    detail.restore?.();
  }
  async load() {
    if (!this.box.hasAttribute("data-agent-pending")) return;
    if (this.reading) return this.reading.done;
    if (!available(this.box)) throw Error("cancelled");
    const controller = new AbortController();
    const { signal } = controller;
    const body = this.body ??= element("div", "agent-feed");
    const notice2 = this.notice ??= element("div", "agent-verb");
    const retry = !!notice2.querySelector("button");
    if (!body.parentElement) this.box.append(body);
    body.setAttribute("aria-busy", "true");
    notice2.setAttribute("role", "status");
    notice2.textContent = "활동을 불러오는 중…";
    body.append(notice2);
    const done = this.rows(signal, body, notice2).then(({ rows, failed }) => {
      signal.throwIfAborted();
      if (!available(this.box)) throw Error("cancelled");
      if (failed) {
        const button2 = element("button", "read-entire", "다시 불러오기");
        button2.type = "button";
        button2.onclick = () => {
          this.box.querySelector("summary")?.focus({ preventScroll: true });
          this.toggle();
        };
        notice2.replaceChildren("활동을 불러오지 못했어요. ", button2);
        this.show(body, rows, notice2);
        throw Error("unavailable");
      }
      this.show(body, rows);
      delete this.box.dataset.agentPending;
      if (retry) this.box.dispatchEvent(new Event("agentloaded", { bubbles: true }));
    }).finally(() => {
      if (signal.aborted) return;
      this.reading = void 0;
      body.removeAttribute("aria-busy");
    });
    this.reading = { controller, done };
    return done;
  }
};
function bindAgentFeed(panel, group2, context, label2, draw2) {
  const feed = feeds.get(panel) ?? new AgentFeed(panel, group2, context, draw2);
  feeds.set(panel, feed);
  feed.update(group2, label2);
}
function toggleAgentMembers(cluster) {
  for (const panel of cluster.querySelectorAll(".agent-log[open]"))
    feeds.get(panel)?.toggle();
}
function clearAgentLoads(stream) {
  feeds.get(stream)?.cancel();
  for (const panel of stream.querySelectorAll("[data-agent-pending]"))
    feeds.get(panel)?.cancel();
}
function resumeAgentLoads(stream) {
  for (const panel of stream.querySelectorAll(".agent-log[open][data-agent-pending]"))
    feeds.get(panel)?.toggle();
}
async function loadAgentSearch(panel, signal) {
  await feeds.get(panel)?.find(signal);
}
function releaseAgentSearch(stream) {
  for (const panel of stream.querySelectorAll("[data-agent-search]:not([open])"))
    feeds.get(panel)?.releaseSearch();
}

// editor/transcript-patch.ts
var maxChars = 96e3;
var maxLines = 2e3;
function lines2(text2) {
  if (!text2) return [];
  const rows = text2.split(/\r?\n/);
  if (rows.at(-1) === "") rows.pop();
  return rows;
}
function summary(rows, partial2) {
  const shown = rows.slice(0, maxLines);
  return {
    text: shown.join("\n"),
    added: shown.filter((row) => row.startsWith("+")).length,
    removed: shown.filter((row) => row.startsWith("-")).length,
    partial: partial2 || rows.length > shown.length
  };
}
function header(line2, prefix2) {
  const name2 = line2.slice(4).split("	", 1)[0];
  if (name2 === "/dev/null") return "";
  return name2.startsWith(prefix2) ? name2.slice(2) : name2;
}
function unified(entry, path) {
  const text2 = entry.output;
  if (!text2) return;
  const source = lines2(text2.slice(0, maxChars));
  const single = entry.changed?.length === 1 || !entry.changed && entry.detail === path;
  let match = single, hunk = false;
  const rows = [];
  for (let i = 0; i < source.length; i++) {
    const line2 = source[i];
    if (line2.startsWith("diff --git ")) {
      const split = line2.lastIndexOf(" b/");
      match = split >= 0 && (line2.slice(11, split).replace(/^a\//, "") === path || line2.slice(split + 3) === path);
      hunk = false;
    } else if (line2.startsWith("--- ") && source[i + 1]?.startsWith("+++ ") && (!hunk || source[i + 2]?.startsWith("@@"))) {
      const old = header(line2, "a/"), next = header(source[++i], "b/");
      match = old === path || next === path;
      hunk = false;
    } else if (line2.startsWith("@@")) {
      hunk = true;
      if (match) rows.push(line2);
    } else if (hunk && match && /^[+\- \\]/.test(line2)) {
      rows.push(line2);
    }
  }
  if (!rows.some((row) => row.startsWith("+") || row.startsWith("-"))) return;
  return summary(rows, !!(entry.shortened || entry.hostTruncated) || text2.length > maxChars);
}
function compare(before, after) {
  const a = lines2(before), b = lines2(after);
  let start2 = 0, endA = a.length, endB = b.length;
  while (start2 < endA && start2 < endB && a[start2] === b[start2]) start2++;
  while (start2 < endA && start2 < endB && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const width = endB - start2 + 1;
  const cells3 = (endA - start2 + 1) * width;
  if (cells3 > 2e5) return;
  const table2 = new Uint32Array(cells3);
  const index = (i2, j2) => (i2 - start2) * width + j2 - start2;
  for (let i2 = endA - 1; i2 >= start2; i2--)
    for (let j2 = endB - 1; j2 >= start2; j2--) {
      const k = index(i2, j2);
      table2[k] = a[i2] === b[j2] ? table2[k + width + 1] + 1 : Math.max(table2[k + width], table2[k + 1]);
    }
  const rows = a.slice(Math.max(0, start2 - 3), start2).map((row) => " " + row);
  let i = start2, j = start2;
  while (i < endA || j < endB) {
    const k = index(i, j);
    if (i < endA && j < endB && a[i] === b[j]) {
      rows.push(" " + a[i++]);
      j++;
    } else if (j === endB || i < endA && table2[k + width] >= table2[k + 1])
      rows.push("-" + a[i++]);
    else rows.push("+" + b[j++]);
  }
  return rows.concat(a.slice(endA, endA + 3).map((row) => " " + row));
}
function snippets(entry, path) {
  if (!entry.detail || entry.detail.length > maxChars || !/^(?:edit|multiedit|str_replace|write_to_file|write_file|edit_file|replace_file_content|write)$/i.test(
    entry.name ?? ""
  ))
    return;
  let input;
  try {
    input = JSON.parse(entry.detail);
  } catch {
    return;
  }
  if ((input?.file_path ?? input?.filePath ?? input?.path ?? input?.absolute_path) !== path) return;
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  const rows = [];
  for (const edit of edits) {
    const before = edit?.old_string ?? edit?.oldString;
    const after = edit?.new_string ?? edit?.newString ?? edit?.content ?? edit?.file_text;
    if (typeof after !== "string" || before === void 0 && !/^(write|write_file|write_to_file)$/i.test(entry.name ?? ""))
      return;
    if (before !== void 0 && typeof before !== "string") return;
    const changes2 = compare(before ?? "", after);
    if (!changes2) return;
    if (rows.length) rows.push("@@");
    rows.push(...changes2.slice(0, maxLines + 1));
    if (rows.length > maxLines) break;
  }
  if (rows.length) return summary(rows, !!(entry.shortened || entry.hostTruncated));
}
function patchFor(entry, path) {
  if (!path || entry.changed && !entry.changed.some((file) => file.path === path)) return;
  return entry.name?.toLowerCase() === "diff" ? unified(entry, path) : snippets(entry, path);
}

// editor/transcript-details.ts
async function load2(context, itemId, revision2, button2) {
  let data = "", digest2, total2;
  do {
    const reply = await orca.plugin.request("grid.historyDetail", {
      ...context,
      itemId,
      revision: revision2,
      offset: data.length,
      ...digest2 ? { digest: digest2 } : {}
    });
    if (!button2.isConnected || !reply.content || reply.offset !== data.length || !Number.isSafeInteger(reply.total) || reply.total < 1 || reply.total > 4 * 1024 * 1024 || data.length + reply.content.length > reply.total || total2 !== void 0 && reply.total !== total2 || digest2 !== void 0 && reply.digest !== digest2)
      throw Error("conflict");
    total2 = reply.total;
    digest2 = reply.digest;
    data += reply.content;
  } while (data.length < total2);
  return JSON.parse(data);
}
function revealDetail(context, entry, label2, present) {
  const { itemId, revision: revision2 } = entry;
  if (!context || !itemId || !revision2) return element("small", "", "일부 내용 생략됨");
  const button2 = element("button", "read-entire", label2);
  button2.type = "button";
  button2.onclick = async (e) => {
    if (!e.isTrusted || button2.disabled || !button2.isConnected) return;
    button2.disabled = true;
    button2.textContent = "불러오는 중…";
    try {
      const full2 = await load2(context, itemId, revision2, button2);
      if (!button2.isConnected) return;
      present(full2);
      if (full2.partial)
        button2.replaceWith(element("small", "", "Orca에 저장된 부분까지만 표시됩니다."));
      else button2.remove();
    } catch {
      button2.textContent = "다시 불러오기";
      button2.disabled = false;
    }
  };
  return button2;
}
function toolDetail(entry, context) {
  const body = element("div", "tool-detail-body");
  function draw2(data) {
    body.replaceChildren();
    if (data.detail) body.append(element("pre", "tool-detail", data.detail));
    if (data.output) body.append(element("pre", "tool-detail", data.output));
  }
  draw2({ ...entry, partial: !!entry.shortened });
  if (!entry.shortened) return [body];
  return [body, revealDetail(context, entry, "전체 출력 표시", draw2)];
}
function collectAgents(entries) {
  const groups = /* @__PURE__ */ new Map();
  function get(key2, i, label2) {
    let group2 = groups.get(key2);
    if (!group2) {
      group2 = { key: key2, label: label2 || "하위 에이전트 " + key2.slice(0, 5), rows: [], first: i };
      groups.set(key2, group2);
    }
    return group2;
  }
  entries.forEach((entry, i) => {
    for (const info of entry.roster ?? []) {
      const group2 = get(info.key, i, info.label);
      group2.announced ??= i;
      group2.info = { ...group2.info, ...info };
      if (info.label) group2.label = info.label;
    }
    if (entry.agentKey) {
      const group2 = get(entry.agentKey, i, entry.agentLabel);
      group2.rows.push(entry);
      if (entry.agentGroupKey && !group2.info?.groupKey) {
        group2.info ??= { key: group2.key, label: group2.label };
        group2.info.groupKey = entry.agentGroupKey;
      }
      if (entry.agentLabel && !group2.info?.label) group2.label = entry.agentLabel;
      if (entry.agentState && group2.info) group2.info.state = entry.agentState;
    }
  });
  return groups;
}
function agentClusters(entries) {
  const clusters = /* @__PURE__ */ new Map();
  for (const group2 of collectAgents(entries).values()) {
    const key2 = group2.info?.groupKey ? "group:" + group2.info.groupKey : group2.key;
    const members = clusters.get(key2) ?? [];
    members.push(group2);
    clusters.set(key2, members);
  }
  const byIndex = /* @__PURE__ */ new Map();
  for (const members of clusters.values()) {
    members.sort(
      (a, b) => (a.announced ?? Infinity) - (b.announced ?? Infinity) || (a.announced === void 0 ? a.key.localeCompare(b.key) : 0)
    );
    const at = members[0].announced ?? Math.min(...members.map(
      (group2) => group2.rows.some((row) => row.agentFeed) ? -1 : group2.first
    ));
    const list = byIndex.get(at) ?? [];
    list.push(members);
    byIndex.set(at, list);
  }
  const identity = ([first]) => first.info?.groupKey ?? first.key;
  byIndex.get(-1)?.sort((a, b) => identity(a).localeCompare(identity(b)));
  return byIndex;
}
function agentState({ info, rows }) {
  return knownState(info?.state ?? rows.at(-1)?.agentState);
}
function agentIcon(state) {
  const icon2 = element("span", "agent-icon");
  icon2.setAttribute("aria-hidden", "true");
  icon2.append(
    glyph(
      "M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM8 4h4v4M9 13v2m6-2v2M2 14h2m16 0h2"
    )
  );
  if (state === "working" || state === "failed") {
    const badge = element("span", "agent-badge");
    badge.dataset.eventBadge = state === "working" ? "running" : "failed";
    icon2.append(badge);
  }
  return icon2;
}
function tokens2(count) {
  return count.toLocaleString("ko-KR") + " 토큰";
}
var headers = /* @__PURE__ */ new WeakMap();
function sameHeader(box, fields2) {
  const signature = JSON.stringify(fields2);
  if (headers.get(box) === signature) return true;
  headers.set(box, signature);
  return false;
}
function agentPanel(group2, previous, context) {
  const { key: key2, label: label2, info } = group2;
  const box = previous.get(key2) ?? element("details", "agent-log");
  const state = agentState(group2);
  const facts = [
    info?.type,
    info?.model,
    info?.effort,
    info?.tokens !== void 0 ? tokens2(info.tokens) : ""
  ].filter(Boolean).join(" · ");
  const description = [agentStates[state], facts].filter(Boolean).join(" · ");
  bindAgentFeed(box, group2, context, description, agentStep);
  if (sameHeader(box, [label2, state, info?.startedAt])) return box;
  box.dataset.agent = key2;
  const header2 = box.querySelector("summary") ?? element("summary");
  header2.replaceChildren(agentIcon(state), element("span", "agent-name clip", label2));
  const actions2 = element("span", "agent-actions");
  actions2.append(glyph("m9 6 6 6-6 6", "agent-chevron"));
  if (info?.startedAt) {
    const time2 = new Date(info.startedAt);
    if (Number.isFinite(time2.getTime())) {
      const display = time2.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
      actions2.append(element("time", "", display));
    }
  }
  header2.append(actions2);
  if (!header2.parentElement) box.append(header2);
  header2.title = label2;
  header2.setAttribute(
    "aria-label",
    [label2, agentStates[state], actions2.querySelector("time")?.textContent].filter(Boolean).join(", ")
  );
  return box;
}
function agentStep(row, context) {
  const section = element("div", "agent-step");
  if (row.itemId) section.dataset.itemId = section.dataset.messageId = row.itemId;
  if (row.name) {
    const title2 = element("span", "agent-verb", row.name);
    section.append(title2, ...toolDetail(row, context));
  } else {
    const role = row.role === "user" ? "요청" : row.role === "reasoning" ? "추론" : row.role === "assistant" ? "응답" : "상태";
    const text2 = element("div", "prose");
    markdown(text2, row.text ?? "");
    section.append(element("span", "agent-verb", role), text2);
    if (row.shortened)
      section.append(
        revealDetail(context, row, "전체 메시지 표시", (full2) => {
          text2.replaceChildren();
          markdown(text2, full2.text ?? "");
        })
      );
  }
  return section;
}
function agentClock(groups) {
  const intervals = [];
  for (const group2 of groups) {
    const start2 = group2.info?.startedAt;
    const end = agentState(group2) === "working" ? Infinity : group2.info?.settledAt;
    if (start2 === void 0 || end === void 0) return;
    intervals.push([start2, end]);
  }
  let elapsed = groups.reduce((sum, g) => sum + (g.info?.earlierRunsMs ?? 0), 0);
  let through = 0;
  const clock2 = element("span", "agent-clock");
  for (const [start2, end] of intervals.sort((a, b) => a[0] - b[0])) {
    const from = Math.max(start2, through);
    if (end === Infinity) {
      clock2.dataset.start = String(from - elapsed);
      elapsed += Date.now() - from;
      break;
    }
    elapsed += Math.max(0, end - from);
    through = Math.max(through, end);
  }
  clock2.textContent = " · " + agentDuration(elapsed);
  return clock2;
}
function refreshAgentClocks(container) {
  for (const time2 of container.querySelectorAll(".agent-clock[data-start]")) {
    const value = " · " + agentDuration(Date.now() - Number(time2.dataset.start));
    if (time2.textContent !== value) time2.textContent = value;
  }
}
function agentCluster(groups, previous, context) {
  const first = groups[0];
  if (groups.length === 1) return agentPanel(first, previous, context);
  const key2 = "group:" + (first.info?.groupKey ?? first.key);
  const box = previous.get(key2) ?? element("details", "agent-log agent-cluster");
  const panels = [];
  const labels2 = /* @__PURE__ */ new Set();
  for (const group2 of groups) {
    let label2 = group2.label;
    for (let i = 2; labels2.has(label2); i++) label2 = group2.label + " " + i;
    labels2.add(label2);
    panels.push(agentPanel({ ...group2, label: label2 }, previous, context));
  }
  if (sameHeader(box, groups.map((group2) => [
    group2.key,
    agentState(group2),
    group2.info?.tokens,
    group2.info?.startedAt,
    group2.info?.settledAt,
    group2.info?.earlierRunsMs
  ]))) return box;
  box.dataset.agent = key2;
  const { headline, status: status2, verdict, breakdown, parts } = agentSummary(groups.map(agentState));
  const header2 = box.querySelector("summary") ?? element("summary");
  const title2 = element("span", "agent-cluster-title");
  title2.append(
    element("span", "agent-name", headline),
    " ",
    element("span", "agent-state", "· " + status2)
  );
  const clock2 = agentClock(groups);
  if (clock2) title2.append(clock2);
  const used = groups.flatMap(({ info }) => info?.tokens !== void 0 ? [info.tokens] : []);
  const tokenCount = used.length ? tokens2(used.reduce((a, b) => a + b)) : "";
  if (tokenCount) title2.append(element("span", "agent-tokens", " · " + tokenCount));
  header2.replaceChildren(agentIcon(verdict), title2, glyph("m9 6 6 6-6 6", "agent-chevron"));
  header2.title = [headline, status2, tokenCount].filter(Boolean).join(", ");
  header2.setAttribute(
    "aria-label",
    [headline, breakdown, verdict === "working" && "실행 중"].filter(Boolean).join(", ")
  );
  const members = box.querySelector(".agent-members") ?? element("div", "agent-members");
  if (parts.length > 1 || verdict === "completed") {
    const totals = element("div", "agent-totals", breakdown);
    totals.setAttribute("role", "status");
    panels.push(totals);
  }
  reconcile2(members, panels);
  if (!box.firstChild) {
    box.append(header2, members);
    box.ontoggle = () => toggleAgentMembers(box);
    if (panels.some((panel) => panel.matches("[open]"))) box.open = true;
  }
  return box;
}
function changeSignature(files) {
  const edits = /* @__PURE__ */ new Set();
  for (const row of files.values()) for (const entry of row.edits) edits.add(entry);
  return JSON.stringify([...edits]);
}
function changedFile(path, entries, row, context, expanded) {
  const edits = entries.map((entry) => ({ entry, patch: patchFor(entry, path) })).filter((x) => x.patch || x.entry.shortened);
  if (!edits.length) return row;
  const container = element("div", "file-patch");
  container.dataset.path = path;
  const bar = element("div", "patch-title");
  const counts = element("span", "file-counts");
  const type = row.querySelector(".file-type");
  row.insertBefore(counts, type);
  const toggle = element("button", "patch-toggle");
  toggle.type = "button";
  toggle.setAttribute("aria-label", "변경 내용 보기 · " + path);
  toggle.append(glyph("m9 6 6 6-6 6"));
  const panel = element("div", "patch-body");
  const summary2 = () => {
    const added = edits.reduce((n, { patch }) => n + (patch?.added ?? 0), 0);
    const removed = edits.reduce((n, { patch }) => n + (patch?.removed ?? 0), 0);
    const partial2 = edits.some(({ patch }) => !patch || patch.partial);
    counts.replaceChildren();
    if (added || removed)
      counts.append(
        element("span", "patch-added", "+" + added),
        element("span", "patch-removed", "−" + removed)
      );
    if (partial2) counts.append(element("span", "patch-partial", "일부"));
  };
  function paint(area, patch) {
    area.replaceChildren();
    if (!patch) {
      area.append(element("small", "", "이 기록에 표시할 패치가 없습니다."));
      return;
    }
    const pre = element("pre", "patch-code");
    for (const line2 of patch.text.split("\n")) {
      const css = line2.startsWith("+") ? "patch-added" : line2.startsWith("-") ? "patch-removed" : line2.startsWith("@@") ? "patch-hunk" : "";
      pre.append(element("span", css, line2 + "\n"));
    }
    area.append(pre);
    if (patch.partial) area.append(element("small", "", "변경 내용 일부만 표시됩니다."));
  }
  function setOpen(show) {
    toggle.setAttribute("aria-expanded", String(show));
    panel.hidden = !show;
    if (!show || panel.childElementCount) return;
    for (const edit of edits) {
      const area = element("div");
      paint(area, edit.patch);
      panel.append(area);
      if (edit.entry.shortened)
        panel.append(
          revealDetail(context, edit.entry, "전체 출력 표시", (full2) => {
            edit.patch = patchFor(
              { ...edit.entry, ...full2, shortened: full2.partial, hostTruncated: full2.partial },
              path
            );
            paint(area, edit.patch);
            if (!edit.patch)
              area.append(element("pre", "tool-detail", full2.output || full2.detail || ""));
            summary2();
          })
        );
    }
  }
  toggle.onclick = () => setOpen(!!panel.hidden);
  setOpen(expanded);
  summary2();
  bar.append(row, toggle);
  container.append(bar, panel);
  return container;
}
var transcriptDetailCss = `
.transcript .read-entire{display:flex;padding:3px 6px;font-size:var(--secondary-size);color:var(--quiet);margin:var(--step) 0}
.transcript .steer-note{color:var(--quiet);font-size:var(--secondary-size);margin-top:var(--step)}
.transcript .agent-log{font-size:var(--chat-size);color:var(--quiet);min-width:0}
.transcript .agent-log>summary{font-family:var(--app-font);position:relative;align-items:flex-start;padding:0;container:agent-header / inline-size}
.transcript .agent-icon,.transcript .agent-cluster>summary>.agent-chevron{display:flex;position:relative;flex:none;margin-top:calc(var(--step)*1.25)}
.transcript .agent-badge{position:absolute;bottom:calc(-1*var(--step));right:calc(-1*var(--step));display:grid;place-items:center;width:calc(var(--step)*2.5);aspect-ratio:1;border-radius:50%;background:var(--paper)}
.transcript .agent-badge::before{content:"";box-sizing:border-box;width:calc(var(--step)*1.75);aspect-ratio:1;border-radius:50%}
.transcript .agent-badge[data-event-badge=running]::before{color:var(--orca-agent-working,light-dark(#d8772d,#eeb06a));border:1.5px solid color-mix(in srgb,currentColor 30%,transparent);border-top-color:currentColor;border-left-color:currentColor}
.transcript .agent-badge[data-event-badge=failed]::before{background:var(--danger);color:var(--paper);content:"×";font:700 7px/1 sans-serif;text-align:center}
@media(prefers-reduced-motion:no-preference){.transcript .agent-badge[data-event-badge=running]::before{animation:grid-chat-spin 1s linear infinite}}
.transcript .agent-name{color:var(--text)}
.transcript .agent-actions{position:absolute;top:0;right:0;height:calc(var(--step)*6);display:flex;align-items:center;gap:6px;padding-left:8px;background:var(--paper);font-size:var(--secondary-size)}
@media(hover:hover){.transcript .agent-log:not([open])>summary:not(:hover,:focus-visible) .agent-actions{opacity:0;pointer-events:none}}
.transcript .agent-log[open]>summary .agent-chevron,.transcript .patch-toggle[aria-expanded=true] svg{transform:rotate(90deg)}
.transcript .agent-state{display:inline-block}
.transcript .agent-cluster-title{min-width:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.transcript .agent-cluster>summary>.agent-chevron{margin-left:calc(-.5*var(--step))}
.transcript .agent-clock,.transcript .agent-tokens,.transcript .agent-actions time{display:none}
@container agent-header (min-width:24rem){.transcript .agent-clock,.transcript .agent-actions time{display:inline}}
@container agent-header (min-width:28rem){.transcript .agent-tokens{display:inline}}
.transcript .agent-members,.transcript .agent-feed{margin:var(--step) 0 0 calc(var(--step)*5)}
.transcript .agent-members{display:flex;flex-direction:column;gap:var(--step)}
.transcript .agent-totals{font-size:var(--secondary-size);line-height:1.6;color:var(--quiet);margin-left:calc(var(--step)*5);word-break:keep-all;font-variant-numeric:tabular-nums}
.transcript .agent-feed{overflow:auto;scrollbar-width:thin;max-height:min(450px,48cqh)}
.transcript .agent-step{color:var(--text);padding:5px 0;min-width:0}
.transcript .agent-verb{color:var(--quiet);display:block;margin-bottom:2px;font-size:var(--secondary-size)}
.transcript .agent-step .tool-detail{margin-left:0}
.transcript .patch-title{display:flex;min-width:0;gap:2px;align-items:center}
.transcript .patch-title .file-row{flex:1 1 0;width:auto;gap:6px;min-width:0}
.transcript .patch-title .file-type{margin-left:0}
.transcript .file-counts{display:flex;flex:none;gap:4px;align-items:center;margin-left:auto;font-size:var(--secondary-size)}
.transcript .patch-added{color:var(--success)}
.transcript .patch-removed{color:var(--danger)}
.transcript .patch-partial{font-family:var(--app-font);color:var(--quiet)}
.transcript .patch-toggle{width:24px;height:24px;padding:0;flex:none;color:var(--quiet)}
.transcript .patch-body{margin:4px 0 6px 8px;color:var(--text)}
.transcript .patch-code{font:var(--code-size)/1.6 var(--code-font);padding:4px 0;border:1px solid var(--code-line);border-radius:8px;background:var(--code-bg);max-height:min(360px,42cqh);overflow:auto;scrollbar-width:thin;white-space:pre}
.transcript .patch-code>span{display:block;width:max-content;min-width:100%;padding:0 7px}
.transcript .patch-code .patch-added,.transcript .patch-code .patch-removed{background:color-mix(in srgb,currentColor 9%,transparent)}
.transcript .patch-code .patch-hunk{color:var(--quiet);background:var(--hover)}
`;

// editor/transcript.ts
var statuses = /* @__PURE__ */ new Map([
  ["running", "실행 중"],
  ["working", "실행 중"],
  ["in_progress", "실행 중"],
  ["pending", "대기"],
  ["completed", "완료"],
  ["done", "완료"],
  ["success", "완료"],
  ["succeeded", "완료"],
  ["failed", "실패"],
  ["error", "실패"],
  ["interrupted", "중단"],
  ["aborted", "중단"],
  ["cancelled", "중단"],
  ["canceled", "중단"]
]);
var toolKinds = {
  command: [
    "명령 ",
    "개",
    "실행",
    "M7 11l2-2-2-2M11 13h4M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"
  ],
  integration: [
    "연동 ",
    "개",
    "사용",
    "M12 22v-5M15 8V2M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1zM9 8V2"
  ],
  web: [
    "웹 ",
    "회",
    "검색",
    "M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0h20M12 2q-8 10 0 20 8-10 0-20"
  ],
  read: ["파일 ", "개", "읽기", "M2 12Q12-6 22 12 12 30 2 12ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0"],
  modify: ["파일 ", "개", "수정", "M3 16 17 2q2-2 5 3L8 19l-6 2 1-5Zm12-11 4 4"],
  search: ["", "회", "검색", "M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0M17 17l4 4"],
  list: [
    "디렉터리 ",
    "개",
    "나열",
    "M4 3h5l3 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"
  ],
  plan: ["계획 ", "회", "업데이트", "M13 5h8M13 12h8M13 19h8M3 17l2 2 4-4M3 7l2 2 4-4"],
  agent: [
    "에이전트 ",
    "개",
    "실행",
    "M8 4h4v4M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM2 14h2m16 0h2M9 13v2m6-2v2"
  ],
  tool: [
    "도구 ",
    "개",
    "사용",
    "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"
  ]
};
function toolType(name2 = "") {
  const key2 = name2.toLowerCase().trim();
  if (key2.includes("/") || /^mcp(__|[.:])/.test(key2)) return "integration";
  if (/^(bash|shell|powershell|terminal|execute|exec|local_shell|run_commands?|run_shell_command|shell_command|exec_command|run_terminal_cmd|run_terminal_command)$/.test(
    key2
  ))
    return "command";
  if (/^(web_search|web search|websearch|webfetch|search_web|read_url_content)$/.test(key2))
    return "web";
  if (/^(read|read_file|view_file)$/.test(key2)) return "read";
  if (/^(write|edit|str_replace|apply_patch|write_to_file|write_file|edit_file|multi_replace_file_content|replace_file_content|multiedit|diff)$/.test(
    key2
  ))
    return "modify";
  if (/^(grep|glob|search|grep_search|find_by_name)$/.test(key2)) return "search";
  if (/^(list|list_dir)$/.test(key2)) return "list";
  if (/^(task|agent|subagent)$/.test(key2)) return "agent";
  if (/^(update_plan|todowrite|update_steps)$/.test(key2)) return "plan";
  return "tool";
}
function summarize(items, live, retained, completedShells) {
  let failed = 0, interrupted = 0, completed = 0;
  const counts = /* @__PURE__ */ new Map();
  const lines3 = [];
  if (completedShells) counts.set("command", completedShells);
  for (let i = completedShells; i < items.length; i++) {
    const item = items[i];
    const kind = toolType(item.name);
    counts.set(kind, 1 + (counts.get(kind) ?? 0));
    const state = statuses.get(item.state ?? "") ?? "미확인";
    if (state === "실패") failed++;
    if (state === "중단") interrupted++;
    if (state === "완료") completed++;
    if (live && i < retained && i < items.length - 1) continue;
    const name2 = item.name || "도구";
    const detail = item.detail || item.text || "";
    const preview2 = kind === "command" ? commandPreview(detail) || name2 : [name2, detail].filter(Boolean).join(" ");
    lines3.push({ kind, state, name: name2, detail, preview: preview2, output: item.output });
  }
  const active3 = live ?? lines3.some(({ state }) => state === "실행 중" || state === "대기");
  const pieces = Array.from(counts, ([kind, n]) => {
    if (kind === "plan" && n === 1) return active3 ? "계획 업데이트 중" : "계획을 업데이트했습니다";
    const [label2, unit, verb] = toolKinds[kind];
    const action2 = kind === "read" ? active3 ? "읽는 중" : "읽음" : verb + (active3 ? " 중" : "함");
    return label2 + n + unit + " " + action2;
  });
  const last = pieces.pop() ?? "";
  return {
    sentence: !active3 && lines3.length === 1 && lines3[0].kind === "command" && lines3[0].detail ? lines3[0].preview : pieces.length ? pieces.join(", ") + " 및 " + last : last,
    lines: lines3,
    latest: active3 ? lines3.at(-1)?.preview ?? "" : "",
    icon: counts.size === 1 ? lines3[0].kind : "tool",
    failed,
    interrupted,
    succeeded: !active3 && !!completed && completed === items.length
  };
}
var check2 = "M20 6 9 17l-5-5";
function fileRow(path, deleted = false) {
  const name2 = path.split("/").at(-1) || path;
  const href = !deleted && fileHref(path, "tool");
  const row = href ? fileButton(name2, href) : element("div");
  row.className = "file-row";
  if (href) {
    row.removeAttribute("role");
    row.removeAttribute("aria-haspopup");
    row.title = /\.html?$/i.test(name2) ? "Orca 브라우저에서 열기 (현재 버전)" : "파일 열기 (현재 버전)";
    row.setAttribute("aria-label", "파일 열기 · " + path);
  }
  const badge = element("span", "file-badge");
  badge.append(glyph(fileIcon));
  row.replaceChildren(badge, element("span", "clip file-name", name2));
  if (path !== name2)
    row.append(element("span", "clip file-directory", path.slice(0, -name2.length)));
  row.append(
    element(
      "span",
      "file-type",
      deleted ? "삭제됨" : name2.match(/\.([^.]+)$/)?.[1].toUpperCase() || "FILE"
    )
  );
  return row;
}
function changedRows(files, context, opened) {
  const render = ([path, { deleted, edits }]) => changedFile(path, edits, fileRow(path, deleted), context, opened.has(path));
  const group2 = element("div", "changed-files");
  group2.append(element("div", "changed-title", "변경된 파일 " + files.size + "개"));
  const paths3 = Array.from(files);
  group2.append(...paths3.slice(0, 20).map(render));
  if (paths3.length > 20) {
    const more = element("button", "file-more", paths3.length - 20 + "개 더 보기");
    more.type = "button";
    more.onclick = () => more.replaceWith(...paths3.slice(20).map(render));
    group2.append(more);
  }
  return group2;
}
var pendingTool = /* @__PURE__ */ new WeakMap();
var shellFields = /* @__PURE__ */ new Set([
  "kind",
  "name",
  "itemId",
  "sequence",
  "turn",
  "revision",
  "state",
  "detail",
  "output",
  "timestamp"
]);
function shellIds(rows, turn) {
  const ids = /* @__PURE__ */ new Set();
  let last = -1;
  for (const row of rows) {
    if (row.kind !== "tool" || row.name !== "shell" || row.turn !== turn || !row.itemId || ids.has(row.itemId) || row.sequence === void 0 || !Number.isSafeInteger(row.sequence) || row.sequence <= last || Object.keys(row).some((field) => !shellFields.has(field)))
      return;
    ids.add(row.itemId);
    last = row.sequence;
  }
  return ids;
}
function sameShell(a, b) {
  if (a === b) return true;
  const keys2 = Object.keys(a);
  return keys2.length === Object.keys(b).length && keys2.every((key2) => Object.hasOwn(b, key2) && a[key2] === b[key2]);
}
function shellOverlap(before, after, firstInWindow) {
  const turn = after[0]?.turn;
  if (!turn || before.length < 2 || before[0].turn !== turn) return;
  const drop = before.findIndex((row) => row.itemId === after[0].itemId);
  const overlap = before.length - drop;
  if (drop < 0 || drop > 0 && !firstInWindow || overlap < 2 || overlap >= after.length) return;
  const incoming = shellIds(after, turn);
  if (!incoming || !shellIds(before, turn)) return;
  for (let i = 0; i < drop; i++) if (incoming.has(before[i].itemId)) return;
  const keep = overlap - 1;
  for (let i = 0; i < keep; i++) if (!sameShell(before[drop + i], after[i])) return;
  const last = before[before.length - 1];
  if (last.itemId !== after[keep].itemId || last.sequence !== after[keep].sequence || last.detail !== after[keep].detail)
    return;
  return { drop, keep };
}
function closedRun(prior, items, firstInWindow, expanded, staged = false) {
  const { node: group2, source } = prior;
  if (!(group2 instanceof HTMLDetailsElement) || group2.open || group2.hidden) return;
  const summary2 = group2.firstElementChild;
  const list = group2.lastElementChild;
  if (summary2?.localName !== "summary" || !list?.classList.contains("tool-log") || list.childElementCount !== source.length)
    return;
  const checked = staged && prior.signature === null && checkedSplice(list, source, items, firstInWindow);
  const overlap = checked || shellOverlap(source, items, firstInWindow);
  if (!overlap || expanded.size && items.some((row) => expanded.has(row.itemId))) return;
  let line2 = list.firstElementChild;
  for (const row of checked ? [] : source) {
    if (!(line2 instanceof HTMLDetailsElement) || line2.open || line2.getAttribute("data-tool-id") !== row.itemId || line2.getAttribute("data-item-id") !== row.itemId)
      return;
    const pending = pendingTool.get(line2);
    if (!pending || !sameShell(pending, row)) return;
    line2 = line2.nextElementSibling;
  }
  return { ...overlap, group: group2, summary: summary2, list };
}
function runSummary(view, prior) {
  const { sentence, latest, icon: icon2, failed, interrupted, succeeded } = view;
  if (prior && icon2 === "command" && latest && !failed && !interrupted && !succeeded) {
    const symbol = prior.firstElementChild;
    const title2 = symbol?.nextElementSibling;
    const label2 = title2?.nextElementSibling;
    if (prior.childNodes.length === 3 && symbol?.localName === "svg" && symbol.firstElementChild?.getAttribute("d") === toolKinds.command[3] && title2 instanceof HTMLSpanElement && title2.className === "tool-title" && !title2.childElementCount && label2 instanceof HTMLSpanElement && label2.className === "tool-latest" && !label2.childElementCount) {
      if (title2.textContent !== sentence) title2.textContent = sentence;
      if (label2.textContent !== latest) label2.textContent = latest;
      if (label2.title !== latest) label2.title = latest;
      return prior;
    }
  }
  const summary2 = element("summary");
  summary2.setAttribute("aria-live", "polite");
  summary2.append(glyph(toolKinds[icon2][3]), element("span", "tool-title", sentence));
  const marks = [failed && failed + " 실패", interrupted && interrupted + " 중단됨"].filter(
    Boolean
  );
  if (marks.length) summary2.append(element("span", "tool-count", "· " + marks.join(", ")));
  if (succeeded) {
    const done = glyph(check2);
    done.classList.add("tool-done");
    summary2.append(done);
  }
  if (latest) {
    const label2 = element("span", "tool-latest", latest);
    label2.title = latest;
    summary2.append(label2);
  }
  return summary2;
}
function renderRun(items, live, expanded, context, reuse) {
  const group2 = reuse?.group ?? element("details", "tool-group");
  const list = reuse ? document.createDocumentFragment() : element("div", "tool-log");
  const retained = reuse?.keep ?? 0;
  const view = summarize(
    items,
    live,
    retained,
    reuse && "checked" in reuse ? retained : 0
  );
  const { lines: lines3 } = view;
  const summary2 = runSummary(view, live ? reuse?.summary : void 0);
  if (live && !reuse) group2.classList.add("live");
  for (let index = retained; index < items.length; index++) {
    const { kind, state, name: name2, detail, preview: preview2, output } = lines3[index - retained];
    const id = items[index].itemId;
    const previous = id ? expanded.get(id) : void 0;
    if (previous) group2.open = true;
    const disclosure = detail || output || items[index].shortened;
    const head = element(disclosure ? "summary" : "div", "tool-line");
    head.title = preview2 + " · " + state;
    head.setAttribute("aria-label", head.title);
    if (state === "실패") head.classList.add("tool-failed");
    const mcp = /^mcp__([^\s]+?)__(\S+)$/.exec(name2);
    const label2 = mcp ? (mcp[1].charAt(0).toUpperCase() + mcp[1].slice(1) + " / " + mcp[2]).replace(/[_-]+/g, " ") : name2;
    head.append(glyph(toolKinds[kind][3]));
    if (kind !== "command" || !detail) head.append(element("span", "clip", label2));
    if (detail)
      head.append(element("span", "clip tool-target", kind === "command" ? preview2 : detail));
    if (state === "실패" || state === "중단" || live && state === "실행 중")
      head.append(element("span", "tool-state", state));
    if (disclosure) {
      head.append(glyph("m9 6 6 6-6 6"));
      const line2 = element("details", "tool-entry");
      if (id) line2.dataset.toolId = line2.dataset.itemId = id;
      line2.append(head);
      pendingTool.set(line2, items[index]);
      const showDetails = () => {
        const current = pendingTool.get(line2);
        pendingTool.delete(line2);
        if (current.file) line2.append(fileRow(current.file));
        line2.append(...toolDetail(current, context));
      };
      const scroll = previous?.scroll;
      if (scroll) {
        line2.open = true;
        showDetails();
        if (scroll.some(Boolean))
          requestAnimationFrame(() => {
            line2.querySelectorAll("pre").forEach((block, n) => {
              block.scrollTop = scroll[n] ?? 0;
            });
          });
      } else line2.addEventListener("toggle", showDetails, { once: true });
      list.append(line2);
    } else {
      if (id) head.dataset.toolId = head.dataset.itemId = id;
      list.append(head);
    }
  }
  if (reuse) {
    if (summary2 !== reuse.summary) reuse.summary.replaceChildren(...Array.from(summary2.childNodes));
    for (let i = 0; i < reuse.drop; i++) reuse.list.firstElementChild.remove();
    reuse.list.lastElementChild.remove();
    reuse.list.append(list);
  } else group2.append(summary2, list);
  return group2;
}
function requestRow(entry) {
  const approval = entry.kind === "approval";
  const text2 = entry.text ?? "";
  const row = element("details", "chat-request");
  const summary2 = element("summary");
  const label2 = approval ? "승인 요청" : entry.pending ? "사용자 입력을 기다리는 중:" : "질문:";
  summary2.append(
    glyph(
      approval ? "M12 2 4 5v7q0 6 8 10 8-4 8-10V5ZM9 12l2 2 4-4" : "M4 3h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7l-5 3V5a2 2 0 0 1 2-2ZM8 11h.01M12 11h.01M16 11h.01"
    ),
    element("span", entry.pending ? "request-label live" : "request-label", label2),
    element("span", "clip", text2),
    glyph("m9 6 6 6-6 6")
  );
  const body = element("div", "request-body");
  markdown(body, text2);
  if (entry.pending && approval) body.append(element("small", "", "원본 채팅에서 응답하세요."));
  if (entry.receipt) body.append(element("div", "answer-receipt", entry.receipt));
  row.append(summary2, body);
  return row;
}
var actionSources = /* @__PURE__ */ new WeakMap();
function messageActions(row, body, entry, mode, onReply) {
  const text2 = entry.text ?? "";
  const user = entry.role === "user";
  const actions2 = element("div", "message-actions");
  if (mode === "hover") actions2.classList.add("hover-strip");
  if (text2) {
    const source = { text: text2 };
    actionSources.set(row, source);
    const copy2 = element("button");
    copy2.type = "button";
    const normal = glyph(
      "M9 8h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"
    );
    const setCopy = (label2, icon2) => {
      copy2.setAttribute("aria-label", label2);
      copy2.title = label2;
      copy2.replaceChildren(icon2);
    };
    setCopy("메시지 복사", normal);
    let timer = 0;
    copy2.onmousedown = (e) => e.preventDefault();
    copy2.onclick = (e) => {
      if (!e.isTrusted) return;
      if (copyText(source.text)) {
        setCopy("복사됨", glyph(check2));
      } else {
        window.getSelection()?.selectAllChildren(body);
        setCopy("선택됨 · 복사 키 사용", normal);
      }
      clearTimeout(timer);
      timer = window.setTimeout(() => setCopy("메시지 복사", normal), 1500);
    };
    actions2.append(copy2);
    if (onReply && !entry.shortened) {
      const reply = element("button");
      reply.type = "button";
      reply.title = "답장";
      reply.setAttribute("aria-label", reply.title);
      reply.append(glyph(replyIcon));
      reply.onclick = (e) => {
        if (e.isTrusted) onReply(user ? "user" : "assistant", source.text, row);
      };
      actions2.append(reply);
    }
  }
  if (!user) {
    const up = element("button");
    up.type = "button";
    up.title = "이 메시지를 맨 위로 스크롤";
    up.setAttribute("aria-label", up.title);
    up.append(glyph("M12 20V4m-7 7 7-7 7 7"));
    up.onclick = () => {
      const stream = row.parentElement;
      if (stream)
        stream.scrollTop += row.getBoundingClientRect().top - stream.getBoundingClientRect().top;
    };
    actions2.append(up);
  }
  const stamp = entry.timestamp && messageTime(entry.timestamp, /* @__PURE__ */ new Date());
  if (stamp) {
    const time2 = element("time", "", stamp.display);
    time2.title = stamp.full;
    time2.dateTime = stamp.iso;
    time2.setAttribute("aria-label", stamp.full);
    if (user) time2.tabIndex = 0;
    actions2.append(time2);
  }
  if (actions2.childElementCount) row.append(actions2);
}
function renderMessage(entry, mode, onReply, context) {
  const row = messageContent(entry, mode, onReply, context);
  if (entry.itemId) row.dataset.itemId = row.dataset.messageId = entry.itemId;
  if (entry.embeddedCalls?.length) {
    const tools = renderRun(
      entry.embeddedCalls,
      entry.embeddedCalls.some((t) => t.state === "running"),
      /* @__PURE__ */ new Map(),
      context
    );
    tools.classList.add("embedded");
    row.insertBefore(tools, row.querySelector(".message-actions"));
  }
  if (entry.steering)
    row.querySelector(".prompt-bubble")?.append(element("div", "steer-note", "전달 중…"));
  if (entry.shortened) {
    const button2 = revealDetail(context, entry, "전체 메시지 표시", (full2) => {
      if (full2.text === void 0) return;
      const expanded = { ...entry, text: full2.text, shortened: full2.partial };
      const fresh = messageContent(expanded, "none", void 0, context);
      const before = row.querySelector(".tool-group:not(.embedded)");
      const images = row.querySelector(".tool-images");
      row.replaceChildren(...Array.from(fresh.childNodes), button2);
      if (full2.detail || full2.output)
        row.append(...toolDetail({ kind: "tool", detail: full2.detail, output: full2.output }));
      if (before) row.append(before);
      if (images) row.append(images);
      const body = row.querySelector(".prose");
      if (body && mode !== "none") messageActions(row, body, expanded, mode, onReply);
    });
    const area = row.querySelector(".prompt-bubble") ?? row;
    area.insertBefore(button2, area.querySelector(":scope > .tool-group,:scope > .message-actions"));
  }
  return row;
}
function messageContent(entry, mode, onReply, context) {
  const text2 = entry.text ?? "";
  const row = element("article");
  const user = entry.kind === "message" && entry.role === "user";
  if (user || entry.kind === "message" && entry.role === "assistant") {
    row.className = user ? "prompt" : "reply";
    if (entry.itemId) row.dataset.messageId = entry.itemId;
    const surface = user ? element("div", "prompt-bubble") : row;
    if (user) row.append(surface);
    const quote = user ? parseReply(text2) : null;
    if (quote) surface.append(replyChip(quote));
    if (entry.images?.length) surface.append(imageStrip(entry.images, entry.role));
    for (const file of entry.files ?? []) surface.append(attachmentCard(file));
    const body = element("div", "prose");
    const prose2 = quote?.rest ?? text2;
    if (prose2) {
      const visuals = !user && context && entry.itemId && entry.visuals?.length ? visualBlocks(context, entry.itemId, entry.visuals) : void 0;
      markdown(body, prose2, "chat", visuals);
      surface.append(body);
    }
    if (user && (prose2.length > 600 || prose2.split("\n").length > 8)) {
      const toggle = element("button", "prompt-fold", "전체 메시지 표시");
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", "false");
      body.classList.add("folded");
      requestAnimationFrame(() => {
        if (body.isConnected && body.clientHeight && body.scrollHeight <= body.clientHeight && body.classList.contains("folded")) {
          body.classList.remove("folded");
          toggle.remove();
        }
      });
      toggle.onclick = () => {
        const collapsed2 = body.classList.toggle("folded");
        toggle.textContent = collapsed2 ? "전체 메시지 표시" : "접기";
        toggle.setAttribute("aria-expanded", String(!collapsed2));
        if (collapsed2) row.scrollIntoView({ block: "nearest" });
      };
      surface.append(toggle);
    }
    if (mode !== "none") messageActions(row, body, entry, mode, onReply);
  } else if (entry.kind === "approval" || entry.kind === "question") {
    return requestRow(entry);
  } else if (entry.role === "reasoning") {
    const thought = element("details", "thought");
    const head = element("summary");
    head.append(
      glyph(
        "M12 5a4 4 0 0 0-8 1q-4 4-1 7-2 5 3 6a3 3 0 0 0 6 0V5a4 4 0 0 1 8 1q4 4 1 7 2 5-3 6a3 3 0 0 1-6 0M12 8q0 3-3 3m3 1q0 3 3 3"
      ),
      element("span", "clip", "추론"),
      glyph("m9 6 6 6-6 6")
    );
    const content = element("div", "prose");
    markdown(content, text2);
    thought.append(head, content);
    return thought;
  } else if (entry.kind === "error") {
    row.className = "system-error";
    row.append(
      glyph("M12 8v4m0 4h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0"),
      element("span", "", text2)
    );
  } else if (entry.role === "system" && text2 === "Context cleared") {
    row.className = "context-clear";
    row.setAttribute("role", "separator");
    row.textContent = "컨텍스트 지워짐";
  } else {
    row.className = "notice prose";
    markdown(row, text2 || entry.name || "시스템 알림");
  }
  return row;
}
var mounted = /* @__PURE__ */ new WeakMap();
var replyFields = /* @__PURE__ */ new Set([
  "kind",
  "role",
  "itemId",
  "turn",
  "text",
  "sequence",
  "revision",
  "timestamp"
]);
var checkedLists = /* @__PURE__ */ new WeakMap();
function rememberList(list, rows, from) {
  const saved = checkedLists.get(list);
  for (let i = from; i < rows.length; i++) {
    if (!rows[i].detail || rows[i].state !== (i === rows.length - 1 ? "running" : "completed")) {
      saved?.watch.disconnect();
      checkedLists.delete(list);
      return;
    }
  }
  if (saved) {
    saved.rows = rows;
    saved.watch.takeRecords();
    return;
  }
  const watch = new MutationObserver(() => {
    checkedLists.delete(list);
    watch.disconnect();
  });
  watch.observe(list, { subtree: true, childList: true, attributes: true, characterData: true });
  checkedLists.set(list, { rows, watch });
}
function checkedSplice(list, before, after, first) {
  const saved = checkedLists.get(list);
  if (saved?.rows !== before || saved.watch.takeRecords().length) return;
  const drop = before.indexOf(after[0]);
  const keep = before.length - drop - 1;
  if (drop < 0 || drop && !first || keep < 1 || keep + 1 >= after.length) return;
  for (let i = 0; i < keep; i++) if (before[i + drop] !== after[i]) return;
  const tip = before[before.length - 1];
  if (tip.itemId !== after[keep].itemId || tip.sequence !== after[keep].sequence || tip.detail !== after[keep].detail) return;
  return { drop, keep, checked: true };
}
function appendTool(container, before, after) {
  const item = mounted.get(container)?.rows.find((row) => row.source.includes(before));
  if (!item || item.node.parentElement !== container || item.node.hidden) return false;
  const index = item.source.indexOf(before);
  const line2 = item.node.querySelectorAll(
    ".tool-group:not(.embedded) > .tool-log > *"
  )[index];
  if (!line2 || line2.dataset.toolId !== before.itemId || !before.output || !after.output) return false;
  if (pendingTool.has(line2)) {
    pendingTool.set(line2, after);
  } else {
    const pre = line2.querySelector(".tool-detail-body > pre.tool-detail:last-of-type");
    const text2 = pre?.firstChild;
    if (!(text2 instanceof Text) || text2.data !== before.output) return false;
    text2.appendData(after.output.slice(before.output.length));
  }
  item.source[index] = after;
  item.signature = void 0;
  return true;
}
function appendTranscript(container, before, after) {
  if (before.kind === "tool") return appendTool(container, before, after);
  if (!before.itemId || before.kind !== "message" || before.role !== "assistant" && before.role !== "reasoning" || before.shortened || before.settled || before.agentKey || before.roster?.length || before.changed?.length || before.embeddedCalls?.length || !before.text?.trim() || !after.text || after.text.length <= before.text.length || !after.text.startsWith(before.text))
    return false;
  const item = mounted.get(container)?.rows.find((row) => row.messageKey && row.source[0] === before);
  if (!item || item.node.parentElement !== container || item.node.hidden) return false;
  const displayed = item.activeReply?.entry ?? before;
  const keys2 = Object.keys(displayed);
  if (displayed.text !== before.text || keys2.length !== Object.keys(after).length || keys2.some((key2) => key2 !== "text" && (!Object.hasOwn(after, key2) || displayed[key2] !== after[key2])))
    return false;
  const body = item.node.querySelector(":scope > .prose");
  if (!body) return false;
  appendMarkdown(body, before.text, after.text);
  const actions2 = actionSources.get(item.node);
  if (actions2) actions2.text = after.text;
  if (item.activeReply) item.activeReply.entry.text = after.text;
  item.source[0] = after;
  item.signature = void 0;
  return true;
}
function updateActivity(container, patch) {
  const current = mounted.get(container);
  const row = current?.rows.at(-1);
  if (!current || current.id !== patch.id || current.scope !== patch.scope || current.ownerToken !== patch.ownerToken || !row?.signature?.startsWith("progress:") || row.node !== container.lastElementChild || !row.node.matches('.working[role="status"]')) return false;
  const label2 = row.node.querySelector(":scope > .clip");
  const text2 = patch.text.trim();
  if (!label2 || !text2) return false;
  if (label2.textContent !== text2) label2.textContent = text2;
  row.signature = "progress:" + text2;
  return true;
}
function turnDuration(seconds) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(value / 60);
  const hours = Math.floor(minutes / 60);
  return (hours ? hours + "h " : "") + (minutes ? minutes % 60 + "m " : "") + value % 60 + "s";
}
var displayedDay = /* @__PURE__ */ new WeakMap();
function refreshElapsed(container) {
  refreshAgentClocks(container);
  const now = /* @__PURE__ */ new Date();
  const day = now.toDateString();
  if (displayedDay.get(container) !== day) {
    if (displayedDay.has(container)) {
      for (const time2 of container.querySelectorAll(".message-actions time")) {
        const stamp = messageTime(Date.parse(time2.dateTime), now);
        if (stamp) time2.textContent = stamp.display;
      }
    }
    displayedDay.set(container, day);
  }
  const row = container.querySelector(".turn-elapsed");
  if (!row) return;
  const label2 = turnDuration((Date.now() - Number(row.dataset.start)) / 1e3) + " 작업 중";
  if (row.textContent !== label2) row.textContent = label2;
}
function renderTranscript(container, entries, options) {
  const { context, ownerToken } = options;
  setMarkdownContext(container, context);
  const prior = mounted.get(container);
  const sameChat = prior?.id === context?.id && prior?.scope === context?.scope;
  const same = sameChat && prior?.ownerToken === ownerToken;
  const previous = same && prior ? prior.rows : [];
  const revalidated = sameChat && !same && context?.id && context.scope && prior?.ownerToken && ownerToken ? new Map(entries.map((row) => [row.itemId, row])) : void 0;
  const previousRun = same && context?.id && context.scope && ownerToken ? prior?.liveRun : void 0;
  const oldRun = previousRun?.item;
  const expanded = /* @__PURE__ */ new Map();
  if (options.stagedRun && previousRun && oldRun && options.state === "working" && options.activeTurn && oldRun.source[0]?.turn === options.activeTurn && previousRun.unreadFrom === options.unreadFrom && previousRun.reply === !!options.onReply && previous[0]?.signature === "limit" === (!options.older && options.truncated) && previous.length === container.childElementCount && previous.every((row, i) => row.node === container.children[i]) && previousRun.prefix.every((row, i) => row === entries[i])) {
    const start2 = previousRun.prefix.length;
    const run = entries.slice(start2);
    const reuse = closedRun(oldRun, run, start2 === 0, expanded, true);
    if (reuse) {
      renderRun(run, true, expanded, context, reuse);
      rememberList(reuse.list, run, "checked" in reuse ? reuse.keep : 0);
      oldRun.source = run;
      oldRun.signature = null;
      return refreshElapsed(container);
    }
  }
  let liveRun;
  if (!same && prior) clearAgentLoads(container);
  const agentPanels = /* @__PURE__ */ new Map();
  if (same) {
    for (const panel of container.querySelectorAll(".agent-log[data-agent]"))
      agentPanels.set(panel.dataset.agent, panel);
  }
  const openedPatches = new Set(
    same ? [
      ...container.querySelectorAll(
        '.file-patch:has(.patch-toggle[aria-expanded="true"])'
      )
    ].map((x) => x.dataset.path) : []
  );
  const cache = /* @__PURE__ */ new Map();
  const messages2 = /* @__PURE__ */ new Map();
  for (const item of revalidated ? prior.rows : previous) {
    const { node, source } = item;
    if (node.parentElement !== container) continue;
    if (node.matches("details[open], .reply:has(> .tool-group[open])")) {
      const lines3 = node.querySelectorAll(
        ".tool-group:not(.embedded) > .tool-log > *"
      );
      source.forEach((row, n) => {
        const { itemId } = row;
        if (!itemId) return;
        if (revalidated) {
          const fresh = revalidated.get(itemId);
          if (!fresh || row.kind !== "tool" || fresh.kind !== "tool" || row.name !== "shell" || fresh.name !== "shell" || !row.detail || row.detail !== fresh.detail || row.turn !== fresh.turn || row.sequence !== fresh.sequence || row.agentKey || fresh.agentKey) return;
        }
        const child = lines3[n];
        const scroll = child?.open ? Array.from(child.querySelectorAll("pre"), (block) => block.scrollTop) : void 0;
        expanded.set(itemId, { scroll });
      });
    }
    if (!same) continue;
    const displayed = item.activeReply?.entry ?? source[0];
    const signature = item.signature === null ? "live" + JSON.stringify(source) : item.signature ?? (item.messageKey && item.messageKey + JSON.stringify(displayed));
    if (!signature) continue;
    const list = cache.get(signature) ?? [];
    list.push(node);
    cache.set(signature, list);
    if (item.messageKey && displayed.itemId)
      messages2.set(displayed.itemId, { item, available: list });
  }
  const rows = [];
  function add(signature, create, source = []) {
    const node = cache.get(signature)?.shift() ?? create();
    rows.push({ signature, node, source });
  }
  if (!options.older && options.truncated)
    add(
      "limit",
      () => element("div", "notice history-note", "일부 기록은 원본 채팅에서 확인하세요.")
    );
  const working = options.state === "working";
  const { turns, controls: controls3, folds } = responseLayout(entries, options.state, options.activeTurn);
  const agents = agentClusters(entries);
  function addAgents(index) {
    for (const members of agents.get(index) ?? []) {
      add("agent:" + JSON.stringify(members), () => agentCluster(members, agentPanels, context));
      for (const member of members) agentPanels.delete(member.key);
    }
  }
  addAgents(-1);
  const changes2 = /* @__PURE__ */ new Map();
  let unreadFrom = options.unreadFrom;
  if (unreadFrom !== void 0) {
    const first = entries[unreadFrom];
    const turn = first?.turn;
    if (turn && folds.get(turn)?.has(unreadFrom)) {
      const start2 = entries.findIndex((e) => e.turn === turn && e.settled);
      if (start2 >= 0) unreadFrom = start2;
    }
  }
  entries.forEach((entry, i) => {
    const key2 = turns[i] ?? "item-" + i;
    let group2 = changes2.get(key2);
    if (entry.changed?.length && !group2) {
      group2 = { end: i, files: /* @__PURE__ */ new Map() };
      changes2.set(key2, group2);
    }
    if (!group2) return;
    group2.end = i;
    for (const file of entry.changed ?? []) {
      const row = group2.files.get(file.path) ?? { deleted: false, edits: [] };
      row.deleted = file.deleted;
      row.edits.push(entry);
      group2.files.set(file.path, row);
    }
  });
  const modeKey = (i) => controls3[i] === "none" ? "none" : "actions" + Boolean(options.onReply);
  function finishReply(entry) {
    if (!same || !context?.id || !context.scope || !ownerToken || options.state !== "done" || options.activeTurn) return;
    const live = entry.itemId && messages2.get(entry.itemId);
    if (!live || live.item.messageKey !== "none" || live.available[0] !== live.item.node) return;
    const { node, activeReply } = live.item;
    if (!activeReply || activeReply.ids.length !== entries.length) return;
    const { entry: before, ids } = activeReply;
    const body = node.firstChild;
    if (node.hidden || node.nextElementSibling !== container.lastElementChild || !(body instanceof HTMLElement) || !body.classList.contains("prose") || body.nextSibling) return;
    const keys2 = Object.keys(before);
    if (keys2.length + (entry.settled ? 1 : 0) !== Object.keys(entry).length || keys2.some((key2) => !Object.hasOwn(entry, key2) || before[key2] !== entry[key2]) || new Set(ids).size !== ids.length || ids.some((id, i) => {
      const row = entries[i];
      return !id || id !== row.itemId || row.turn === entry.turn && row.settled && row.settled.outcome !== "done";
    })) return;
    if (!canKeepMarkdown(body)) return;
    live.available.shift();
    messageActions(node, body, entry, "latest", options.onReply);
    return node;
  }
  const detailsByTurn = /* @__PURE__ */ new Map();
  const started = options.startedAt;
  let afterPrompt = 0;
  if (working && started && Number.isFinite(started)) {
    entries.forEach((entry, i) => {
      if (entry.kind === "message" && entry.role === "user") afterPrompt = i + 1;
    });
  }
  const addElapsed = () => {
    if (!working || !started || !Number.isFinite(started) || started < 0) return;
    add("elapsed" + started, () => {
      const row = element("div", "turn-elapsed");
      row.dataset.start = String(started);
      return row;
    });
  };
  if (unreadFrom !== void 0 && unreadFrom < entries.length && ["tool", "subagent"].includes(entries[unreadFrom].kind)) {
    while (unreadFrom > 0 && turns[unreadFrom - 1] === turns[unreadFrom] && ["tool", "subagent"].includes(entries[unreadFrom - 1].kind))
      unreadFrom--;
  }
  for (let i = 0; i < entries.length; ) {
    if (i === unreadFrom)
      add("unread", () => {
        const line2 = element("div", "unread", "새 메시지");
        line2.setAttribute("role", "separator");
        line2.setAttribute("aria-label", "새 메시지");
        return line2;
      });
    if (i === afterPrompt) addElapsed();
    const index = i;
    const entry = entries[i++];
    const status2 = entry.settled;
    const turn = entry.turn;
    const fold2 = turn ? folds.get(turn) : void 0;
    if (turn && status2 && fold2) {
      const label2 = turnDuration(status2.seconds) + (status2.outcome === "stopped" ? " 후 중단됨" : status2.outcome === "failed" ? " 후 실패" : " 작업 완료");
      add("status:" + turn + label2 + Boolean(fold2.size), () => {
        if (!fold2.size) return element("div", "turn-status", label2);
        const button3 = element("button", "turn-status", label2);
        button3.type = "button";
        button3.setAttribute("aria-label", "턴 세부 정보 전환");
        button3.setAttribute("aria-expanded", "false");
        button3.append(glyph("m9 6 6 6-6 6"));
        return button3;
      });
      const button2 = rows[rows.length - 1].node;
      if (button2 instanceof HTMLButtonElement) {
        const children = [];
        detailsByTurn.set(turn, { button: button2, children });
        button2.onclick = () => {
          const open = button2.getAttribute("aria-expanded") !== "true";
          button2.setAttribute("aria-expanded", String(open));
          for (const child of children) child.hidden = !open;
        };
      }
    }
    const start2 = rows.length;
    const lead = entry.kind === "message" && entry.role === "assistant" && entries[i]?.kind === "tool" && turns[index] !== void 0 && turns[i] === turns[index] && unreadFrom !== i;
    if (entry.kind === "tool" || lead) {
      const run = lead ? [entries[i++]] : [entry];
      while (i !== unreadFrom && i < entries.length && turns[i] === turns[index]) {
        const next = entries[i];
        if (next.kind === "tool") run.push(next);
        else if (next.kind !== "subagent") break;
        i++;
      }
      const live = i === entries.length && options.state === "working";
      const signature = (live ? "live" : "settled") + JSON.stringify(run) + (lead ? modeKey(index) + JSON.stringify(entry) : "");
      const images = run.some((e) => e.images?.length) ? [...new Map(run.flatMap((e) => e.images ?? []).map((ref) => [ref.key, ref])).values()] : [];
      add(
        signature,
        () => {
          const reuse = live && !lead && !fold2 && oldRun?.node.parentElement === container ? closedRun(oldRun, run, index === 0, expanded) : void 0;
          const group2 = renderRun(run, live, expanded, context, reuse);
          if (!entry.itemId) {
            const old = previous[rows.length]?.node;
            if (old?.parentElement === container && old.matches(".tool-group[open], .reply:has(> .tool-group[open])"))
              group2.open = true;
          }
          if (!lead) return group2;
          const message = renderMessage(entry, controls3[index], options.onReply, context);
          const actions2 = message.querySelector(".message-actions");
          message.insertBefore(group2, actions2);
          if (images.length) message.insertBefore(imageStrip(images, "tool"), actions2);
          return message;
        },
        run
      );
      if (live && !lead && !fold2) {
        liveRun = {
          item: rows[rows.length - 1],
          prefix: entries.slice(0, index),
          unreadFrom: options.unreadFrom,
          reply: !!options.onReply
        };
      }
      if (!lead && images.length)
        add("images:" + JSON.stringify(images), () => imageStrip(images, "tool"));
    } else if (entry.kind !== "subagent") {
      const next = entries[i];
      const continues = controls3[index] === "none" && turns[index] !== void 0 && turns[index] === turns[i] && (entry.role === "assistant" || entry.role === "reasoning") && (next?.kind === "tool" || next?.role === "assistant" || next?.role === "reasoning");
      const messageKey = modeKey(index);
      add(
        messageKey + JSON.stringify(entry),
        () => {
          if (!next && controls3[index] === "latest" && !fold2?.has(index)) {
            const finished = finishReply(entry);
            if (finished) return finished;
          }
          const prior2 = !fold2 && entry.itemId && messages2.get(entry.itemId);
          if (prior2 && prior2.item.messageKey === messageKey && prior2.available[0] === prior2.item.node && appendTranscript(container, prior2.item.source[0], entry)) {
            prior2.available.shift();
            return prior2.item.node;
          }
          const message = renderMessage(entry, controls3[index], options.onReply, context);
          if (message instanceof HTMLDetailsElement && entry.itemId && expanded.has(entry.itemId))
            message.open = true;
          return message;
        },
        [entry]
      );
      const row = rows[rows.length - 1];
      if (!fold2) row.messageKey = messageKey;
      if (!next && working && options.activeTurn && entry.turn === options.activeTurn && entry.kind === "message" && entry.role === "assistant" && entry.itemId && Object.keys(entry).every((key2) => replyFields.has(key2))) {
        row.activeReply = { ids: entries.map((e) => e.itemId), entry: { ...entry } };
      }
      row.node.classList.toggle("continues", continues);
    }
    const details = turn && fold2?.has(index) ? detailsByTurn.get(turn) : void 0;
    if (controls3[index] !== "none")
      rows[start2].node.querySelector(".message-actions")?.classList.toggle("hover-strip", controls3[index] === "hover");
    for (let n = start2; n < rows.length; n++) {
      const node = rows[n].node;
      const hidden = !!details && details.button.getAttribute("aria-expanded") !== "true";
      if (node.hidden !== hidden) node.hidden = hidden;
      details?.children.push(node);
    }
    for (let n = index; n < i; n++) addAgents(n);
    const updated = changes2.get(turns[i - 1] ?? "item-" + (i - 1));
    if (updated && updated.end === i - 1)
      add(
        "changed:" + changeSignature(updated.files),
        () => changedRows(updated.files, context, openedPatches)
      );
  }
  for (const panel of agentPanels.values())
    if (panel.hasAttribute("data-agent-pending")) clearAgentLoads(panel);
  if (afterPrompt === entries.length) addElapsed();
  if (working && !entries.some((entry) => entry.pending)) {
    const label2 = options.activity?.trim() || "작업 중…";
    add("progress:" + label2, () => {
      const row = element("div", "working");
      row.setAttribute("role", "status");
      const spin = element("span", "working-spinner");
      spin.setAttribute("aria-hidden", "true");
      spin.append(
        glyph("M21 12a9 9 0 1 1-6.219-8.56"),
        glyph(
          "M5 22h14M5 2h14M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"
        )
      );
      row.append(spin, element("span", "clip", label2));
      return row;
    });
  } else if (!entries.length && !options.truncated) {
    add("empty", () => element("div", "notice history-note", "아직 대화가 없습니다."));
  }
  mounted.set(container, { rows, liveRun, id: context?.id, scope: context?.scope, ownerToken });
  if (rows.length === container.childElementCount && rows.every((row, i) => row.node === container.children[i]))
    return refreshElapsed(container);
  const keep = new Set(rows.map((row) => row.node));
  for (const child of Array.from(container.childNodes)) {
    if (child instanceof HTMLElement && keep.has(child)) continue;
    if (child instanceof HTMLElement) options.observer?.unobserve(child);
    child.remove();
  }
  rows.forEach(({ node }, i) => {
    const position2 = container.childNodes[i];
    if (node === position2) return;
    const inserted = node.parentElement !== container;
    container.insertBefore(node, position2 ?? null);
    if (inserted) options.observer?.observe(node);
  });
  refreshElapsed(container);
}
var transcriptCss = visualCss + transcriptDetailCss + `
 .transcript {
  --step: calc(var(--chat-ui-size,14px) / 3.5);
  --message-action-size: calc(var(--step)*6);
  --secondary-size: min(var(--chat-size),calc(var(--step)*3));
  --paper: var(--chat-canvas,light-dark(var(--bg),color-mix(in srgb,var(--fg) 5%,var(--bg))));
  --text: var(--chat-foreground,color-mix(in srgb,var(--fg) 88%,var(--paper)));
  --strong: var(--chat-foreground-strong,color-mix(in srgb,var(--fg) 98%,var(--paper)));
  --quiet: var(--chat-foreground-faint,var(--orca-chat-muted-foreground,light-dark(var(--muted),color-mix(in srgb,var(--muted) 83%,var(--paper)))));
  --code-line: color-mix(in srgb,var(--fg) 7%,transparent);
  --code-bg: var(--orca-chat-code-block,light-dark(color-mix(in srgb,var(--fg) 2%,var(--paper)),color-mix(in srgb,var(--fg) 3.5%,transparent)));
  font-family:var(--chat-font,inherit);font-size:var(--chat-size,13px);line-height:var(--chat-line,1.5385);letter-spacing:0;-webkit-font-smoothing:antialiased;
  color:var(--text);background:var(--paper);overflow-wrap:anywhere;user-select:text;-webkit-user-select:text;
}
.transcript > *{margin:0;min-width:0}
.transcript > :where(:not(:first-child)){margin-top:calc(var(--step)*4)}
.transcript > :is(.turn-elapsed,.turn-status)+:is(.tool-group,.thought),.transcript > .continues:not([hidden])+:is(.reply,.tool-group,.thought){margin-top:calc(var(--step)*2)}
.transcript :is(.prompt,.reply){position:relative}
.transcript .reply{display:flow-root;line-height:1.625}
.transcript .reply > :is(.tool-group,.tool-images){margin-top:calc(var(--step)*2)}
.transcript .prompt{display:flex;flex-direction:column;align-items:flex-end;gap:calc(var(--step)*.5)}
.transcript .prompt-bubble{
  background:var(--orca-chat-user-message,var(--orca-chat-user-surface,light-dark(color-mix(in srgb,var(--fg) 4%,var(--paper)),color-mix(in srgb,var(--fg) 7%,var(--paper)))));
  color:var(--strong);border:1px solid light-dark(var(--code-line),color-mix(in srgb,var(--fg) 6%,transparent));
  border-radius:14px;padding:calc(var(--step)*2.5) calc(var(--step)*3.5);width:fit-content;max-width:80%;box-sizing:border-box;margin-inline-start:auto
}
.transcript .prose{line-height:var(--chat-prose-line-height,var(--chat-line))}
.transcript :is(.prose,.request-body) :is(p,blockquote,li){white-space:normal}
.transcript :is(.prose,.request-body) p.plain-block{white-space:pre-wrap}
.transcript p.plain-block[data-wrapped]>span{display:inline-block;width:100%;vertical-align:top}
.transcript :is(p,ul,ol){margin:calc(var(--step)*2.5) 0}
.transcript :is(h1,h2,h3,h4,h5,h6){font-weight:600;line-height:inherit;font-size:inherit;margin:calc(var(--step)*3) 0 var(--step)}
.transcript :is(h1,h2,h3){line-height:1.25;margin-bottom:calc(var(--step)*2)}
.transcript :is(h1,h2){font-size:1.1428571429em;margin-top:calc(var(--step)*4)}
.transcript h1{font-size:1.2857142857em}.transcript h3{font-size:1.0714285714em}.transcript :is(b,strong){color:var(--orca-chat-bold-foreground,inherit);font-weight:600}
.transcript :is(p,h1,h2,h3,h4,h5,h6):first-child{margin-top:0}
.transcript p:last-child{margin-bottom:0}
.transcript :is(ul,ol){padding:0;margin-inline-start:calc(var(--step)*5)}
.transcript li:not(:last-child){margin-bottom:calc(var(--step)*.75)}
.transcript blockquote{margin:calc(var(--step)*3) 0;padding-inline-start:calc(var(--step)*3);border-inline-start:2px solid color-mix(in srgb,var(--line) 70%,transparent);color:var(--quiet)}
.transcript hr{border:0;border-top:1px solid var(--line);margin:calc(var(--step)*4) 0}
.transcript .prompt .folded{max-height:calc(var(--step)*44);overflow:hidden;mask-image:linear-gradient(black calc(100% - 28px),transparent)}
.transcript .prompt-fold{display:flex;margin:4px -6px -4px auto;font-size:var(--secondary-size)}
.transcript .message-actions{display:flex;align-items:center;gap:var(--step);width:fit-content;max-width:100%;user-select:none;color:var(--quiet)}
.transcript .reply .message-actions{margin-left:calc(var(--step)*-1.25);height:calc(var(--step)*5)}
.transcript .message-actions button{flex:none;color:var(--quiet);width:var(--message-action-size);height:var(--message-action-size);padding:0}
.transcript .message-actions time{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--secondary-size);line-height:1.333333;font-variant-numeric:tabular-nums}
@media (hover:hover){
  .transcript :is(.reply,.prompt)>.hover-strip{position:absolute;inset:100% 0 auto;width:auto;max-width:none;height:calc(var(--step)*4);opacity:0;pointer-events:none;transition:opacity .15s}
  .transcript .prompt>.hover-strip{justify-content:flex-end;padding-top:calc(var(--step)*2)}
  .transcript :is(.reply,.prompt):is(:hover,:has(:focus-visible))>.hover-strip{opacity:1;pointer-events:auto;z-index:10}
  .transcript .reply:has(>.hover-strip)+.unread{margin-top:calc(var(--step)*6)}
  .transcript .prompt:has(>.hover-strip)+.unread{margin-top:calc(var(--step)*7)}
}
@media(prefers-reduced-motion:reduce){.transcript .hover-strip{transition:none}}
.transcript button.md-link{display:inline;padding:0;white-space:normal;word-break:normal;overflow-wrap:anywhere;text-align:inherit;vertical-align:baseline;color:var(--orca-chat-link,light-dark(#205fa5,#8abafa));font:inherit;text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-underline-offset:.25em}
.transcript button.md-file{color:var(--chat-link,var(--orca-chat-link,light-dark(#094d9c,#8abafa)));user-select:text;border-radius:3px}
.transcript button.md-file svg{vertical-align:-.12em;width:1em;height:1em;margin-inline-end:.18em}
.transcript button.md-file:hover{text-decoration-color:currentColor}
.transcript button.md-file:focus-visible{outline-offset:2px}
.transcript button[data-file-href][aria-busy]{cursor:progress}
.transcript .changed-files{font-size:var(--secondary-size);color:var(--quiet);min-width:0}
.transcript .changed-title{margin-bottom:var(--step);font-weight:500}
.transcript .file-row{display:flex;align-items:center;justify-content:flex-start;gap:calc(var(--step)*1.5);min-height:calc(var(--step)*6);padding:0 var(--step);min-width:0;width:100%;color:var(--text);font:var(--secondary-size)/1.5 var(--code-font)}
.transcript .file-row svg{width:calc(var(--step)*3.5);height:calc(var(--step)*3.5);color:var(--quiet)}
.transcript .file-badge{width:20px;height:20px;flex:none;display:grid;place-items:center;border-radius:4px;background:var(--code-bg)}
.transcript .file-type{margin-left:auto;color:var(--quiet)}
.transcript .file-row .file-name{flex:0 1 auto}
.transcript .file-directory{flex:1 3 0;text-align:left;color:var(--quiet);direction:rtl;unicode-bidi:plaintext}
.transcript .file-type{font-family:var(--chat-font)}
.transcript ::selection{background:var(--orca-chat-selection,color-mix(in srgb,var(--orca-chat-link,light-dark(#3280cc,#73b6ff)) 28%,var(--bg)));color:var(--fg)}
.transcript .syntax-comment{color:var(--muted);font-style:italic}
.transcript .syntax-key{color:light-dark(#9a2452,#fca0bb)}
.transcript .syntax-string{color:light-dark(#0f6358,#92d4b8)}
.transcript .syntax-name{color:light-dark(#6241a1,#c7a9fc)}
.transcript .syntax-number{color:light-dark(#1a5ea9,#92c5ff)}
.transcript .md-block,.transcript .md-table{margin-block:calc(var(--step)*3);border-radius:10px;border:1px solid var(--code-line);min-width:0;overflow:auto}
.transcript .md-block{background:var(--code-bg)}
.transcript .md-bar{display:flex;gap:6px;padding:4px 8px 2px 12px;font:inherit;font-size:.923em;align-items:center;justify-content:space-between;color:var(--muted)}
.transcript .md-bar button{flex:none;border:0;border-radius:5px;color:inherit;background:none;font:inherit;cursor:pointer;padding:2px 5px}
.transcript .md-bar button:hover{color:var(--fg);background:color-mix(in srgb,var(--fg) 5%,transparent)}
.transcript :is(summary,button):focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.transcript :is(code,pre){font-family:var(--code-font,ui-monospace);font-size:var(--code-size,12px)}
.transcript :not(pre)>code{padding:1px 5px;border:1px solid var(--orca-chat-inline-code-border,light-dark(color-mix(in srgb,var(--fg) 9%,transparent),color-mix(in srgb,var(--fg) 8%,transparent)));border-radius:6px;background:var(--orca-chat-inline-code,light-dark(color-mix(in srgb,var(--fg) 4%,var(--paper)),color-mix(in srgb,var(--fg) 6%,transparent)));color:var(--orca-chat-inline-code-foreground,color-mix(in srgb,var(--fg) 85%,var(--paper)))}
.transcript pre{padding:2px 14px 12px;line-height:1.333333;margin:0;overflow:auto;white-space:pre;tab-size:2}
.transcript table{border-collapse:separate;border-spacing:0;width:100%;font-size:.928571em;line-height:1.5;text-align:start}
.transcript :is(td,th){text-align:start;padding:6px 10px;border-inline-end:1px solid var(--line);border-bottom:1px solid var(--line);min-width:calc(var(--step)*18)}
.transcript th{background:var(--hover);font-weight:600}
.transcript tr > :last-child{border-inline-end:0}
.transcript tbody tr:last-child td{border-bottom:0}
.transcript :is(.notice,.tool-group,.thought,.chat-request,.context-clear){color:var(--quiet)}
.transcript .answer-receipt{font-size:12px;color:var(--quiet);padding-left:9px;border-left:2px solid var(--line);margin:5px 0;white-space:pre-wrap}
.transcript .history-note{text-align:center;font-size:var(--secondary-size)}
.transcript small{display:block;font-size:var(--secondary-size);color:var(--quiet);margin-top:var(--step)}
.transcript .system-error{display:flex;align-items:flex-start;gap:calc(var(--step)*2);white-space:pre-wrap;border:1px solid var(--line);background:color-mix(in oklab,var(--orca-muted,var(--hover)) 20%,transparent);border-radius:8px;padding:calc(var(--step)*3);color:var(--danger)}
.transcript .system-error > span{min-width:0;flex:1}
.transcript .context-clear{display:flex;align-items:center;gap:calc(var(--step)*3);padding-block:calc(var(--step)*2);font-size:var(--secondary-size);line-height:1.333333}
.transcript .context-clear:before,.transcript .context-clear:after{content:"";height:1px;flex:1;background:var(--line)}
.transcript .unread{display:flex;align-items:center;gap:12px;margin:16px 0;pointer-events:none;font-size:.846em;font-weight:600;letter-spacing:.05em;color:var(--orca-chat-unread,light-dark(#205fa5,#8abafa))}
.transcript .unread:after{content:"";height:1px;flex:1;background:currentColor;opacity:.5}
.transcript svg{flex:none;width:calc(var(--step)*3.5);height:calc(var(--step)*3.5);fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.transcript .system-error svg,.transcript .working svg{width:calc(var(--step)*4);height:calc(var(--step)*4)}
.transcript .system-error svg{margin-top:calc(var(--step)*.5)}
.transcript summary,.transcript .tool-line,.transcript .working{display:flex;align-items:center;min-height:calc(var(--step)*6);gap:calc(var(--step)*1.5);border-radius:8px;line-height:1.625}
.transcript summary{padding-block:calc(var(--step)*.5);cursor:pointer}
.transcript summary::-webkit-details-marker{display:none}
.transcript .tool-group > summary{align-items:flex-start}
.transcript .tool-group > summary svg{margin-top:calc((1lh - var(--step)*3.5)/2)}
.transcript .tool-group > summary .tool-done{width:calc(var(--step)*3);height:calc(var(--step)*3);margin-top:calc((1lh - var(--step)*3)/2)}
.transcript .tool-title{min-width:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.transcript .live .tool-title{flex-shrink:0;color:var(--text);max-width:72%}
.transcript summary:hover :is(.tool-title,.tool-count),.transcript .tool-line:hover,.transcript .thought summary:hover,.transcript .chat-request .clip,.transcript .request-body,.transcript .tool-target{color:var(--text)}
.transcript :is(.tool-count,.tool-latest,.tool-state){font-size:var(--secondary-size);line-height:calc(var(--chat-size)*1.625);white-space:nowrap}
.transcript .tool-count,.transcript .tool-state{flex:none;font-variant-numeric:tabular-nums}
.transcript .tool-latest{min-width:0;overflow:hidden;text-overflow:ellipsis}
.transcript .tool-log{margin:calc(var(--step)*.5) 0 0 calc(var(--step)*1.75);padding-inline-start:calc(var(--step)*3.25);border-inline-start:1px solid var(--code-line)}
.transcript .tool-line{min-height:calc(var(--step)*6.5);padding:0;line-height:var(--chat-line)}
.transcript .tool-state,.transcript .tool-entry > summary svg:last-child{margin-left:auto}
.transcript .tool-entry .tool-state+svg:last-child{margin-left:0}
.transcript .tool-failed svg:first-child{color:color-mix(in srgb,var(--danger) 70%,transparent)}
.transcript .tool-failed .tool-state{color:var(--danger)}
.transcript .tool-detail{padding:calc(var(--step)*2);margin:var(--step) 0 var(--step) calc(var(--step)*5);max-height:calc(var(--step)*64);overflow:auto;border-radius:10px;border:1px solid var(--code-line);color:var(--text);background:var(--code-bg);white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin}
.transcript :is(.thought,.chat-request) > summary svg:last-child{opacity:0}
.transcript :is(.thought,.chat-request) > summary:is(:hover,:focus-visible) svg:last-child{opacity:1}
.transcript :is(.thought,.chat-request,.tool-entry)[open] > summary svg:last-child{opacity:1;transform:rotate(90deg)}
.transcript .chat-request[open] summary .clip{display:none}
.transcript .request-label{flex-shrink:0;max-width:80%}
.transcript .request-body,.transcript .thought .prose{padding-inline-start:calc(var(--step)*5.5);max-height:calc(var(--step)*80);overflow:auto;scrollbar-width:thin}
.transcript .thought .prose{margin-top:var(--step)}
.transcript :is(.turn-elapsed,.turn-status){display:flex;align-items:center;min-height:calc(var(--step)*6);font-variant-numeric:tabular-nums;color:var(--quiet)}
.transcript .turn-status{width:100%;padding:0;gap:var(--step);justify-content:flex-start}
.transcript button.turn-status:enabled:hover{color:var(--strong);background:transparent}
.transcript .turn-status[aria-expanded=true] svg{transform:rotate(90deg)}
.transcript .working-spinner{display:inline-flex;flex:none;color:var(--quiet)}
.transcript .working-spinner svg:first-child{display:none}
@keyframes grid-request-pulse{0%,100%{opacity:1}50%{opacity:.5}}
@keyframes grid-chat-pulse{
  0%,97.9165%,100%{opacity:1}
  2.0835%,93.75%{opacity:.993}
  6.25%,89.5835%{opacity:.97}
  10.4165%,85.4165%{opacity:.932}
  14.5835%,81.25%{opacity:.881}
  18.75%,77.0835%{opacity:.818}
  22.9165%,72.9165%{opacity:.75}
  27.0835%,68.75%{opacity:.682}
  31.25%,64.5835%{opacity:.619}
  35.4165%,60.4165%{opacity:.568}
  39.5835%,56.25%{opacity:.53}
  43.75%,52.0835%{opacity:.507}
  47.9165%{opacity:.5}
}
@keyframes grid-chat-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:no-preference){
  .transcript .working-spinner svg:first-child{display:block}
  .transcript .working-spinner svg:last-child{display:none}
  .transcript .live .tool-title{animation:grid-chat-pulse 2s steps(1,end) infinite}
  .transcript .request-label.live{animation:grid-request-pulse 2s cubic-bezier(.4,0,.6,1) infinite}
  .transcript .working-spinner{animation:grid-chat-spin 1s steps(12) infinite}
}
`;

// editor/view.ts
var paths = {
  branch: "M6 3v12 M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M18 9a9 9 0 0 1-9 9",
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
  search: "M19 19l-4-4 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0"
};
function icon(key2) {
  return glyph(paths[key2]);
}
function button(label2, css, glyph3) {
  const b = element("button", css);
  b.type = "button";
  b.title = label2;
  b.setAttribute("aria-label", label2);
  if (glyph3) b.append(icon(glyph3));
  else b.textContent = label2;
  return b;
}
function sameSessionLabels(a, b) {
  return a.id === b.id && a.title === b.title && a.project === b.project && a.workspace === b.workspace && a.projectId === b.projectId && a.workspaceId === b.workspaceId && a.disambiguator === b.disambiguator && a.sidebarOrder === b.sidebarOrder && a.agent === b.agent;
}
function title(s) {
  return s.title || s.workspace || s.agent || "채팅";
}
function subtitle(s) {
  return [s.project, s.workspace, s.agent].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ");
}
function dot(state) {
  const n = element("span", "dot");
  n.dataset.state = state;
  n.title = statusLabel(state);
  return n;
}
function keepFocus(fallback) {
  const before = document.activeElement;
  return () => {
    const usable2 = before instanceof HTMLElement && before !== document.body && before.checkVisibility();
    (usable2 ? before : fallback)?.focus({ preventScroll: true });
  };
}
function arrange(parent2, children) {
  const keep = new Set(children);
  let child = parent2.firstElementChild;
  while (child) {
    const next = child.nextElementSibling;
    if (!keep.has(child)) child.remove();
    child = next;
  }
  child = parent2.firstElementChild;
  for (const item of children) {
    if (item === child) child = child.nextElementSibling;
    else parent2.insertBefore(item, child);
  }
}
function style(extras) {
  const css = element("style");
  css.textContent = `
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
 ` + transcriptCss + extras + "}";
  document.head.append(css);
}

// editor/find.ts
var perHighlight = 400;
var searchDelay = 220;
var segments = ".prose, .request-body, .system-error, .tool-entry, .tool-log > div.tool-line, .agent-step .tool-detail, .agent-step .agent-verb";
function afterDelay(signal, run) {
  const timer = setTimeout(run, searchDelay);
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
}
function fold(s) {
  return s.replace(/[‘’‚‛′‵‹›＇]/g, "'").replace(/[“”„‟″‶«»＂]/g, '"');
}
function findExpression(query) {
  return new RegExp(fold(query).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
}
function scan(container, entries, query) {
  const pattern = findExpression(query);
  const rows = new Map(
    entries.flatMap((entry) => entry.itemId ? [[entry.itemId, entry]] : [])
  );
  const found = [];
  function add(root2, key2, text2, selector, node) {
    const value = fold(text2);
    pattern.lastIndex = 0;
    for (let m = pattern.exec(value); m; m = pattern.exec(value)) {
      if (found.length === 2e4) return;
      found.push({ root: root2, key: key2, offset: m.index, length: m[0].length, selector, text: node });
    }
  }
  for (const root2 of container.querySelectorAll(segments)) {
    if (found.length === 2e4) break;
    if (root2.closest("[data-agent-stale]")) continue;
    const key2 = root2.closest("[data-item-id],[data-message-id]")?.dataset;
    const id = key2?.itemId ?? key2?.messageId ?? "";
    const row = rows.get(id);
    if (root2.classList.contains("tool-entry")) {
      const summary2 = root2.querySelector("summary");
      if (summary2) add(root2, id, summary2.textContent ?? "", "summary");
      const details = root2.querySelectorAll("pre.tool-detail");
      if (row?.output || details.length > (row?.detail ? 1 : 0)) {
        add(
          root2,
          id,
          details[details.length - 1]?.textContent ?? row?.output ?? "",
          "pre.tool-detail:last-of-type"
        );
      }
    } else {
      const walk = document.createTreeWalker(root2, NodeFilter.SHOW_TEXT);
      let lastRun;
      for (let n = walk.nextNode(); n && found.length < 2e4; n = walk.nextNode()) {
        const parent2 = n.parentElement;
        if (!parent2 || parent2.closest(".md-bar,style,script")) continue;
        const run = parent2.closest("code,p.plain-block");
        if (!run) add(parent2, id, n.data, void 0, n);
        else if (run !== lastRun) {
          lastRun = run;
          add(run, id, run.textContent ?? "");
        }
      }
    }
  }
  return found;
}
function asRange(hit) {
  const node = hit.selector ? hit.root.querySelector(hit.selector) : hit.root;
  if (!node?.isConnected) return;
  const range = document.createRange();
  if (hit.text) {
    if (!hit.text.isConnected || hit.text.length < hit.offset + hit.length) return;
    range.setStart(hit.text, hit.offset);
    range.setEnd(hit.text, hit.offset + hit.length);
    return range;
  }
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let at = 0, started = false;
  for (let text2 = walk.nextNode(); text2; text2 = walk.nextNode()) {
    const end = at + (text2.textContent?.length ?? 0);
    if (!started && hit.offset < end) {
      range.setStart(text2, hit.offset - at);
      started = true;
    }
    if (started && hit.offset + hit.length <= end) {
      range.setEnd(text2, hit.offset + hit.length - at);
      return range;
    }
    at = end;
  }
}
function unfold(root2) {
  const hidden = root2.closest("[hidden]");
  if (hidden) {
    for (let prev = hidden.previousElementSibling; prev; prev = prev.previousElementSibling) {
      if (prev.matches("button.turn-status")) {
        if (prev.getAttribute("aria-expanded") === "false") prev.click();
        break;
      }
    }
  }
  root2.closest(".folded")?.parentElement?.querySelector(".prompt-fold")?.click();
  for (let p = root2; p; p = p.parentElement)
    if (p instanceof HTMLDetailsElement) p.open = true;
}
function center(range, root2, viewport) {
  if (!root2.isConnected || !viewport.contains(root2)) return;
  for (let parent2 = root2; parent2; parent2 = parent2.parentElement) {
    if (parent2.scrollHeight > parent2.clientHeight || parent2.scrollWidth > parent2.clientWidth) {
      const at = range?.getBoundingClientRect() ?? root2.getBoundingClientRect();
      const edge = parent2.getBoundingClientRect();
      if (at.height && parent2.clientHeight && parent2.scrollHeight > parent2.clientHeight)
        parent2.scrollTop += at.top + at.height / 2 - edge.top - parent2.clientHeight / 2;
      if (at.width && parent2.scrollWidth > parent2.clientWidth && (at.left < edge.left || at.right > edge.right))
        parent2.scrollLeft += at.left - edge.left - parent2.clientWidth / 3;
    }
    if (parent2 === viewport) break;
  }
}
function createFind(stream, read2, leaveBottom, showLoadedHistory) {
  const trigger = button("대화 찾기 (⌘F)", "icon find-trigger", "search");
  const bar = element("div", "find-dock");
  const line2 = element("div", "find-bar");
  line2.setAttribute("role", "search");
  const input = element("input");
  input.type = "text";
  input.placeholder = "대화 찾기";
  input.maxLength = 512;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "대화 찾기");
  const count = element("span", "find-count");
  count.setAttribute("role", "status");
  const prev = button("이전 결과 (⇧Enter)", "icon");
  prev.replaceChildren(glyph("m6 15 6-6 6 6"));
  const next = button("다음 결과 (Enter)", "icon", "down");
  const close = button("찾기 닫기 (Esc)", "icon", "close");
  const archive = element("div", "find-archive");
  const live = button("현재 대화로 돌아가기", "find-return", "down");
  live.append("현재 대화로 돌아가기");
  const history = element("div", "find-history");
  archive.append(live, history);
  archive.hidden = bar.hidden = true;
  line2.append(input, count, prev, next, close);
  bar.append(line2, archive);
  const controller = new AbortController();
  const signal = controller.signal;
  const highlights = /* @__PURE__ */ new Map();
  let hits = [], local = -1, before = 0, old = -1, scope;
  let request2;
  let pending;
  let agents;
  const failedAgents = /* @__PURE__ */ new Map();
  let cancelPaint;
  let resting2 = false, partial2 = false;
  let prior;
  function clear() {
    cancelPaint?.();
    cancelPaint = void 0;
    for (const [layer, ranges] of highlights) for (const range of ranges) layer.delete(range);
    highlights.clear();
    stream.querySelector(".find-focus")?.classList.remove("find-focus");
  }
  function mark(name2, ranges) {
    if (!globalThis.CSS?.highlights || !globalThis.Highlight) return;
    let layer = CSS.highlights.get(name2);
    if (!layer) {
      layer = new Highlight();
      CSS.highlights.set(name2, layer);
    }
    for (const range of ranges) layer.add(range);
    highlights.set(layer, ranges);
  }
  function label2() {
    const total2 = before + hits.length;
    const pos = old >= 0 ? old : local >= 0 ? before + local : -1;
    const amount = total2.toLocaleString() + (hits.length === 2e4 ? "+" : "");
    const waiting4 = !!pending || !!agents && old < 0 && !hits.length;
    const incomplete = partial2 || !!agents || failedAgents.size > 0;
    count.textContent = !input.value.trim() ? "" : waiting4 ? "검색 중…" : (pos + 1).toLocaleString() + " / " + amount + (incomplete ? "*" : "");
    count.title = incomplete ? "불러온 대화만 검색했어요." : "";
    prev.disabled = next.disabled = total2 === 0 || waiting4;
  }
  function draw2(items, i, viewport, scroll) {
    clear();
    const hit = items[i];
    if (!hit) return;
    if (scroll) unfold(hit.root);
    const position2 = () => {
      cancelPaint = void 0;
      if (bar.hidden || !hit.root.isConnected) return;
      const current = asRange(hit);
      const start2 = Math.max(0, i - Math.floor(perHighlight / 2));
      const ranges = items.slice(start2, start2 + perHighlight).filter((x) => x !== hit).map(asRange).filter((r) => !!r);
      mark("grid-find-hit", ranges);
      if (current && globalThis.CSS?.highlights) mark("grid-find-active", [current]);
      else hit.root.classList.add("find-focus");
      if (scroll) center(current, hit.root, viewport);
    };
    if (scroll && hit.selector?.startsWith("pre")) {
      const timer = setTimeout(position2, 24);
      cancelPaint = () => clearTimeout(timer);
    } else {
      const frame2 = requestAnimationFrame(position2);
      cancelPaint = () => cancelAnimationFrame(frame2);
    }
  }
  function hideArchive() {
    old = -1;
    history.replaceChildren();
    history.classList.remove("transcript");
    archive.hidden = true;
    stream.removeAttribute("inert");
  }
  function select2(i) {
    cancelArchive();
    hideArchive();
    local = i;
    label2();
    if (hits[i]) leaveBottom();
    draw2(hits, i, stream, true);
  }
  function showPage(page) {
    history.replaceChildren();
    for (const row of page.entries) {
      const article = element("article", row.role === "user" ? "prompt" : "reply");
      article.dataset.itemId = row.itemId;
      const prose2 = element("div", "prose");
      markdown(prose2, row.text);
      for (const link of prose2.querySelectorAll(".md-file"))
        link.replaceWith(link.textContent ?? "");
      if (row.role === "user") {
        const bubble = element("div", "prompt-bubble");
        bubble.append(prose2);
        article.append(bubble);
      } else article.append(prose2);
      history.append(article);
    }
    history.classList.add("transcript");
    archive.hidden = false;
    stream.setAttribute("inert", "");
    history.scrollTop = history.scrollHeight;
    const matches = scan(history, [], input.value);
    const targets = matches.filter((x) => x.key === page.itemId);
    if (targets.length)
      draw2(matches, matches.indexOf(targets[page.occurrence] ?? targets[0]), history, true);
    else count.title = "본문 일부가 생략되어 이 메시지에서 강조할 수 없어요.";
  }
  function cancelArchive() {
    pending?.controller.abort();
    pending = void 0;
  }
  function search(index) {
    if (!request2 || resting2) return;
    cancelArchive();
    const controller2 = new AbortController();
    const input2 = index === void 0 ? request2 : { ...request2, index };
    pending = { controller: controller2, index };
    label2();
    if (index === void 0)
      afterDelay(controller2.signal, () => readArchive(input2, controller2.signal));
    else void readArchive(input2, controller2.signal);
  }
  async function readArchive(input2, signal2) {
    const { index } = input2;
    try {
      const answer = await orca.plugin.request("grid.find", input2, { signal: signal2 });
      if (signal2.aborted || read2().scope !== scope || bar.hidden) return;
      before = answer.count;
      partial2 = false;
      pending = void 0;
      if (answer.window && index !== void 0) {
        old = index;
        showPage(answer.window);
      } else if (!hits.length && !agents && before && index === void 0)
        return search(before - 1);
      else if (index !== void 0) select2(hits.length ? 0 : -1);
      label2();
    } catch {
      if (signal2.aborted || bar.hidden) return;
      partial2 = true;
      pending = void 0;
      before = 0;
      select2(local);
      if (!hits.length && !agents) count.textContent = "검색 실패";
    }
  }
  function move(delta) {
    if (next.disabled) return;
    const n = before + hits.length;
    if (!n) return;
    const at = old >= 0 ? old : before + local;
    const i = (at + n + delta) % n;
    if (i < before) search(i);
    else select2(i - before);
  }
  function stopAgents() {
    agents?.abort();
    agents = void 0;
    releaseAgentSearch(stream);
  }
  function searchAgents() {
    if (agents) return;
    for (const [panel, version2] of failedAgents)
      if (!stream.contains(panel) || panel.dataset.agentPending !== version2)
        failedAgents.delete(panel);
    const panels = [];
    for (const panel of stream.querySelectorAll(".agent-log[data-agent-pending]"))
      if (!failedAgents.has(panel)) panels.push([panel, panel.dataset.agentPending]);
    if (!panels.length) return;
    agents = new AbortController();
    const { signal: signal2 } = agents;
    async function loadNext() {
      while (!signal2.aborted && panels.length && read2().scope === scope) {
        const [panel, version2] = panels.pop();
        if (!stream.contains(panel) || panel.dataset.agentPending !== version2) continue;
        try {
          await loadAgentSearch(panel, signal2);
        } catch {
          if (!signal2.aborted) failedAgents.set(panel, version2);
        }
      }
    }
    afterDelay(signal2, async () => {
      await Promise.all([loadNext(), loadNext()]);
      if (signal2.aborted) return;
      agents = void 0;
      update("agents");
    });
  }
  function update(change = "stream") {
    if (bar.hidden || resting2) return;
    const state = read2();
    if (!state.id || scope !== state.scope) {
      input.value = "";
      dismiss(false);
      return;
    }
    const query = input.value;
    const active3 = !!query.trim();
    const reset = change === "query";
    if (reset) failedAgents.clear();
    if (active3) searchAgents();
    else if (reset || agents) stopAgents();
    const prior2 = hits[local];
    hits = active3 ? scan(stream, state.entries, query) : [];
    let first;
    if (active3 && state.older && state.scope) {
      for (const { sequence } of state.entries) {
        if (sequence === void 0 || !Number.isFinite(sequence)) continue;
        if (first === void 0 || sequence < first) first = sequence;
      }
    }
    if (reset || old < 0 && first !== request2?.before) {
      cancelArchive();
      hideArchive();
      before = 0;
      request2 = first !== void 0 && state.scope ? { id: state.id, query, scope: state.scope, before: first } : void 0;
      partial2 = active3 && state.older && !request2;
      if (request2?.before) search();
    }
    const mounted2 = prior2 && (prior2.text ?? prior2.root).isConnected;
    const found = prior2 && !reset ? hits.findIndex(
      (hit) => (mounted2 ? hit.root === prior2.root && hit.text === prior2.text : hit.key === prior2.key) && hit.offset === prior2.offset && hit.selector === prior2.selector
    ) : -1;
    local = found >= 0 ? found : hits.length - 1;
    if (old < 0) {
      const reveal = reset || !prior2 && (change !== "stream" || !!agents);
      if (reveal && hits.length) leaveBottom();
      draw2(hits, local, stream, reveal);
      const ready = change === "agents" || change === "wake" && !agents;
      if (ready && !pending && !hits.length && before) search(before - 1);
    }
    label2();
  }
  function open() {
    if (resting2 || !read2().id) return;
    if (bar.hidden) {
      showLoadedHistory();
      if (scope !== read2().scope) input.value = "";
      prior = document.activeElement instanceof HTMLElement ? document.activeElement : void 0;
      bar.hidden = false;
      bar.parentElement?.classList.add("searching");
      scope = read2().scope;
      trigger.setAttribute("aria-expanded", "true");
      const selected = document.getSelection();
      if (selected?.anchorNode && stream.contains(selected.anchorNode) && selected.toString().trim())
        input.value = selected.toString().slice(0, 512);
      update("query");
    }
    input.focus({ preventScroll: true });
    input.select();
  }
  function dismiss(restore3 = true) {
    cancelArchive();
    stopAgents();
    failedAgents.clear();
    clear();
    hideArchive();
    bar.hidden = true;
    bar.parentElement?.classList.remove("searching");
    trigger.setAttribute("aria-expanded", "false");
    hits = [];
    request2 = void 0;
    if (restore3 && read2().active)
      (prior?.isConnected ? prior : stream).focus({ preventScroll: true });
    prior = void 0;
  }
  trigger.onclick = () => bar.hidden ? open() : dismiss();
  close.onclick = () => dismiss();
  live.onclick = () => dismiss();
  prev.onclick = () => move(-1);
  next.onclick = () => move(1);
  input.oninput = (e) => {
    if (!e.isComposing) update("query");
  };
  input.addEventListener("compositionend", () => update("query"));
  stream.addEventListener("agentloaded", () => {
    if (!agents && input.value.trim()) update("agents");
  }, { signal });
  bar.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    } else if (e.key === "Enter" && !gridKeysHeld(e) && e.target === input) {
      e.preventDefault();
      move(e.shiftKey ? -1 : 1);
    }
  };
  document.addEventListener(
    "keydown",
    (e) => {
      if (!e.isTrusted || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || e.code !== "KeyF" || !read2().active)
        return;
      if (e.target instanceof Element && e.target.closest(".file-pane,.session-rail") || document.querySelector("dialog[open],.picker,.layout-menu,.file-menu"))
        return;
      e.preventDefault();
      e.stopPropagation();
      open();
    },
    { capture: true, signal }
  );
  return {
    button: trigger,
    bar,
    open,
    update: () => update(),
    rest() {
      if (resting2) return;
      resting2 = true;
      if (bar.hidden) return;
      stopAgents();
      pending?.controller.abort();
      const selected = old < 0 ? hits[local] : void 0;
      if (old < 0) clear();
      hits = selected && (selected.text ?? selected.root).isConnected ? [selected] : [];
      local = hits.length - 1;
    },
    wake() {
      if (!resting2) return;
      resting2 = false;
      update("wake");
      if (pending?.controller.signal.aborted) search(pending.index);
    },
    dispose() {
      controller.abort();
      dismiss(false);
    }
  };
}
var findCss = `
.body.searching{display:flex;flex-direction:column}
.body.searching>.transcript{width:100%;min-height:0;flex:1}
.find-dock{flex:none;z-index:3}
.find-bar{display:flex;align-items:center;gap:3px;min-width:0;height:36px;padding:4px 6px;border-bottom:1px solid var(--line);background:var(--bg)}
.find-bar input{flex:1;width:0;min-width:0;padding:2px 6px;font-size:13px;border-radius:6px;height:26px;border:1px solid var(--line)}
.find-bar input:focus{border-color:var(--accent)}
.find-bar .icon{flex:none;width:23px;height:23px;justify-content:center;padding:0}
.find-count{color:var(--muted);white-space:nowrap;font-size:11px;font-variant-numeric:tabular-nums}
.find-archive{display:flex;position:absolute;inset:36px 0 0;background:var(--bg);flex-direction:column;min-height:0;z-index:3}
.find-archive .find-return{color:var(--muted);border-radius:0;font-size:12px;flex:none}
.find-archive .find-history{flex:1;width:100%;min-height:0;padding-block:1rem}
.find-focus{outline:1px solid var(--accent);outline-offset:1px}
::highlight(grid-find-hit){background-color:light-dark(#fef1b4,#59481a)}
::highlight(grid-find-active){background-color:light-dark(#ffbc66,#965723);text-decoration:underline}
@container(max-width:310px){.find-bar .icon{width:19px}}
`;

// editor/backup.ts
function fail(code = "unavailable") {
  throw Object.assign(Error(code), { code });
}
async function request(input, slot = requestSlot) {
  try {
    await slot();
    const result = await orca.plugin.request("grid.backup", input);
    return result ?? fail();
  } catch (error) {
    const code = error?.code;
    fail(
      code === "conflict" || code === "too_large" || code === "not_permitted" ? code : void 0
    );
  }
}
async function listBackups(kind) {
  const { identities } = await request({ action: "list", kind });
  if (!Array.isArray(identities) || !identities.every((v) => typeof v === "string")) fail();
  return identities;
}
function sameDraft(a, b) {
  return a.value === b.value && a.metadata === b.metadata;
}
function batch() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { resolve, reject, promise };
}
var maxBackupBytes = 512 * 1024;
var chunkBytes = 30 * 1024;
var autosaveMs = 180;
async function store(location2, before, draft, admission) {
  const { revision: revision2 } = before;
  if (draft.value === void 0) return request({ ...location2, action: "clear", revision: revision2 });
  const bytes = new TextEncoder().encode(draft.value);
  if (bytes.byteLength > maxBackupBytes) fail("too_large");
  if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== draft.value) fail();
  const priority2 = location2.kind !== "chat" ? void 0 : admission === "reserved" ? () => Promise.resolve() : () => frameBudget.draftSlot(admission === "send");
  if (bytes.length > chunkBytes && before.value !== void 0) {
    const old = new TextEncoder().encode(before.value);
    let start2 = 0, end = old.length, stop = bytes.length;
    while (start2 < end && start2 < stop && old[start2] === bytes[start2]) start2++;
    while (end > start2 && stop > start2 && old[end - 1] === bytes[stop - 1]) {
      end--;
      stop--;
    }
    if (stop - start2 <= chunkBytes) {
      return request(
        {
          ...location2,
          action: "splice",
          revision: revision2,
          start: start2,
          end,
          content: base64(bytes.slice(start2, stop).buffer),
          ...draft.metadata !== void 0 ? { metadata: draft.metadata } : {}
        },
        priority2
      );
    }
  }
  const nonce = newId();
  const slot = priority2 && bytes.length <= chunkBytes ? priority2 : frameBudget.requestSeries();
  for (let offset = 0; offset <= bytes.length; offset += chunkBytes) {
    const chunk = bytes.slice(offset, offset + chunkBytes);
    const reply = await request(
      {
        ...location2,
        action: "write",
        revision: revision2,
        nonce,
        size: bytes.length,
        offset,
        content: base64(chunk.buffer),
        ...draft.metadata !== void 0 ? { metadata: draft.metadata } : {}
      },
      slot
    );
    if (reply.received !== offset + chunk.length) fail();
    if (reply.received === bytes.length) return reply;
  }
  fail();
}
var dirty = /* @__PURE__ */ new Set();
function flushVisibleDrafts() {
  for (const flush of dirty) void flush().catch(() => {
  });
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushVisibleDrafts);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushVisibleDrafts();
  });
}
function backupFor(kind, identity) {
  const location2 = { kind, identity };
  let disk;
  let unconfirmed;
  let conflicted = false;
  let reading;
  let latest;
  let pending;
  let timer;
  let lastEdit = 0;
  let writing;
  let last = Promise.resolve();
  async function load5() {
    const { revision: revision2, content, metadata, persistent } = await request({ ...location2, action: "read" });
    if (typeof revision2 !== "string" || !revision2 || content !== void 0 && typeof content !== "string" || metadata !== void 0 && (typeof metadata !== "string" || content === void 0)) fail();
    const value = content === void 0 ? void 0 : new TextDecoder("utf-8", { ignoreBOM: true, fatal: true }).decode(
      Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
    );
    return { revision: revision2, value, metadata, persistent: persistent === true };
  }
  function initial() {
    return reading ??= load5().finally(() => {
      reading = void 0;
    });
  }
  function conflict() {
    conflicted = true;
    fail("conflict");
  }
  async function confirmPendingWrite(attempted) {
    const saved = await load5();
    unconfirmed = void 0;
    if (sameDraft(saved, attempted) && (!disk?.persistent || saved.persistent)) {
      disk = saved;
      return true;
    }
    if (saved.revision !== disk?.revision) conflict();
    return false;
  }
  async function commit(queued, admission) {
    if (conflicted) fail("conflict");
    if (unconfirmed) await confirmPendingWrite(unconfirmed);
    if (!disk) {
      const saved = await initial();
      if (saved.value !== void 0) conflict();
      disk = saved;
    }
    const draft = "build" in queued ? { value: await queued.build(), metadata: queued.metadata } : queued;
    if (latest === queued) latest = draft;
    if (sameDraft(disk, draft)) return;
    for (let retry = false; ; retry = true) {
      try {
        const { revision: revision2, persistent } = await store(location2, disk, draft, admission);
        if (typeof revision2 !== "string" || !revision2) fail();
        disk = { ...draft, revision: revision2, persistent: persistent === true };
        return;
      } catch (error) {
        if (errorCode(error) === "conflict") {
          if (retry || kind !== "chat" || disk.value !== void 0) conflict();
          const saved = await load5();
          if (saved.value !== void 0 || saved.persistent !== disk.persistent || saved.revision === disk.revision) conflict();
          disk = saved;
          if (latest !== draft) fail("conflict");
          if (admission === "reserved") admission = void 0;
          continue;
        }
        if (errorCode(error) !== "unavailable") throw error;
        unconfirmed = draft;
        if (!await confirmPendingWrite(draft)) throw error;
        return;
      }
    }
  }
  function flush() {
    const job = pending, draft = latest;
    if (!job || !draft) return last;
    clearTimeout(timer);
    dirty.delete(flush);
    pending = void 0;
    const save = () => commit(draft, job.admission);
    const work = writing ? writing.then(save, save) : save();
    writing = work;
    last = job.promise;
    work.then(job.resolve, job.reject).finally(() => {
      if (writing === work) writing = void 0;
    });
    return last;
  }
  function write2(value, metadata, pendingSend = false) {
    if (typeof value === "function") {
      let result;
      latest = { build: () => result ??= Promise.resolve().then(value), metadata };
    } else latest = { value, metadata: value === void 0 ? void 0 : metadata };
    if (kind === "chat" && disk && !pending && !writing && !unconfirmed && !conflicted && !pendingSend && "value" in latest && sameDraft(latest, disk)) {
      last = Promise.resolve();
      return last;
    }
    lastEdit = performance.now();
    if (!pending) {
      const job = batch();
      pending = job;
      dirty.add(flush);
      const save = async () => {
        if (pending !== job) return;
        const small = () => !!disk?.value && !!latest && "value" in latest && !!latest.value && latest.value.length * 3 <= chunkBytes && !sameDraft(latest, disk);
        if (kind === "chat" && !unconfirmed && !conflicted && small()) {
          let reserved2 = false;
          await requestSlot(() => {
            reserved2 = pending === job && small();
            return reserved2;
          });
          if (pending !== job) return;
          if (reserved2 && small()) job.admission = "reserved";
        }
        void flush().catch(() => {
        });
      };
      const first = lastEdit;
      const due = () => {
        if (kind === "chat" && lastEdit > first && frameBudget.canBatchDraft()) {
          const wait = Math.min(first + 2 * autosaveMs, lastEdit + autosaveMs) - performance.now();
          if (wait > 0) {
            timer = setTimeout(due, Math.ceil(wait));
            return;
          }
        }
        if (writing) void writing.then(save, save);
        else save();
      };
      timer = setTimeout(due, autosaveMs);
    }
    if (pendingSend) pending.admission = "send";
    if (pendingSend || value === void 0 || !disk?.value && !writing) return flush();
    return pending.promise;
  }
  return {
    get persistent() {
      return disk?.persistent ?? false;
    },
    get metadata() {
      return (latest ?? disk)?.metadata;
    },
    async read(restore3) {
      const original = disk ?? await initial();
      if (!disk && !latest) {
        if (original.value !== void 0) restore3?.(original.value);
        disk = original;
      }
      const current = latest ?? original;
      return "build" in current ? current.build() : current.value;
    },
    write: write2,
    flush
  };
}

// editor/drafts.ts
function createDraftStore(held = () => false) {
  const latest = /* @__PURE__ */ new Map();
  const scopes = /* @__PURE__ */ new Map();
  const conversations = /* @__PURE__ */ new Map();
  function trim() {
    for (let checked = 0; conversations.size >= 64 && checked < 8; checked++) {
      const [key2, entry] = conversations.entries().next().value;
      const { id, draft } = entry;
      conversations.delete(key2);
      if (hasDraft(draft) || draft.skills?.length || draft.turn || draft.uncertain || draft.note || held(draft)) {
        conversations.set(key2, entry);
        continue;
      }
      if (latest.get(id) === draft) {
        latest.delete(id);
        if (draft.scope) scopes.set(id, draft.scope);
      }
    }
  }
  const prepare = (id, scope) => {
    if (!scope) {
      const prior = latest.get(id);
      if (prior) return prior;
      scope = scopes.get(id);
    }
    const key2 = JSON.stringify([id, scope]);
    const existing = conversations.get(key2);
    if (existing) return existing.draft;
    trim();
    const draft = { scope, text: "", files: [] };
    conversations.set(key2, { id, draft });
    return draft;
  };
  const get = (id, scope) => {
    const draft = prepare(id, scope);
    scopes.delete(id);
    latest.set(id, draft);
    return draft;
  };
  return Object.assign(get, {
    prepare,
    pendingSession(listed) {
      for (const [id, draft] of latest) if (hasDraft(draft) && listed(id)) return id;
    },
    *all() {
      for (const { draft } of conversations.values()) yield draft;
    }
  });
}
function hasDraft(draft) {
  return !!(draft.text || draft.reply || draft.files.length || draft.pick);
}
function sendRoute(draft, key2) {
  if (!key2)
    return draft.scope || draft.files.length || draft.reply || draft.pick || draft.skills?.length ? "blocked" : "cli";
  return "native";
}
function restoreSkills(text2, stored) {
  if (!Array.isArray(stored) || !stored.length) return;
  const marks = [];
  for (const item of stored) {
    if (!item || typeof item.name !== "string" || !item.name || /[\s\x00-\x1f\x7f]/.test(item.name) || typeof item.token !== "string" || !skillMarkFits(text2, item) || item.file !== void 0 && !isSkillFileId(item.file))
      return;
    const { at, token, name: name2, file } = item;
    marks.push({ at, token, name: name2, ...file ? { file } : {} });
  }
  return marks;
}
function skillRefs(text2, marks = [], editing = false) {
  const files = /* @__PURE__ */ new Map();
  for (const mark of marks) {
    if (mark.file && (editing || mark.token.startsWith("$")) && skillMarkFits(text2, mark))
      files.set(mark.file, { name: mark.name, file: mark.file });
  }
  return [...files.values()];
}
function name(s, limit) {
  return typeof s === "string" && !!s && s.length <= limit && s.trim() === s && !/[\x00-\x1f\x7f]/.test(s);
}
function restorePick(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const { pickedFromAgent, agent, modelLabel, options } = raw;
  if (!name(agent, 64) || !/^[a-z][\w-]*$/i.test(agent) || !name(pickedFromAgent, 64) || !/^[a-z][\w-]*$/i.test(pickedFromAgent) || agent === pickedFromAgent || modelLabel !== void 0 && !name(modelLabel, 512) || Object.keys(raw).some(
    (key2) => !["agent", "pickedFromAgent", "modelLabel", "options"].includes(key2)
  ))
    return;
  if (options !== void 0) {
    if (!options || typeof options !== "object" || Array.isArray(options) || !Object.keys(options).length || "serviceTier" in options && "fastMode" in options)
      return;
    for (const [key2, value] of Object.entries(options)) {
      if (!["model", "effort", "serviceTier", "fastMode"].includes(key2) || !name(value, key2 === "model" ? 256 : 64) || key2 === "fastMode" && value !== "true" && value !== "false")
        return;
    }
  }
  return raw;
}
function deliveredPick(pick, active3, canSwitch) {
  if (!pick)
    return active3 && canSwitch ? { fromAgent: active3, targetSelection: { agent: active3 } } : {};
  if (!active3 || pick.pickedFromAgent !== active3 || pick.agent === active3)
    throw Error("stale pick");
  const { agent, options } = pick;
  return { fromAgent: active3, targetSelection: { agent, ...options && { options } } };
}

// editor/chat-recovery.ts
var states = /* @__PURE__ */ new WeakMap();
var pasted = /* @__PURE__ */ new WeakMap();
function chatRecovery(draft) {
  const state = states.get(draft);
  return !state ? "new" : state.status === "empty" ? "empty" : "protected";
}
function restore2(draft, raw) {
  const next = JSON.parse(raw);
  if (!next || typeof next.text !== "string" || next.position !== void 0 && (!Array.isArray(next.position) || next.position.length !== 2 || !next.position.every((n) => Number.isSafeInteger(n) && n >= 0)) || next.pasted !== void 0 && (!Array.isArray(next.pasted) || next.pasted.length > 64 || !next.pasted.every((text2) => typeof text2 === "string")) || next.reply !== void 0 && (!next.reply || next.reply.author !== "assistant" && next.reply.author !== "user" || typeof next.reply.text !== "string") || next.uncertain !== void 0 && typeof next.uncertain !== "boolean" || next.reattach !== void 0 && typeof next.reattach !== "boolean" || next.pendingSend !== void 0 && (typeof next.pendingSend !== "string" || !next.pendingSend)) throw Error("Invalid chat draft");
  const files = (next.pasted ?? []).map((text2) => ({
    kind: "new",
    file: new File([text2], "붙여넣은 텍스트.txt", { type: "text/plain;charset=utf-8" }),
    pastedText: true
  }));
  draft.text = next.text;
  draft.position = next.position;
  draft.reply = next.reply;
  draft.files = files;
  draft.pick = restorePick(next.pick);
  draft.skills = restoreSkills(next.text, next.skills);
  if (next.uncertain || next.pendingSend) {
    draft.uncertain = true;
    draft.note = "이전 전송 결과를 확인한 뒤 다시 보내세요.";
    if (next.reattach) draft.note += " 첨부 파일을 다시 선택하세요.";
  } else if (next.pick !== void 0 && !draft.pick) {
    draft.uncertain = true;
    draft.note = "이전 에이전트 선택을 복원하지 못했어요. 전송할 모델을 확인하세요.";
  } else if (next.skills?.length && !draft.skills) {
    draft.note = "초안을 복원했어요. /를 눌러 스킬을 다시 선택하세요.";
  } else if (next.reattach) draft.note = "초안을 복원했어요. 첨부 파일을 다시 선택하세요.";
}
function restoreChat(draft, identity) {
  const prior = states.get(draft);
  if (prior) return prior.ready;
  const box = backupFor("chat", identity);
  const state = { box, status: "loading", ready: Promise.resolve() };
  states.set(draft, state);
  state.ready = box.read((raw) => {
    if (hasDraft(draft)) throw Error("New local draft");
    restore2(draft, raw);
  }).then(
    (value) => {
      if (state.status === "loading") state.status = value === void 0 ? "empty" : "protected";
    },
    () => {
      state.unread = true;
      if (state.status === "loading") {
        state.status = "protected";
        draft.note = "저장된 초안을 읽지 못했어요.";
      }
    }
  );
  return state.ready;
}
function pastedBody(item) {
  let task = pasted.get(item.file);
  if (!task) {
    task = item.file.text();
    pasted.set(item.file, task);
  }
  return task;
}
function fits(text2) {
  return text2.length * 3 <= maxBackupBytes || text2.length <= maxBackupBytes && new TextEncoder().encode(text2).length <= maxBackupBytes;
}
function serialize(draft, pendingSend, oversized) {
  if (!hasDraft(draft) && !pendingSend) return;
  const original = {
    text: draft.text,
    pick: draft.pick,
    skills: draft.skills,
    position: draft.position,
    reply: draft.reply,
    uncertain: draft.uncertain
  };
  const files = draft.files.filter(
    (f) => f.kind === "new" && !!f.pastedText
  );
  if (files.length !== draft.files.length) original.reattach = true;
  const data = pendingSend ? { ...original, uncertain: true, pendingSend } : original;
  if (!files.length) return JSON.stringify(data);
  return async () => {
    if (files.reduce((size, item) => size + item.file.size, 0) <= maxBackupBytes) {
      const texts = await Promise.all(files.map(pastedBody));
      const packed = JSON.stringify({ ...data, pasted: texts });
      if (fits(packed)) return packed;
      if (pendingSend && fits(JSON.stringify({ ...original, pasted: texts })))
        throw Object.assign(Error("marker_too_large"), { code: "marker_too_large" });
    }
    oversized();
    return JSON.stringify({ ...data, reattach: true });
  };
}
function observe(state, save) {
  const take = () => {
    const notice2 = state.notice;
    if (notice2?.save !== save) return;
    state.notice = void 0;
    return notice2;
  };
  return save.then(
    () => {
      state.unread = false;
      take()?.saved();
    },
    (error) => take()?.issue(error)
  );
}
function backUpChat(draft, notify, pendingSend) {
  const state = states.get(draft);
  if (!state) return;
  state.status = "protected";
  const issue = (error) => {
    const code = error?.code;
    if (code === "marker_too_large")
      notify("전송 확인 정보를 저장할 공간이 부족해 보내지 않았어요. 글을 줄이거나 파일로 첨부하세요.");
    else if (code === "conflict")
      notify(
        state.unread ? "기존 초안을 보존했어요. 닫기 전에 이 창의 새 내용을 복사하세요." : "다른 창에서 초안이 바뀌어 이 창의 내용을 저장하지 못했어요."
      );
    else notify("초안을 백업하지 못했어요. 닫기 전에 내용을 복사하세요.");
  };
  let backupNote = "";
  const value = serialize(draft, pendingSend, () => {
    backupNote = "붙여넣은 파일이 커서 초안에는 본문만 저장돼요.";
  });
  const present = value !== void 0;
  const saved = () => {
    if (!present) state.status = "empty";
    notify(
      present && !state.box.persistent ? "암호화 저장소를 사용할 수 없어 초안은 현재 실행 중에만 유지돼요." : backupNote
    );
  };
  const save = state.box.write(value, void 0, !!pendingSend);
  const watched = state.notice?.save === save;
  state.notice = { save, saved, issue };
  if (!watched) state.writing = observe(state, save);
}
async function flushChat(draft, requireSuccess = false) {
  const state = states.get(draft);
  if (!state) return;
  if (requireSuccess) {
    await state.ready;
    await state.box.flush();
  } else await state.box.flush().catch(() => {
  });
  await state.writing;
}

// editor/composer-input.ts
var TEXT_LIMIT = 16e3;
var PASTE_BYTES = 32 * 1024;
function preventCompositionBreak(event, composing) {
  if (composing && event.inputType === "insertLineBreak") event.preventDefault();
}
function shouldAttachText(text2, retained, limit = TEXT_LIMIT) {
  if (!text2) return false;
  if (retained + text2.length > limit || text2.length >= PASTE_BYTES) return true;
  return text2.length * 3 >= PASTE_BYTES && new TextEncoder().encode(text2).length >= PASTE_BYTES;
}
function recallItems(entries) {
  const items = [];
  for (const row of entries) {
    if (row.kind !== "message" || row.role !== "user" || row.shortened || row.recallable === false || !row.text)
      continue;
    const text2 = (parseReply(row.text)?.rest ?? row.text).trim();
    if (text2 && text2.length <= TEXT_LIMIT && text2 !== items.at(-1)) items.push(text2);
  }
  return items.reverse();
}
function visualEdge(input, edge) {
  const { value, selectionStart: at, selectionEnd } = input;
  if (at !== selectionEnd) return false;
  const point = edge === "start" ? 0 : value.length;
  if (at === point) return true;
  if (edge === "start" ? value.slice(0, at).includes("\n") : value.slice(at).includes("\n"))
    return false;
  if (input.wrap === "off") return true;
  const css = getComputedStyle(input);
  const width = input.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  if (!(width > 0)) return false;
  const mirror = document.createElement("div");
  mirror.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;contain:layout style;box-sizing:content-box;margin:0;padding:0;border:none";
  mirror.style.width = width + "px";
  for (const key2 of [
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "font-stretch",
    "font-feature-settings",
    "font-kerning",
    "line-height",
    "letter-spacing",
    "word-spacing",
    "word-break",
    "white-space",
    "overflow-wrap",
    "text-indent",
    "tab-size",
    "direction",
    "line-break",
    "text-transform"
  ])
    mirror.style.setProperty(key2, css.getPropertyValue(key2));
  const node = document.createTextNode(value + "​");
  mirror.append(node);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    const top = (index) => {
      range.setStart(node, index);
      range.collapse(true);
      return range.getClientRects()[0]?.top;
    };
    const a = top(at), b = top(point);
    return a !== void 0 && b !== void 0 && Math.abs(a - b) < 1;
  } finally {
    mirror.remove();
  }
}

// editor/attachments.ts
import {
  filePreviewForPath as filePreviewForPath2,
  nativeChatAttachmentPreviewKind as nativeChatAttachmentPreviewKind3,
  playableBrowserMediaMimeType as playableBrowserMediaMimeType2,
  textOnlyLabelsCopiedFiles
} from "./native-file-links.mjs";
var composers = /* @__PURE__ */ new WeakMap();
var MiB = 1024 * 1024;
var draftFiles = /* @__PURE__ */ new WeakMap();
function fileChip(name2) {
  const chip = button("파일 열기 · " + name2, "attachment-file");
  chip.setAttribute("aria-haspopup", "dialog");
  chip.replaceChildren(glyph(fileIcon), element("span", "clip", name2));
  return chip;
}
function storedAttachment({ name: name2, key: key2 }) {
  if (!key2) return element("span", "attachment-file clip", name2);
  const chip = fileChip(name2);
  chip.dataset.attachmentKey = key2;
  chip.dataset.attachmentName = name2;
  return chip;
}
function draftPreview(file, openCopy) {
  const view = element("dialog", "attachment-preview");
  view.setAttribute("aria-label", file.name);
  const panel = element("div", "attachment-panel");
  const head = element("header");
  const close = button("닫기", "attachment-preview-close", "close");
  close.autofocus = true;
  close.onclick = () => view.close();
  head.append(glyph(fileIcon), element("span", "clip", file.name), close);
  const body = element("div", "attachment-content");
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
    const label2 = element("p", "", "이 파일은 여기서 미리 볼 수 없어요.");
    body.replaceChildren(label2);
    if (!openCopy) {
      label2.append(" Finder에서 원본을 기본 앱으로 여세요.");
      return;
    }
    const open = button("기본 앱으로 열기", "attachment-open");
    open.textContent = "기본 앱으로 열기";
    const notice2 = element("span", "", "이 Mac에 저장한 첨부 사본을 엽니다.");
    open.onclick = async (event) => {
      if (!event.isTrusted || !view.open || open.disabled) return;
      open.disabled = true;
      try {
        await openCopy();
        view.close();
      } catch (error) {
        notice2.textContent = openFileError(error);
        notice2.setAttribute("role", "alert");
      } finally {
        open.disabled = false;
      }
    };
    label2.append(open, notice2);
  };
  const kind = nativeChatAttachmentPreviewKind3(file.name);
  const media = filePreviewForPath2(file.name);
  if (media?.kind === "pdf") {
    const viewer = pdfViewer(file, file.name);
    body.append(viewer);
    viewer.focus({ preventScroll: true });
  } else if (media) {
    const mime = playableBrowserMediaMimeType2(media.mimeType);
    const player = media.kind === "image" ? element("img") : element(media.kind);
    let url;
    const load5 = (type) => {
      url = URL.createObjectURL(file.slice(0, file.size, type));
      player.src = url;
    };
    if (player instanceof HTMLImageElement) {
      player.alt = file.name;
      player.draggable = false;
      void checkImage(file, mime).then((info) => {
        if (!view.open) return;
        if (info) load5(info.mimeType);
        else unavailable();
      });
    } else {
      player.controls = true;
      player.preload = "metadata";
      load5(mime);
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
        if (url) URL.revokeObjectURL(url);
      },
      { once: true }
    );
  } else if (kind === "text" || kind === "csv") {
    body.setAttribute("aria-busy", "true");
    void file.slice(0, MiB).arrayBuffer().then((bytes) => {
      if (!view.open) return;
      const clipped = file.size > MiB;
      const text2 = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: clipped });
      if (/(?![\t\r\n])\p{Cc}/u.test(text2)) return unavailable();
      if (clipped) body.append(element("p", "", "파일의 처음 1MiB만 표시합니다."));
      if (isMarkdown(file.name) && !clipped) {
        body.classList.add("transcript");
        body.append(markdownPreview(text2));
      } else if (kind === "csv" && !clipped) {
        body.append(tablePreview(text2, /\.tsv$/i.test(file.name) ? "	" : ","));
      } else {
        const source = element("pre");
        highlight(source, text2, file.name.split(".").at(-1) ?? "");
        body.append(source);
      }
    }).catch(unavailable).finally(() => body.removeAttribute("aria-busy"));
  } else unavailable();
  return view;
}
function attachmentError(items, imagesOnly) {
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
    if (!file.name.trim() || file.name === "." || file.name === ".." || /[\\/\x00-\x1f\x7f]/.test(file.name))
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
function createAttachments(input, dropZone, onChange, options = {}) {
  const events = new AbortController();
  const { signal } = events;
  const attach2 = button("파일 첨부", "attachment-trigger", "plus");
  const node = element("div", "attachment-list");
  node.dataset.nativeChatComposerAttachments = "";
  const tiles = element("div", "attachment-tiles");
  const warning = element("div", "attachment-warning");
  warning.setAttribute("role", "alert");
  node.append(tiles, warning);
  node.hidden = true;
  const urls = /* @__PURE__ */ new Set();
  let selection = [];
  let dialog;
  let picker2;
  function unavailable() {
    return signal.aborted || attach2.disabled || input.disabled || input.readOnly;
  }
  const queued = dropZone.classList.contains("queue-compose");
  const limit = queued ? Infinity : TEXT_LIMIT;
  function report(text2 = "") {
    if (input.value.length > limit)
      text2 += (text2 ? " " : "") + "메시지가 16,000자를 넘어요. 줄이거나 파일로 첨부하세요.";
    if (warning.textContent !== text2) warning.textContent = text2;
    if (warning.hidden !== !text2) warning.hidden = !text2;
    if (tiles.hidden !== !selection.length) tiles.hidden = !selection.length;
    const hidden = !text2 && !selection.length;
    if (node.hidden !== hidden) node.hidden = hidden;
  }
  function clear() {
    dialog?.close();
    dialog?.remove();
    dialog = void 0;
    tiles.replaceChildren();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }
  function show(view) {
    if (!view) return;
    dialog = view;
    view.addEventListener(
      "close",
      () => {
        if (dialog === view) dialog = void 0;
      },
      { once: true }
    );
  }
  function newAttachment({ file, pastedText }) {
    const type = imageType(file);
    const chip = fileChip(file.name);
    const bind = (button2, open) => {
      const display = (openCopy) => {
        if (!dialog?.open && button2.isConnected) open(openCopy);
      };
      if (!pastedText) draftFiles.set(button2, { file, show: display });
      button2.onclick = (event) => {
        if (event.isTrusted && !event.defaultPrevented) display();
      };
    };
    bind(chip, (openCopy) => show(draftPreview(file, openCopy)));
    if (!type) return chip;
    const thumb = button("이미지 보기 · " + file.name, "attachment-thumb");
    thumb.setAttribute("aria-haspopup", "dialog");
    thumb.setAttribute("aria-busy", "true");
    thumb.disabled = true;
    const image = element("img");
    image.alt = file.name;
    image.draggable = false;
    image.onload = () => {
      thumb.classList.add("image-tile");
      thumb.removeAttribute("aria-busy");
      thumb.disabled = false;
    };
    image.onerror = () => thumb.replaceWith(chip);
    void checkImage(file, type).then((info) => {
      if (!tiles.contains(thumb)) return;
      if (!info) return thumb.replaceWith(chip);
      const url = URL.createObjectURL(file.slice(0, file.size, info.mimeType));
      urls.add(url);
      image.src = url;
    });
    thumb.replaceChildren(image);
    bind(thumb, () => show(preview(thumb)));
    return thumb;
  }
  function draw2() {
    clear();
    report();
    selection.forEach((item, index) => {
      const tile = element("div", "attachment-item");
      const preview2 = item.kind === "existing" ? imageStrip([item.ref]) : item.kind === "stored" ? storedAttachment(item) : newAttachment(item);
      const remove = button("첨부파일 삭제", "attachment-remove", "close");
      remove.disabled = attach2.disabled;
      remove.onclick = () => {
        if (unavailable()) return;
        selection.splice(index, 1);
        draw2();
        input.focus({ preventScroll: true });
        onChange();
      };
      tile.append(preview2, remove);
      tiles.append(tile);
    });
  }
  function add(files, pastedText) {
    if (unavailable() || !files.length) return false;
    const next = selection.concat(
      files.map((file) => ({
        kind: "new",
        file,
        ...file === pastedText ? { pastedText: true } : {}
      }))
    );
    const error = attachmentError(next, !!options.imagesOnly);
    if (error) {
      report(error);
      return false;
    }
    selection = next;
    draw2();
    tiles.scrollTop = tiles.scrollHeight;
    input.focus({ preventScroll: true });
    onChange();
    return true;
  }
  function cancelPicker() {
    picker2?.remove();
    picker2 = void 0;
  }
  attach2.onclick = (event) => {
    if (!event.isTrusted || unavailable()) return;
    cancelPicker();
    const field = element("input", "attachment-picker");
    picker2 = field;
    field.type = "file";
    field.hidden = true;
    field.multiple = true;
    if (options.imagesOnly) field.accept = inlineImageAccept;
    field.onchange = () => {
      if (picker2 !== field) return;
      const files = Array.from(field.files ?? []);
      cancelPicker();
      add(files);
    };
    field.oncancel = () => {
      if (picker2 === field) cancelPicker();
    };
    node.append(field);
    field.click();
  };
  let serial = 0;
  function insert(text2, inputType) {
    input.focus({ preventScroll: true });
    input.setRangeText(text2, input.selectionStart, input.selectionEnd, "end");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data: text2 }));
  }
  function stageText(event, text2, files = []) {
    if (!text2 || event.defaultPrevented || !event.cancelable || input.readOnly || input.disabled)
      return false;
    const retained = input.value.length - (input.selectionEnd - input.selectionStart);
    if (!shouldAttachText(text2, retained, limit)) return false;
    event.preventDefault();
    event.stopPropagation();
    const name2 = "붙여넣은 텍스트" + (serial ? " " + (serial + 1) : "") + ".txt";
    const file = new File([text2], name2, { type: "text/plain;charset=utf-8" });
    if (add([...files, file], file)) {
      serial++;
      return true;
    }
    const at = input.selectionEnd;
    input.setRangeText(text2, at, at, "end");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    report(
      files.length ? "파일을 첨부할 수 없어 텍스트만 입력창에 넣었어요." : "파일을 첨부할 수 없어 입력창에 원문을 넣었어요."
    );
    return true;
  }
  function paste(event) {
    const data = event.clipboardData;
    if (!data || event.defaultPrevented || input.readOnly || input.disabled) return;
    const files = Array.from(data.files);
    const raw = data.getData("text/plain");
    const names = files.map((file) => file.name);
    const text2 = textOnlyLabelsCopiedFiles(raw, names) ? "" : raw;
    if (stageText(event, text2, files) || !files.length && (event.target === input || !text2))
      return;
    event.preventDefault();
    event.stopPropagation();
    if (text2) insert(text2, "insertFromPaste");
    add(files);
  }
  function drop(data) {
    if (unavailable()) return;
    if (Array.from(data.items).some((item) => item.webkitGetAsEntry?.()?.isDirectory))
      return report("폴더 대신 파일을 선택하세요.");
    add(Array.from(data.files));
  }
  const own = { queued, unavailable, paste, drop };
  composers.set(input, own);
  function destination(target) {
    if (!(target instanceof Element)) return;
    if (target === input) return own;
    if (target.closest("input,textarea,[contenteditable=true]")) return;
    const current = document.activeElement;
    if (!target.closest(".compose,.queue-compose") && current instanceof HTMLTextAreaElement && dropZone.contains(current))
      return composers.get(current);
    return own;
  }
  dropZone.addEventListener("paste", (event) => destination(event.target)?.paste(event), {
    signal
  });
  input.addEventListener(
    "beforeinput",
    (event) => {
      if (event.isComposing || !event.data || event.data.length <= 1 || !["insertText", "insertFromPaste", "insertFromDrop", "insertReplacementText"].includes(
        event.inputType
      ))
        return;
      stageText(event, event.data);
    },
    { signal }
  );
  input.addEventListener("input", () => report(), { signal });
  const overlay = element("div", "attachment-drop");
  overlay.dataset.nativeChatDropOverlay = "true";
  const banner = element("div");
  const label2 = element("span");
  banner.append(
    glyph("m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.5-8.5"),
    label2,
    element("small", "", "메시지에 파일이 추가됩니다.")
  );
  overlay.append(banner);
  const leave = () => overlay.remove();
  const drag = (event) => {
    const data = event.dataTransfer;
    if (!data) return;
    if (!data.types.includes("Files")) {
      if (event.target !== input && destination(event.target) === own && data.types.includes("text/plain") && !input.disabled && !input.readOnly) {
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
    const title2 = receiver.queued ? "이 메시지에 파일 첨부" : "이 채팅에 파일 첨부";
    if (label2.textContent !== title2) label2.textContent = title2;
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
    { signal }
  );
  dropZone.addEventListener(
    "drop",
    (event) => {
      const data = event.dataTransfer;
      if (!data || event.defaultPrevented) return;
      const receiver = destination(event.target);
      if (!data.types.includes("Files")) {
        if (receiver !== own) return;
        const text2 = data.getData("text/plain");
        if (stageText(event, text2) || !text2 || input.disabled || input.readOnly || event.target === input)
          return;
        event.preventDefault();
        event.stopPropagation();
        insert(text2, "insertFromDrop");
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      receiver?.drop(data);
    },
    { signal }
  );
  return {
    node,
    button: attach2,
    items: () => selection.slice(),
    setDisabled(disabled) {
      if (signal.aborted || attach2.disabled === disabled) return;
      attach2.disabled = disabled;
      if (disabled) {
        cancelPicker();
        leave();
      }
      tiles.querySelectorAll(".attachment-remove").forEach((b) => b.disabled = disabled);
    },
    reset(items) {
      if (signal.aborted) return;
      cancelPicker();
      leave();
      selection = items.slice();
      draw2();
    },
    dispose() {
      composers.delete(input);
      events.abort();
      attach2.disabled = true;
      cancelPicker();
      leave();
      clear();
      selection = [];
      node.hidden = true;
    }
  };
}
var attachmentsCss = `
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

// editor/questions.ts
var draftForms = /* @__PURE__ */ new Map();
var check3 = "M20 6 9 17l-5-5";
function choiceLabel(label2) {
  const shown = label2.replace(/\s*\(recommended\)\s*$/i, "");
  return { shown: shown || label2, recommended: !!shown && shown !== label2 };
}
function typedAnswer(choice, q) {
  if (q?.allowEmpty && !q.options.length) return choice.text;
  if (!choice.typed) return;
  const text2 = q?.allowEmpty ? choice.text : choice.text.trim();
  return text2 || void 0;
}
function answerValues(form, questions) {
  return form.map((choice, i) => {
    const other = typedAnswer(choice, questions?.[i]);
    return {
      selected: [...choice.selected].sort((a, b) => a - b),
      ...other === void 0 ? {} : { other }
    };
  });
}
function hasUnsentAnswer(form) {
  return !form.closed && form.choices.some((choice, index) => choice.text !== form.initial[index] || choice.selected.length || choice.files?.length);
}
function pendingQuestionSession(listed) {
  for (const form of draftForms.values()) if (hasUnsentAnswer(form) && listed(form.owner)) return form.owner;
}
function formId(owner, prompt) {
  return JSON.stringify([owner, prompt.draftKey ?? prompt.key]);
}
function closeQuestions(owner, active3) {
  const keep = active3 && formId(owner, active3);
  for (const form of draftForms.values()) {
    if (form.owner === owner && form.id !== keep) form.closed = true;
  }
}
function formFor(prompt, owner) {
  const id = formId(owner, prompt);
  const saved = draftForms.get(id);
  if (saved) return saved;
  const form = {
    id,
    index: 0,
    owner,
    closed: false,
    initial: prompt.questions.map((q) => q.initialValue ?? ""),
    choices: prompt.questions.map((q) => ({
      selected: [],
      text: q.initialValue ?? "",
      typed: !q.options.length && !!q.initialValue
    }))
  };
  if (draftForms.size >= 32) {
    for (const [key2, prior] of draftForms) {
      if (hasUnsentAnswer(prior)) continue;
      draftForms.delete(key2);
      break;
    }
  }
  draftForms.set(id, form);
  return form;
}
function createQuestions(current, send, refresh, session = () => null) {
  const node = element("section", "ask-card");
  node.hidden = true;
  node.tabIndex = -1;
  node.dataset.nativeChatQuestionCard = "";
  node.setAttribute("role", "group");
  const heading = element("div", "ask-heading");
  const list = element("div", "ask-list");
  const free = element("label", "ask-free");
  const field = element("textarea");
  const nativeSizing = CSS.supports("field-sizing", "content");
  field.rows = 1;
  field.dataset.nativeChatAnswerField = "";
  field.placeholder = "답변을 입력하세요";
  field.setAttribute("aria-label", field.placeholder);
  free.append(element("span", "ask-number"), field);
  const footer = element("div", "ask-footer");
  const note = element("span", "ask-error");
  note.setAttribute("role", "status");
  const confirm = element("button", "ask-confirm");
  confirm.type = "button";
  footer.append(note, confirm);
  let attachments;
  let prompt;
  let form;
  let enabled = false, busy = false, folded = false, composing = false, disposed = false;
  let timer;
  const rows = [];
  const blocked = () => !prompt || !!prompt.pending || !enabled || disposed || busy || !!node.hidden;
  const interactive = () => !blocked() && current() && node.isConnected && !document.hidden;
  const answered = (i) => {
    const choice = form.choices[i];
    return !!(choice.selected.length || choice.files?.length || typedAnswer(choice, prompt?.questions[i]) !== void 0);
  };
  function cancel() {
    clearTimeout(timer);
    timer = void 0;
  }
  function issue(text2 = "") {
    note.textContent = text2;
    note.hidden = !text2;
  }
  function dimensions() {
    if (nativeSizing) return;
    field.style.height = "auto";
    const multiline = field.rows === 3;
    field.style.height = Math.min(multiline ? 240 : 120, Math.max(multiline ? 64 : 20, field.scrollHeight)) + "px";
  }
  function paint() {
    if (!prompt || node.hidden) return;
    const { index, choices: choices2 } = form;
    const q = prompt.questions[index], choice = choices2[index];
    const last = index === choices2.length - 1;
    const skip = prompt.kind === "async" && !answered(index) && (!last || !choices2.some((_, i) => answered(i)));
    const missing = prompt.kind === "blocking" && prompt.questions.some((item, i) => !item.skippable && i !== index && !answered(i));
    confirm.textContent = prompt.pending ? "전달 확인 중…" : busy ? "전송 중…" : skip ? "건너뛰기" : last && !missing ? "제출" : "다음";
    confirm.classList.toggle("skip", skip);
    const required = prompt.kind === "blocking" && !q.skippable;
    confirm.disabled = blocked() || required && !answered(index) || last && !skip && !choices2.some((_, i) => answered(i));
    field.disabled = blocked();
    attachments?.setDisabled(blocked());
    node.setAttribute("aria-busy", String(busy || !!prompt.pending));
    for (const control of heading.querySelectorAll(".ask-control"))
      control.disabled = blocked() || control.dataset.end === "true";
    rows.forEach((button2, i) => {
      button2.disabled = blocked();
      const selected = choice.selected.includes(i);
      if (button2.getAttribute("aria-pressed") === String(selected)) return;
      button2.setAttribute("aria-pressed", String(selected));
      button2.firstElementChild.replaceChildren(selected ? glyph(check3) : String(i + 1));
      const preview2 = button2.querySelector("pre");
      if (preview2) preview2.hidden = !selected;
    });
    free.hidden = folded || !q.allowText;
    list.hidden = folded || !q.options.length;
    footer.hidden = folded;
    const typed = choice.typed && typedAnswer(choice, q) !== void 0;
    free.classList.toggle("picked", typed);
    free.firstElementChild.replaceChildren(
      glyph(typed ? check3 : "m4 16 13-13 4 4-13 13-5 1zM14 6l4 4")
    );
  }
  async function submit(action2) {
    cancel();
    if (!interactive() || !prompt) return;
    const { key: key2, kind } = prompt;
    const submitted = form;
    if (action2 === "skip" && prompt.kind !== "async") return;
    if (action2 === "answer" && prompt.kind === "blocking") {
      const missing = prompt.questions.findIndex((q, i) => !q.skippable && !answered(i));
      if (missing >= 0) {
        go(missing);
        return;
      }
    }
    const answers = answerValues(form.choices, prompt.questions);
    const files = action2 === "answer" ? form.choices.flatMap((c) => c.files ?? []) : [];
    const sizes = form.choices.map((c) => c.files?.length ?? 0);
    const hadFocus = node.contains(document.activeElement);
    if (action2 === "answer" && new TextEncoder().encode(JSON.stringify(answers)).length > 56e3) {
      issue("답변을 조금 줄여 주세요.");
      return;
    }
    busy = true;
    issue();
    paint();
    try {
      const submitAnswers = () => send({ key: key2, nonce: newId(), action: action2, ...action2 === "answer" ? { answers } : {} });
      if (files.length) {
        const id = session();
        if (!id) throw Error("unavailable");
        await withUploads(
          id,
          files,
          async (parts) => {
            if (!parts.every((p) => typeof p === "string"))
              throw Error("invalid_params");
            let at = 0;
            for (const [i, count] of sizes.entries()) {
              if (count) answers[i].attachments = parts.slice(at, at + count);
              at += count;
            }
            return submitAnswers();
          },
          async () => {
            if (disposed || !enabled || prompt?.key !== key2 || prompt.pending || session() !== id)
              throw Object.assign(Error("conflict"), { code: "conflict" });
          }
        );
      } else await submitAnswers();
      submitted.closed = true;
      if ((action2 === "skip" || kind === "blocking") && draftForms.get(submitted.id) === submitted)
        draftForms.delete(submitted.id);
      if (disposed || !prompt || form !== submitted) return;
      node.hidden = true;
      if (hadFocus)
        requestAnimationFrame(() => {
          if (disposed || !current() || !node.hidden || document.activeElement !== document.body)
            return;
          node.parentElement?.querySelector(".compose textarea:enabled")?.focus({ preventScroll: true });
        });
    } catch (e) {
      if (disposed || !prompt || form !== submitted) return;
      const code = e?.code;
      issue(
        code === "conflict" ? "질문이 바뀌었어요. 새 질문을 확인하세요." : code === "too_large" ? "답변을 조금 줄여 주세요." : "응답을 확인하지 못했어요. 원본 채팅을 확인하세요."
      );
    } finally {
      if (!disposed) {
        busy = false;
        paint();
        if (form === submitted) refresh();
      }
    }
  }
  function proceed() {
    cancel();
    if (!interactive() || !prompt || confirm.disabled) return;
    if (form.index < form.choices.length - 1) go(form.index + 1);
    else void submit(form.choices.some((_, i) => answered(i)) ? "answer" : "skip");
  }
  function pick(i, enter = false) {
    if (!interactive() || !prompt) return;
    const q = prompt.questions[form.index];
    const choice = form.choices[form.index];
    if (!q.options[i]) return;
    cancel();
    issue();
    const picked = choice.selected.includes(i);
    const preview2 = !q.multi && q.options.some((o) => o.preview);
    if (picked && !q.multi && (enter || preview2)) {
      if (enter) proceed();
      return;
    }
    if (q.multi)
      choice.selected = picked ? choice.selected.filter((n) => n !== i) : [...choice.selected, i];
    else {
      choice.typed = false;
      choice.selected = picked ? [] : [i];
    }
    paint();
    if (!q.multi && !picked && !preview2) {
      const from = document.activeElement;
      timer = setTimeout(() => {
        if (document.hasFocus() && document.activeElement === from) proceed();
      }, 200);
    }
  }
  function go(i) {
    if (!prompt || !prompt.questions[i] || blocked()) return;
    cancel();
    form.index = i;
    issue();
    draw2();
    node.focus({ preventScroll: true });
  }
  function draw2() {
    if (!prompt) return;
    const { questions, kind } = prompt;
    const { index } = form;
    const q = questions[index];
    const title2 = element("div", "ask-title");
    markdown(title2, q.title);
    const nav = element("div", "ask-nav");
    function control(label2, icon2, run, atEnd = false) {
      const b = element("button", "ask-control");
      b.type = "button";
      b.title = label2;
      b.setAttribute("aria-label", label2);
      b.dataset.end = String(atEnd);
      b.append(glyph(icon2));
      b.onclick = (e) => {
        if (e.isTrusted && interactive()) {
          cancel();
          run();
        }
      };
      nav.append(b);
    }
    if (questions.length > 1) {
      nav.append(element("span", "", index + 1 + " / " + questions.length));
      control("이전 질문", "m15 6-6 6 6 6", () => go(index - 1), index === 0);
      control("다음 질문", "m9 6 6 6-6 6", () => go(index + 1), index === questions.length - 1);
    }
    if (kind === "async") control("취소", "M6 6l12 12M18 6 6 18", () => void submit("skip"));
    else
      control(
        folded ? "질문 펼치기" : "질문 접기",
        folded ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6",
        () => {
          folded = !folded;
          draw2();
          node.focus();
        }
      );
    node.setAttribute("aria-label", q.title);
    node.dataset.nativeChatQuestionOptions = String(q.options.length);
    heading.replaceChildren(
      glyph(
        "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"
      ),
      title2,
      nav
    );
    rows.length = 0;
    q.options.forEach((option, i) => {
      const row = element("button", "ask-choice");
      row.type = "button";
      const { shown, recommended } = choiceLabel(option.label);
      const text2 = element("span", "ask-option-text", shown);
      if (recommended) text2.append(element("span", "ask-recommended", "추천"));
      if (option.description) text2.append(element("span", "ask-description", option.description));
      if (option.preview) text2.append(element("pre", "ask-preview", option.preview));
      row.append(element("span", "ask-number"), text2);
      row.onclick = (e) => {
        if (e.isTrusted) pick(i);
      };
      rows.push(row);
    });
    list.replaceChildren(...rows);
    field.placeholder = q.placeholder || "답변을 입력하세요";
    field.setAttribute("aria-label", field.placeholder);
    field.rows = q.multiline ? 3 : 1;
    field.value = form.choices[index].text;
    attachments?.dispose();
    attachments?.node.remove();
    attachments?.button.remove();
    attachments = void 0;
    if (kind === "blocking" && q.allowFiles && q.allowText && !folded && session()) {
      const choice = form.choices[index];
      const controls3 = createAttachments(field, node, () => {
        cancel();
        const files = controls3.items();
        if (files.length > 10) {
          controls3.reset(choice.files ?? []);
          issue("답변마다 파일 10개까지 첨부할 수 있어요.");
          return;
        }
        issue();
        choice.files = files;
        paint();
      });
      attachments = controls3;
      controls3.button.addEventListener("pointerdown", cancel);
      controls3.button.addEventListener("click", cancel);
      controls3.reset(choice.files ?? []);
      footer.prepend(controls3.button);
      node.insertBefore(controls3.node, footer);
    }
    node.scrollTop = 0;
    paint();
    dimensions();
  }
  node.addEventListener("focusout", cancel);
  free.addEventListener("pointerdown", cancel);
  free.addEventListener("click", (e) => {
    if (!prompt || !e.isTrusted || blocked()) return;
    cancel();
    const choice = form.choices[form.index];
    if (choice.text.trim()) {
      choice.typed = true;
      if (!prompt.questions[form.index].multi) choice.selected = [];
      paint();
    }
  });
  field.addEventListener("blur", () => {
    composing = false;
  });
  node.addEventListener("dragenter", cancel);
  field.addEventListener("paste", cancel);
  field.addEventListener("compositionstart", () => {
    composing = true;
    cancel();
  });
  field.addEventListener("compositionend", () => {
    composing = false;
  });
  field.addEventListener("beforeinput", (event) => preventCompositionBreak(event, composing));
  field.oninput = () => {
    if (!prompt || blocked()) return;
    cancel();
    if (!note.hidden) issue();
    const q = prompt.questions[form.index];
    const choice = form.choices[form.index];
    if (!q.multiline && /[\r\n\u2028\u2029]/.test(field.value)) {
      const at = field.selectionEnd;
      field.value = field.value.replace(/[\r\n\u2028\u2029]/g, " ");
      field.setSelectionRange(at, at);
    }
    const wasTyped = choice.typed && typedAnswer(choice, q) !== void 0;
    choice.text = field.value;
    choice.typed = !!choice.text.trim();
    const clearChoice = choice.typed && !q.multi && choice.selected.length > 0;
    if (clearChoice) choice.selected = [];
    if (clearChoice || wasTyped !== choice.typed) paint();
    dimensions();
  };
  confirm.onclick = (e) => {
    if (e.isTrusted) proceed();
  };
  function keydown(e) {
    if (e.defaultPrevented || !e.isTrusted || !prompt || e.isComposing || composing || e.keyCode === 229 || e.metaKey || e.altKey || e.ctrlKey)
      return;
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    if (!node.contains(target) && (!/^[1-9]$/.test(e.key) || target.closest("textarea,input,[contenteditable=true],button")))
      return;
    if (!interactive()) return;
    const typed = target === field;
    if (e.key === "Escape" && node.contains(target)) {
      cancel();
      if (prompt.kind === "blocking") {
        folded = !folded;
        draw2();
        node.focus();
      }
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (folded || e.shiftKey) return;
    const row = rows.indexOf(target);
    if (!typed && /^[1-9]$/.test(e.key) && rows[Number(e.key) - 1]) {
      e.preventDefault();
      if (!e.repeat) {
        const i = Number(e.key) - 1;
        const q = prompt.questions[form.index];
        if (!q.multi && q.options.some((o) => o.preview)) {
          cancel();
          rows[i].focus();
        } else pick(i);
      }
    } else if (e.key === "Enter" && (typed || row >= 0 || target === node)) {
      if (typed && prompt.questions[form.index].multiline) return;
      e.preventDefault();
      if (!e.repeat) {
        if (row >= 0) pick(row, true);
        else if (answered(form.index)) proceed();
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const up = e.key === "ArrowUp";
      if (typed && (field.selectionStart !== field.selectionEnd || field.selectionStart !== (up ? 0 : field.value.length)))
        return;
      const stops = free.hidden ? [...rows] : [...rows, field];
      if (!stops.length) return;
      e.preventDefault();
      cancel();
      const i = stops.indexOf(target);
      stops[i === -1 ? up ? stops.length - 1 : 0 : (i + (up ? -1 : 1) + stops.length) % stops.length].focus();
    } else if (!typed && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      if (!e.repeat) go(form.index + (e.key === "ArrowLeft" ? -1 : 1));
    }
  }
  return {
    node,
    keydown,
    update(next, canAnswer, allowFocus) {
      const availabilityChanged = enabled !== canAnswer;
      enabled = canAnswer;
      if (!enabled) cancel();
      if (node.hidden && next === prompt) return;
      if (next && prompt && !node.hidden && (next === prompt || form.id === formId(session(), next))) {
        const changed = next.pending !== prompt.pending;
        if (next.pending || next.key !== prompt.key) cancel();
        prompt = next;
        if (availabilityChanged || changed) paint();
        return;
      }
      cancel();
      composing = false;
      issue();
      prompt = next;
      folded = false;
      node.hidden = !next;
      if (!next) {
        attachments?.dispose();
        attachments?.button.remove();
        attachments = void 0;
        node.replaceChildren();
        list.replaceChildren();
        field.value = "";
        heading.replaceChildren();
        return;
      }
      node.replaceChildren(heading, list, free, footer);
      form = formFor(next, session());
      form.closed = false;
      draw2();
      if (next.kind === "blocking" && allowFocus && current() && !answered(form.index)) {
        if (!next.questions[form.index].options.length && next.questions[form.index].allowText)
          field.focus({ preventScroll: true });
        else node.focus({ preventScroll: true });
      }
    },
    blocking: () => !!prompt && !node.hidden && prompt.kind === "blocking",
    /** An answer is on its way, its files included. */
    busy: () => busy,
    dispose() {
      disposed = true;
      attachments?.dispose();
      cancel();
    }
  };
}
var questionCss = `
.ask-card{--ask-color:var(--orca-chat-foreground,var(--fg));--ask-fill:color-mix(in srgb,var(--fg) 5%,var(--bg));color:var(--ask-color);background:var(--bg);border:1px solid color-mix(in srgb,var(--accent) 28%,transparent);border-radius:12px;box-shadow:0 1px 3px #0001;outline:none;max-height:clamp(132px,calc(100cqh - 228px),55cqh);min-width:0;overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;margin-bottom:8px;font:14px/20px var(--app-font);letter-spacing:.01em}
.ask-heading{display:flex;align-items:flex-start;gap:6px;flex-wrap:wrap;background:color-mix(in srgb,var(--accent) 9%,var(--bg));padding:8px 6px 8px 14px;min-height:36px}
.ask-heading>svg{margin-top:3px;width:14px;height:14px;color:var(--accent)}
.ask-title{flex:1;min-width:min(19ch,calc(100% - 54px));font-weight:500;overflow-wrap:anywhere;user-select:text}
.ask-title p{margin:0}.ask-title p+p{margin-top:8px}
.ask-title :is(ol,ul){padding-left:20px;margin-block:4px}
.ask-title .md-link{display:inline;white-space:normal;padding:0;vertical-align:baseline;overflow-wrap:anywhere;text-decoration:underline;color:var(--orca-chat-link,light-dark(#094d9c,#8abafa))}
.ask-title :is(pre,code){white-space:pre-wrap;font:12px/18px var(--code-font)}
.ask-nav{display:flex;align-items:center;gap:4px;justify-content:flex-end;flex-wrap:wrap;margin-left:auto;font-size:12px;color:var(--muted)}
.ask-control{width:24px;height:24px;padding:0}
.ask-list{display:flex;flex-direction:column;gap:6px;padding:10px 14px 4px}
.ask-choice,.ask-free{display:flex;align-items:flex-start;gap:10px;justify-content:flex-start;text-align:left;white-space:normal;border-radius:10px;background:var(--ask-fill);padding:10px 12px;width:100%;min-width:0}
.ask-choice:enabled:hover{background:color-mix(in srgb,var(--fg) 8%,var(--bg))}
.ask-choice:focus-visible,.ask-free:focus-within{outline:2px solid color-mix(in srgb,var(--fg) 45%,transparent);outline-offset:2px}
.ask-number{flex:none;width:22px;height:22px;display:flex;align-items:center;justify-content:center;border-radius:6px;font-size:12px;font-weight:600;background:var(--bg);box-shadow:inset 0 0 0 1px var(--line)}
.ask-number svg{width:14px;height:14px;stroke-width:2}
.ask-choice[aria-pressed=true],.ask-free.picked{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fg) 45%,transparent)}
.ask-choice[aria-pressed=true] .ask-number,.picked .ask-number,.ask-confirm{background:var(--accent);color:var(--orca-primary-foreground,var(--bg))}
.ask-option-text{min-width:0;overflow-wrap:anywhere;font-size:14px;font-weight:500}
.ask-description{display:block;margin-top:2px;color:var(--muted);font-size:13px;font-weight:400}
.ask-recommended{display:inline-block;border-radius:20px;margin-left:6px;padding-inline:6px;font-size:11px;line-height:16px;font-weight:600;color:var(--success);background:color-mix(in srgb,var(--success) 16%,transparent)}
.ask-preview{margin:6px 0 0;white-space:pre-wrap;font-size:12px}
.ask-free{margin:8px 14px 0;width:auto;padding-block:8px}
.ask-free:not(.picked) .ask-number{box-shadow:none;background:none;color:var(--muted)}
.ask-free textarea[rows="3"]{min-height:64px;max-height:240px}.ask-footer .attachment-trigger{margin-right:auto}.ask-card>.attachment-list{padding:5px 14px 0}.ask-free textarea{field-sizing:content;min-width:0;min-height:20px;max-height:120px;padding:1px 0;resize:none;line-height:20px;scrollbar-width:thin}
.ask-footer{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:12px 14px 14px}
.ask-error{min-width:0;font-size:12px;color:var(--danger);overflow-wrap:anywhere}
.ask-confirm{flex:none;min-width:92px;height:32px;padding:0 12px;border-radius:10px;font-weight:600}
.ask-confirm:enabled:hover{background:color-mix(in srgb,var(--accent) 90%,var(--bg));color:var(--orca-primary-foreground,var(--bg))}
.ask-confirm.skip{color:var(--fg);background:none;border:1px solid var(--line)}
.ask-confirm.skip:enabled:hover{color:var(--fg);background:var(--hover)}
@container(max-width:310px){.ask-heading{padding-left:9px}.ask-list,.ask-footer{padding-inline:8px}.ask-choice,.ask-free{gap:7px;padding-inline:8px}.ask-free{margin-inline:8px}}
`;

// editor/column-widths.ts
var widthKey = (layout2, count) => layout2 + ".widths." + count;
var tooLate = () => new Promise((_, reject) => setTimeout(reject, 1e3, Error("Widths took too long")));
function columnWidths(store2, budget = frameBudget) {
  const pending = /* @__PURE__ */ new Map();
  async function remember(layout2, before, next) {
    const count = before.slots.length;
    if (count < 2 || count === next.slots.length && flat(boardTree(next))) return;
    const row = boardTree(before);
    if (typeof row === "number" || !flat(row)) return;
    const key2 = widthKey(layout2, count);
    const widths2 = row.parts.map(([width]) => width);
    const save = { widths: widths2, writing: pending.get(key2)?.writing };
    pending.set(key2, save);
    if (save.writing) return;
    save.writing = send(key2);
    try {
      await save.writing;
    } finally {
      const last = pending.get(key2);
      if (last?.writing === save.writing) last.writing = void 0;
    }
  }
  async function send(key2) {
    let retries = 0;
    while (pending.has(key2)) {
      const save = pending.get(key2);
      try {
        budget.spend();
        await store2.set(key2, save.widths);
      } catch (error) {
        if (save !== pending.get(key2)) continue;
        const wait = retryAfter(error);
        if (wait === void 0 || retries++ >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait || 500));
        continue;
      }
      if (save === pending.get(key2)) pending.delete(key2);
    }
  }
  async function read2(layout2, count) {
    const key2 = widthKey(layout2, count);
    const widths2 = pending.get(key2)?.widths ?? await Promise.race([stored(key2), tooLate()]);
    if (!Array.isArray(widths2) || widths2.length !== count) return;
    return readTile({ axis: "x", parts: widths2.map((width, i) => [width, i]) }, count);
  }
  function stored(key2) {
    return readWithRetry(() => {
      budget.spend();
      return store2.get(key2);
    });
  }
  function flush() {
    return Promise.allSettled(Array.from(pending.values(), (save) => save.writing));
  }
  return { remember, read: read2, flush };
}

// editor/tab-state.ts
function createTabMemory() {
  const shown = /* @__PURE__ */ new Set();
  const working = /* @__PURE__ */ new Map();
  const finished = /* @__PURE__ */ new Set();
  const failed = /* @__PURE__ */ new Set();
  return {
    show(ids) {
      for (const id of ids) {
        shown.delete(id);
        shown.add(id);
        working.delete(id);
        finished.delete(id);
        failed.delete(id);
      }
    },
    /** A message from a tab out of sight did not get through. */
    fail(id) {
      failed.add(id);
    },
    /** A tab that was still working left the screen. */
    leaveWorking(id, row) {
      working.set(id, row);
    },
    /** The session list has a new row for a background tab. */
    observe(id, row) {
      const ended = row.state === "done" || row.state === "idle";
      if (!ended) finished.delete(id);
      if (row.state === "working") {
        working.set(id, row);
        return;
      }
      if (!working.has(id)) return;
      const before = working.get(id);
      if (before && before.state !== "working" && before.updatedAt === row.updatedAt) return;
      working.delete(id);
      if (ended) finished.add(id);
    },
    finished: (id) => finished.has(id),
    failed: (id) => failed.has(id),
    /** The one of these that was on screen last. */
    latest(ids) {
      let last;
      for (const id of shown) if (ids.includes(id)) last = id;
      return last;
    }
  };
}
function surplus(kept, limit, busy) {
  let over = kept.size - limit;
  return [...kept].filter(([, item]) => over > 0 && !busy(item) && over-- > 0);
}

// editor/session-actions.ts
function workspaceGroup(s) {
  const project = s.projectId || s.project || "";
  return JSON.stringify(s.workspaceId ? [project, s.workspaceId] : [project, null, s.workspace]);
}
var valid = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(id) && !id.startsWith("term_");
function readPinned(raw) {
  if (typeof raw === "string") {
    try {
      const ids = JSON.parse(raw);
      if (Array.isArray(ids)) return new Set(ids.filter(valid).slice(0, 128));
    } catch {
    }
  }
  return /* @__PURE__ */ new Set();
}
function byPin(sessions2, pinned2) {
  if (!pinned2.size) return sessions2;
  return [
    ...sessions2.filter((s) => pinned2.has(s.id)),
    ...sessions2.filter((s) => !pinned2.has(s.id))
  ];
}
var pinKey = "grid.sessions.pinned.v1";
var pinned = /* @__PURE__ */ new Set();
var icons = {
  pin: "M12 17v5M5 17h14l-3-5V5l1-2H7l1 2v7Z",
  edit: "M12 20h9M4 16 17 3l4 4L8 20H4z",
  new: "M8 12h8M12 8v8M6 3h12a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H9l-6 2V6a3 3 0 0 1 3-3",
  open: "M14 3h7v7m0-7L10 14m0-9H4v16h15v-7"
};
function popupMenu(anchor, label2) {
  if (document.querySelector("dialog[open]")) return;
  const dialog = element("dialog", "session-menu");
  dialog.setAttribute("aria-label", label2);
  function dismiss() {
    dialog.close();
    if (anchor.isConnected) anchor.focus({ preventScroll: true });
  }
  dialog.onclose = () => dialog.remove();
  dialog.addEventListener("pointerdown", (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      dismiss();
  });
  dialog.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      dismiss();
      return;
    }
    if (!dialog.classList.contains("renaming") && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const choices2 = Array.from(dialog.querySelectorAll("button"));
      const i = choices2.indexOf(document.activeElement);
      choices2[(i + (e.key === "ArrowUp" ? -1 : 1) + choices2.length) % choices2.length]?.focus();
    }
  });
  function open() {
    const rect = anchor.getBoundingClientRect();
    document.body.append(dialog);
    dialog.showModal();
    const { offsetWidth: width, offsetHeight: height } = dialog;
    const left = Math.min(rect.right - width, innerWidth - width - 6);
    const below = rect.bottom + height + 8 <= innerHeight;
    dialog.style.left = Math.max(6, left) + "px";
    dialog.style.top = Math.max(6, below ? rect.bottom + 3 : rect.top - height - 3) + "px";
  }
  return { dialog, dismiss, open };
}
function sessionMenu(anchor, session, events) {
  const id = session.id;
  const wasPinned = pinned.has(id);
  const menu = popupMenu(anchor, title(session) + " 세션 메뉴");
  if (!menu) return;
  const { dialog, dismiss } = menu;
  let pending = false;
  async function perform(kind, name2) {
    if (pending || !dialog.open) return;
    if (!events.canRun()) {
      dismiss();
      events.notify("세션이 바뀌었어요. 다시 선택하세요.");
      return;
    }
    pending = true;
    dismiss();
    try {
      if (kind === "pin") {
        await events.pin(!wasPinned);
        return;
      }
      const info = await orca.plugin.request("grid.sessionAction", {
        action: "info",
        id,
        ownerToken: session.ownerToken
      });
      if (!("token" in info) || !events.canRun() || info.agent !== session.agent)
        throw { code: "conflict" };
      if (kind === "open") {
        await orca.plugin.request("grid.reveal", { id, key: info.key });
      } else if (kind === "rename") {
        const result = await orca.plugin.request("grid.sessionAction", {
          action: "rename",
          id,
          token: info.token,
          name: name2
        });
        if (!("renamed" in result)) throw Error();
        await events.refresh();
      } else {
        const result = await orca.plugin.request("grid.sessionAction", {
          action: "create",
          id,
          token: info.token
        });
        if (!("created" in result)) throw Error();
        await events.refresh(events.canRun() ? result.created : void 0);
      }
    } catch (error) {
      const code = error?.code;
      events.notify(
        code === "conflict" ? "세션이 바뀌었어요. 다시 선택하세요." : code === "not_permitted" ? "이 작업은 지원되는 로컬 채팅에서만 가능해요." : kind === "create" ? "새 채팅을 확인할 수 없어요. 다시 만들기 전에 원본 탭을 확인하세요." : kind === "pin" ? "고정 상태를 저장할 수 없어요." : kind === "rename" ? "이름 변경을 확인할 수 없어요. 원본 채팅을 확인하세요." : "원본 채팅을 열 수 없어요."
      );
    }
  }
  function rename() {
    dialog.classList.add("renaming");
    const label2 = element("label", "", "채팅 이름 변경");
    const input = element("input");
    input.autocomplete = "off";
    input.type = "text";
    input.maxLength = 128;
    input.value = session.title;
    label2.append(input);
    const actions2 = element("div", "session-name-actions");
    const cancel = element("button", "", "취소");
    const apply = element("button", "", "변경");
    cancel.type = apply.type = "button";
    cancel.onclick = dismiss;
    const validate2 = () => {
      apply.disabled = !input.value.trim() || input.value.trim() === session.title || input.value.trim().length > 128;
    };
    input.oninput = validate2;
    const commit = (e) => {
      validate2();
      if (e.isTrusted && !apply.disabled) void perform("rename", input.value.trim());
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter" && !e.repeat && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        commit(e);
      }
    };
    apply.onclick = commit;
    actions2.append(cancel, apply);
    validate2();
    dialog.replaceChildren(label2, actions2);
    input.focus();
    input.select();
  }
  function add(label2, icon2, fn) {
    const button2 = element("button");
    button2.type = "button";
    button2.append(glyph(icons[icon2]), element("span", "clip", label2));
    button2.onclick = (e) => {
      if (e.isTrusted && e.detail < 2) fn();
    };
    dialog.append(button2);
  }
  add("원본 채팅 열기", "open", () => void perform("open"));
  add("새 채팅 · " + session.agent, "new", () => void perform("create"));
  add("채팅 이름 변경", "edit", rename);
  add(wasPinned ? "Grid 고정 해제" : "Grid에 고정", "pin", () => void perform("pin"));
  menu.open();
}
var sessionCss = `
.session-menu{width:max-content;min-width:min(194px,calc(100vw - 12px));max-width:min(336px,calc(100vw - 12px));max-height:calc(100vh - 12px);position:fixed;inset:auto;margin:0;padding:4px;color:var(--fg);background:var(--orca-popover,var(--bg));box-shadow:0 12px 36px #0002;border:1px solid var(--line);border-radius:9px;font:13px/20px var(--app-font)}
.session-menu::backdrop{background:transparent}
.session-menu>button{display:flex;width:100%;height:30px;justify-content:flex-start;gap:8px;text-align:left}
.session-menu>button svg{color:var(--muted);width:14px;height:14px}
.session-menu.renaming{width:min(330px,calc(100vw - 24px));padding:16px;inset:0!important;margin:auto}
.session-menu.renaming label{display:block;font-weight:600}
.session-menu.renaming input{margin:10px 0;display:block;width:100%;font-weight:400;border:1px solid var(--line);padding:6px 8px;border-radius:6px}
.session-menu.renaming input:focus{border-color:var(--muted)}
.session-name-actions{display:flex;justify-content:flex-end;gap:8px}
.session-name-actions button:last-child{background:var(--fg);color:var(--bg)}
`;

// editor/shortcut-hints.ts
var HOLD_MS = 400;
function createHold(allowed, toggle) {
  let timer;
  let shown = false;
  function clear() {
    clearTimeout(timer);
    timer = void 0;
    if (!shown) return;
    shown = false;
    toggle(false);
  }
  function handle(event) {
    const held = event.metaKey && event.altKey;
    const modifier = event.key === "Meta" || event.key === "Alt";
    const composing = event.isComposing || event.keyCode === 229;
    if (event.type === "keydown" && modifier && held && !event.ctrlKey && !event.shiftKey && !composing) {
      if (shown || timer !== void 0 || !allowed()) return;
      timer = setTimeout(() => {
        timer = void 0;
        if (!allowed()) return;
        shown = true;
        toggle(true);
      }, HOLD_MS);
      return;
    }
    const ends = event.type === "keydown" || event.type === "pointerdown" || modifier;
    if (ends || !held) clear();
  }
  return { handle, clear };
}
function capGroup(caps) {
  const group2 = element("span", "keys");
  for (const cap of caps) group2.append(element("kbd", "", cap));
  return group2;
}
function keys(action2) {
  return capGroup(keyCaps(action2));
}
function holdTip() {
  const tip = element("div", "hold-tip");
  tip.append(capGroup(heldCaps), "를 누르고 있으면 단축키가 보여요.");
  return tip;
}
function showKey(host, action2, label2 = host.getAttribute("aria-label") ?? "") {
  host.title = tooltip(label2, action2);
  host.setAttribute("aria-keyshortcuts", ariaKeys(action2));
  host.dataset.hint = action2;
  host.dataset.hintKey = hintKey(action2);
}
function clearKey(host) {
  host.removeAttribute("aria-keyshortcuts");
  delete host.dataset.hint;
  delete host.dataset.hintKey;
}
function line(frame2, usable2, narrow) {
  const bar = element("div", "hold-line");
  bar.setAttribute("aria-hidden", "true");
  const crowded = Array.from(
    frame2.querySelectorAll(
      ":is(.pane.selected *,.grid-toolbar *)[data-hint]:not([hidden],:disabled)"
    )
  ).filter((host) => !host.checkVisibility()).map((host) => host.dataset.hint);
  const rows = [...holdLine];
  for (const action2 of new Set(crowded))
    if (!holdLine.flat().includes(action2)) rows.splice(-1, 0, [action2]);
  for (const row of rows) {
    if (!usable2(row[0])) continue;
    if (narrow && ["previous-tab", "remove-tab", "restore"].includes(row[0])) continue;
    const item = element("span");
    const caps = row.map(hintKey).join(" ");
    item.append(element("kbd", "", caps), shortcuts[row[0]].short ?? "");
    bar.append(item);
  }
  return bar;
}
function registerHints(frame2, stage3, allowed, usable2) {
  let bar;
  const { handle } = createHold(allowed, (on) => {
    bar?.remove();
    if (on) {
      const width = stage3.offsetWidth;
      bar = line(frame2, usable2, width < 360);
      bar.style.left = stage3.offsetLeft + width / 2 + "px";
      bar.style.maxWidth = Math.max(0, width - 24) + "px";
      frame2.append(bar);
      frame2.style.setProperty("--hint-clearance", bar.offsetHeight + 16 + "px");
    }
    frame2.classList.toggle("hinting", on);
  });
  const options = { capture: true, passive: true };
  for (const type of ["keydown", "keyup", "pointerdown", "pointermove", "wheel"])
    window.addEventListener(type, handle, options);
  for (const type of ["blur", "resize"]) window.addEventListener(type, handle);
  document.addEventListener("visibilitychange", handle);
}
function openShortcuts() {
  if (document.querySelector("dialog[open]")) return;
  const dialog = element("dialog", "shortcut-sheet");
  const heading = element("h2", "", "단축키");
  heading.id = "grid-shortcuts-title";
  dialog.setAttribute("aria-labelledby", heading.id);
  dialog.tabIndex = -1;
  const close = button("닫기", "icon", "close");
  close.onclick = () => dialog.close();
  const head = element("header");
  head.append(heading, close);
  const groups = element("div", "shortcut-groups");
  for (const [name2, rows] of sheetGroups) {
    const section = element("section");
    const list = element("dl");
    for (const row of rows) {
      const entry = element("div");
      const combos = element("dd");
      combos.append(...row.map(keys));
      const label2 = row.map((action2) => shortcuts[action2].label).join(" / ");
      entry.append(element("dt", "", label2), combos);
      list.append(entry);
    }
    section.append(element("h3", "", name2), list);
    groups.append(section);
  }
  const card = element("div", "shortcut-card");
  card.append(head, groups);
  dialog.append(card);
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    const match = matchShortcut(e);
    if (match?.action !== "all-shortcuts") return;
    e.preventDefault();
    if (!match.repeat) dialog.close();
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  dialog.focus();
}
var hinted = ".hinting :is(.pane.selected *,:not(.pane *))[data-hint]:not(:disabled)";
var shortcutCss = `
.keys{display:inline-flex;gap:2px;flex:none}
:is(.keys,.hold-line) kbd{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 4px;border-radius:4px;border:1px solid var(--line);background:color-mix(in srgb,var(--fg) 5%,var(--orca-popover,var(--bg)));color:var(--fg);font:500 11px/1 var(--app-font)}
:where(${hinted}){position:relative}
${hinted}{opacity:1}
${hinted}::before{content:attr(data-hint-key) / "";box-sizing:border-box;position:absolute;z-index:3;top:50%;left:50%;translate:-50% -50%;width:max-content;min-width:min(20px,100%);height:20px;padding:0 5px;display:grid;place-items:center;border-radius:5px;background:var(--accent);color:var(--orca-primary-foreground,var(--bg));font:600 11px/1 var(--app-font)}
${hinted}[data-hint-at=start]::before{left:0;translate:0 -50%}
.grid-toolbar .layout-trigger{position:relative}
.grid-frame:not(.hinting) .grid-toolbar :is(.add-column,.layout-trigger[aria-expanded=false]):focus-visible:not(:hover)::before{
  content:attr(title) / "";position:absolute;z-index:20;top:calc(100% + 4px);right:0;width:max-content;
  max-width:calc(100cqw - 14px);white-space:normal;word-break:keep-all;pointer-events:none;
  padding:4px 8px;border:1px solid var(--line);border-radius:6px;background:var(--orca-popover,var(--bg));
  color:var(--orca-popover-foreground,var(--fg));font:12px/1.5 var(--app-font);box-shadow:0 3px 12px #0002
}
.hinting .pane[data-number]::before{content:"";position:absolute;z-index:6;inset:36px 0 0;pointer-events:none;background:color-mix(in srgb,var(--chat-canvas) 55%,transparent)}
.hinting .pane[data-number]::after{content:attr(data-number) / "";box-sizing:border-box;position:absolute;z-index:7;inset-inline:0;margin-inline:auto;top:clamp(36px,50% - 7px,100% - 50px - var(--hint-clearance));width:50px;height:50px;pointer-events:none;display:grid;place-items:center;border:1px solid var(--line);border-radius:13px;background:var(--orca-popover,var(--bg));color:var(--fg);box-shadow:0 4px 16px #0002;font:600 24px/1 var(--app-font)}
.hinting .pane.selected[data-number]::after{border-color:transparent;background:var(--accent);color:var(--orca-primary-foreground,var(--bg))}
.hold-line{position:absolute;z-index:20;bottom:12px;transform:translateX(-50%);width:max-content;display:flex;flex-wrap:wrap;justify-content:center;gap:4px 12px;padding:8px 13px;pointer-events:none;border:1px solid var(--line);border-radius:11px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 8px 28px #0002;font-size:12px}
.hold-tip{padding:0 10px;font-size:12px;line-height:20px;text-align:center;text-wrap:balance;word-break:keep-all}
.hold-tip .keys{margin-right:3px}
.hold-line span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
@media(max-width:359px){.hold-line{gap:3px 7px;padding:5px 7px;font-size:11px}.hold-line span{gap:3px}}
.shortcut-sheet{width:min(620px,calc(100vw - 24px));max-height:calc(100vh - 24px);padding:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;outline:none;border:1px solid var(--line);border-radius:13px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 12px 40px #0002}
.shortcut-sheet::backdrop{background:color-mix(in srgb,var(--bg) 60%,transparent)}
.shortcut-card{padding:14px 18px 12px}
.shortcut-card header{display:flex;align-items:center;justify-content:space-between}
.shortcut-card :is(h2,h3,dl,dd){margin:0}
.shortcut-card h2{font-size:14px;font-weight:600}
.shortcut-card h3{margin:8px 0 2px;font-size:12px;font-weight:500;color:var(--muted)}
.shortcut-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:0 26px}
.shortcut-groups dl>div{display:flex;flex-wrap:wrap;align-items:center;gap:2px 10px;min-height:27px;padding:3px 0;word-break:keep-all;border-bottom:1px solid color-mix(in srgb,var(--line) 60%,transparent)}
.shortcut-groups dd{display:flex;gap:4px;margin-left:auto}
@media(prefers-reduced-motion:no-preference){
 .hold-line,.shortcut-sheet{animation:grid-reveal 115ms cubic-bezier(.2,.8,.2,1)}
 ${hinted}::before,.hinting .pane[data-number]:is(::before,::after){animation:grid-appear 105ms ease-out}
}
`;

// editor/tab-strip.ts
var SHOWN = 84;
var OTHER = 60;
var GAP = 2;
var runs = [];
function tabsInView(count, shown, room, more, before) {
  const step = OTHER + GAP;
  const spare = room - SHOWN;
  if ((count - 1) * step <= spare) return [0, count];
  const size = 1 + Math.max(0, Math.floor((spare - more - GAP) / step));
  const stays = before !== void 0 && before <= shown && shown < before + size;
  const start2 = stays ? before : shown - Math.floor((size - 1) / 2);
  const first = Math.max(0, Math.min(start2, count - size));
  return [first, first + size];
}
var signs = ["waiting", "blocked", "failed", "finished"];
function describe({ name: name2, detail, state }) {
  return [name2, [detail, state && statusLabel(state)].filter(Boolean).join(" · ")].filter(Boolean).join("\n");
}
function tabView(id, go, remove) {
  const node = element("div", "tab");
  node.dataset.tab = id;
  const open = button("", "tab-go");
  open.dataset.hintAt = "start";
  open.onclick = () => go(id);
  const close = button("", "icon tab-close", "close");
  close.onclick = () => remove(id);
  node.append(open, close);
  let drawn = "";
  function update(tab, enabled, neighbour) {
    const next = JSON.stringify([tab, enabled, neighbour]);
    if (next === drawn) return;
    drawn = next;
    open.replaceChildren(...tab.state ? [dot(tab.state)] : [], element("span", "clip", tab.name));
    open.disabled = !enabled;
    open.setAttribute(
      "aria-label",
      [tab.name, tab.state && statusLabel(tab.state)].filter(Boolean).join(" · ")
    );
    if (neighbour)
      showKey(
        open,
        neighbour,
        describe(tab) + (neighbour === "next-tab" ? "\n다음 탭" : "\n이전 탭")
      );
    else {
      clearKey(open);
      open.title = describe(tab);
    }
    close.title = tab.name + " 탭 빼기";
    close.setAttribute("aria-label", close.title);
    close.disabled = !enabled || tab.locked;
  }
  return { node, update };
}
function createTabStrip(change, go, remove) {
  const node = element("div", "tab-strip");
  const own = element("div", "tab on");
  const close = button("", "icon tab-close", "close");
  close.hidden = true;
  close.onclick = () => remove(tabs[shown].id);
  own.append(change, close);
  const more = button("", "tab-more");
  more.hidden = true;
  more.setAttribute("aria-haspopup", "dialog");
  more.onclick = openMore;
  node.append(own, more);
  node.addEventListener("auxclick", (event) => {
    const tab = event.target.closest(".tab");
    if (event.button !== 1 || !tab || tabs.length < 2) return;
    const id = tab.dataset.tab;
    if (!tabs.find((item) => item.id === id)?.locked) remove(id);
  });
  const views = /* @__PURE__ */ new Map();
  let tabs = [];
  let shown = 0;
  let pane = 0;
  let folded = [];
  function fit() {
    const head = node.parentElement;
    if (!head?.clientWidth) return;
    const { paddingLeft, paddingRight } = getComputedStyle(head);
    let room = head.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    for (const item of head.children) {
      const width = item === node ? 0 : item.offsetWidth;
      if (width) room -= width + GAP;
    }
    const last = runs[pane];
    const before = last?.room === room ? last.start : void 0;
    let start2 = 0;
    let end = 0;
    for (let width = 0; ; width = more.offsetWidth) {
      [start2, end] = tabsInView(tabs.length, shown, room, width, before);
      folded = tabs.filter((_, i) => i < start2 || i >= end);
      markMore();
      if (more.offsetWidth <= width) break;
    }
    runs[pane] = { start: start2, room };
    tabs.forEach(({ id }, i) => {
      const view = views.get(id);
      const hidden = i < start2 || i >= end;
      if (view && view.node.hidden !== hidden) view.node.hidden = hidden;
    });
    node.classList.toggle("tight", end - start2 === 1);
  }
  function markMore() {
    if (more.hidden !== !folded.length) more.hidden = !folded.length;
    const sign = signs.find((state) => folded.some((tab) => tab.state === state));
    const label2 = `가려진 탭 ${folded.length}개 보기` + (sign ? " · " + statusLabel(sign) : "");
    if (more.title === label2) return false;
    more.title = label2;
    more.setAttribute("aria-label", label2);
    more.replaceChildren(...sign ? [dot(sign)] : [], "+" + folded.length);
    return true;
  }
  function openMore() {
    const menu = popupMenu(more, "가려진 탭");
    if (!menu) return;
    for (const tab of folded) {
      const { id, name: name2, state } = tab;
      const row = element("button");
      row.type = "button";
      row.title = describe(tab);
      row.append(element("span", "clip", name2));
      if (state) {
        row.prepend(dot(state));
        row.append(element("span", "tab-state", statusLabel(state)));
      }
      row.onclick = () => {
        menu.dismiss();
        go(id);
      };
      menu.dialog.append(row);
    }
    menu.open();
  }
  function update(next, at, index, enabled) {
    const many = next.length > 1;
    const moved = next.length !== tabs.length || next.some(({ id }, i) => id !== tabs[i].id);
    tabs = next;
    shown = at;
    pane = index;
    if (moved) {
      own.dataset.tab = next[at].id;
      for (const id of views.keys()) if (!next.some((tab) => tab.id === id)) views.delete(id);
      const nodes = next.map(({ id }, i) => {
        if (i === at) return own;
        const view = views.get(id) ?? tabView(id, go, remove);
        views.set(id, view);
        return view.node;
      });
      arrange(node, [...many ? nodes : [own], more]);
      close.hidden = !many;
      if (many) {
        node.setAttribute("role", "group");
        change.setAttribute("aria-current", "true");
      } else {
        node.removeAttribute("role");
        node.removeAttribute("aria-label");
        change.removeAttribute("aria-current");
      }
    }
    if (many) {
      const label2 = pane + 1 + "번 칸 탭";
      if (node.getAttribute("aria-label") !== label2) node.setAttribute("aria-label", label2);
      const name2 = next[at].name + " 탭 빼기";
      if (close.getAttribute("aria-label") !== name2) {
        close.setAttribute("aria-label", name2);
        showKey(close, "remove-tab");
      }
      close.disabled = !enabled || next[at].locked;
      const after = (at + 1) % next.length;
      const before = (at + next.length - 1) % next.length;
      next.forEach((tab, i) => {
        const key2 = i === after ? "next-tab" : i === before ? "previous-tab" : void 0;
        views.get(tab.id)?.update(tab, enabled, key2);
      });
    }
    folded = folded.flatMap(({ id }) => next.find((tab) => tab.id === id) ?? []);
    if (markMore() || moved) fit();
  }
  const sizes = new ResizeObserver(fit);
  return {
    node,
    update,
    fit,
    /** Follows the width of the header once the strip is in it. */
    watch: () => sizes.observe(node.parentElement),
    dispose: () => sizes.disconnect()
  };
}
var tabStripCss = `
.tab-strip{display:flex;align-items:center;gap:${GAP}px;min-width:0;flex:0 1 auto}
.tab-strip:has(+[hidden]),.new-tab{margin-right:auto}
.tab{position:relative;display:flex;min-width:${OTHER}px;max-width:180px;flex:0 99999 auto;align-items:center;border-radius:6px;color:var(--muted)}
.tab.on{--tab:color-mix(in srgb,var(--fg) 3.5%,var(--bg));min-width:0;max-width:none;flex-shrink:1}
.many .tab.on{min-width:${SHOWN}px;max-width:180px;background:var(--tab)}
.many .tight .tab.on{min-width:0}
.selected .tab.on{--tab:color-mix(in srgb,var(--fg) 9%,var(--bg))}
.many .choose{flex:1;justify-content:flex-start}
.many .choose,.many .choose:enabled:hover{background:none}
.many .choose>svg{display:none}
.tab-go{flex:1;min-width:0;height:26px;padding:4px 8px;justify-content:flex-start;font-weight:500}
.tab-go:enabled:hover{background:none;color:inherit}
.tab:not(.on){--tab:color-mix(in srgb,var(--fg) 4%,var(--bg))}
.tab:not(.on):is(:hover,:focus-within){background:var(--tab);color:var(--fg)}
.pane-head .tab-close{width:18px;height:18px;margin-right:4px;padding:3px}
.pane-head .tab-close svg{width:12px;height:12px}
.tab:not(.on)>.tab-close{position:absolute;right:0;margin:0 4px;background:var(--tab);box-shadow:-4px 0 3px var(--tab)}
.tab:not(.on):not(:hover)>.tab-close:not(:focus-visible){opacity:0;pointer-events:none}
.pane-head .tab-close:enabled:hover{background:color-mix(in srgb,var(--fg) 12%,var(--bg))}
.tab-more{position:relative;flex:none;height:22px;padding:0 6px;font-size:11px;color:var(--muted);background:color-mix(in srgb,var(--fg) 5%,transparent)}
:is(.tab,.tab-more,.session-menu) .dot:is([data-state=waiting],[data-state=blocked]){box-shadow:0 0 0 3px color-mix(in srgb,light-dark(#ad6a09,#f4b961) 28%,transparent)}
.session-menu .tab-state{margin-left:auto;padding-left:12px;font-size:12px;color:var(--muted)}
.extras{display:flex;justify-content:flex-end;gap:${GAP}px;flex:1;min-width:24px;container:extras/inline-size;pointer-events:none}
.extras>*{pointer-events:auto}
@container extras (max-width:49px){.maximize{display:none}}
.many .extras{flex:none;min-width:0;container:none}
@container pane (max-width:470px){.many .find-trigger{display:none}}
@container pane (max-width:430px){.many .maximize{display:none}}
@container pane (max-width:400px){.many .extras{display:none}}
@container pane (max-width:310px){.extras{min-width:19px}.pane-head .find-trigger{width:19px}}
@container pane (max-width:239px){
 .pane-head:not(.many) .choose{padding-inline:3px;gap:2px}
 .many .choose{padding-inline:6px}
 .on>.tab-close{position:absolute;right:0;margin:0 4px;background:var(--tab);box-shadow:-4px 0 3px var(--tab)}
 .on:not(:hover)>.tab-close:not(:focus-visible){opacity:0;pointer-events:none}
}
`;

// editor/pane-recovery.ts
function backupPaths(board2, identities) {
  const paths3 = /* @__PURE__ */ new Set();
  for (const identity of identities) {
    try {
      const fields2 = JSON.parse(identity);
      if (Array.isArray(fields2) && fields2.length === 2 && fields2[0] === board2 && typeof fields2[1] === "string" && fields2[1].startsWith("/") && !fields2[1].includes("\0"))
        paths3.add(fields2[1]);
    } catch {
    }
  }
  return [...paths3];
}
async function storedPaths(board2) {
  return backupPaths(board2, await listBackups("file"));
}
function parseDraft(metadata, text2) {
  try {
    const data = JSON.parse(metadata ?? "");
    if (data && typeof data.id === "string" && data.id && typeof data.href === "string" && data.href && (data.original === void 0 || typeof data.original === "string" && /^[a-f0-9]{64}$/.test(data.original)))
      return {
        text: text2,
        source: {
          id: data.id,
          href: data.href,
          scope: "",
          ...typeof data.fromMessage === "string" && data.fromMessage ? { fromMessage: data.fromMessage } : data.fromChange === true ? { fromChange: true } : {}
        },
        original: data.original
      };
  } catch {
  }
}
function sameOriginal(draft, base) {
  return !!draft.original && draft.original === base.contentHash;
}
var FileRecovery = class {
  constructor(board2, path, report) {
    this.report = report;
    this.box = backupFor("file", JSON.stringify([board2, path]));
  }
  report;
  box;
  sequence = 0;
  last;
  metadata;
  available = false;
  issue = "";
  get warning() {
    return this.issue || (!this.box.persistent ? "암호화 저장소에 연결할 수 없어 앱을 종료하면 복구할 수 없어요." : "");
  }
  async read() {
    try {
      const text2 = await this.box.read();
      const draft = text2 === void 0 ? void 0 : parseDraft(this.box.metadata, text2);
      if (text2 !== void 0 && !draft) throw Error();
      this.available = true;
      this.last = text2;
      this.metadata = this.box.metadata;
      return draft;
    } catch {
      this.issue = "저장된 복구본을 읽지 못했어요. 닫기 전에 파일을 저장하세요.";
    }
  }
  failed(sequence, err) {
    if (this.sequence !== sequence) return;
    this.last = void 0;
    this.metadata = void 0;
    const code = err?.code;
    this.issue = code === "conflict" ? "다른 창의 복구본을 유지했어요. 이 창의 편집 내용은 따로 저장하세요." : code === "too_large" ? "복구본의 저장 한도를 넘었어요. 사본을 저장하세요." : "변경사항을 백업할 수 없어요. 닫기 전에 파일을 저장하세요.";
    this.report();
  }
  capture(copy2) {
    if (!this.available) return;
    if (!copy2.dirty && !copy2.pending) {
      if (this.last !== void 0) void this.clear();
      return;
    }
    const metadata = JSON.stringify({
      id: copy2.source.id,
      href: copy2.source.href,
      fromMessage: copy2.source.fromMessage,
      fromChange: copy2.source.fromChange,
      original: copy2.conflict ? void 0 : copy2.base.contentHash
    });
    if (copy2.text === this.last && this.metadata === metadata) return;
    this.last = copy2.text;
    this.metadata = metadata;
    const seq = ++this.sequence;
    void this.box.write(copy2.text, metadata).then(
      () => {
        if (this.sequence === seq && this.issue) {
          this.issue = "";
          this.report();
        }
      },
      (err) => this.failed(seq, err)
    );
  }
  async clear() {
    if (!this.available) return;
    const seq = ++this.sequence;
    this.last = void 0;
    this.metadata = void 0;
    try {
      const write2 = this.box.write(void 0);
      await Promise.all([write2, this.box.flush()]);
    } catch (err) {
      this.failed(seq, err);
    }
  }
  async flush(requireSuccess = false) {
    if (!this.available) return;
    const seq = this.sequence;
    try {
      await this.box.flush();
    } catch (err) {
      this.failed(seq, err);
      if (requireSuccess) throw err;
    }
  }
};

// editor/pane-document.ts
function matchesFile(a, b, pathA, pathB) {
  if ("key" in a || "key" in b) return "key" in a && "key" in b && a.key === b.key;
  return pathA === pathB;
}
var PaneDocument = class {
  constructor(source, file, handlers) {
    this.source = source;
    this.file = file;
    this.handlers = handlers;
  }
  source;
  file;
  handlers;
  copy;
  draft;
  timer;
  release;
  checked = 0;
  checking;
  disposed = false;
  composing = false;
  inputDuringComposition = false;
  problem = "";
  get dirty() {
    return !!this.draft || !!this.copy?.dirty;
  }
  get warning() {
    return this.problem || (this.dirty ? this.release?.warning : "") || "";
  }
  get busy() {
    return !!this.copy?.pending;
  }
  get text() {
    return this.copy?.text ?? (this.file.kind === "text" ? this.file.text : "");
  }
  async start(board2) {
    this.checked = Date.now();
    if (!("href" in this.source)) return;
    const base = snapshot2(this.file);
    if (!base) return;
    if (board2) {
      this.release = new FileRecovery(board2, this.file.path, this.handlers.notify);
      this.draft = await this.release.read();
    }
    this.bind(this.source, base);
  }
  async recover(board2) {
    this.release = new FileRecovery(board2, this.file.path, this.handlers.notify);
    const draft = await this.release.read();
    if (!draft || this.disposed) return false;
    this.draft = draft;
    this.source = draft.source;
    this.file = { ...this.file, kind: "text", text: draft.text };
    return true;
  }
  bind(source, base) {
    this.cancelAutosave();
    this.source = source;
    this.problem = "";
    const draft = this.draft;
    this.draft = void 0;
    let previous = draft?.text ?? base.text;
    const copy2 = new WorkingCopy(source, this.file.path, base, () => {
      if (this.disposed || this.copy !== copy2) return;
      const edited = previous !== copy2.text;
      previous = copy2.text;
      this.release?.capture(copy2);
      if (edited) {
        if (this.composing) this.inputDuringComposition = true;
        else this.schedule();
      }
      this.handlers.notify();
    });
    this.copy = copy2;
    if (draft) {
      if (draft.text === base.text) void this.release?.clear();
      else copy2.restore(draft.text, sameOriginal(draft, base));
    }
  }
  cancelAutosave() {
    clearTimeout(this.timer);
    this.timer = void 0;
  }
  composition(active3) {
    this.composing = active3;
    if (active3) {
      this.inputDuringComposition = false;
      this.cancelAutosave();
    } else if (this.inputDuringComposition) {
      this.inputDuringComposition = false;
      this.schedule();
    }
  }
  schedule() {
    this.cancelAutosave();
    if (this.composing || this.problem || !this.handlers.autosave() || !this.copy?.canSave || this.copy.error)
      return;
    this.timer = setTimeout(() => {
      this.timer = void 0;
      if (!this.disposed && this.handlers.autosave() && this.copy?.canSave && !this.copy.error && !this.problem && !this.composing)
        this.handlers.save();
    }, 1e3);
  }
  async discard() {
    this.cancelAutosave();
    await this.release?.clear();
  }
  async flush(requireSuccess = false) {
    await this.release?.flush(requireSuccess);
  }
  stop() {
    this.disposed = true;
    this.cancelCheck();
    this.cancelAutosave();
    void this.flush();
  }
  // An existing tab can be re-granted through a new local chat but never via
  // a symlink, a read-only result or a path that changed under the request.
  update(source, file, explicitReload = false) {
    if (file.path !== this.file.path || this.busy || this.disposed) return;
    const base = snapshot2(file);
    if (!base) return;
    this.cancelCheck();
    this.checked = Date.now();
    this.problem = "";
    this.source = source;
    this.file = file;
    if (!this.copy || explicitReload) {
      if (explicitReload) {
        this.draft = void 0;
        void this.release?.clear();
      }
      this.bind(source, base);
      return "reload";
    }
    const state = this.copy.observeDisk(base, source);
    if (state === "reload") this.bind(source, base);
    return state;
  }
  cancelCheck() {
    this.checking?.controller.abort();
    this.checking = void 0;
  }
  async check(scope) {
    if (this.disposed || this.busy || this.composing || !("href" in this.source)) return;
    if (this.checking && this.checking.scope === scope) return;
    if (scope) {
      if (!this.draft || this.problem && Date.now() - this.checked < 12e3) return;
    } else if (!this.copy || Date.now() - this.checked < 1800) return;
    this.cancelCheck();
    this.checked = Date.now();
    const controller = new AbortController();
    this.checking = { scope, controller };
    const source = { ...this.source, ...scope ? { scope } : {} };
    const previous = this.copy?.base;
    const current = () => this.checking?.controller === controller && !this.disposed && !this.busy && !this.composing && previous === this.copy?.base;
    try {
      const disk = await loadSideFile(source, controller.signal);
      if (!current()) return;
      if (disk.path !== this.file.path || !snapshot2(disk)) throw Error();
      this.checking = void 0;
      const state = this.update(source, {
        ...disk,
        line: this.file.line,
        column: this.file.column
      });
      if (state === "reload") this.handlers.reload();
      else this.handlers.notify();
    } catch {
      if (!current()) return;
      this.problem = "원본 파일을 확인하지 못했어요. 채팅에서 파일을 다시 열거나 사본을 저장하세요.";
      this.handlers.notify();
    } finally {
      if (this.checking?.controller === controller) this.checking = void 0;
    }
  }
};

// editor/pane-actions.ts
function fileOptions(owner, items) {
  const menu = element("div", "pane-options");
  menu.popover = "auto";
  menu.setAttribute("role", "menu");
  for (const { name: name2, checked, run } of items) {
    const button2 = element("button");
    button2.type = "button";
    button2.setAttribute("role", checked === void 0 ? "menuitem" : "menuitemcheckbox");
    if (checked !== void 0) button2.setAttribute("aria-checked", String(checked));
    button2.append(element("span", "clip", name2));
    if (checked) button2.append(glyph("M20 6 9 17l-5-5"));
    button2.onclick = (e) => {
      if (e.isTrusted) {
        menu.hidePopover();
        run();
      }
    };
    menu.append(button2);
  }
  menu.ontoggle = () => {
    if (!menu.matches(":popover-open")) menu.remove();
  };
  owner.parentElement?.append(menu);
  menu.showPopover();
  const rect = owner.getBoundingClientRect();
  menu.style.left = Math.max(6, rect.right - menu.offsetWidth) + "px";
  menu.style.top = Math.max(6, Math.min(innerHeight - menu.offsetHeight - 6, rect.bottom + 4)) + "px";
  menu.querySelector("button")?.focus({ preventScroll: true });
}
function copyName(name2) {
  if (name2.length <= 200 && /\.(?:txt|md|markdown|mdx|csv|tsv|json|jsonc|jsonl|toml|xml|yaml|yml|diff|log|html?|css|scss|ts|tsx|java|kt|rs|go|swift|hpp|cpp|c|h)$/i.test(
    name2
  ))
    return name2;
  return name2.slice(0, 200) + ".txt";
}
async function saveAs(name2, text2) {
  try {
    if (!orca.files?.saveAs) throw Error();
    const result = await orca.files.saveAs({
      suggestedName: copyName(name2),
      data: text2,
      mimeType: "text/plain;charset=utf-8"
    });
    return result.status;
  } catch {
    return "failed";
  }
}
var paneActionsCss = `
.pane-options{inset:auto;margin:0;padding:4px;width:min(230px,calc(100vw - 12px));border-radius:8px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 5px 25px #0002;border:1px solid var(--line)}
.pane-options button{display:flex;min-height:30px;width:100%;justify-content:space-between;text-align:left;padding:5px 8px;font:13px/1.4 var(--app-font)}
.pane-options button[aria-checked]{border-top:1px solid var(--line);margin-top:3px}
.file-pane .file-note.tip{color:var(--muted)}
.file-tab.dirty .icon{color:var(--fg)}
@container(max-width:370px){.file-tools .file-copy,.file-tools .pane-reload,.file-tools .pane-external{display:none}}
@container(max-width:270px){.file-tools .icon{width:19px}.file-path{overflow-x:auto;scrollbar-width:thin}}
`;

// editor/file-editor.ts
var prefs = { fontSize: 13, wordWrap: "on", minimap: { enabled: false } };
var listeners = /* @__PURE__ */ new Set();
function updateTypography(t) {
  prefs = {
    fontFamily: t.cssFontFamily,
    fontSize: t.fontSize,
    fontWeight: t.fontWeight,
    lineHeight: t.lineHeight,
    fontLigatures: t.fontLigatures,
    wordWrap: t.wordWrap,
    minimap: { enabled: !!t.minimap }
  };
  for (const apply of listeners) apply();
}
var dark = () => document.documentElement.classList.contains("dark");
var initialized = false;
async function codeSurface(copy2, name2, mode, signal) {
  let baseline = copy2.conflict?.text ?? copy2.base.text;
  let notice2;
  if (mode === "git") {
    const source = await orca.plugin.request(
      "grid.openFile",
      { ...copy2.source, destination: "head" },
      { signal }
    );
    signal.throwIfAborted();
    if (!("head" in source) || source.head === "unavailable") throw Error("git_unavailable");
    baseline = source.text;
    if (source.head === "untracked") notice2 = "HEAD에 없는 새 파일입니다.";
    else if (baseline === copy2.text) notice2 = "마지막 커밋과 내용이 같습니다.";
  }
  const { editor, languages: languages2, KeyCode, KeyMod } = await import("./monaco-local.mjs");
  signal.throwIfAborted();
  if (!initialized) {
    const apply2 = () => {
      const styles = getComputedStyle(document.documentElement);
      const rgb = styles.getPropertyValue("--bg").trim();
      const colors = {};
      if (/^#[\da-f]{6}$/i.test(rgb)) colors["editor.background"] = rgb;
      editor.defineTheme("grid-editor", {
        base: dark() ? "vs-dark" : "vs",
        inherit: true,
        rules: [],
        colors
      });
      editor.setTheme("grid-editor");
    };
    apply2();
    new MutationObserver(apply2).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"]
    });
    editor.addKeybindingRule({
      keybinding: KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyL,
      command: null,
      when: "!findWidgetVisible"
    });
    initialized = true;
  }
  const node = element("div", "file-code-editor");
  const lower = name2.toLowerCase();
  const language = languages2.getLanguages().find(
    (l) => l.extensions?.some((extension2) => lower.endsWith(extension2)) || l.filenames?.some((n) => lower === n.toLowerCase())
  )?.id ?? "plaintext";
  const options = {
    ...prefs,
    automaticLayout: true,
    theme: "grid-editor",
    ariaLabel: name2 + " 편집",
    links: false,
    contextmenu: true,
    dragAndDrop: false,
    scrollBeyondLastLine: false,
    lineNumbersMinChars: 3,
    padding: { top: 12, bottom: 16 },
    glyphMargin: false,
    folding: true,
    renderLineHighlight: "line",
    overviewRulerBorder: false,
    stickyScroll: { enabled: false },
    scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9 },
    fixedOverflowWidgets: true,
    quickSuggestions: false,
    occurrencesHighlight: "off",
    unicodeHighlight: { nonBasicASCII: false }
  };
  const value = editor.createModel(copy2.text, language);
  if (mode === "changes" || mode === "git") {
    const original = editor.createModel(baseline, language);
    const diff = editor.createDiffEditor(node, {
      ...options,
      readOnly: mode !== "git",
      renderSideBySide: false,
      originalEditable: false,
      renderOverviewRuler: false,
      enableSplitViewResizing: false
    });
    diff.setModel({ original, modified: value });
    const change2 = mode === "git" ? value.onDidChangeContent(() => copy2.update(value.getValue(editor.EndOfLinePreference.LF))) : void 0;
    return {
      node,
      mode,
      notice: notice2,
      focus: () => diff.getModifiedEditor().focus(),
      stopUndoGroup: () => diff.getModifiedEditor().pushUndoStop(),
      dispose() {
        change2?.dispose();
        diff.dispose();
        original.dispose();
        value.dispose();
      }
    };
  }
  const view = editor.create(node, { ...options, model: value });
  const change = view.onDidChangeModelContent(
    () => copy2.update(value.getValue(editor.EndOfLinePreference.LF))
  );
  const apply = () => view.updateOptions(prefs);
  listeners.add(apply);
  return {
    node,
    mode: "source",
    focus: () => view.focus(),
    stopUndoGroup: () => view.pushUndoStop(),
    jump: ({ line: line2, column }) => {
      if (!line2) return;
      const pos = value.validatePosition({ lineNumber: line2, column: column ?? 1 });
      view.setPosition(pos);
      view.revealPositionInCenterIfOutsideViewport(pos);
    },
    dispose() {
      listeners.delete(apply);
      change.dispose();
      view.dispose();
      value.dispose();
    }
  };
}
var richActions = [
  ["bold", "굵게", "B"],
  ["italic", "기울임꼴", "I"],
  ["strike", "취소선", "S"],
  ["code", "인라인 코드", "<>"],
  ["heading2", "제목", "H₂"],
  ["bulletList", "글머리 기호 목록", "• ≡"],
  ["orderedList", "번호 매기기 목록", "1. ≡"]
];
async function richSurface(copy2, relative, follow, signal) {
  const { createRich } = await import("./rich-local.mjs");
  signal.throwIfAborted();
  const node = element("div", "file-rich-editor");
  const bar = element("div", "rich-format");
  const viewport = element("div", "transcript rich-document");
  const host = element("div", "prose side-markdown");
  viewport.append(host);
  node.append(bar, viewport);
  const rich = createRich(host, copy2.text, (value) => copy2.update(value));
  if (!rich) return null;
  const buttons = richActions.map(([command2, title2, label2]) => {
    const button2 = element("button", "", label2);
    button2.dataset.format = command2;
    button2.type = "button";
    button2.title = title2;
    button2.setAttribute("aria-label", title2);
    button2.onmousedown = (e) => e.preventDefault();
    button2.onclick = (e) => {
      if (e.isTrusted) rich.command(command2);
    };
    bar.append(button2);
    return { button: button2, command: command2 };
  });
  const update = () => {
    if (!node.contains(document.activeElement)) return;
    for (const { button: button2, command: command2 } of buttons)
      button2.setAttribute("aria-pressed", String(rich.active(command2)));
  };
  document.addEventListener("selectionchange", update);
  const openLink = (e) => {
    if (!e.isTrusted || !(e.target instanceof Element) || !(e.metaKey || e.ctrlKey)) return;
    const selector = "[data-local-link],[data-local-image]";
    let link = e.target.closest(selector);
    if (e instanceof KeyboardEvent && !link) {
      const selection = document.getSelection();
      const cursor = selection?.anchorNode;
      if (!selection?.isCollapsed || !cursor || !host.contains(cursor)) return;
      const element2 = cursor instanceof Element ? cursor : cursor.parentElement;
      link = element2?.closest(selector) ?? null;
    }
    if (!link || !host.contains(link)) return;
    const href = link.dataset.localLink ?? link.dataset.localImage;
    if (!href) return;
    const web = webLink(href);
    if (web) {
      if (e instanceof KeyboardEvent) return;
      e.preventDefault();
      void orca.shell?.openExternal(web).catch(() => {
      });
      return;
    }
    const target = documentLink(copy2.source, relative, href);
    if (target && (!(e instanceof KeyboardEvent) || isMarkdown(fileName(target))))
      activateFile(e, link, target, {
        direct: true,
        editor: (_, hint) => follow(target, hint),
        fail: (error) => {
          link.title = openFileError(error);
        }
      });
  };
  host.onclick = openLink;
  host.addEventListener(
    "keydown",
    (event) => {
      if (fileShortcut(event) && event.keyCode !== 229 && markdownPreviewGesture(event))
        openLink(event);
    },
    true
  );
  const pictures = new AbortController();
  void (async () => {
    const source = { ...copy2.source };
    const revision2 = (copy2.conflict ?? copy2.base).revision;
    const active3 = () => !pictures.signal.aborted && sameFileSource(source, copy2.source) && (copy2.conflict ?? copy2.base).revision === revision2;
    const targets = /* @__PURE__ */ new Map();
    for (const item of [...host.querySelectorAll("[data-local-image]")].slice(0, 4)) {
      const href = item.dataset.localImage;
      if (!/\.(?:png|jpe?g|gif|webp|bmp)$/i.test(href) || href.includes("..")) continue;
      const list = targets.get(href);
      if (list) list.push(item);
      else targets.set(href, [item]);
    }
    for (const [href, items] of targets) {
      if (!active3()) return;
      const src = documentLink(source, relative, href);
      if (!src) continue;
      try {
        const image = await loadSideFile(src, pictures.signal);
        if (!active3()) return;
        if (image.kind !== "image") continue;
        const picture = new Image();
        picture.src = "data:" + image.mime + ";base64," + image.content;
        await picture.decode();
        if (!active3()) return;
        for (const item of items) {
          if (!host.contains(item) || item.dataset.localImage !== href) continue;
          item.classList.add("rich-picture");
          item.title = item.textContent ?? "";
          item.style.backgroundImage = "url(" + picture.src + ")";
          item.style.maxWidth = picture.naturalWidth + "px";
          item.style.aspectRatio = picture.naturalWidth + " / " + picture.naturalHeight;
        }
      } catch {
      }
    }
  })();
  return {
    node,
    mode: "rich",
    focus: () => rich.focus(),
    dispose() {
      pictures.abort();
      document.removeEventListener("selectionchange", update);
      rich.destroy();
    }
  };
}
async function fileEditor(copy2, relative, mode, follow, signal) {
  if (mode === "rich") {
    if (copy2.text.length <= 128 * 1024)
      return richSurface(copy2, relative, follow, signal).catch(() => null);
    const raw = await codeSurface(copy2, relative.split("/").at(-1), "source", signal);
    raw.notice = "긴 문서라 소스 편집기로 열었어요.";
    return raw;
  }
  return codeSurface(copy2, relative.split("/").at(-1), mode, signal);
}

// editor/file-pane.ts
var widthKey2 = "grid.side.width.v1";
var initialWidth = 38;
var closeIcon = "M6 6l12 12M18 6 6 18";
var autosaveKey = "grid.file.autosave.v1";
function tool(label2, icon2, run) {
  const btn = element("button", "icon");
  btn.type = "button";
  btn.title = label2;
  btn.setAttribute("aria-label", label2);
  btn.append(glyph(icon2));
  btn.onclick = (e) => {
    if (e.isTrusted) run();
  };
  return btn;
}
function resizePane(panel, frame2) {
  const divider = element("div", "file-divider");
  divider.tabIndex = 0;
  divider.setAttribute("role", "separator");
  divider.setAttribute("aria-label", "파일 창 너비 조절");
  divider.setAttribute("aria-orientation", "vertical");
  divider.title = "드래그 또는 방향키로 조절 · 더블클릭으로 초기화";
  let width = initialWidth;
  let touched = false;
  let drag;
  const rail2 = frame2.querySelector(".session-rail");
  function measure() {
    const total2 = frame2.clientWidth || 1;
    const space = total2 - (rail2 && getComputedStyle(rail2).position !== "absolute" ? rail2.offsetWidth : 0);
    const min = Math.min(250, space * 0.48) * 100 / total2;
    const max = Math.max(min, (space - Math.min(280, space * 0.4)) * 100 / total2);
    return { total: total2, min, max };
  }
  let bounds = measure();
  function percent(attr, value) {
    const text2 = String(Math.round(value));
    if (divider.getAttribute(attr) !== text2) divider.setAttribute(attr, text2);
  }
  function size(value, save = false) {
    const pct = Math.min(bounds.max, Math.max(bounds.min, value));
    panel.style.flexBasis = pct + "%";
    percent("aria-valuemin", bounds.min);
    percent("aria-valuemax", bounds.max);
    percent("aria-valuenow", pct);
    if (save) {
      width = pct;
      touched = true;
      void orca.storage.set(widthKey2, width).catch(() => {
      });
    }
  }
  void orca.storage.get(widthKey2).then((v) => {
    if (!touched && !drag && typeof v === "number" && v > 0 && v < 100) {
      width = v;
      size(width);
    }
  }).catch(() => {
  });
  const observer = new ResizeObserver(() => {
    bounds = measure();
    if (!drag) size(width);
  });
  observer.observe(frame2);
  if (rail2) observer.observe(rail2);
  divider.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    bounds = measure();
    divider.setPointerCapture(e.pointerId);
    const events = new AbortController();
    const { signal } = events;
    drag = { id: e.pointerId, start: e.clientX, px: panel.offsetWidth, x: e.clientX, events };
    divider.classList.add("drag");
    window.addEventListener("blur", cancel, { signal });
    document.addEventListener("visibilitychange", cancel, { signal });
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      },
      { capture: true, signal }
    );
  };
  const dragWidth = (current, x) => (current.px + current.start - x) * 100 / bounds.total;
  divider.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    drag.x = e.clientX;
    drag.frame ??= requestAnimationFrame(() => {
      if (!drag) return;
      drag.frame = void 0;
      size(dragWidth(drag, drag.x));
    });
  };
  function finish(x) {
    if (!drag) return;
    if (drag.frame !== void 0) cancelAnimationFrame(drag.frame);
    const value = x === void 0 ? width : dragWidth(drag, x);
    const { id, events } = drag;
    drag = void 0;
    events.abort();
    if (divider.hasPointerCapture(id)) divider.releasePointerCapture(id);
    divider.classList.remove("drag");
    size(value, x !== void 0);
  }
  function cancel() {
    finish();
  }
  divider.onpointerup = (e) => {
    if (drag?.id === e.pointerId) finish(e.clientX);
  };
  divider.onpointercancel = divider.onlostpointercapture = (e) => {
    if (drag?.id === e.pointerId) cancel();
  };
  divider.ondblclick = () => size(initialWidth, true);
  divider.onkeydown = (e) => {
    if (drag || e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    size(panel.offsetWidth * 100 / bounds.total + (e.key === "ArrowLeft" ? 2 : -2), true);
  };
  panel.prepend(divider);
  size(width);
  return () => {
    observer.disconnect();
    cancel();
  };
}
function createFilePane(frame2, reveal, writable, leave) {
  const panel = element("aside", "file-pane");
  panel.setAttribute("aria-label", "파일 편집기");
  panel.hidden = true;
  const header2 = element("div", "file-head");
  const tabs = element("div", "file-tabs");
  const pathBar = element("div", "file-path");
  const path = element("span", "clip");
  const actions2 = element("div", "file-tools");
  const body = element("div", "transcript file-content");
  body.tabIndex = 0;
  const note = element("div", "file-note");
  note.hidden = true;
  note.setAttribute("role", "status");
  const documents = [];
  let selected;
  let ticket = 0;
  let opening;
  let mountController;
  let owner;
  let closing = false;
  const title2 = (tab) => tab.file.relative.split("/").at(-1);
  const busy = (tab) => tab.busy;
  const dirty2 = (tab) => tab.dirty;
  let boardKey = "";
  let loading = Promise.resolve();
  const scopes = /* @__PURE__ */ new Map();
  let autosave = false, disposed = false;
  const life = new AbortController();
  function cancelOpen() {
    opening?.controller.abort();
    opening = void 0;
  }
  function readFile(source, reload2) {
    if (opening && !reload2 && sameFileSource(opening.source, source)) return opening;
    cancelOpen();
    const controller = new AbortController();
    const revisions = /* @__PURE__ */ new Map();
    for (const tab of documents) {
      if (tab.copy) revisions.set(tab.file.path, tab.copy.base.revision);
    }
    const result = loadSideFile(source, controller.signal);
    opening = { source, controller, result, revisions };
    const release2 = () => {
      if (opening?.controller === controller) opening = void 0;
    };
    void result.then(release2, release2);
    return opening;
  }
  function makeTab(source, file, mode) {
    const tab = Object.assign(
      new PaneDocument(source, file, {
        notify: () => {
          tab.transient = void 0;
          status2(tab);
        },
        reload: () => {
          if (!documents.includes(tab)) return;
          dispose(tab);
          if (selected === tab) activate(tab, false, false);
          else paintTabs();
        },
        save: () => void saveTab(tab),
        autosave: () => autosave && !closing && !disposed && writable()
      }),
      { mode, top: 0, left: 0 }
    );
    return tab;
  }
  async function restore3(scope) {
    if (disposed || !writable() || !scope || boardKey === scope) return;
    boardKey = scope;
    loading = (async () => {
      const paths3 = await storedPaths(scope).catch(() => []);
      for (const name2 of paths3) {
        if (disposed || boardKey !== scope || !writable()) return;
        if (documents.some((tab2) => "href" in tab2.source && tab2.file.path === name2)) continue;
        const tab = makeTab(
          { id: "", scope: "", href: "" },
          { path: name2, relative: name2.split("/").at(-1), kind: "text", text: "" },
          "source"
        );
        if (!await tab.recover(scope)) continue;
        if (disposed || boardKey !== scope || !writable()) return;
        documents.push(tab);
        const active3 = tab.draft && scopes.get(tab.draft.source.id);
        if (active3) void tab.check(active3);
      }
      if (!documents.length || disposed || boardKey !== scope) return;
      if (!selected && !panel.hasAttribute("aria-busy")) activate(documents.at(-1), false, false);
      else paintTabs();
    })();
    return loading;
  }
  async function flush(requireSuccess = false) {
    await Promise.all(documents.map((tab) => tab.flush(requireSuccess)));
  }
  function resume(id, scope) {
    scopes.set(id, scope);
    for (const tab of documents) {
      if (tab === selected && panel.hasAttribute("aria-busy")) continue;
      if (tab.draft?.source.id === id) void tab.check(scope);
    }
  }
  function observe2() {
    if (disposed || closing || document.hidden || panel.hidden || !selected || !writable() || panel.hasAttribute("aria-busy") || document.querySelector("dialog[open]"))
      return;
    if (selected.draft) {
      const scope = scopes.get(selected.draft.source.id);
      if (scope) void selected.check(scope);
    } else void selected.check();
  }
  async function saveCopy(tab) {
    const text2 = tab.text;
    const result = await saveAs(title2(tab), text2);
    if (result === "failed" && selected === tab)
      report("사본을 저장하지 못했어요. 내용을 복사해 보관하세요.");
    return result === "saved" && text2 === tab.text;
  }
  function report(message = "") {
    note.classList.remove("tip");
    note.replaceChildren(message);
    note.hidden = !message;
  }
  function status2(tab) {
    const copy2 = tab.copy;
    const strip = tabs.children[documents.indexOf(tab)];
    strip?.classList.toggle("dirty", dirty2(tab));
    strip?.classList.toggle("saving", busy(tab));
    if (selected !== tab) return;
    const button2 = (label2, run) => {
      const item = element("button", "", label2);
      item.type = "button";
      item.disabled = busy(tab);
      item.onclick = (e) => {
        if (e.isTrusted) run();
      };
      note.append(item);
    };
    if (tab.draft) {
      report(tab.problem || "복구본입니다. 원본 파일을 확인하거나 사본으로 저장하세요.");
      button2("사본 저장", () => void saveCopy(tab));
      return;
    }
    if (!copy2) return;
    const save = actions2.querySelector(".file-save");
    if (save) save.disabled = !copy2.canSave || !writable();
    const warning = copy2.error || tab.warning;
    report(warning || tab.transient);
    if (!warning && tab.transient) note.classList.add("tip");
    if (copy2.conflict) {
      report("디스크에서 파일이 변경됐어요.");
      button2("비교", () => switchMode(tab, "changes"));
      button2("다시 로드", () => void reload(tab));
      button2("덮어쓰기", async () => {
        if (await confirmFile(
          "디스크의 변경사항을 덮어쓸까요?",
          title2(tab) + " 파일에 현재 편집한 내용을 저장합니다.",
          "덮어쓰기"
        ) === "ok") {
          await saveTab(tab, true);
        }
      });
    } else if (warning && copy2.dirty) {
      button2("사본 저장", () => void saveCopy(tab));
    }
  }
  async function saveTab(tab, overwrite = false) {
    if (!tab.copy || !writable() || !documents.includes(tab)) return false;
    tab.cancelAutosave();
    tab.surface?.stopUndoGroup?.();
    const saved = await tab.copy.save(overwrite);
    if (selected === tab && tab.mode === "changes") {
      if (saved) switchMode(tab, tab.surface?.mode ?? "source");
      else if (tab.copy.conflict) activate(tab);
    }
    return saved;
  }
  async function allowClose(tab) {
    if (busy(tab)) await tab.copy.pending;
    if (!dirty2(tab)) return true;
    const copyOnly = !tab.copy || !!(tab.problem || tab.copy.error || tab.copy.conflict);
    const choice = await confirmFile(
      "저장되지 않은 변경사항",
      "‘" + title2(tab) + "’에 저장되지 않은 변경사항이 있습니다. 닫기 전에 저장하시겠습니까?",
      copyOnly ? "사본 저장" : "저장",
      "저장하지 않음"
    );
    if (choice === "ok") {
      if (copyOnly ? await saveCopy(tab) : await saveTab(tab)) return true;
      activate(tab);
      return false;
    }
    return choice === "discard";
  }
  function dispose(tab) {
    tab.surface?.dispose();
    tab.surface = void 0;
    tab.comparison?.dispose();
    tab.comparison = void 0;
  }
  async function close(tab) {
    if (closing || tab && !documents.includes(tab)) return;
    ++ticket;
    cancelOpen();
    panel.removeAttribute("aria-busy");
    closing = true;
    try {
      const targets = tab ? [tab] : [...documents];
      const allowed = /* @__PURE__ */ new Map();
      for (const target of targets) {
        if (!await allowClose(target)) return;
        allowed.set(target, target.copy?.text);
      }
      if (targets.some((t) => t.copy?.text !== allowed.get(t) || busy(t))) return;
      for (const target of targets) {
        if (dirty2(target)) void target.discard();
        target.stop();
        dispose(target);
        documents.splice(documents.indexOf(target), 1);
      }
      if (selected && documents.includes(selected)) {
        paintTabs();
        return;
      }
      mountController?.abort();
      selected = void 0;
      if (documents.length) {
        activate(documents.at(-1));
        return;
      }
      body.replaceChildren();
      actions2.replaceChildren();
      tabs.replaceChildren();
      path.textContent = path.title = "";
      panel.hidden = true;
      if (owner?.checkVisibility()) owner.focus({ preventScroll: true });
      else leave();
      owner = void 0;
    } finally {
      closing = false;
    }
  }
  function paintTabs() {
    tabs.replaceChildren();
    for (const tab of documents) {
      const strip = element("div", "file-tab");
      const name2 = title2(tab);
      const select2 = element("button", "file-select");
      select2.type = "button";
      select2.title = tab.file.path;
      select2.append(glyph(fileIcon), element("span", "clip", name2));
      select2.setAttribute("aria-pressed", String(tab === selected));
      select2.onclick = () => {
        if (tab !== selected || panel.hasAttribute("aria-busy")) activate(tab);
        else {
          const surface = tab.comparison ?? tab.surface;
          if (surface?.node.isConnected) surface.focus();
          else body.focus({ preventScroll: true });
        }
        observe2();
      };
      strip.append(
        select2,
        tool(name2 + " 닫기", closeIcon, () => void close(tab))
      );
      tabs.append(strip);
      strip.classList.toggle("active", tab === selected);
      strip.classList.toggle("dirty", dirty2(tab));
      strip.classList.toggle("saving", busy(tab));
    }
    const current = tabs.querySelector(".active");
    if (current) tabs.scrollLeft = current.offsetLeft + current.offsetWidth - tabs.clientWidth;
  }
  function remember() {
    if (!selected) return;
    selected.top = body.scrollTop;
    selected.left = body.scrollLeft;
  }
  async function reload(tab) {
    if (busy(tab)) return;
    if (dirty2(tab) && await confirmFile(
      "디스크에서 다시 로드할까요?",
      "‘" + title2(tab) + "’의 저장하지 않은 변경사항이 사라집니다.",
      "다시 로드"
    ) !== "ok")
      return;
    if (selected === tab) void open(tab.source, void 0, { refresh: tab });
  }
  function switchMode(tab, mode) {
    if (tab !== selected || mode === tab.mode) return;
    tab.mode = mode;
    activate(tab);
  }
  function toolbar2(tab) {
    const { file, copy: copy2, source } = tab;
    const md = isMarkdown(file.relative);
    const previewable = isPreviewable(file.relative);
    actions2.replaceChildren();
    const mode = (name2, label2, shape) => {
      const control = tool(label2, shape, () => switchMode(tab, name2));
      control.setAttribute("aria-pressed", String(tab.mode === name2));
      control.dataset.mode = name2;
      return control;
    };
    const code = "m8 6-6 6 6 6m8-12 6 6-6 6";
    const eye = "M2 12Q12-5 22 12Q12 29 2 12M15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0";
    if (copy2) {
      const group2 = element("div", "file-modes");
      group2.append(mode("source", md ? "소스" : "편집", md ? code : fileIcon));
      if (md && !tab.noRich)
        group2.append(mode("rich", "리치 에디터", "m4 16 13-13 4 4-13 13-5 1zM14 6l4 4"));
      group2.append(mode("git", "변경 사항 · Git HEAD", "M4 3h16v18H4zM8 8h8M12 5v6M8 16h8"));
      actions2.append(group2);
      if (previewable) actions2.append(mode("preview", "미리보기", eye));
      const save = tool(
        "저장 (⌘S)",
        "M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8",
        () => void saveTab(tab)
      );
      save.classList.add("file-save");
      actions2.append(save);
    } else if (file.kind === "text" && previewable) {
      const preview2 = tab.mode === "preview";
      actions2.append(
        tool(
          preview2 ? "소스 보기" : "미리보기",
          preview2 ? code : eye,
          () => switchMode(tab, preview2 ? "source" : "preview")
        )
      );
    }
    if (file.kind === "text") {
      const duplicate = tool("내용 복사", "M9 9h12v12H9zM15 6V3H3v12h3", () => {
        if (copyText(copy2?.text ?? file.text)) {
          duplicate.replaceChildren(glyph("M20 6 9 17l-5-5"));
          setTimeout(() => duplicate.replaceChildren(glyph("M9 9h12v12H9zM15 6V3H3v12h3")), 1400);
        } else if (!copy2) window.getSelection()?.selectAllChildren(body);
      });
      duplicate.classList.add("file-copy");
      actions2.append(duplicate);
    }
    const refresh = tool("새로고침", "M20 11a8 8 0 1 0-2 6 M20 4v7h-7", () => void reload(tab));
    refresh.classList.add("pane-reload");
    if (!tab.draft) actions2.append(refresh);
    const handoff = async (destination) => {
      if (busy(tab) || tab.draft || selected !== tab) return;
      if (destination !== "finder" && dirty2(tab)) {
        if (await confirmFile(
          "변경사항을 저장할까요?",
          destination === "editor" ? "저장한 다음 원본 편집기로 이동합니다." : "저장한 다음 기본 앱에서 엽니다.",
          "저장 후 열기"
        ) !== "ok" || !await saveTab(tab))
          return;
      }
      if (selected !== tab) return;
      try {
        if (destination !== "editor") await fileRequest(tab.source, destination);
        else if ("href" in tab.source)
          await orca.plugin.request("grid.openFile", { ...tab.source, destination });
      } catch (e) {
        if (tab === selected) report(openFileError(e));
      }
    };
    if ("href" in source && !tab.draft) {
      const external2 = tool(
        "원본 편집기에서 열기 · 작업 공간으로 이동",
        "M14 3h7v7m0-7L10 14m0-9H4v16h15v-7",
        () => void handoff("editor")
      );
      external2.classList.add("pane-external");
      actions2.append(external2);
    }
    const more = tool("파일 옵션", "M5 12h.1M12 12h.1M19 12h.1", () => {
      fileOptions(more, [
        ...copy2 ? [{ name: "저장 전 변경", run: () => switchMode(tab, "changes") }] : [],
        ...file.kind === "text" ? [
          { name: "사본 저장…", run: () => void saveCopy(tab) },
          { name: "내용 복사", run: () => copyText(tab.text) }
        ] : [],
        ...!tab.draft ? [{ name: "새로고침", run: () => void reload(tab) }] : [],
        ...!tab.draft && !(file.kind === "unsupported" && file.reason === "private") ? [
          { name: "기본 앱으로 열기", run: () => void handoff("system") },
          { name: "Finder에서 보기", run: () => void handoff("finder") }
        ] : [],
        ..."href" in source && !tab.draft ? [{ name: "원본 편집기에서 열기", run: () => void handoff("editor") }] : [],
        ...copy2 ? [
          {
            name: "Grid 파일 자동 저장",
            checked: autosave,
            run: () => {
              autosave = !autosave;
              if (!autosave) documents.forEach((t) => t.cancelAutosave());
              void orca.storage.set(autosaveKey, autosave).catch(() => report("자동 저장 설정을 기억하지 못했어요."));
            }
          }
        ] : []
      ]);
    });
    more.classList.add("file-more-options");
    more.setAttribute("aria-haspopup", "menu");
    actions2.append(more);
    status2(tab);
  }
  const follow = (child, hint) => void open(child, void 0, hint);
  async function mount(tab, jump, takeFocus, signal) {
    const { copy: copy2, mode, file, source } = tab;
    const editing = copy2 && mode !== "preview";
    body.classList.toggle("transcript", !editing);
    body.classList.toggle("editing-file", !!editing);
    if (copy2 && mode !== "preview") {
      const before = document.activeElement;
      const canFocus = () => takeFocus && (before === document.activeElement || document.activeElement === document.body);
      let activeSurface = tab.surface?.mode === mode ? tab.surface : void 0;
      if (!activeSurface) {
        body.replaceChildren(element("div", "side-info", "편집기 여는 중…"));
        try {
          const surface = await fileEditor(copy2, file.relative, mode, follow, signal);
          if (signal.aborted || selected !== tab) {
            surface?.dispose();
            return;
          }
          if (!surface) {
            tab.noRich = true;
            tab.mode = "preview";
            toolbar2(tab);
            return mount(tab, false, canFocus(), signal);
          }
          if (mode !== surface.mode) {
            tab.noRich = true;
            tab.mode = surface.mode;
            toolbar2(tab);
          }
          tab.transient = surface.notice ?? tab.transient;
          status2(tab);
          if (mode === "changes") tab.comparison = surface;
          else {
            dispose(tab);
            tab.surface = surface;
          }
          activeSurface = surface;
        } catch {
          if (signal.aborted || selected !== tab) return;
          if (mode === "git") {
            switchMode(tab, "changes");
            tab.transient = "Git 기준을 읽지 못해 저장 전 변경을 표시합니다.";
            status2(tab);
            return;
          }
          if (mode === "changes") {
            switchMode(tab, tab.surface?.mode ?? "source");
            report("변경 사항을 비교할 수 없어요.");
            return;
          }
          report("편집기를 열 수 없어 텍스트로 표시합니다.");
          dispose(tab);
          const plain = element("textarea", "file-plain");
          plain.setAttribute("aria-label", title2(tab) + " 편집");
          plain.value = copy2.text;
          plain.oninput = () => copy2.update(plain.value);
          tab.mode = "source";
          activeSurface = tab.surface = {
            mode: "source",
            node: plain,
            focus: () => plain.focus(),
            dispose: () => plain.remove()
          };
        }
      }
      body.replaceChildren(activeSurface.node);
      if (jump) activeSurface.jump?.(file);
      if (canFocus()) activeSurface.focus();
    } else {
      const content = copy2 && file.kind === "text" ? { ...file, text: copy2.text } : file;
      body.replaceChildren(renderSideFile(content, mode === "preview", source, jump, follow));
      body.scrollTo(tab.left, tab.top);
      if (takeFocus) body.focus({ preventScroll: true });
    }
  }
  function activate(tab, jump = false, takeFocus = true) {
    ++ticket;
    cancelOpen();
    mountController?.abort();
    mountController = new AbortController();
    remember();
    if (selected?.comparison) {
      selected.comparison.dispose();
      selected.comparison = void 0;
    }
    selected = tab;
    tab.transient = tab.mode === "changes" ? "저장 전 변경" : void 0;
    report();
    panel.hidden = false;
    panel.removeAttribute("aria-busy");
    paintTabs();
    const { file } = tab;
    path.textContent = file.relative.split("/").join("  ›  ") + (file.line ? "  ·  " + file.line + ":" + (file.column ?? 1) : "");
    path.title = file.path;
    toolbar2(tab);
    void mount(tab, jump, takeFocus, mountController.signal);
  }
  async function open(source, anchor, { refresh, previewMarkdown } = {}) {
    if (closing || disposed) return;
    const turn = ++ticket;
    const focusBefore = document.activeElement;
    const takeFocus = () => document.activeElement === focusBefore && !(focusBefore instanceof HTMLTextAreaElement);
    const refreshText = refresh?.text;
    selected?.cancelCheck();
    if (anchor) owner = anchor;
    panel.hidden = false;
    panel.setAttribute("aria-busy", "true");
    report();
    if (!selected) {
      path.textContent = fileName(source);
      body.replaceChildren(element("div", "side-info", "불러오는 중…"));
    }
    reveal();
    try {
      const read2 = readFile(source, !!refresh);
      const [file] = await Promise.all([read2.result, loading]);
      if (turn !== ticket) return;
      const match = documents.findIndex(
        (t) => matchesFile(source, t.source, file.path, t.file.path)
      );
      const existing = documents[match];
      const revision2 = read2.revisions.get(file.path);
      const changed = existing?.copy && revision2 && revision2 !== existing.copy.base.revision;
      if (refresh && (refresh !== existing || refresh.text !== refreshText || busy(refresh) || changed)) {
        panel.removeAttribute("aria-busy");
        report("편집 중인 내용이 바뀌어 새로고침을 멈췄어요.");
        return;
      }
      if (changed) {
        if (existing !== selected) activate(existing, false, takeFocus());
        else panel.removeAttribute("aria-busy");
        return;
      }
      const editable = !!snapshot2(file) && "href" in source && writable();
      const markdown2 = isMarkdown(file.relative) && !file.line;
      const preview2 = previewMarkdown && markdown2 && file.kind === "text";
      const mode = markdown2 ? editable && !preview2 ? "rich" : "preview" : !file.line && !editable && isPreviewable(file.relative) ? "preview" : "source";
      if (existing) {
        if (preview2 && editable && existing.copy) existing.mode = "preview";
        if (busy(existing)) {
          activate(existing, false, takeFocus());
          return;
        }
        if (editable && (existing.copy || existing.draft)) {
          const recovering = !!existing.draft;
          const state = existing.update(source, file, !!refresh);
          if (state === "reload") {
            dispose(existing);
            existing.noRich = false;
            if (recovering || existing.mode === "changes") existing.mode = mode;
          }
          if (file.line && !refresh) existing.mode = "source";
          activate(existing, !!file.line && !refresh, takeFocus());
          return;
        }
        if (dirty2(existing)) {
          activate(existing, false, takeFocus());
          report("원본 파일을 확인할 수 없어 편집한 내용을 유지했어요.");
          return;
        }
      }
      remember();
      const tab = makeTab(
        source,
        file,
        refresh?.mode === "changes" ? mode : refresh?.mode ?? mode
      );
      tab.top = refresh?.top ?? 0;
      tab.left = refresh?.left ?? 0;
      if (editable) await tab.start(boardKey);
      if (turn !== ticket || disposed) {
        tab.stop();
        return;
      }
      if (match >= 0) {
        if (dirty2(existing) || busy(existing)) {
          tab.stop();
          activate(existing, false, takeFocus());
          return;
        }
        existing.stop();
        dispose(existing);
        documents[match] = tab;
      } else {
        if (documents.length >= 10) {
          const i = documents.findIndex((t) => !dirty2(t) && !busy(t));
          if (i < 0) {
            tab.stop();
            panel.removeAttribute("aria-busy");
            report("열려 있는 파일을 저장하거나 닫은 뒤 다시 시도하세요.");
            return;
          }
          documents[i].stop();
          dispose(documents[i]);
          documents.splice(i, 1);
        }
        documents.push(tab);
      }
      activate(tab, !refresh, takeFocus());
    } catch (error) {
      if (turn !== ticket) return;
      panel.removeAttribute("aria-busy");
      const message = "key" in source ? "이 첨부 파일을 미리 볼 수 없어요." : openFileError(error);
      if (selected) report(message);
      else body.replaceChildren(element("div", "side-info", message));
    }
  }
  header2.append(
    tabs,
    tool("파일 창 닫기", closeIcon, () => void close())
  );
  pathBar.append(path, actions2);
  panel.append(header2, pathBar, note, body);
  frame2.append(panel);
  const stopResizing = resizePane(panel, frame2);
  void orca.storage.get(autosaveKey).then((value) => {
    autosave = value === true;
  }).catch(() => {
  });
  panel.addEventListener("compositionstart", () => selected?.composition(true), true);
  panel.addEventListener("compositionend", () => selected?.composition(false), true);
  window.addEventListener("focus", observe2, { signal: life.signal });
  document.addEventListener("visibilitychange", observe2, { signal: life.signal });
  const watcher = setInterval(observe2, 12e3);
  panel.addEventListener(
    "keydown",
    (e) => {
      if (!e.isTrusted || e.isComposing || e.keyCode === 229) return;
      if (selected?.copy && (e.metaKey || e.ctrlKey) && !e.altKey) {
        if (e.shiftKey && e.code === "KeyS") {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) void saveCopy(selected);
          return;
        }
        if (!e.shiftKey && e.code === "KeyS") {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) void saveTab(selected);
        }
        if (e.shiftKey && e.code === "KeyV" && isPreviewable(selected.file.relative)) {
          e.preventDefault();
          e.stopPropagation();
          switchMode(
            selected,
            selected.mode === "preview" ? selected.surface?.mode ?? "source" : "preview"
          );
        }
      }
    },
    true
  );
  panel.onkeydown = (e) => {
    if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented && !selected?.copy) {
      e.stopPropagation();
      e.preventDefault();
      void close(selected);
    }
  };
  return {
    open,
    restore: restore3,
    resume,
    flush,
    hasPendingChanges: () => documents.some((tab) => dirty2(tab) || busy(tab)),
    dispose() {
      disposed = true;
      cancelOpen();
      mountController?.abort();
      life.abort();
      stopResizing();
      clearInterval(watcher);
      ++ticket;
      documents.forEach((tab) => {
        tab.stop();
        dispose(tab);
      });
      panel.remove();
    }
  };
}
var filePaneCss = paneActionsCss + sidePreviewCss + `
.file-more-options svg{stroke-width:4}

.file-pane{display:flex;flex-direction:column;position:relative;min-width:0;min-height:0;flex:0 0 38%;background:var(--bg);border-left:1px solid var(--line)}
.file-divider{position:absolute;left:-5px;top:0;bottom:0;width:9px;cursor:col-resize;z-index:9;touch-action:none;outline:none}
.file-divider:is(:hover,.drag,:focus-visible)::after{content:"";position:absolute;inset:0 3px;background:var(--accent);opacity:.55}
.file-head,.file-path,.file-tabs,.file-tab,.file-tools{display:flex;align-items:center;min-width:0}
.file-pane :is(.file-head,.file-tools,.file-note) button{font-size:12px}
.file-head,.file-path{flex:none;gap:4px;padding:0 6px;border-bottom:1px solid var(--line)}
.file-head{height:36px}
.file-pane[aria-busy=true] .file-head{cursor:progress}
.file-pane[aria-busy=true] .file-path{box-shadow:inset 0 -2px var(--line)}
.file-tabs{flex:1;overflow-x:auto;scrollbar-width:none;gap:3px;position:relative}
.file-tab{padding-right:3px;flex:none;max-width:min(190px,100%);color:var(--muted);height:28px;border-radius:6px;gap:1px}
.file-tab.active,.file-tab:hover{color:var(--fg);background:var(--hover)}
.file-select{padding:4px 3px 4px 7px;min-width:0;justify-content:start}
.file-select svg{height:14px;width:14px}
.file-tab .icon{padding:2px}
.file-tab .icon svg{width:13px;height:13px}
.file-path{height:32px;font-size:12px;letter-spacing:0;color:var(--muted);padding-left:12px}
.file-path>.clip{flex:1;direction:rtl;text-align:left;unicode-bidi:plaintext}
.file-tools{flex:none;gap:1px}
.file-tools .icon svg{width:14px;height:14px}
.file-note{padding:6px 12px;color:var(--danger);font-size:12px;overflow-wrap:anywhere}
.file-pane .file-content{flex:1;width:100%;min-height:0;height:auto;max-width:none;overflow:auto;background:var(--bg);padding:0;outline:none;scrollbar-width:thin}
.file-pane .side-markdown{padding:18px clamp(16px,5%,42px) 42px;max-width:52rem;margin:auto;line-height:1.65}
.file-pane .side-markdown button.side-picture{display:block;max-width:100%;margin:10px 0;cursor:zoom-in}
.file-pane .side-picture img{display:block;max-width:100%;max-height:55vh;object-fit:contain}
.file-pane .side-markdown h1{font-size:1.75em;margin:0 0 16px;padding-bottom:8px;border-bottom:1px solid var(--line)}
.file-pane .side-markdown h2{font-size:1.36em;margin:24px 0 10px}
.file-pane .side-markdown h3{font-size:1.1em}
.file-pane .side-info{padding:32px 16px;text-align:center;color:var(--muted);overflow-wrap:anywhere}
.file-pane .side-image{display:block;max-width:100%;max-height:100%;margin:auto;object-fit:contain}
.file-pane .file-content .side-source{display:flex;align-items:flex-start;position:relative;width:max-content;min-width:100%;margin:12px 0;padding:0;overflow:visible;line-height:21px;font:13px/21px var(--code-font);tab-size:4;text-align:left;white-space:pre}
.file-pane .file-content .side-source code{padding:0 18px;line-height:inherit;font-size:inherit;position:relative;user-select:text}
.file-pane .side-numbers{position:sticky;left:0;z-index:1;min-width:42px;padding:0 10px;color:var(--muted);text-align:right;user-select:none;background:var(--bg);border-right:1px solid var(--line)}
.file-pane .side-selected{position:absolute;left:0;right:0;height:1lh;background:color-mix(in srgb,var(--fg) 7%,transparent);pointer-events:none}
.file-pane .side-column{position:absolute;height:100%;width:2px;background:var(--fg);opacity:.75}

.file-pane{container-type:inline-size}
.file-content.editing-file{display:flex;flex-direction:column;position:relative;overflow:hidden;margin:0}
.file-code-editor,.file-rich-editor{flex:1;min-height:0;min-width:0;height:100%;width:100%;overflow:hidden}
.file-code-editor .monaco-editor textarea{min-height:0;max-height:none}
.file-plain{flex:1;padding:12px;font:13px/1.6 var(--code-font);max-height:none}
.file-tab.dirty:not(:hover):not(:focus-within) .icon svg{visibility:hidden}
.file-tab.dirty .icon{position:relative}
.file-tab.dirty:not(:hover):not(:focus-within) .icon::after{content:"";position:absolute;width:6px;height:6px;border-radius:50%;background:currentColor}
@keyframes grid-file-pulse{50%{opacity:.45}}
.file-tab.saving .icon{animation:grid-file-pulse 1s linear infinite}
.file-modes{display:flex;border:1px solid var(--line);border-radius:6px;overflow:hidden;gap:0}
.file-modes .icon{height:22px;width:24px;border-radius:0;padding:0}
.file-tools [aria-pressed=true]{background:color-mix(in srgb,var(--fg) 10%,transparent);color:var(--fg)}
.file-tools .file-save:enabled{color:var(--fg)}
.file-note{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.file-note button{text-decoration:underline;color:var(--fg)}
.file-rich-editor{display:flex;flex-direction:column}
.file-rich-editor .rich-document{flex:1;min-height:0;width:100%;max-width:none;overflow:auto;padding:0;margin:0;caret-color:var(--fg);background:var(--bg)}
.rich-format{display:flex;flex:none;align-items:center;gap:2px;min-height:32px;border-bottom:1px solid var(--line);padding:3px 8px;overflow-x:auto;scrollbar-width:none}
.rich-format button{font-size:13px;height:24px;min-width:24px;padding:2px 5px;letter-spacing:-.02em}
.rich-format button[aria-pressed=true]{background:var(--hover)}
.rich-format [data-format=bold]{font-weight:700}
.rich-format [data-format=italic]{font:italic 600 15px Georgia}
.rich-format [data-format=strike]{text-decoration:line-through}
.rich-format [data-format=code]{font-family:var(--code-font)}
.rich-document .ProseMirror{position:relative;user-select:text;min-height:12rem!important}
.rich-document [data-local-link]{color:var(--orca-chat-link,light-dark(#205fa5,#8abafa));text-decoration:underline;text-underline-offset:3px}
.rich-document [data-local-image],.rich-document [data-remote-image]{display:block;color:var(--muted);margin:10px 0}
.rich-document span.rich-picture{width:100%;background-size:contain;background-position:left center;background-repeat:no-repeat;font-size:0;color:transparent}
.rich-document pre{white-space:pre-wrap;background:var(--code-bg);padding:12px;border-radius:8px}
.rich-document .ProseMirror-selectednode{outline:2px solid var(--accent)}
.file-confirm{width:min(388px,calc(100vw - 26px));border:1px solid var(--line);color:var(--fg);background:var(--bg);border-radius:12px;padding:20px;box-shadow:0 14px 42px #0002}
.file-confirm::backdrop{background:#0005}
.file-confirm strong{font-size:15px;font-weight:600}
.file-confirm p{margin:10px 0 20px;color:var(--muted);overflow-wrap:anywhere}
.file-confirm>div{display:flex;justify-content:flex-end;gap:6px;flex-wrap:wrap}
.file-confirm button{padding:5px 10px}
.file-confirm [data-action=ok]{color:var(--bg);background:var(--fg)}
.file-confirm [data-action=discard]{color:var(--danger)}
@container(max-width:340px){.file-tools .file-copy{display:none}.file-path{gap:1px;padding:0 3px}.file-tools .icon{width:21px}}
`;

// editor/tool-output.ts
var fields = /* @__PURE__ */ new Set([
  "id",
  "from",
  "to",
  "itemId",
  "role",
  "fromRevision",
  "revision",
  "offset",
  "text"
]);
function appendToolOutput(item, patch) {
  if (patch.role !== "tool-output" || typeof patch.id !== "string" || !patch.id || typeof patch.itemId !== "string" || !patch.itemId || patch.itemId.length > 512 || typeof patch.from !== "string" || !patch.from || typeof patch.to !== "string" || !patch.to || patch.from === patch.to || item.kind !== "tool" || item.name !== "shell" || item.state !== "running" || item.itemId !== patch.itemId || item.revision !== patch.fromRevision || item.shortened || item.hostTruncated || item.settled || item.agentKey || item.file || item.files || item.changed || item.images || item.roster || item.embeddedCalls || !Number.isSafeInteger(patch.fromRevision) || patch.fromRevision < 1 || !Number.isSafeInteger(patch.revision) || patch.revision < patch.fromRevision || !Number.isSafeInteger(patch.offset) || patch.offset <= 0 || typeof item.output !== "string" || item.output.length !== patch.offset || typeof patch.text !== "string" || !patch.text || patch.offset + patch.text.length > 12e3 || Object.keys(patch).some((key2) => !fields.has(key2)))
    return;
  return { ...item, output: item.output + patch.text, revision: patch.revision };
}

// editor/motion.ts
var reduced = matchMedia("(prefers-reduced-motion: reduce)");
function center2(node) {
  const { left, top, width, height } = node.style;
  return [parseFloat(left) + parseFloat(width) / 2, parseFloat(top) + parseFloat(height) / 2];
}
function prepareMove(panes) {
  if (reduced.matches || document.hidden) return;
  const before = new Map(panes.filter((p) => !p.node.hidden).map((p) => [p.node, center2(p.node)]));
  return (next) => {
    for (const { node, stream } of next) {
      const from = before.get(node);
      if (!from || node.hidden) continue;
      const [x, y] = center2(node);
      const dx = from[0] - x;
      const dy = from[1] - y;
      const distance = Math.hypot(dx, dy);
      if (!(distance > 1)) continue;
      const scale = Math.min(1, 12 / distance);
      stream.animate(
        [
          { translate: `${dx * scale}px ${dy * scale}px`, opacity: 0.86 },
          { translate: "0px 0px", opacity: 1 }
        ],
        { duration: 140, easing: "cubic-bezier(.2,.8,.2,1)" }
      );
    }
  };
}

// editor/image-loader.ts
function backoff(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}
async function load3(ref, signal, fresh = false) {
  const pieces = [];
  let offset = 0, digest2, type, total2 = 0;
  do {
    signal.throwIfAborted();
    const part = await readWithRetry(
      async () => {
        await requestSlot();
        signal.throwIfAborted();
        try {
          return await orca.plugin.request(
            "grid.image",
            { key: ref.key, offset, ...digest2 ? { digest: digest2 } : fresh ? { fresh } : {} },
            { timeoutMs: 16e3, signal }
          );
        } catch (error) {
          signal.throwIfAborted();
          if (offset && errorCode(error) === "conflict") return null;
          throw error;
        }
      },
      (ms) => backoff(ms, signal)
    );
    signal.throwIfAborted();
    if (!part) return null;
    if (part.key !== ref.key || part.offset !== offset || !Number.isSafeInteger(part.total) || part.total < 1 || part.total > Math.ceil(10 * 1024 * 1024 / 3) * 4 || !part.content.length || part.content.length > 512 * 1024 || part.content.length + offset > part.total || !/^[a-f0-9]{64}$/.test(part.digest))
      throw Error("Inconsistent image");
    if (offset && (digest2 !== part.digest || type !== part.type || total2 !== part.total))
      return null;
    total2 = part.total;
    type = part.type;
    digest2 = part.digest;
    pieces.push(part.content);
    offset += part.content.length;
  } while (offset < total2);
  return "data:" + type + ";base64," + pieces.join("");
}
var active = 0;
var waiting2 = /* @__PURE__ */ new Set();
async function loadChatImage(ref, signal, fresh = false) {
  signal.throwIfAborted();
  if (active < 3) active++;
  else
    await new Promise((resolve, reject) => {
      const resume = () => {
        signal.removeEventListener("abort", cancel);
        resolve();
      };
      const cancel = () => {
        waiting2.delete(resume);
        reject(signal.reason);
      };
      waiting2.add(resume);
      signal.addEventListener("abort", cancel, { once: true });
    });
  try {
    const image = await load3(ref, signal, fresh) ?? await load3(ref, signal);
    if (!image) throw Error("image_interrupted");
    return image;
  } finally {
    const next = waiting2.values().next().value;
    if (next) {
      waiting2.delete(next);
      next();
    } else active--;
  }
}

// editor/queue.ts
function queuedDraft(original) {
  const quote = parseReply(original);
  const value = (quote?.rest ?? original).replace(/\r\n?/g, "\n");
  function serialize2(text2) {
    if (text2 === value) return original;
    return quote ? quoteReply(text2, quote) : text2;
  }
  return { value, quote, serialize: serialize2 };
}
function imageCount(card) {
  return card.images ?? card.imageRefs?.length ?? 0;
}
function imageLabel(ref) {
  const name2 = ref.alt?.trim();
  return name2 && /^orca-paste-\d+[-.]/.test(name2) ? "붙여넣은 이미지" : name2 || "이미지";
}
function changedAttachments(current) {
  const items = current.attachments?.items();
  if (!items) return;
  if (items.length === imageCount(current.card) + (current.card.files?.length ?? 0) && items.every(
    (item, index) => index < imageCount(current.card) ? item.kind === "existing" && item.index === index : item.kind === "stored" && item.index === index - imageCount(current.card)
  ))
    return;
  return items;
}
function disposeAttachments(current) {
  const attachments = current.attachments;
  if (!attachments) return;
  attachments.dispose();
  attachments.node.remove();
  attachments.button.remove();
}
var paths2 = {
  pencil: "M14 5l5 5 M4 16L17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1z",
  trash: "M3 6h18 M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2 M5 6v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6 M10 10v8 M14 10v8",
  list: "M3 5h13 M3 12h13 M3 19h6 M16 16l-3 3 3 3 M13 19h6q2 0 2-2V5",
  grip: "M9 5h.1 M15 5h.1 M9 12h.1 M15 12h.1 M9 19h.1 M15 19h.1",
  steer: "M4 4v6a5 5 0 0 0 5 5h11 M15 10l5 5-5 5",
  send: "M21 3L3 10l8 3 3 8 7-18z M11 13L21 3",
  image: "M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2 M21 15l-5-5L5 21 M10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0"
};
function createQueue(act, focus2, target) {
  const node = element("div", "queue");
  node.dataset.nativeChatQueue = "";
  node.hidden = true;
  node.setAttribute("aria-live", "polite");
  const fold2 = button("대기 중", "queue-fold");
  const label2 = element("span", "clip");
  fold2.replaceChildren(label2, icon("swap"));
  const header2 = element("div", "queue-header");
  const sendAll = button("모두 보내기", "queue-send-all");
  sendAll.prepend(glyph(paths2["send"]));
  let pressedBatch;
  sendAll.onpointerdown = () => {
    pressedBatch = cards[0]?.batchKey;
  };
  sendAll.onclick = (e) => {
    const current = cards[0];
    if (e.isTrusted && e.detail < 2 && current && (!e.detail || current.batchKey === pressedBatch))
      void send("sendAll", current, sendAll);
    pressedBatch = void 0;
  };
  const resume = button("재개", "queue-resume");
  const clear = button("모두 지우기", "queue-clear");
  let confirmKey, pressKey;
  function resetClear() {
    confirmKey = void 0;
    clear.textContent = "모두 지우기";
  }
  clear.onblur = resetClear;
  clear.onkeydown = (e) => {
    if (e.key === "Escape") resetClear();
  };
  clear.onclick = async (e) => {
    const key2 = cards[0]?.pauseKey;
    if (!e.isTrusted || !key2 || clear.disabled || !pause2 || disposed || !writable || edit || delivery || removing)
      return;
    if (confirmKey !== key2) {
      confirmKey = key2;
      clear.textContent = cards.length + "개 삭제 확인";
      return;
    }
    resetClear();
    report();
    const pending = cards.slice();
    removing = pending[0].id;
    sync2();
    try {
      for (const card of pending) {
        if (disposed || !writable || !pause2 || !cards.some((c) => c.id === card.id && c.fingerprint === card.fingerprint))
          break;
        await act("delete", card, newId());
      }
    } catch {
      if (!disposed) report("변경된 메시지는 지우지 못했어요. 대기열을 확인하세요.");
    } finally {
      removing = void 0;
      if (!disposed) sync2();
    }
  };
  resume.onpointerdown = () => {
    pressKey = cards[0]?.pauseKey;
  };
  resume.onclick = (e) => {
    if (e.isTrusted && e.detail < 2 && cards[0]?.pauseKey && (!e.detail || cards[0].pauseKey === pressKey))
      void send("resume", cards[0], resume);
    pressKey = void 0;
  };
  header2.append(fold2, sendAll, clear, resume);
  const helper = element(
    "div",
    "queue-helper",
    "에이전트가 작업을 마친 뒤 대기 중인 메시지를 보내세요."
  );
  const list = element("ul", "queue-list");
  list.id = "queue-" + newId();
  list.setAttribute("aria-label", "대기 중인 메시지");
  const more = button("", "queue-more");
  for (const control of [fold2, more]) control.setAttribute("aria-controls", list.id);
  const notice2 = element("div", "queue-notice");
  notice2.hidden = true;
  node.append(header2, helper, list, more, notice2);
  const editor = element("li", "queue-editor");
  editor.dataset.queuedMessageEditor = "";
  const heading = element("div", "queue-heading");
  const body = element("div", "queue-compose");
  const input = element("textarea");
  const nativeSizing = CSS.supports("field-sizing", "content");
  input.rows = 1;
  input.setAttribute("aria-label", "메시지 편집 중");
  const actions2 = element("div", "queue-actions");
  const save = button("저장", "queue-save");
  const cancel = button("취소", "queue-cancel");
  const copy2 = button("복사", "queue-copy");
  const warning = element("div", "queue-warning");
  warning.setAttribute("role", "status");
  const tooLong = element("div", "queue-warning", "너무 길어서 저장할 수 없습니다. 줄이세요.");
  tooLong.setAttribute("role", "status");
  actions2.append(cancel, copy2, save);
  body.append(input, warning, tooLong, actions2);
  const anchor = element("div");
  editor.append(heading, anchor, body);
  let cards = [];
  let edit;
  const commands = createCommandMenu(input, anchor, {
    target: () => edit?.phase === "held" ? target(edit.card) : void 0,
    marks: () => edit?.skills ?? [],
    setMarks: (marks) => {
      if (edit) edit.skills = marks;
    }
  });
  let removing;
  let delivery;
  let drag;
  let pause2;
  let working = false;
  let writable = false;
  let disposed = false;
  const expanded = /* @__PURE__ */ new Set();
  const sizes = new ResizeObserver((entries) => {
    const changes2 = /* @__PURE__ */ new Map();
    let editorResized = false;
    for (const { target: target2 } of entries) {
      if (target2 === editor) {
        editorResized = true;
        continue;
      }
      const row = target2.closest(".queue-row");
      if (!row || expanded.has(row.dataset.queuedMessageId)) continue;
      const text2 = row.querySelector(".queue-text");
      if (!text2?.clientWidth) continue;
      const toggle = row.querySelector(".queue-expand");
      const hidden = !row.querySelector(".reply-chip") && !text2.textContent?.includes("\n") && text2.scrollWidth <= text2.clientWidth;
      if (toggle && toggle.hidden !== hidden) changes2.set(toggle, hidden);
    }
    if (editorResized && edit && !list.hidden) sizeEditor();
    for (const [toggle, hidden] of changes2) toggle.hidden = hidden;
  });
  function report(text2 = "") {
    notice2.hidden = !text2;
    notice2.replaceChildren();
    if (!text2) return;
    const dismiss = button("닫기", "icon", "close");
    dismiss.onclick = () => {
      report();
      sync2();
    };
    notice2.append(element("span", "", text2), dismiss);
  }
  const isBusy = () => !writable || !!removing || !!delivery;
  function validateDraft(current) {
    const limit = 60 * 1024;
    const text2 = current.draft.serialize(input.value);
    const oversized = text2.length > limit || text2.length * 6 + 2 > limit && new TextEncoder().encode(JSON.stringify(text2)).byteLength > limit;
    const hideLimit = !oversized || !!warning.textContent;
    if (tooLong.hidden !== hideLimit) tooLong.hidden = hideLimit;
    if (warning.hidden !== !warning.textContent) warning.hidden = !warning.textContent;
    const disabled = isBusy() || !!current.pending || input.readOnly || oversized || !input.value.trim() && !(current.attachments?.items().length ?? imageCount(current.card));
    if (save.disabled !== disabled) save.disabled = disabled;
  }
  function sync2() {
    const count = cards.length;
    node.hidden = !count && !edit && notice2.hidden;
    if (node.hidden) {
      list.hidden = false;
      node.classList.remove("queue-all");
      return;
    }
    const title2 = pause2 ? "일시 중지됨" : "대기 중";
    const busy = isBusy();
    if (busy || edit || list.hidden) cancelDrag();
    for (const grip of list.querySelectorAll(".queue-grip")) {
      grip.disabled = !writable || !!edit;
      grip.setAttribute("aria-disabled", String(busy || !!edit));
    }
    sendAll.hidden = !cards[0]?.batchKey;
    sendAll.disabled = busy || working || !!edit || !cards[0]?.batchReady;
    clear.hidden = resume.hidden = !pause2 || !cards[0]?.pauseKey;
    clear.disabled = resume.disabled = busy || !!edit || working;
    if (confirmKey && confirmKey !== cards[0]?.pauseKey) resetClear();
    header2.hidden = !count && !edit;
    helper.hidden = !working || !!pause2 || count < 2;
    const text2 = list.hidden && count ? (pause2 ? title2 + " · " : "") + count + "개 대기 중" : title2;
    if (label2.textContent !== text2) label2.textContent = text2;
    fold2.title = pause2 && resume.hidden ? "일시 중지됨 · 원본 채팅에서 재개하세요." : text2;
    fold2.setAttribute("aria-label", text2);
    fold2.setAttribute("aria-expanded", String(!list.hidden));
    fold2.hidden = !count && !edit;
    more.hidden = count <= 1 || list.hidden || !!edit;
    const all = node.classList.contains("queue-all");
    const moreLabel = all ? "간단히 보기" : "+" + Math.max(0, count - 1) + "개 더";
    if (more.textContent !== moreLabel) {
      more.textContent = moreLabel;
      more.setAttribute("aria-label", moreLabel);
    }
    more.setAttribute("aria-expanded", String(all));
    node.toggleAttribute("data-editing", !!edit);
    for (const b of Array.from(
      list.querySelectorAll(".queue-tools button, .queue-send")
    )) {
      b.disabled = busy || !!edit && !b.classList.contains("queue-delete");
      if (b.classList.contains("queue-send")) {
        const title3 = working ? "지금 보내기" : "보내기";
        if (b.getAttribute("aria-label") !== title3) {
          b.title = working ? "에이전트가 작업하는 동안 지금 보냅니다" : "이 메시지를 지금 보냅니다";
          b.setAttribute("aria-label", title3);
          b.replaceChildren(glyph(paths2[working ? "steer" : "send"]), title3);
        }
      }
    }
    if (edit) {
      const recovery = edit.phase === "recover";
      input.readOnly = edit.phase !== "held";
      if (input.readOnly) commands.close();
      edit.attachments?.setDisabled(busy || input.readOnly);
      cancel.disabled = edit.phase === "saving";
      const cancelLabel = recovery ? "닫기" : "취소";
      if (cancel.textContent !== cancelLabel) {
        cancel.textContent = cancelLabel;
        cancel.setAttribute("aria-label", cancelLabel);
        cancel.title = cancelLabel;
      }
      copy2.hidden = !recovery;
      save.hidden = recovery;
      validateDraft(edit);
    }
  }
  function setFolded(value) {
    list.hidden = value;
    sync2();
    if (!value && edit) sizeEditor();
  }
  fold2.onclick = () => setFolded(!list.hidden);
  more.onclick = () => {
    node.classList.toggle("queue-all");
    sync2();
  };
  function release2(current) {
    clearTimeout(current.timer);
    if (current.phase === "recover") return;
    const end = () => act("release", current.card, current.id);
    void Promise.resolve(current.pending).then(end, end).catch(() => {
    });
  }
  function recover(current, reason) {
    if (disposed || edit !== current || current.phase === "recover") return;
    release2(current);
    current.phase = "recover";
    warning.textContent = reason + " 편집한 내용을 복사해 두세요.";
    setFolded(false);
  }
  function closeEditor() {
    if (!edit) return;
    const refocus = editor.contains(document.activeElement);
    release2(edit);
    disposeAttachments(edit);
    body.querySelector(".reply-chip")?.remove();
    edit = void 0;
    input.value = "";
    commands.reset();
    editor.remove();
    render();
    if (refocus && !disposed) focus2();
  }
  function sizeEditor() {
    if (!nativeSizing) {
      input.style.height = "auto";
      input.style.height = input.scrollHeight + "px";
    }
    const top = editor.offsetTop;
    const end = top + editor.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight;
  }
  async function hold(current, action2) {
    if (edit !== current || disposed || current.pending) return;
    try {
      const request2 = act(action2, current.card, current.id);
      current.pending = request2;
      sync2();
      const { leaseMs = 12e4 } = await request2;
      if (edit !== current || disposed || current.phase === "recover") return;
      current.pending = void 0;
      current.phase = "held";
      sync2();
      if (action2 === "acquire") {
        if (document.activeElement === input)
          input.setSelectionRange(input.value.length, input.value.length);
      }
      current.timer = window.setTimeout(
        () => void hold(current, "renew"),
        Math.min(3e4, Math.max(100, leaseMs / 4))
      );
    } catch {
      if (edit !== current || disposed) return;
      if (current.phase === "acquiring") {
        report("이 메시지는 편집할 수 없습니다. 대기열을 확인하세요.");
        closeEditor();
      } else if (current.phase === "held") {
        recover(current, "편집 연결이 끊어졌습니다.");
      }
    }
  }
  function begin(card) {
    if (!writable || edit || disposed || removing || delivery || !cards.includes(card)) return;
    report();
    const draft = queuedDraft(card.text);
    const current = { card, draft, id: newId(), phase: "acquiring" };
    edit = current;
    editor.dataset.queuedMessageId = card.id;
    heading.replaceChildren(glyph(paths2["pencil"]), element("span", "", "메시지 편집 중"));
    const refs = card.imageRefs ?? [];
    if (refs.length === imageCount(card)) {
      const attachments = createAttachments(input, body, () => {
        if (disposed || current !== edit) return;
        sync2();
        sizeEditor();
      });
      current.attachments = attachments;
      attachments.reset([
        ...refs.map((ref, index) => ({ kind: "existing", index, ref })),
        ...(card.files ?? []).map((name2, index) => ({
          kind: "stored",
          index,
          name: name2,
          key: card.fileKeys?.[index]
        }))
      ]);
      body.prepend(attachments.node);
      actions2.prepend(attachments.button);
    } else {
      heading.append(element("span", "", "이미지 " + imageCount(card) + "개"));
    }
    if (draft.quote) input.before(replyChip(draft.quote));
    input.value = draft.value;
    commands.reset();
    warning.textContent = "";
    render();
    input.focus({ preventScroll: true });
    void hold(edit, "acquire");
  }
  async function commit() {
    const current = edit;
    if (!current || disposed || current.pending || save.disabled || current.phase !== "held" || !writable)
      return;
    const text2 = current.draft.serialize(input.value);
    const attachments = changedAttachments(current);
    const refs = skillRefs(input.value, current.skills, true);
    if (text2 === current.card.text && !attachments && !refs.length) return closeEditor();
    if (document.activeElement === save) input.focus({ preventScroll: true });
    current.phase = "saving";
    clearTimeout(current.timer);
    sync2();
    try {
      current.pending = act("update", current.card, current.id, text2, attachments, void 0, refs);
      await current.pending;
      if (disposed || edit !== current) return;
      cards = cards.map(
        (c) => c.id === current.card.id && c.fingerprint === current.card.fingerprint ? {
          ...c,
          text: text2,
          ...attachments ? { images: attachments.length, imageRefs: void 0 } : {},
          editable: false,
          removable: false,
          sendable: false
        } : c
      );
      if (cards[0]?.batchKey) cards[0] = { ...cards[0], batchReady: false };
      closeEditor();
    } catch (error) {
      if (errorCode(error) === "stale_skill" && edit === current && !disposed) {
        warning.textContent = describeError(error);
        current.pending = void 0;
        current.phase = "held";
        void hold(current, "renew");
        return;
      }
      recover(current, "저장 결과를 원본 채팅에서 확인하세요.");
    }
  }
  input.oninput = () => {
    if (!edit) return;
    if (edit.phase === "held" && warning.textContent) warning.textContent = "";
    validateDraft(edit);
    if (!nativeSizing) sizeEditor();
  };
  input.onkeydown = (e) => {
    if (commands.keydown(e)) return;
    if (!e.isTrusted || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape" && edit?.phase !== "saving") {
      e.preventDefault();
      e.stopPropagation();
      closeEditor();
    } else if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void commit();
    }
  };
  save.onclick = (e) => {
    if (e.isTrusted) void commit();
  };
  cancel.onclick = () => {
    if (!cancel.disabled) closeEditor();
  };
  copy2.onmousedown = (e) => e.preventDefault();
  copy2.onclick = (e) => {
    if (!e.isTrusted || edit?.phase !== "recover") return;
    if (copyText(edit.draft.serialize(input.value))) {
      warning.textContent = "편집한 내용을 복사했습니다.";
    } else {
      input.focus();
      input.select();
      warning.textContent = "선택된 내용을 직접 복사하세요.";
    }
  };
  async function send(action2, card, control) {
    if (disposed || delivery || removing || edit || !writable || control.disabled || !cards.includes(card))
      return;
    if (action2 === "resume" ? !pause2 || working || cards[0] !== card || !card.pauseKey : action2 === "sendAll" ? working || cards[0] !== card || !card.batchKey || !card.batchReady : !card.sendable)
      return;
    const refocus = control === document.activeElement;
    delivery = "sending";
    report();
    control.setAttribute("aria-busy", "true");
    sync2();
    try {
      await act(action2, card, newId());
      if (!disposed && refocus && document.activeElement === document.body) focus2();
    } catch {
      if (!disposed) report("전송 결과를 원본 채팅에서 확인하세요.");
    } finally {
      delivery = "checking";
      control.removeAttribute("aria-busy");
    }
  }
  async function remove(card, row) {
    if (disposed || removing || delivery || !writable || !cards.includes(card)) return;
    removing = card.id;
    const refocus = row.contains(document.activeElement);
    report();
    row.setAttribute("aria-busy", "true");
    sync2();
    try {
      await act("delete", card, newId());
      if (disposed) return;
      cards = cards.filter((c) => c.id !== card.id || c.fingerprint !== card.fingerprint);
      if (cards[0]?.batchKey) cards[0] = { ...cards[0], batchReady: false };
      render();
      if (refocus && !edit && document.activeElement === document.body) focus2();
    } catch {
      if (!disposed) report("삭제 결과를 원본 채팅에서 확인하세요.");
    } finally {
      removing = void 0;
      row.removeAttribute("aria-busy");
      if (!disposed) sync2();
    }
  }
  function cancelDrag() {
    const previous = drag;
    drag = void 0;
    if (!previous) return;
    previous.target?.removeAttribute("data-drop");
    previous.handle.removeAttribute("data-dragging");
    if (previous.handle.hasPointerCapture(previous.pointer))
      previous.handle.releasePointerCapture(previous.pointer);
  }
  function canMove(card) {
    return !disposed && writable && !edit && !delivery && !removing && !list.hidden && card.removable && cards.includes(card);
  }
  async function move(card, anchor2) {
    if (card === anchor2 || !canMove(card) || !canMove(anchor2)) return;
    delivery = "moving";
    report();
    sync2();
    try {
      await act("move", card, newId(), void 0, void 0, {
        anchorId: anchor2.id,
        anchorFingerprint: anchor2.fingerprint,
        direction: cards.indexOf(card) < cards.indexOf(anchor2) ? "after" : "before"
      });
    } catch {
      if (!disposed) report("메시지 순서를 변경하지 못했어요. 대기열을 확인하세요.");
    } finally {
      delivery = "checking";
    }
  }
  function gripFor(card, row) {
    if (!card.removable || !cards.some((other) => other !== card && other.removable))
      return glyph(paths2["list"]);
    const handle = button("메시지 순서 변경", "queue-grip");
    handle.title = "드래그하거나 위아래 방향키로 순서를 바꾸세요.";
    handle.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown");
    handle.replaceChildren(glyph(paths2["list"]), glyph(paths2["grip"]));
    handle.onkeydown = (e) => {
      if (!e.isTrusted || e.isComposing) return;
      if (e.key === "Escape" && drag?.handle === handle) {
        e.preventDefault();
        e.stopPropagation();
        cancelDrag();
        return;
      }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown" || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
        return;
      e.preventDefault();
      e.stopPropagation();
      if (drag || e.repeat || !canMove(card)) return;
      const to = cards.indexOf(card) + (e.key === "ArrowUp" ? -1 : 1);
      if (cards[to] && list.children[to]?.getClientRects().length) void move(card, cards[to]);
    };
    handle.onpointerdown = (e) => {
      if (!e.isTrusted || e.button !== 0 || !e.isPrimary || drag || !canMove(card)) return;
      handle.setPointerCapture(e.pointerId);
      drag = { handle, pointer: e.pointerId, x: e.clientX, y: e.clientY };
    };
    handle.onpointermove = (e) => {
      if (!e.isTrusted || drag?.handle !== handle || drag.pointer !== e.pointerId) return;
      if (!handle.hasAttribute("data-dragging") && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4)
        return;
      handle.setAttribute("data-dragging", "");
      drag.target?.removeAttribute("data-drop");
      drag.target = void 0;
      const bounds = list.getBoundingClientRect();
      if (e.clientY < bounds.top || e.clientY > bounds.bottom || e.clientX < bounds.left || e.clientX > bounds.right)
        return;
      if (e.clientY < bounds.top + 12) list.scrollTop -= 12;
      else if (e.clientY > bounds.bottom - 12) list.scrollTop += 12;
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest(".queue-row");
      if (!hit || hit === row || hit.parentElement !== list) return;
      const anchor2 = cards.find((c) => c.id === hit.dataset.queuedMessageId);
      if (!anchor2 || !canMove(anchor2)) return;
      hit.dataset.drop = cards.indexOf(card) < cards.indexOf(anchor2) ? "after" : "before";
      drag.target = hit;
    };
    handle.onpointerup = (e) => {
      if (!e.isTrusted || drag?.handle !== handle || drag.pointer !== e.pointerId) return;
      const hit = drag.target;
      cancelDrag();
      if (!hit || !hit.contains(document.elementFromPoint(e.clientX, e.clientY))) return;
      const anchor2 = cards.find((c) => c.id === hit.dataset.queuedMessageId);
      if (anchor2) void move(card, anchor2);
    };
    handle.onlostpointercapture = handle.onpointercancel = (e) => {
      if (drag?.handle === handle && drag.pointer === e.pointerId) cancelDrag();
    };
    return handle;
  }
  function createRow(card) {
    const row = element("li", "queue-row");
    row.dataset.queuedMessageId = card.id;
    row.tabIndex = -1;
    row.setAttribute("aria-busy", String(removing === card.id));
    const body2 = element("div", "queue-body");
    const count = imageCount(card);
    const imageNames = card.imageRefs?.map(imageLabel);
    const countLabel = "이미지 " + count + "개";
    const quote = parseReply(card.text);
    const line2 = [
      (quote?.rest ?? card.text).trim() || (!count ? "" : count === 1 && imageNames?.[0] || countLabel),
      ...card.files ?? []
    ].filter(Boolean).join(" · ");
    const text2 = element("div", "queue-text", line2);
    if (card.fileKeys?.length && card.files) {
      const label3 = (quote?.rest ?? card.text).trim() || (!count ? "" : count === 1 && imageNames?.[0] || countLabel);
      text2.replaceChildren(label3);
      card.files.forEach((name2, index) => {
        if (index || label3) text2.append(" · ");
        const key2 = card.fileKeys?.[index];
        if (!key2) return text2.append(name2);
        const link = element("button", "md-link md-file", name2);
        link.type = "button";
        link.setAttribute("aria-haspopup", "dialog");
        link.dataset.attachmentKey = key2;
        link.dataset.attachmentName = name2;
        text2.append(link);
      });
    }
    text2.title = line2;
    body2.append(text2);
    if (quote) {
      const chip = replyChip(quote);
      if (chip.lastElementChild) chip.lastElementChild.textContent = quote.excerpt;
      body2.append(chip);
    }
    if (card.status) body2.append(element("div", "clip", card.status));
    const tools = element("div", "queue-tools");
    if (card.editable) {
      const pencil = button("메시지 편집", "queue-edit");
      pencil.replaceChildren(glyph(paths2["pencil"]));
      pencil.onclick = (e) => {
        if (e.isTrusted) begin(card);
      };
      tools.append(pencil);
    }
    if (card.removable) {
      const trash = button("삭제", "queue-delete");
      trash.replaceChildren(glyph(paths2["trash"]));
      trash.onclick = (e) => {
        if (e.isTrusted) void remove(card, row);
      };
      tools.append(trash);
    }
    body2.style.setProperty("--tool-space", tools.childElementCount * 25 + "px");
    body2.append(tools);
    row.append(gripFor(card, row), body2);
    if (count) {
      const images = element("span", "queue-images", String(count));
      images.prepend(glyph(paths2["image"]));
      images.setAttribute("role", "img");
      images.tabIndex = 0;
      images.setAttribute("aria-label", countLabel);
      images.title = imageNames?.join(", ") || countLabel;
      row.append(images);
    }
    const toggle = button("전체 메시지 보기", "queue-expand", "swap");
    const expand2 = (show) => {
      row.classList.toggle("queue-expanded", show);
      toggle.title = show ? "접기" : "전체 메시지 보기";
      toggle.setAttribute("aria-label", toggle.title);
      toggle.setAttribute("aria-expanded", String(show));
      toggle.hidden = !show && !quote && !line2.includes("\n") && text2.scrollWidth <= text2.clientWidth;
    };
    toggle.onclick = () => {
      if (expanded.has(card.id)) expanded.delete(card.id);
      else expanded.add(card.id);
      expand2(expanded.has(card.id));
    };
    row.append(toggle);
    if (card.sendable) {
      const submit = button("", "queue-send");
      submit.dataset.queuedMessageSend = "";
      submit.onclick = (e) => {
        if (e.isTrusted && e.detail < 2) void send("send", card, submit);
      };
      row.append(submit);
      sizes.observe(submit);
    }
    expand2(expanded.has(card.id));
    sizes.observe(row);
    return row;
  }
  function render() {
    cancelDrag();
    const scroll = list.scrollTop;
    const focused = list.contains(document.activeElement) && document.activeElement?.matches(".queue-grip") ? document.activeElement.parentElement?.dataset.queuedMessageId : void 0;
    sizes.disconnect();
    for (const child of Array.from(list.children)) if (child !== editor) child.remove();
    const before = edit && cards.findIndex((c) => c.id === edit?.card.id);
    if (edit && !editor.isConnected) list.append(editor);
    cards.forEach((card, i) => {
      if (card.id === edit?.card.id) return;
      const row = createRow(card);
      if (before !== void 0 && i < before) editor.before(row);
      else list.append(row);
    });
    for (const id of expanded) if (!cards.some((c) => c.id === id)) expanded.delete(id);
    sync2();
    if (edit) {
      if (nativeSizing) sizes.observe(editor);
      else sizeEditor();
    } else {
      list.scrollTop = scroll;
      if (focused)
        list.querySelectorAll(".queue-grip").forEach((b) => {
          if (b.parentElement?.dataset.queuedMessageId === focused)
            b.focus({ preventScroll: true });
        });
    }
  }
  function update(next, enabled, reason, isWorking = false) {
    if (disposed) return;
    const refreshed = enabled && delivery === "checking";
    if (refreshed) delivery = void 0;
    const stateChanged = refreshed || enabled !== writable || reason !== pause2 || working !== isWorking;
    writable = enabled;
    pause2 = reason;
    working = isWorking;
    const changed = next.length !== cards.length || next.some((c, i) => {
      const old = cards[i];
      return c.id !== old.id || c.fingerprint !== old.fingerprint || c.targetAgent !== old.targetAgent || c.editAgent !== old.editAgent || c.text !== old.text || c.editable !== old.editable || c.removable !== old.removable || c.sendable !== old.sendable || c.batchKey !== old.batchKey || c.pauseKey !== old.pauseKey || c.batchReady !== old.batchReady || c.files?.length !== old.files?.length || c.files?.some(
        (name2, j) => name2 !== old.files?.[j] || c.fileKeys?.[j] !== old.fileKeys?.[j]
      ) || c.images !== old.images || c.imageRefs?.length !== old.imageRefs?.length || c.imageRefs?.some(
        (ref, j) => ref.key !== old.imageRefs?.[j]?.key || ref.alt !== old.imageRefs?.[j]?.alt
      ) || c.status !== old.status;
    });
    if (!changed) {
      if (stateChanged) sync2();
      return;
    }
    const last = next.at(-1);
    const appended = last && cards.length && !cards.some((c) => c.id === last.id);
    cards = next;
    if (edit && edit.phase !== "saving") {
      const current = cards.find((c) => c.id === edit?.card.id);
      if (!current) recover(edit, "이 메시지는 이미 전송되었거나 삭제되었습니다.");
      else if (current.fingerprint !== edit.card.fingerprint || !current.editable || (current.editAgent ?? current.targetAgent) !== (edit.card.editAgent ?? edit.card.targetAgent))
        recover(edit, "편집하는 동안 이 메시지가 변경되었습니다.");
    }
    render();
    if (appended && !edit) list.scrollTop = list.scrollHeight;
  }
  function dispose() {
    disposed = true;
    commands.dispose();
    cancelDrag();
    sizes.disconnect();
    if (edit) {
      release2(edit);
      disposeAttachments(edit);
    }
    edit = void 0;
  }
  return { node, update, dispose, editing: () => !!edit, removing: () => !!removing };
}
var queueCss = `
.queue .queue-header{flex-wrap:wrap;row-gap:3px}
.queue .queue-resume,.queue .queue-clear{height:24px;padding:0 7px}
.queue .queue-resume{background:var(--fg);color:var(--bg)}
.queue .queue-clear{color:var(--muted)}
.queue{margin:0 0 8px;flex:none;background:color-mix(in srgb,var(--orca-muted,var(--hover)) 50%,transparent);border:1px solid var(--line);border-radius:10px;font:min(var(--chat-size),calc(var(--chat-ui-size,14px)*12/14))/calc(4 / 3) var(--chat-font);letter-spacing:0;-webkit-font-smoothing:antialiased;color:var(--muted);box-shadow:0 1px 2px #0000000d}
.queue svg{height:14px;width:14px;stroke-width:2}
.queue-header{display:flex;align-items:center;padding:4px 6px;gap:4px}
.queue .queue-fold{display:flex;justify-content:flex-start;height:24px;min-width:0;flex:1;padding:0 6px;gap:8px;font-weight:500;color:var(--fg);border-radius:8px}
.queue:has(.queue-helper:not([hidden])) .queue-header{padding-top:0}
.queue .queue-send,.queue .queue-send-all{flex:none;height:24px;padding:0 6px;gap:4px;border-radius:8px;font-weight:500}
.queue .queue-send svg,.queue .queue-send-all svg{width:12px;height:12px}
.queue .queue-send svg{margin-left:-1px}
.queue .queue-send-all:disabled{opacity:.5}
@container(max-width:220px){.queue .queue-send{font-size:0;gap:0}}
.queue-helper{padding:1px 12px 5px}
.queue-fold .clip{padding-top:2px}
.queue .queue-fold svg{height:12px;width:12px}
.queue [aria-expanded=true] svg{transform:rotate(180deg)}
.queue-list{position:relative;list-style:none;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;max-height:min(160px,38cqh);padding:0 6px 6px;margin:0}
.queue[data-editing] .queue-list{max-height:min(288px,52cqh)}
.queue li{padding:6px 10px}
.queue-row{display:flex;align-items:center;gap:4px;min-height:36px;outline:none}
.queue-grip{flex:none;cursor:grab;width:20px;height:28px;padding:0;margin:-2px -3px;touch-action:none}
.queue-grip:is([aria-disabled=true],:disabled){cursor:default;opacity:1}
.queue-grip svg:last-child{display:none;stroke-width:4}
.queue-row:is(:hover,:focus-within) .queue-grip[aria-disabled=false] svg:first-child,.queue-grip[data-dragging] svg:first-child{display:none}
.queue-row:is(:hover,:focus-within) .queue-grip[aria-disabled=false] svg:last-child,.queue-grip[data-dragging] svg:last-child{display:block}
.queue-grip[data-dragging]{cursor:grabbing;color:var(--fg)}
.queue-row[data-drop=before]{box-shadow:inset 0 2px var(--accent)}
.queue-row[data-drop=after]{box-shadow:inset 0 -2px var(--accent)}
.queue-body{min-width:0;flex:1;position:relative}
.queue .reply-chip{margin-bottom:0;font:inherit}
.queue .reply-chip svg{width:12px;height:12px}
.queue-expanded .reply-chip{align-items:flex-start;padding-right:var(--tool-space)}
.queue-expanded .reply-chip span:last-child{white-space:pre-wrap;overflow-wrap:anywhere}
.queue-text{font-size:var(--chat-size);line-height:var(--chat-line);color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.queue-tools{position:absolute;right:0;top:50%;transform:translateY(-50%);display:flex;gap:1px;opacity:0;pointer-events:none}
.queue-tools button,.queue-expand{width:24px;height:24px;padding:0;flex:none}
.queue .queue-expand svg{width:16px;height:16px}
.queue-row:is(:hover,:focus-within,[aria-busy=true]) .queue-tools{opacity:1;pointer-events:auto}
.queue-row:not(.queue-expanded):is(:hover,:focus-within,[aria-busy=true]) .queue-body:has(button) :is(.queue-text,.reply-chip){mask-image:linear-gradient(to left,transparent var(--tool-space),#000 calc(var(--tool-space) + 16px))}
.queue-expanded{align-items:flex-start}
.queue-expanded .queue-text{padding-right:var(--tool-space);overflow-y:auto;max-height:240px;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px}
.queue-expanded .queue-tools{top:0;transform:none}
.queue-images,.queue-heading,.queue-actions,.queue-notice{display:flex;align-items:center;gap:4px}
.queue-images{gap:2px}
.queue-heading{min-height:28px;flex-wrap:wrap}
.queue-compose{border:1px solid var(--line);border-radius:10px;padding:6px;background:var(--orca-card,var(--bg));box-shadow:0 1px 2px #0000000d}
.queue-compose textarea{field-sizing:content;font:var(--chat-size)/var(--chat-line) var(--chat-font);padding:4px 8px;min-height:28px;max-height:min(calc(8lh + 8px),23cqh);overflow-y:auto}
.queue-actions{justify-content:flex-end;margin-top:4px;gap:6px}
.queue-actions .attachment-trigger{margin-right:auto}
.queue-actions button:not(.attachment-trigger){height:32px;padding:0 10px;font-weight:500}
.queue-actions .queue-save,.queue-actions .queue-copy{background:var(--accent);color:var(--bg)}
.queue-actions .queue-save:enabled:hover,.queue-actions .queue-copy:enabled:hover{background:color-mix(in srgb,var(--accent) 85%,var(--bg));color:var(--bg)}
.queue-notice,.queue-warning{font-size:12px;line-height:16px;padding:4px 8px;color:var(--danger)}
.queue-notice{justify-content:space-between}
.queue .queue-more{display:none;justify-content:flex-start;margin:0 4px;padding:4px 6px;width:calc(100% - 8px);font-weight:500}
@container(max-height:659px){
 .queue:not(.queue-all):not([data-editing]) .queue-row:not(:first-child){display:none}
 .queue .queue-more:not([hidden]){display:flex}
}
@container(max-height:340px){
 .queue .queue-helper{display:none}
 .queue[data-editing] .queue-list{max-height:42cqh}
 .queue .queue-list{max-height:25cqh}
 .queue li{padding:3px 6px}
 .queue-heading{min-height:20px}
 .queue-actions button{height:24px}
}
`;

// editor/connection.ts
var issues = /* @__PURE__ */ new Map([
  ["invalid_params", "‘이 컴퓨터’ 전용 액세스 링크 전체를 붙여넣으세요."],
  ["not_permitted", "Orca가 연결을 허용하지 않았어요. 링크와 기기 권한을 확인하세요."],
  ["unavailable", "Orca에 연결할 수 없어요. 설정에서 이 컴퓨터의 공유 상태를 확인하세요."],
  [
    "restore_failed",
    "저장된 연결을 복원하지 못했어요. 잠시 후 다시 시도하거나 연결을 해제한 뒤 새로 연결하세요."
  ],
  ["reconnecting", "실시간 연결을 다시 시도하고 있어요."],
  ["conflict", "연결 상태가 바뀌었어요. 창을 다시 열어 확인하세요."],
  [
    "not_trusted",
    "자동 연결을 사용하려면 Mac의 시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용에서 Orca 권한을 확인하세요. 아래에 링크를 직접 입력해도 돼요."
  ],
  ["busy", "이미 연결을 확인하고 있어요. 잠시 후 다시 시도하세요."],
  ["not_available", "여기서는 자동 연결을 사용할 수 없어요."],
  [
    "pending_link",
    "아직 사용하지 않은 링크가 있어 새로 만들지 않았어요. Orca 설정에서 먼저 확인하세요."
  ],
  ["wrong_window", "현재 Orca 창을 확인할 수 없어요. Grid가 열린 창에서 다시 시도하세요."],
  [
    "existing_link",
    "Orca 설정에 기존 링크가 표시되어 있어요. 공유 상태를 확인한 후 직접 연결하세요."
  ],
  [
    "check_link",
    "새 링크의 연결을 확인하지 못했어요. Orca 설정에서 이 컴퓨터의 링크와 연결된 기기를 확인하세요."
  ],
  ["ui_changed", "Orca 설정 화면을 확인할 수 없어 자동 연결을 멈췄어요."],
  [
    "share_control",
    "‘이 컴퓨터’의 공유 또는 관리 버튼을 찾지 못했어요. 설정에서 직접 링크를 만들어 연결하세요."
  ],
  ["not_local", "이 컴퓨터에서만 사용할 수 있는 링크인지 확인하지 못했어요."],
  ["timeout", "연결 확인 시간이 지났어요. Orca 설정에서 연결 상태를 확인하세요."],
  ["already_linked", "기존 연결이 있어요. Orca 설정에서 연결 상태를 확인하세요."],
  ["cancelled", "자동 연결이 취소됐어요."],
  ["pending", "Orca 설정에서 연결 중이에요. 완료될 때까지 창을 그대로 두세요."]
]);
function connectionDialog(welcome2) {
  if (document.querySelector(".stream-dialog[open]")) return false;
  const dialog = element("dialog", "stream-dialog");
  if (welcome2) dialog.classList.add("stream-welcome");
  const title2 = element("div", "stream-title");
  const close = button("닫기", "icon", "close");
  const heading = element("strong", "", welcome2 ? "실시간 연결" : "실시간 응답");
  heading.id = "stream-heading";
  dialog.setAttribute("aria-labelledby", heading.id);
  if (welcome2) {
    heading.tabIndex = -1;
    heading.autofocus = true;
    title2.append(icon("activity"));
  }
  title2.append(heading, close);
  const field = element("input");
  field.type = "password";
  field.setAttribute("aria-label", "이 컴퓨터 전용 페어링 링크");
  field.placeholder = "orca://pair?…";
  field.autocomplete = "off";
  field.spellcheck = false;
  const hint = element("p");
  const feedback = element("div", "stream-feedback");
  feedback.setAttribute("role", "status");
  const auto = button(welcome2 ? "실시간 연결" : "자동 연결", "stream-auto");
  const manual = button("링크 직접 입력", "stream-manual");
  const action2 = button("연결", "stream-submit");
  const extra = button("연결 해제", "stream-remove");
  const later2 = button("나중에", "stream-later");
  const done = button("확인", "stream-done");
  later2.title = "나중에 ‘분할 및 배치 → 실시간 응답 연결’에서 설정";
  later2.onclick = done.onclick = () => dialog.close();
  done.hidden = later2.hidden = true;
  const form = element("form");
  action2.type = "submit";
  const detail = element("small");
  const usage = element(
    "small",
    "stream-usage",
    "추천 프롬프트를 켜면 추천 한 건마다 에이전트 요청이 하나 추가돼요."
  );
  const remember = element("input");
  remember.type = "checkbox";
  const choice = element("label", "stream-remember");
  choice.append(remember, element("span", "", "이 컴퓨터에서 연결 기억"));
  if (welcome2) choice.append(element("small", "", "암호화 저장"));
  usage.hidden = !!welcome2;
  const row = element("div", "stream-actions");
  row.append(extra, manual, later2, auto, action2, done);
  form.append(hint, field, detail, usage, choice, row);
  form.hidden = true;
  dialog.append(title2, feedback, form);
  close.onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.addEventListener("paste", (e) => e.stopPropagation());
  let mode = "manual";
  let busy = false;
  let poll2;
  let until = 0;
  function refreshStatus() {
    if (poll2 !== void 0 && !document.hidden && dialog.open) {
      clearTimeout(poll2);
      poll2 = void 0;
      void run({ action: "status" });
    }
  }
  let restoring = false;
  function onChange() {
    if (restoring && !busy && dialog.open && !document.hidden) {
      restoring = false;
      void run({ action: "status" });
    }
  }
  let subscription;
  document.addEventListener("visibilitychange", refreshStatus);
  document.addEventListener("visibilitychange", onChange);
  dialog.onclose = () => {
    clearTimeout(poll2);
    subscription?.dispose();
    document.removeEventListener("visibilitychange", refreshStatus);
    document.removeEventListener("visibilitychange", onChange);
    field.value = "";
    dialog.remove();
  };
  function show(next) {
    mode = next;
    field.value = "";
    field.hidden = action2.hidden = mode !== "manual";
    auto.hidden = mode !== "auto";
    later2.hidden = !welcome2 || mode === "connected";
    done.hidden = !welcome2 || mode !== "connected";
    if (welcome2 && mode === "connected") extra.hidden = true;
    const label2 = mode === "auto" ? "링크 직접 입력" : "자동 연결로 돌아가기";
    manual.textContent = manual.title = label2;
    manual.setAttribute("aria-label", label2);
    if (mode === "connected") return;
    if (welcome2 && mode === "auto") {
      hint.textContent = "답변을 더 빨리 보려면 실시간으로 연결하세요.";
      detail.textContent = "macOS 손쉬운 사용으로 연결하면 Grid가 이 Mac에서 Orca를 제어할 수 있어요." + (choice.hidden ? " 연결은 현재 실행 중에만 유지돼요." : "");
      return;
    }
    hint.textContent = mode === "auto" ? "macOS 손쉬운 사용으로 Orca 설정을 열어 ‘이 컴퓨터’ 전용 링크를 만들고 연결해요. 설정이 닫힐 때까지 Orca 창을 그대로 두세요." : "Orca 설정 → 원격 Orca 서버 → 공유 또는 관리 → 이 컴퓨터에서 ‘링크 만들기’를 누른 뒤 액세스 링크를 붙여넣으세요.";
    const privacy = mode === "auto" ? "LAN 공유를 켜지 않고 링크를 클립보드나 로그에 남기지 않아요." : "링크를 채팅에 보내거나 다른 사람과 공유하지 마세요.";
    detail.textContent = "연결된 기기는 Orca를 제어할 수 있어요. " + privacy + (choice.hidden ? " 연결 정보는 메모리에만 유지돼요." : " 연결 기억을 선택하면 Orca가 연결 정보를 암호화해 보관해요.");
  }
  async function run(input, first) {
    if (busy || !dialog.open) return;
    busy = true;
    field.value = "";
    for (const control of [field, auto, manual, action2, extra, remember, later2])
      control.disabled = true;
    const checking = input.action === "auto" || until !== 0;
    feedback.textContent = checking ? issues.get("pending") : "연결 확인 중…";
    try {
      const state = first ? { ...first, connected: false, saved: false, configured: false, issue: void 0 } : await orca.plugin.request("grid.stream", input, { timeoutMs: 6e4 });
      if (!dialog.open) return;
      if (state.issue === "pending") {
        until ||= Date.now() + 6e4;
        if (Date.now() < until) {
          feedback.textContent = issues.get("pending");
          poll2 = window.setTimeout(refreshStatus, 1e3);
          return;
        }
      }
      const issue = state.issue === "pending" ? "timeout" : state.issue ?? (checking ? "not_available" : void 0);
      until = 0;
      form.hidden = false;
      extra.hidden = !state.configured;
      choice.hidden = state.connected || !state.canSave;
      if (input.action === "disconnect" || !state.canSave) remember.checked = false;
      const available2 = !!state.auto && !state.connected && !state.configured;
      manual.hidden = !available2 || !!(first && available2);
      feedback.textContent = state.connected || !issue ? "" : issues.get(issue) ?? "자동 연결을 확인하지 못했어요.";
      restoring = state.issue === "reconnecting";
      if (restoring) subscription ??= orca.plugin.on?.("grid.changed", onChange);
      if ((state.issue === "restore_failed" || restoring) && state.configured && !state.connected) {
        mode = "manual";
        field.hidden = auto.hidden = manual.hidden = action2.hidden = choice.hidden = done.hidden = true;
        extra.hidden = false;
        later2.hidden = !welcome2;
        hint.textContent = restoring ? "다시 연결될 때까지 저장된 대화를 표시합니다." : "연결을 해제해도 기존 대화와 배치는 유지돼요.";
        detail.textContent = "Orca에 등록된 기기 권한은 원본 설정에서 별도로 취소할 수 있어요.";
      } else if (state.connected) {
        show("connected");
        hint.textContent = "이 컴퓨터의 Orca에 연결됐어요. 보이는 채팅의 실시간 응답을 표시합니다.";
        detail.textContent = (state.saved ? "연결 정보는 Orca 비밀 저장소에 암호화되어 있어요." : "현재 실행 중인 워커의 메모리에서만 연결을 유지해요.") + " 기기 권한을 취소하려면 Orca 설정에서 연결된 기기를 제거하세요.";
        if (welcome2) {
          heading.textContent = "실시간 응답이 연결됐어요";
          hint.textContent = "‘분할 및 배치’에서 연결을 변경할 수 있어요.";
          done.focus();
        }
      } else {
        show(available2 && !issue && input.action !== "connect" ? "auto" : "manual");
      }
    } catch (error) {
      if (!dialog.open) return;
      until = 0;
      const code = error?.code;
      feedback.textContent = issues.get(code ?? "") ?? "연결 상태를 확인하지 못했어요. 다시 열어 확인하세요.";
      if (form.hidden) {
        choice.hidden = manual.hidden = extra.hidden = true;
        form.hidden = false;
      }
      if (input.action !== "disconnect") show("manual");
    } finally {
      busy = false;
      if (poll2 === void 0) {
        for (const control of [field, auto, manual, action2, extra, remember, later2])
          control.disabled = false;
      }
    }
  }
  manual.onclick = (e) => {
    if (!e.isTrusted || busy || manual.disabled || manual.hidden) return;
    show(mode === "auto" ? "manual" : "auto");
    (field.hidden ? auto : field).focus();
  };
  auto.onclick = (e) => {
    if (!e.isTrusted || e.detail > 1 || busy || auto.disabled || mode !== "auto") return;
    void run({ action: "auto", remember: !choice.hidden && remember.checked });
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (e.isTrusted && mode === "manual" && !action2.disabled && field.value.trim())
      void run({
        action: "connect",
        code: field.value.trim(),
        remember: !choice.hidden && remember.checked
      });
  };
  extra.onclick = (e) => {
    if (e.isTrusted && !extra.hidden && !extra.disabled) void run({ action: "disconnect" });
  };
  document.body.append(dialog);
  dialog.showModal();
  void run({ action: "status" }, welcome2);
  return true;
}
var connectionCss = `
.stream-dialog{width:min(402px,calc(100vw - 20px));max-height:calc(100vh - 20px);overflow:auto;padding:16px;border:1px solid var(--line);color:var(--fg);background:var(--orca-popover,var(--bg));border-radius:12px;box-shadow:0 8px 36px #0002;word-break:keep-all;overflow-wrap:anywhere}
.stream-dialog::backdrop{background:rgb(0 0 0/.27)}
.stream-title,.stream-actions{display:flex;align-items:center;gap:8px}
.stream-title{justify-content:space-between;font-size:14px}
.stream-dialog p{font-size:13px;line-height:1.6;margin:12px 0 8px}
.stream-dialog small{display:block;color:var(--muted);font-size:12px;line-height:1.55}
.stream-dialog .stream-usage{margin-top:6px}
.stream-dialog input[type=password]{width:100%;border:1px solid var(--line);border-radius:8px;padding:7px 9px;margin-bottom:8px}
.stream-remember{display:flex;align-items:center;gap:7px;margin:12px 0 0;cursor:pointer}
.stream-remember input{appearance:auto;width:14px;height:14px;margin:0;accent-color:var(--fg)}
.stream-dialog input:focus{border-color:var(--muted)}
.stream-feedback:not(:empty){font-size:12px;color:var(--fg);margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--orca-muted,var(--hover))}
.stream-actions{margin-top:16px;justify-content:flex-end;flex-wrap:wrap}
.stream-dialog :is(.stream-submit,.stream-auto,.stream-done){color:var(--bg);background:var(--fg);padding:6px 14px}
.stream-dialog :is(.stream-submit,.stream-auto,.stream-done):enabled:hover{color:var(--bg);background:color-mix(in srgb,var(--fg) 88%,var(--bg))}
.stream-welcome .stream-title strong{flex:1;outline:none}
.stream-welcome .stream-title>svg{width:17px;height:17px}
.stream-welcome .stream-actions{margin-top:18px}
.stream-welcome .stream-manual{margin-right:auto;color:var(--muted)}
.stream-welcome .stream-remember{font-size:12px}
.stream-welcome .stream-remember small{font-size:11px}
.stream-remove{color:var(--danger)}
`;

// editor/update.ts
var dismissedVersion = "grid.update.dismissed.v1";
var command = "orca plugin update dongkey777.workspace-grid";
var installWindow = 11 * 6e4;
var descriptions = {
  ready: "",
  stale: "최신 버전을 확인하지 못했어요. 잠시 후 다시 확인할게요.",
  waiting: "정식 버전과 설치 태그가 달라 업데이트를 멈췄어요. 잠시 후 다시 시도해 주세요.",
  pending: "설치 상태 확인 중…",
  approval: "추가 권한이 필요해요. 명령을 복사해 터미널에서 확인해 주세요.",
  failed: "업데이트하지 못했어요. 명령을 복사해 터미널에서 원인을 확인해 주세요.",
  unknown: "업데이트 상태를 확인하지 못했어요. 설치된 버전을 확인한 뒤 터미널에서 다시 시도하세요."
};
function updateNotice({ frame: frame2, available: available2, blocked, flush }) {
  const trigger = button("Grid 업데이트", "icon release-trigger", "release");
  trigger.hidden = true;
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  const bar = element("aside", "grid-update");
  bar.popover = "manual";
  bar.id = "grid-update";
  bar.setAttribute("role", "dialog");
  bar.setAttribute("aria-label", "Grid 업데이트");
  trigger.setAttribute("aria-controls", bar.id);
  const details = element("span");
  details.id = "grid-update-details";
  const message = element("div", "release-message");
  message.setAttribute("role", "status");
  const install = button("업데이트", "apply");
  install.title = "설치할 때 최신 정식 버전을 다시 확인합니다.";
  install.setAttribute("aria-describedby", details.id);
  const copy2 = button("명령 복사", "copy-command");
  const close = button("이 버전 알림 닫기", "icon", "close");
  bar.append(details, install, copy2, close, message);
  bar.hidden = true;
  document.body.append(bar);
  let version2 = "", current = "";
  let mode = "ready";
  let next = 0, checking = false, queued = false;
  let requestedVersion;
  let dismissing = false;
  let connection;
  let setting;
  let settingFailed = false;
  let listener;
  function open() {
    if (!bar.hidden) return;
    bar.hidden = false;
    bar.showPopover({ source: trigger });
    trigger.setAttribute("aria-expanded", "true");
  }
  function fold2() {
    requestedVersion = void 0;
    if (bar.hidden) return;
    bar.hidePopover();
    bar.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }
  function clear() {
    fold2();
    trigger.hidden = true;
    version2 = current = "";
  }
  trigger.onclick = () => {
    if (!bar.hidden) return fold2();
    open();
    (install.hidden ? copy2 : install).focus({ preventScroll: true });
  };
  trigger.onkeydown = bar.onkeydown = (event) => {
    if (bar.hidden) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && !frame2.inert) {
      event.preventDefault();
      fold2();
      trigger.focus({ preventScroll: true });
    } else if (event.key === "Enter" && event.repeat) event.preventDefault();
  };
  function outside(event) {
    const target = event.target;
    if (!bar.hidden && !frame2.inert && target instanceof Node && !bar.contains(target) && !trigger.contains(target))
      fold2();
  }
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("focusin", outside, true);
  function lock(value) {
    frame2.inert = install.disabled = copy2.disabled = close.disabled = value;
  }
  function present(state) {
    mode = state;
    trigger.hidden = false;
    trigger.title = version2 ? "Grid " + version2 + " 업데이트 안내" : "Grid 업데이트";
    trigger.setAttribute("aria-label", trigger.title);
    details.textContent = current && version2 ? "Grid " + current + " → " + version2 : "Grid " + version2;
    install.hidden = state === "approval" || state === "unknown" || state === "pending";
    copy2.hidden = state !== "approval" && state !== "unknown" && state !== "failed";
    message.textContent = descriptions[state];
  }
  const readOffer = () => orca.plugin.request("grid.update", { action: "check" }, { timeoutMs: 2e4 });
  async function confirmInstall(deadline, from) {
    present("pending");
    open();
    do {
      const status2 = await orca.plugin.request("grid.update", { action: "status", current: from }, { timeoutMs: 5e3 }).catch(() => void 0);
      if (status2?.approval) {
        version2 = status2.latest || version2;
        if (!version2) version2 = (await readOffer().catch(() => void 0))?.latest ?? "";
        if (version2 && await orca.storage.get(dismissedVersion).catch(() => null) === version2) clear();
        else present("approval");
        return;
      }
      if (status2?.updated) {
        clear();
        next = 0;
        return;
      }
      if (status2?.pendingUntil) deadline = Math.min(deadline, status2.pendingUntil);
      if (status2 && !status2.pendingUntil) break;
      await new Promise((resolve) => setTimeout(resolve, 3e3));
    } while (Date.now() < deadline);
    present("unknown");
    next = Date.now() + 6e4;
  }
  function failedCheck() {
    if (version2 && !install.hidden && mode !== "waiting") present("stale");
  }
  async function read2() {
    const enabled = setting;
    try {
      const result = enabled === void 0 ? await readOffer() : await orca.plugin.request("grid.update", { action: "realtime", enabled }, { timeoutMs: 2e4 });
      if (enabled !== void 0) {
        connection = result.realtime;
        settingFailed = false;
      }
      if (queued || !available2()) return;
      connection = result.realtime;
      next = result.until ?? (result.failed ? Date.now() + 6e4 : Infinity);
      if (result.pendingUntil) {
        requestedVersion = void 0;
        current = result.current ?? current;
        version2 = result.latest ?? version2;
        lock(true);
        try {
          await confirmInstall(Math.min(result.pendingUntil, Date.now() + installWindow));
        } finally {
          lock(false);
        }
        return;
      }
      if (!result.latest) return result.failed ? failedCheck() : clear();
      const dismissed = await orca.storage.get(dismissedVersion);
      if (queued || !available2()) return;
      if (dismissed === result.latest) return clear();
      const changed = version2 !== result.latest;
      version2 = result.latest;
      current = result.current ?? current;
      if (result.approval) return present("approval");
      if (!changed && (mode === "unknown" || mode === "approval")) return;
      if (result.waiting) return present("waiting");
      if (result.failed) return present("stale");
      if (changed || mode !== "waiting") present("ready");
    } catch {
      next = Date.now() + 6e4;
      if (enabled !== void 0) settingFailed = true;
      else if (!queued) failedCheck();
    } finally {
      if (enabled !== void 0) setting = void 0;
      listener?.(connection, setting !== void 0, settingFailed);
    }
  }
  function check4() {
    if (checking || dismissing || frame2.inert || !available2() || !queued && Date.now() < next) return;
    checking = true;
    queued = false;
    void read2().finally(() => {
      checking = false;
      if (queued) return check4();
      const target = requestedVersion;
      requestedVersion = void 0;
      if (target === version2 && !bar.hidden && !install.hidden && available2()) void apply();
    });
  }
  function refresh() {
    queued = true;
    check4();
  }
  close.onclick = (e) => {
    if (!e.isTrusted || frame2.inert) return;
    const target = version2;
    clear();
    if (!target) return;
    dismissing = true;
    if (checking) queued = true;
    void orca.storage.set(dismissedVersion, target).catch(refresh).finally(() => {
      dismissing = false;
      if (queued) check4();
    });
  };
  copy2.onclick = (e) => {
    if (!e.isTrusted) return;
    message.textContent = copyText(command) ? "터미널에 붙여 넣어 실행해 주세요." : "터미널에서 실행해 주세요. " + command;
  };
  install.onclick = (e) => {
    if (!e.isTrusted || frame2.inert || !version2 || install.hidden || bar.hidden || !available2()) return;
    if (checking) {
      requestedVersion = version2;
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
      const result = await orca.plugin.request("grid.update", { action: "install", version: version2 }, { timeoutMs: 11e4 }).catch(() => void 0);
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
      if (focused && !bar.hidden && document.activeElement === document.body && available2())
        (install.hidden ? copy2 : install).focus({ preventScroll: true });
      if (queued) check4();
    }
  }
  function listen(signal, draw2) {
    listener = draw2;
    signal.addEventListener("abort", () => {
      if (listener === draw2) listener = void 0;
    }, { once: true });
    draw2(connection, setting !== void 0, settingFailed);
  }
  function toggle(event) {
    if (!event.isTrusted || !available2() || !connection || setting !== void 0 || frame2.inert) return;
    setting = connection === "off";
    settingFailed = false;
    listener?.(connection, true, false);
    refresh();
  }
  return { trigger, check: check4, refresh, fold: fold2, listen, toggle };
}

// editor/welcome.ts
function offerStreamWelcome(eligible) {
  let checked = false;
  const ready = () => eligible() && !document.activeElement?.matches("textarea,input,[contenteditable=true]");
  return async () => {
    if (checked || !ready()) return;
    checked = true;
    try {
      const offer = await orca.plugin.request("grid.welcome", { action: "claim" });
      if (!offer.show) return;
      const shown = ready() && connectionDialog(offer);
      if (!shown && document.hidden) checked = false;
      await orca.plugin.request("grid.welcome", { action: shown ? "shown" : "release" });
    } catch {
    }
  };
}

// editor/model-picker.ts
import { mountPicker } from "./native-picker.mjs";
import pickerStyles from "./native-picker-style.mjs";

// editor/picker-data.ts
import { unlistedModelLabel } from "./native-picker.mjs";
function descriptors(settings4, writable, catalog) {
  const { model, fallbackModel, effort, speed, models } = settings4;
  const active3 = models.find((row) => row.id === (fallbackModel || model));
  const shown = fallbackModel || model;
  const placeholder = shown && (catalog?.models?.find((row) => row.id === shown)?.label ?? unlistedModelLabel(settings4.agent, shown));
  const base = { settable: writable, transport: "agent-session" };
  const rows = [
    {
      ...base,
      id: "model",
      label: "Model",
      category: "model",
      valueSource: model ? "reported" : "unknown",
      fallbackModel,
      kind: {
        type: "select",
        currentValue: model,
        placeholder,
        choices: models.map(({ id, label: label2 }) => ({ value: id, label: label2 }))
      }
    }
  ];
  if (effort || active3?.efforts.length)
    rows.push({
      ...base,
      id: "effort",
      label: "Effort",
      category: "thought_level",
      valueSource: effort ? "reported" : "unknown",
      kind: { type: "select", currentValue: effort, choices: active3?.efforts ?? [] }
    });
  if (speed)
    rows.push({
      ...base,
      id: speed.key,
      label: "Speed",
      category: "model_config",
      valueSource: speed.value ? "reported" : "unknown",
      kind: speed.key === "fastMode" ? { type: "boolean", currentValue: speed.value === "true" } : { type: "select", currentValue: speed.value, choices: speed.choices }
    });
  return rows;
}
function activeCatalog(settings4) {
  const { models, model, speed } = settings4;
  if (!models.length && model) {
    return {
      origin: "live-session",
      fetchedAt: 0,
      models: [
        {
          id: model,
          label: unlistedModelLabel(settings4.agent, model),
          efforts: [],
          isDefault: false,
          hidden: true
        }
      ]
    };
  }
  return {
    origin: "live-session",
    fetchedAt: 0,
    models: models.map((row) => ({
      ...row,
      isDefault: row.id === model,
      ...row.id === model && speed?.key === "serviceTier" ? { serviceTiers: speed.choices.filter((t) => t.value !== "default") } : {},
      ...row.id === model && speed?.key === "fastMode" ? { supportsFastMode: true, defaultFastMode: speed.value === "true" } : {}
    }))
  };
}
function pickerEntry(row, settings4, loaded, state) {
  const current = row.agent === settings4.agent;
  const fresh = loaded?.catalog;
  const catalog = current && !fresh?.models?.length && !fresh?.unavailable ? activeCatalog(settings4) : fresh ?? { origin: "unknown" };
  return {
    ...row,
    rows: [{ agent: row.agent, kind: "chat" }],
    surfaces: ["chat"],
    defaultSurface: "chat",
    terminal: {},
    structured: current ? { ...loaded?.structured, model: settings4.model } : loaded?.structured ?? {},
    catalog,
    coherentCatalog: true,
    catalogRead: state ?? (catalog.origin === "unknown" ? "pending" : "settled")
  };
}

// editor/model-picker.ts
function ensureStyle() {
  if (document.querySelector("style[data-native-models]")) return;
  const sheet = element("style");
  sheet.dataset.nativeModels = "";
  sheet.textContent = pickerStyles;
  document.head.append(sheet);
}
function createModelPicker(actions2) {
  ensureStyle();
  const model = element("div", "model-trigger");
  model.hidden = true;
  let current;
  let open;
  let agentSwitch;
  let agents = /* @__PURE__ */ new Map();
  let applying = false;
  function close() {
    open?.abort();
    open = void 0;
    for (const item of agents.values()) item.request?.abort();
  }
  function render() {
    if (!current) return picker2.update(void 0);
    const { id, scope, settings: settings4, working, writable, pick, queuedAgent } = current;
    const active3 = settings4.agent;
    const rows = [...agents.values()];
    for (const agent of [active3, pick?.agent]) {
      if (agent && !agents.has(agent)) rows.push({ row: { agent, label: agent } });
    }
    picker2.update({
      session: JSON.stringify([id, scope, active3]),
      activeAgent: active3,
      version: settings4.version,
      snapshot: descriptors(settings4, writable, agents.get(active3)?.reply?.catalog),
      entries: agentSwitch === false && !pick ? void 0 : rows.map(({ row, reply, state }) => pickerEntry(row, settings4, reply, state)),
      switching: !writable || applying,
      isWorking: working,
      pendingSwitch: pick && { agent: pick.agent, ...pick.options },
      targetModelLabel: pick?.modelLabel,
      queuedSwitch: queuedAgent ? { agent: queuedAgent } : void 0
    });
  }
  async function load5(item, fresh, selectedModel) {
    if (!current || !open) return;
    const { id, settings: settings4 } = current;
    const { agent } = item.row;
    item.request?.abort();
    item.request = new AbortController();
    const signal = AbortSignal.any([open.signal, item.request.signal]);
    item.state = "pending";
    try {
      for (const delay of [0, 350, 800, 1600]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (signal.aborted) return;
        await requestSlot();
        signal.throwIfAborted();
        const result = await orca.plugin.request(
          "grid.picker",
          {
            id,
            action: "models",
            agent,
            ...selectedModel ? { selectedModel } : fresh && !delay ? { relist: true } : {}
          },
          { signal }
        );
        if (signal.aborted) return;
        if (!("catalog" in result) || result.agent !== agent || result.activeAgent !== settings4.agent)
          throw Error("stale agent");
        if (result.catalog.listingInProgress && !result.catalog.models?.length) continue;
        item.reply = result;
        if (!result.catalog.listingInProgress) {
          item.state = result.catalog.origin === "unknown" && !result.catalog.unavailable ? "failed" : "settled";
          return;
        }
      }
      item.state = "failed";
    } catch {
      if (!signal.aborted) item.state = "failed";
    } finally {
      if (!signal.aborted) {
        item.request = void 0;
        render();
      }
    }
  }
  function refreshAgent(agent, selectedModel) {
    const item = agents.get(agent);
    if (!item || !open || !current || applying) return;
    if (selectedModel) {
      const requested = item.requestedEfforts ??= /* @__PURE__ */ new Set();
      if (requested.has(selectedModel)) return;
      requested.add(selectedModel);
    } else {
      item.requestedEfforts?.clear();
    }
    void load5(item, true, selectedModel);
    if (current.settings.agent === agent) void actions2.load(open.signal).catch(() => {
    });
    render();
  }
  async function discover() {
    if (!current) return;
    close();
    open = new AbortController();
    const { signal } = open;
    const { id, settings: settings4 } = current;
    const active3 = settings4.agent;
    if (!settings4.models.length) void actions2.load(signal).catch(() => {
    });
    try {
      await requestSlot();
      signal.throwIfAborted();
      const menu = await orca.plugin.request("grid.picker", { id, action: "agents" }, { signal });
      if (signal.aborted || !("agents" in menu) || menu.activeAgent !== active3) return;
      agentSwitch = menu.canSwitch;
      agents = new Map(menu.agents.map((row) => [row.agent, { row, state: "pending" }]));
      render();
      const items = [...agents.values()];
      const priority2 = current?.pick?.agent ?? active3;
      items.sort((a, b) => Number(b.row.agent === priority2) - Number(a.row.agent === priority2));
      async function next() {
        while (items.length && !signal.aborted) await load5(items.shift(), false);
      }
      await Promise.all([next(), next(), next()]);
    } catch {
      if (signal.aborted) return;
      agents = /* @__PURE__ */ new Map([[active3, { row: { agent: active3, label: active3 }, state: "failed" }]]);
      render();
    }
  }
  async function apply(choice, version2) {
    const ctx = current;
    if (!ctx?.writable || applying || ctx.settings.version !== version2) return false;
    const { agent, options, modelLabel } = choice;
    const active3 = ctx.settings.agent;
    if (choice.kind === "switch") {
      const item = agents.get(agent);
      if (!agentSwitch || !item) return false;
      const catalog = item.reply?.catalog;
      if (catalog?.unavailable || options?.model && !catalog?.models?.some((m) => m.id === options.model)) {
        actions2.error("이 에이전트에서 사용할 수 있는 모델을 다시 확인하세요.");
        return false;
      }
      const pick = restorePick({
        agent,
        pickedFromAgent: active3,
        modelLabel,
        ...options && Object.keys(options).length ? { options } : {}
      });
      if (!pick) return false;
      actions2.select(pick);
      return true;
    }
    if (agent !== active3) return false;
    applying = true;
    try {
      if (options && Object.keys(options).length) {
        if (!ctx.settings.models.length && open) {
          const fresh = await actions2.load(open.signal);
          if (fresh.agent !== active3 || fresh.model !== ctx.settings.model || !fresh.models.length)
            return false;
          version2 = fresh.version;
        }
        await actions2.change(options, version2);
      }
      if (current?.scope !== ctx.scope || current?.id !== ctx.id || current?.settings.agent !== active3)
        return false;
      if (ctx.pick) actions2.select(void 0);
      return true;
    } catch {
      if (current?.scope === ctx.scope && current.id === ctx.id) {
        actions2.error("모델 설정을 다시 확인하세요.");
        if (open) void actions2.load(open.signal).catch(() => {
        });
      }
      return false;
    } finally {
      applying = false;
      render();
    }
  }
  const picker2 = mountPicker(model, {
    pick: apply,
    onOpen: discover,
    onClose: close,
    onDemand: refreshAgent,
    focusComposer: actions2.focus,
    onError: () => actions2.error("모델 설정을 확인하지 못했어요.")
  });
  function update(next) {
    const prev = current;
    if (prev === next) return;
    if (prev && next && prev.id === next.id && prev.scope === next.scope && prev.settings.agent === next.settings.agent) {
      if (prev.settings.version === next.settings.version && prev.pick === next.pick && prev.queuedAgent === next.queuedAgent && prev.working === next.working && prev.writable === next.writable)
        return;
    } else {
      close();
      agents.clear();
      agentSwitch = void 0;
    }
    current = next;
    render();
  }
  return {
    model,
    update,
    picking: picker2.picking,
    supportsSwitch: () => agentSwitch === true,
    openModel: (id) => picker2.open(id),
    dispose() {
      close();
      current = void 0;
      picker2.dispose();
    }
  };
}

// editor/options.ts
var shield = "M12 2 4 5v7q0 7 8 10 8-3 8-10V5z";
var modes = /* @__PURE__ */ new Map([
  [
    "ask",
    [
      "승인 요청",
      "M18 11V6a2 2 0 0 0-4 0v5-7a2 2 0 0 0-4 0v7-5a2 2 0 0 0-4 0v8l-1-1a2 2 0 0 0-3 3l4 4q2 2 5 2h4a7 7 0 0 0 7-7V9a2 2 0 0 0-4 0z"
    ]
  ],
  [
    "accept-edits",
    [
      "편집 허용",
      "M12 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l5 5v2 M14 2v6h5 M20 12l2 2-6 6-3 1 1-3z"
    ]
  ],
  ["auto", ["대신 승인", shield + " M8 12l3 3 5-6"]],
  ["full-access", ["전체 액세스", shield + " M12 8v4m0 4h.01"]],
  ["plan", ["계획 모드", "M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"]],
  ["read-only", ["읽기 전용", shield]]
]);
function permissionSummary(options) {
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
function createOptions(actions2) {
  const native = createModelPicker(actions2);
  const permission = button("권한", "permission-trigger");
  permission.hidden = true;
  permission.setAttribute("aria-haspopup", "dialog");
  let close;
  let current;
  let revealable = false;
  function open() {
    if (close) return close();
    if (!current || permission.hidden) return;
    const events = new AbortController();
    const { signal } = events;
    const popup = element("section", "session-options permission-options");
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", "권한");
    const [title2, hint] = permission.title.split("\n");
    const go = button("원본 채팅 열기", "option-reveal");
    go.disabled = !revealable;
    go.append(glyph("M14 3h7v7m0-7L10 14m0-9H4v16h15v-7"));
    const notice2 = element("div", "option-notice");
    notice2.setAttribute("role", "status");
    popup.append(
      element("strong", "option-title", title2),
      element("p", "", [hint, permissionSummary(current)].filter(Boolean).join(" ")),
      element("p", "", "권한 변경과 도구 승인은 원본 채팅에서 진행하세요."),
      go,
      notice2
    );
    const place = () => {
      const r = permission.getBoundingClientRect();
      popup.style.left = Math.max(6, Math.min(r.left, innerWidth - popup.offsetWidth - 6)) + "px";
      popup.style.top = Math.max(6, r.top - 4 - popup.offsetHeight) + "px";
    };
    const observer = new ResizeObserver(place);
    close = (restore3 = true) => {
      events.abort();
      observer.disconnect();
      close = void 0;
      popup.remove();
      permission.setAttribute("aria-expanded", "false");
      if (restore3 && !permission.hidden) permission.focus({ preventScroll: true });
    };
    go.onclick = async (e) => {
      if (!e.isTrusted || !revealable || go.disabled) return;
      go.disabled = true;
      try {
        await actions2.reveal();
        if (!signal.aborted) close?.(false);
      } catch {
        go.disabled = !revealable;
        notice2.textContent = "원본 채팅을 열 수 없어요.";
      }
    };
    const outside = (e) => {
      if (!popup.contains(e.target) && !permission.contains(e.target))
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
    if (e.key === "ArrowDown" && !e.isComposing) {
      e.preventDefault();
      open();
    }
  };
  function update(ctx, canReveal) {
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
    const permissionName = mode?.[0] ?? (permissionSource === "own" ? agentName + " 설정" : "확인할 수 없음");
    const source = permissionSource === "own" ? agentName + " 권한 설정을 사용합니다." : "이 채팅의 권한 설정입니다.";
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
    }
  };
}
var optionsCss = `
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

// editor/initial-options.ts
var waiting3;
function initialOptions(id, ownerToken, scope, current) {
  return new Promise((finish) => {
    waiting3 ??= { entries: [], timer: window.setTimeout(flushInitialOptions, 105) };
    waiting3.entries.push({ id, ownerToken, scope, current, finish });
  });
}
function prioritizeOptions(id) {
  if (!waiting3) return;
  const index = waiting3.entries.findIndex((entry) => entry.id === id && entry.current());
  if (index < 0) return;
  const [selected] = waiting3.entries.splice(index, 1);
  selected.finish();
  if (!waiting3.entries.length) {
    window.clearTimeout(waiting3.timer);
    waiting3 = void 0;
  }
}
async function flushInitialOptions() {
  if (waiting3?.timer === void 0) return;
  const group2 = waiting3;
  window.clearTimeout(group2.timer);
  group2.timer = void 0;
  const ready = () => group2.entries.filter((entry) => entry.current());
  const results = await readWithRetry(async () => {
    let admitted = false;
    await requestSlot(() => {
      admitted = ready().length >= 2;
      return admitted;
    });
    if (waiting3 === group2) waiting3 = void 0;
    if (!admitted) return;
    const items2 = ready().map(({ id, ownerToken, scope }) => ({ id, ownerToken, scope }));
    if (items2.length < 2) return;
    return orca.plugin.request("grid.initialOptions", { items: items2 });
  }).catch(() => void 0);
  const items = Array.isArray(results?.items) ? results.items : [];
  const refused2 = Array.isArray(results?.refused) ? results.refused : [];
  for (const { id, ownerToken, scope, finish } of group2.entries) {
    if (refused2.includes(id)) finish(null);
    else finish(items.find(
      (item) => item?.id === id && item.ownerToken === ownerToken && item.scope === scope
    )?.settings);
  }
}

// editor/suggestion.ts
var idle = "무엇이든 물어보세요.";
function acceptsSuggestionKey(e) {
  return (e.key === "Tab" || e.key === "ArrowRight") && !e.isComposing && e.keyCode !== 229 && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && !e.repeat;
}
function suggestionField(input) {
  const node = element("div", "suggestion-field");
  const hint = element("div", "prompt-suggestion");
  hint.dir = "auto";
  hint.hidden = true;
  const mirror = element("span");
  mirror.setAttribute("aria-hidden", "true");
  const badge = button("추천 문구 사용", "suggestion-tab");
  badge.tabIndex = -1;
  badge.textContent = "Tab";
  hint.append(mirror, badge);
  node.append(input, hint);
  let shown;
  let pressed;
  function update(next) {
    if (input.value !== "" || input.disabled || input.readOnly) next = void 0;
    if (shown?.id === next?.id && shown?.text === next?.text && input.placeholder === (next?.text ?? idle))
      return;
    shown = next;
    input.placeholder = next?.text ?? idle;
    mirror.textContent = next?.text ?? "";
    hint.hidden = !next;
    if (next) input.setAttribute("aria-keyshortcuts", "Tab ArrowRight");
    else input.removeAttribute("aria-keyshortcuts");
  }
  function accept() {
    const suggestion = shown;
    if (!suggestion || input.value !== "" || input.disabled || input.readOnly || !input.isConnected || document.hidden)
      return false;
    input.focus({ preventScroll: true });
    if (document.activeElement !== input || shown !== suggestion || input.value !== "")
      return false;
    if (!document.execCommand?.("insertText", false, suggestion.text) && !input.value) {
      input.setRangeText(suggestion.text, 0, 0, "end");
      input.dispatchEvent(
        new InputEvent("input", { bubbles: true, inputType: "insertText", data: suggestion.text })
      );
    }
    return true;
  }
  badge.onpointerdown = () => {
    pressed = shown?.id;
  };
  badge.onmousedown = (e) => e.preventDefault();
  badge.onclick = (e) => {
    if (e.isTrusted && (e.detail === 0 || pressed === shown?.id)) accept();
    pressed = void 0;
  };
  function keydown(e, menuOpen2) {
    if (!shown || !e.isTrusted || !acceptsSuggestionKey(e) || menuOpen2() || !accept()) return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return { node, update, keydown };
}
var suggestionCss = `
.suggestion-field{position:relative;min-width:0}
.compose .suggestion-field textarea{white-space:break-spaces;overflow-wrap:break-word}
.prompt-suggestion{position:absolute;inset:4px 8px;overflow:hidden;pointer-events:none;white-space:break-spaces;overflow-wrap:break-word;user-select:none;font-family:var(--chat-font);font-size:var(--chat-size);line-height:var(--chat-line)}
.prompt-suggestion>span{visibility:hidden}
.compose .suggestion-tab{margin-inline-start:calc(var(--chat-ui-size)*3/7);vertical-align:middle;pointer-events:auto;border:1px solid color-mix(in srgb,var(--line) 80%,transparent);border-radius:4px;background:color-mix(in srgb,var(--orca-secondary,var(--hover)) 70%,transparent);color:var(--muted);font-size:calc(var(--chat-ui-size)*11/14);line-height:calc(var(--chat-ui-size)*8/7);font-weight:500;opacity:.8;padding:0 calc(var(--chat-ui-size)/3.5)}
.compose .suggestion-tab:enabled:hover{opacity:1}
`;

// editor/shortcut-events.ts
var COMMIT_WINDOW_MS = 100;
function onShortcut(find, run) {
  let pending;
  let finish;
  let finished;
  function wait(event, found) {
    const target = event.target;
    const field = target.editContext ?? target;
    const focus2 = document.activeElement;
    const life = new AbortController();
    pending = life;
    const options = { once: true, signal: life.signal };
    const cancel = () => life.abort();
    setTimeout(cancel, COMMIT_WINDOW_MS);
    window.addEventListener("pointerdown", cancel, { ...options, capture: true });
    window.addEventListener("blur", cancel, options);
    field.addEventListener("compositionupdate", () => {
      setTimeout(() => {
        if (!finish) cancel();
      });
    }, options);
    field.addEventListener("compositionend", () => {
      const commit = () => {
        if (finish !== commit) return;
        finish = void 0;
        if (life.signal.aborted || document.activeElement !== focus2) return;
        cancel();
        finished = { code: event.code, timeStamp: event.timeStamp };
        run(found);
      };
      finish = commit;
      setTimeout(commit);
    }, options);
  }
  document.addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    finish?.();
    pending?.abort();
    pending = void 0;
    const again = finished?.code === event.code && finished.timeStamp === event.timeStamp;
    finished = void 0;
    const found = again ? void 0 : find(event);
    if (found && (event.isComposing || event.keyCode === 229)) {
      if (!event.repeat) wait(event, found);
    } else if (again || found) {
      event.preventDefault();
      event.stopPropagation();
      if (found) run(found);
    }
  });
}

// editor/grid-shortcut.ts
function isGridShortcut(event) {
  return event.metaKey && event.altKey && !event.ctrlKey && !event.shiftKey && event.code === "KeyG";
}
function registerGridShortcut(onError) {
  let pending = false;
  onShortcut(
    (event) => event.defaultPrevented || !isGridShortcut(event) || document.hidden || document.querySelector(
      "dialog[open],.picker,.layout-menu,.session-options,.file-menu,.session-order-menu:popover-open,[data-reordering]"
    ) ? void 0 : event,
    async ({ repeat }) => {
      if (repeat || pending) return;
      pending = true;
      try {
        const { outcome } = await orca.plugin.request("grid.toggle", {}, { timeoutMs: 3e4 });
        if (!["opened", "returned", "busy"].includes(outcome)) onError(outcome);
      } catch {
        if (!document.hidden)
          onError("Grid 전환을 확인할 수 없어요. 하단 Grid 버튼을 확인하세요.");
      } finally {
        pending = false;
      }
    }
  );
}

// editor/lineage.ts
import { suggestRepoMonogram } from "./native-picker.mjs";

// editor/manual-order.ts
import { moveWorktreeIdsWithinGroup } from "./native-commands.mjs";
var budgets = { projects: 32 * 1024, workspaces: 112 * 1024, chats: 108 * 1024 };
var kinds = Object.keys(budgets);
var hash = /^[a-f0-9]{24}$/;
function valid2(kind, id) {
  return typeof id === "string" && (kind === "chats" ? /^[A-Za-z0-9_-]{8,128}$/.test(id) && !id.startsWith("term_") : hash.test(id));
}
function manualId(kind, row) {
  if ("id" in row) return kind === "chats" && valid2(kind, row.id) ? row.id : void 0;
  if (row.kind === "project")
    return kind === "projects" ? /^\["([a-f0-9]{24})"\]$/.exec(row.key)?.[1] : void 0;
  const id = row.info?.workspaceId ?? row.children[0]?.workspaceId;
  return kind === "workspaces" && valid2(kind, id) ? id : void 0;
}
var cost = (id) => id.length + 5;
function canOrder(kind, ids) {
  if (!Array.isArray(ids) || ids.length < 2) return false;
  let room = budgets[kind];
  const seen = /* @__PURE__ */ new Set();
  for (const id of ids) {
    if (!valid2(kind, id) || seen.has(id)) return false;
    room -= cost(id);
    if (room < 0) return false;
    seen.add(id);
  }
  return true;
}
function readManualOrder(value) {
  if (!value || typeof value !== "object") return;
  const result = {};
  for (const kind of kinds) {
    const ids = value[kind];
    if (canOrder(kind, ids)) result[kind] = ids;
  }
  return Object.keys(result).length ? result : void 0;
}
function sameIds(a, b) {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
function sameManualOrder(a, b) {
  return a === b || kinds.every((kind) => sameIds(a?.[kind] ?? [], b?.[kind] ?? []));
}
function replaceSlots(previous, next, keys2) {
  let slot = 0;
  const merged = previous.map((id) => keys2.has(id) ? next[slot++] : id);
  merged.push(...next.slice(slot));
  return merged;
}
function moveInList(order, kind, keys2, from, dropIndex, siblings = keys2) {
  if (!Number.isInteger(dropIndex) || dropIndex < 0 || dropIndex > keys2.length || !canOrder(kind, siblings) || !keys2.includes(from))
    return order;
  const visible = new Set(keys2);
  if (siblings !== keys2 && !sameIds(
    keys2,
    siblings.filter((id) => visible.has(id))
  ))
    return order;
  const moved = moveWorktreeIdsWithinGroup(keys2, [from], dropIndex);
  if (sameIds(keys2, moved)) return order;
  const group2 = siblings.length === keys2.length ? moved : replaceSlots(siblings, moved, visible);
  const saved = order.manual?.[kind] ?? [];
  const scope = new Set(group2);
  const merged = replaceSlots(saved, group2, scope);
  let excess = merged.reduce((total2, id) => total2 + cost(id), 0) - budgets[kind];
  const kept = excess <= 0 ? merged : merged.filter((id) => {
    if (excess <= 0 || scope.has(id)) return true;
    excess -= cost(id);
    return false;
  });
  const mode = kind === "projects" ? "projectOrderBy" : "sortBy";
  return { ...order, [mode]: "manual", manual: { ...order.manual, [kind]: kept } };
}

// editor/session-order.ts
import {
  AGENT_STATUS_STALE_AFTER_MS,
  CREATE_GRACE_MS,
  buildWorkspaceRowComparator,
  compareCodePoints,
  createSidebarTextComparator,
  recentActivityWithCreateGrace
} from "./native-commands.mjs";

// editor/session-preference.ts
var orderKey = "grid.sessions.order.v1";
var followOrca = {
  sortBy: "orca",
  groupBy: "orca",
  projectOrderBy: "orca",
  workingFirst: false
};
var initialSettings = { order: followOrca, view: {} };
function readSessionOrder(raw) {
  if (typeof raw !== "string" || raw.length > 256 * 1024) return followOrca;
  try {
    const value = JSON.parse(raw);
    const { sortBy, groupBy, projectOrderBy, workingFirst } = value;
    const manual = readManualOrder(value.manual);
    return {
      sortBy: ["name", "smart", "recent", "repo", "manual"].includes(sortBy) ? sortBy : "orca",
      groupBy: ["none", "workspace-status", "pr-status", "repo"].includes(groupBy) ? groupBy : "orca",
      projectOrderBy: ["manual", "recent"].includes(projectOrderBy) ? projectOrderBy : "orca",
      workingFirst: workingFirst === true,
      ...manual ? { manual } : {}
    };
  } catch {
    return followOrca;
  }
}
var settings2 = ["sortBy", "groupBy", "projectOrderBy", "workingFirst"];
var categories = ["projects", "workspaces", "chats"];
function changes(before, after) {
  const changed = settings2.filter((key2) => before[key2] !== after[key2]);
  for (const key2 of categories) {
    const a = before.manual?.[key2];
    const b = after.manual?.[key2];
    if (a !== b && !sameManualOrder({ [key2]: a }, { [key2]: b })) changed.push(key2);
  }
  return changed;
}
function merge(saved, local, edits) {
  const next = { ...saved };
  for (const key2 of settings2) {
    if (edits.has(key2)) Object.assign(next, { [key2]: local[key2] });
  }
  const manual = { ...saved.manual };
  for (const key2 of categories) {
    if (!edits.has(key2)) continue;
    if (local.manual?.[key2]) manual[key2] = local.manual[key2];
    else delete manual[key2];
  }
  if (Object.keys(manual).length) next.manual = manual;
  else delete next.manual;
  return next;
}
function sessionPreference(store2, render, failed, budget = frameBudget) {
  let order = followOrca;
  let saved;
  const edits = /* @__PURE__ */ new Map();
  let version2 = 0;
  let pendingRead = 0;
  let busy = false;
  let disposed = false;
  function display(next) {
    order = next;
    render(next);
  }
  function receive(incoming, at) {
    if (at !== pendingRead) {
      saved ??= incoming;
      return;
    }
    if (saved) {
      for (const key2 of changes(saved, incoming)) {
        if ((edits.get(key2) ?? 0) < at) edits.delete(key2);
      }
    }
    saved = incoming;
    pendingRead = void 0;
    const next = edits.size ? merge(saved, order, edits) : saved;
    if (edits.size && !changes(saved, next).length) edits.clear();
    if (changes(order, next).length) display(next);
  }
  async function sync2() {
    if (busy || disposed) return;
    busy = true;
    let refusals = 0;
    try {
      while (!disposed) {
        if (pendingRead !== void 0) {
          const at2 = pendingRead;
          let raw;
          try {
            raw = await readWithRetry(() => {
              budget.spend();
              return store2.get(orderKey);
            });
          } catch {
            if (at2 !== pendingRead) continue;
            if (!disposed && edits.size) failed();
            return;
          }
          if (!disposed) receive(readSessionOrder(raw), at2);
          continue;
        }
        if (!edits.size) return;
        const current = order;
        const at = version2;
        try {
          budget.spend();
          await store2.set(orderKey, JSON.stringify(current));
          saved = current;
          for (const [key2, when] of edits) if (when <= at) edits.delete(key2);
          refusals = 0;
        } catch (error) {
          if (disposed) return;
          if (current !== order) {
            refusals = 0;
            continue;
          }
          const wait = retryAfter(error);
          if (wait === void 0 || refusals++ >= 2) {
            failed();
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, wait || 500));
        }
      }
    } finally {
      busy = false;
    }
  }
  const watcher = store2.onDidChange(({ key: key2 }) => {
    if (key2 !== orderKey) return;
    pendingRead = ++version2;
    void sync2();
  });
  void sync2();
  return {
    change(next) {
      if (disposed) return;
      const fields2 = changes(order, next);
      if (!fields2.length && pendingRead === void 0 && !edits.size) return;
      const touched = next === followOrca ? [...settings2, ...categories] : fields2;
      const at = ++version2;
      for (const key2 of touched) edits.set(key2, at);
      if (fields2.length) display(next);
      if (edits.size) void sync2();
    },
    dispose() {
      disposed = true;
      watcher.dispose();
    }
  };
}

// editor/session-order.ts
var idle2 = { cls: 5, attentionTimestamp: 0 };
function chatAttention(s, now) {
  const attentionTimestamp = s.updatedAt;
  if (s.state === "blocked" || s.state === "waiting" || s.state === "permission")
    return { cls: 1, attentionTimestamp };
  if ((s.state === "done" || s.state === "failed") && s.updatedAt > 0 && now - s.updatedAt <= AGENT_STATUS_STALE_AFTER_MS)
    return { cls: 2, attentionTimestamp };
  if (s.state === "working") return { cls: 3, attentionTimestamp };
  if (s.state === "unverifiable") return { cls: 4, attentionTimestamp };
  return idle2;
}
function observeOrder() {
  let snapshot3 = initialSettings;
  let source = snapshot3.view;
  let expires = Infinity;
  let live = false;
  return (order, view, sessions2, worktrees2, now = Date.now()) => {
    const mode = order.sortBy === "orca" ? view.sortBy : order.sortBy;
    const smart = mode === "smart";
    const refresh = now >= expires || order !== snapshot3.order || view !== source;
    const cold = !live;
    expires = Infinity;
    function expireAt(time2) {
      if (time2 > now && time2 < expires) expires = time2;
    }
    if (smart || mode === "recent") {
      for (const tree of worktrees2) {
        if (tree.createdAt !== void 0) expireAt(tree.createdAt + CREATE_GRACE_MS);
        if (smart && tree.attention?.cls === 2)
          expireAt(tree.attention.attentionTimestamp + AGENT_STATUS_STALE_AFTER_MS + 1);
      }
    }
    if (smart) {
      live ||= !!view.liveActivity;
      for (const s of sessions2) {
        live ||= chatAttention(s, now).cls < 5;
        if (s.state === "done" || s.state === "failed")
          expireAt(s.updatedAt + AGENT_STATUS_STALE_AFTER_MS + 1);
      }
    }
    if (refresh || cold && live) {
      source = view;
      snapshot3 = { order, view: live ? { ...view, liveActivity: true } : view };
    }
    return snapshot3;
  };
}
function compareAttention(a, b) {
  return a.cls - b.cls || b.attentionTimestamp - a.attentionTimestamp;
}
function activity(tree, now) {
  let latest = 0;
  let attention = idle2;
  for (const chat of tree.children) {
    latest = Math.max(latest, chat.updatedAt);
    const signal = chatAttention(chat, now);
    if (compareAttention(signal, attention) < 0) attention = signal;
  }
  const known2 = tree.info?.attention;
  if (known2 && known2.updatedAt >= latest) {
    attention = known2.cls === 2 && now - known2.attentionTimestamp > AGENT_STATUS_STALE_AFTER_MS ? idle2 : known2;
  }
  const time2 = tree.info?.lastActivityAt ?? latest;
  return {
    time: time2,
    attention,
    recent: recentActivityWithCreateGrace(time2, tree.info?.createdAt, now)
  };
}
var prLanes = {
  done: ["완료", 0],
  "in-review": ["리뷰 중", 1],
  "in-progress": ["진행 중", 2],
  closed: ["닫힘", 3]
};
function manualSlots(kind, ids, pins) {
  const ranks = new Map(ids.map((id, i) => [id, i]));
  return (items) => {
    if (items.length < 2) return;
    const positions = [];
    const ranked = [];
    for (const [i, item] of items.entries()) {
      const id = manualId(kind, item);
      if (!id) continue;
      const rank = ranks.get(id);
      if (rank === void 0) continue;
      positions.push(i);
      ranked.push({ item, rank: pins?.has(id) ? rank - ids.length : rank });
    }
    ranked.sort((a, b) => a.rank - b.rank);
    for (const [i, position2] of positions.entries()) items[position2] = ranked[i].item;
  };
}
function reorderProjectsInPlace(projects, current, pins, order, view, now) {
  const sort = order.sortBy === "orca" ? view.sortBy : order.sortBy;
  const grouping = order.groupBy === "orca" ? view.groupBy : order.groupBy;
  const byProject = order.projectOrderBy === "orca" ? view.projectOrderBy : order.projectOrderBy;
  if (!sort && !grouping && !byProject && !order.workingFirst) return projects;
  const group2 = grouping ?? "repo";
  const compareChat = order.sortBy === "orca" || order.sortBy === "manual" ? void 0 : buildWorkspaceRowComparator(order.sortBy, {
    label: title,
    repoLabel: (s) => s.project ?? "",
    identity: (s) => s.id,
    manualRank: () => null,
    recentActivity: (s) => s.updatedAt,
    compareSmart: (a, b) => compareAttention(chatAttention(a, now), chatAttention(b, now)) || b.updatedAt - a.updatedAt
  });
  const sections = /* @__PURE__ */ new Map();
  const times = /* @__PURE__ */ new Map();
  function section(key2, name2, rank) {
    let found = sections.get(key2);
    if (!found) {
      found = { kind: "project", key: key2, name: name2, rank, current: false, children: [] };
      if (key2 === "all:") found.ungrouped = true;
      sections.set(key2, found);
    }
    return found;
  }
  function lane(project, info) {
    if (group2 === "none") return section("all:", "");
    if (group2 === "workspace-status") {
      const status2 = info?.statusGroup ?? { id: "in-progress", label: "진행 중", rank: 1 };
      return section("status:" + status2.id, status2.label, status2.rank);
    }
    if (group2 === "pr-status") {
      const pr = info?.prGroup ?? "in-progress";
      const [label2, rank] = prLanes[pr];
      return section("pr:" + pr, label2, rank);
    }
    return section(project.key, project.name, project.rank);
  }
  const rows = [];
  const projectsWithChats = /* @__PURE__ */ new Set();
  const projectIdsWithChats = /* @__PURE__ */ new Set();
  function add(tree, project, parent2) {
    if (compareChat) {
      tree.children.sort(
        (a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)) || compareChat(a, b)
      );
    }
    const source = tree.info?.project || tree.children[0]?.project || project.name;
    const empty = !tree.children.length && !tree.branches.length;
    const pinned2 = tree.info?.pinned && !view.pinnedInGroups;
    if (pinned2 && parent2?.section.key !== "pinned:") parent2 = void 0;
    const where = parent2?.section ?? (pinned2 ? section("pinned:", "고정됨") : lane(project, tree.info));
    const split = order.workingFirst && tree.children.some((s) => s.state === "working");
    if (split) {
      const running = tree.children.filter((s) => s.state === "working");
      tree.children = tree.children.filter((s) => s.state !== "working");
      append(
        { ...tree, key: "working:" + tree.key, children: running, branches: [] },
        section("working:", "작업 중")
      );
    }
    if (tree.children.length) {
      projectsWithChats.add(project);
      const id = tree.info?.projectId || tree.children[0].projectId;
      if (id) projectIdsWithChats.add(id);
    }
    append(tree, where, parent2);
    function append(item, section2, parent3) {
      item.current = item.children.some((s) => s.id === current);
      rows.push({
        tree: item,
        project,
        section: section2,
        parent: parent3,
        source,
        empty,
        visible: !!item.children.length || !split && !!item.info?.creation,
        ...activity(item, now)
      });
    }
  }
  for (const project of projects) {
    for (const tree of project.children) add(tree, project);
  }
  for (const row of rows) {
    for (const child of row.tree.branches) add(child, row.project, row);
    row.tree.branches = [];
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    row.visible ||= row.empty && (projectsWithChats.has(row.project) || projectIdsWithChats.has(row.tree.info?.projectId ?? ""));
    if (!row.visible) continue;
    const { section: section2, tree, parent: parent2, time: time2 } = row;
    if (parent2) {
      parent2.visible = true;
      parent2.tree.current ||= tree.current;
    }
    section2.current ||= tree.current;
    times.set(section2, Math.max(times.get(section2) ?? 0, time2));
  }
  if (sort) {
    const live = view.liveActivity || rows.some((r) => r.visible && r.attention.cls < 5);
    const allLabelsRanked = rows.every((r) => r.tree.info?.labelRank !== void 0);
    rows.sort(
      buildWorkspaceRowComparator(sort, {
        label: ({ tree }) => allLabelsRanked ? "" : tree.info?.workspace || tree.children[0]?.workspace || tree.name,
        identity: ({ tree }) => tree.info?.labelRank?.toString().padStart(10, "0") ?? tree.key,
        repoLabel: (r) => r.source,
        manualRank: ({ tree: { info } }) => info?.manualOrder ?? info?.manualRank ?? info?.sortOrder ?? null,
        recentActivity: (r) => r.recent,
        compareSmart: (a, b) => live ? compareAttention(a.attention, b.attention) || b.recent - a.recent : (b.tree.info?.sortOrder ?? 0) - (a.tree.info?.sortOrder ?? 0)
      })
    );
  }
  const placed = /* @__PURE__ */ new Set();
  for (const item of rows) {
    if (!item.visible) continue;
    let row = item;
    while (row && !placed.has(row)) {
      placed.add(row);
      const { tree, section: section2, parent: parent2, project, source } = row;
      if (!parent2 && section2.key !== project.key && tree.name !== source && !tree.name.endsWith(" · " + source))
        tree.name += " · " + source;
      (parent2?.tree.branches ?? section2.children).push(tree);
      if (!sort || sort === "manual") break;
      row = row.parent;
    }
  }
  const result = [...sections.values()].filter((s) => s.children.length);
  const text2 = createSidebarTextComparator();
  const priority2 = (p) => p.key === "working:" ? 0 : p.key === "pinned:" ? 1 : 2;
  if (sort && sort !== "manual" && group2 === "repo") {
    for (const p of result) {
      if (priority2(p) === 2)
        p.children.sort((a, b) => Number(!!b.info?.main) - Number(!!a.info?.main));
    }
  }
  result.sort(
    (a, b) => priority2(a) - priority2(b) || (group2 === "repo" && byProject === "recent" ? (times.get(b) ?? 0) - (times.get(a) ?? 0) : 0) || (a.rank ?? Infinity) - (b.rank ?? Infinity) || (byProject ? text2(a.name, b.name) || compareCodePoints(a.key, b.key) : 0)
  );
  const manual = order.manual;
  if (group2 === "repo" && order.projectOrderBy === "manual" && manual?.projects)
    manualSlots("projects", manual.projects)(result);
  if (order.sortBy === "manual" && manual) {
    if (manual.workspaces) {
      const arrange2 = manualSlots("workspaces", manual.workspaces);
      for (const project of result) arrange2(project.children);
      for (const { tree } of rows) arrange2(tree.branches);
    }
    if (manual.chats) {
      const arrange2 = manualSlots("chats", manual.chats, pins);
      for (const { tree } of rows) arrange2(tree.children);
    }
  }
  return result;
}

// editor/session-tree.ts
function sortSidebarChats(chats, pins) {
  chats.sort(
    (a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)) || (a.sidebarOrder ?? Infinity) - (b.sidebarOrder ?? Infinity)
  );
}
function workspaceOrder(a, b) {
  if (a.info?.sidebarRank !== void 0 || b.info?.sidebarRank !== void 0) {
    const manual = a.info?.manualRank !== void 0 || b.info?.manualRank !== void 0;
    return (manual ? 0 : Number(!!b.info?.main) - Number(!!a.info?.main)) || (a.info?.sidebarRank ?? Infinity) - (b.info?.sidebarRank ?? Infinity);
  }
  const left = a.info?.manualRank;
  const right = b.info?.manualRank;
  if (left === void 0 || right === void 0)
    return Number(left === void 0) - Number(right === void 0);
  return right - left || a.name.localeCompare(b.name, void 0, { numeric: true });
}
function workspaceCatalog(worktrees2) {
  const catalog = /* @__PURE__ */ new Map();
  for (const info of worktrees2) {
    const id = info.workspaceId;
    if (id) catalog.set(id, catalog.has(id) ? void 0 : info);
  }
  if (!worktrees2.some((w) => w.creation)) return catalog;
  const owners3 = /* @__PURE__ */ new Map();
  const projectKey = (w) => JSON.stringify([w.project?.normalize()]);
  const pairKey = (w) => JSON.stringify([w.project?.normalize(), w.workspace.normalize()]);
  function register(key2, id) {
    if (!owners3.has(key2)) owners3.set(key2, id);
    else if (owners3.get(key2) !== id) owners3.set(key2, null);
  }
  for (const w of catalog.values()) {
    if (!w || !w.projectId) continue;
    register(projectKey(w), w.projectId);
    register(pairKey(w), w.workspaceId);
  }
  for (const w of catalog.values()) {
    if (!w?.creation || !w.projectId) continue;
    const project = w.project && owners3.get(projectKey(w)) === null ? w.project + " · " + w.projectId.slice(0, 6) : w.project;
    const workspace2 = owners3.get(pairKey(w)) === null ? w.workspace + " · " + w.workspaceId.slice(0, 6) : w.workspace;
    if (project !== w.project || workspace2 !== w.workspace)
      catalog.set(w.workspaceId, { ...w, project, workspace: workspace2 });
  }
  return catalog;
}
function sessionTree(sessions2, current, pins, worktrees2 = []) {
  if (!sessions2.length && !worktrees2.some((w) => w.creation)) return [];
  const catalog = workspaceCatalog(worktrees2);
  const entries = /* @__PURE__ */ new Map();
  const chatProjects = /* @__PURE__ */ new Set();
  function worktreeFor(row) {
    let info = row.workspaceId ? catalog.get(row.workspaceId) : void 0;
    if (info?.projectId && row.projectId && info.projectId !== row.projectId) info = void 0;
    const projectName = info?.project || row.project || "";
    const projectId = info?.projectId || row.projectId || projectName;
    const key2 = workspaceGroup(info?.projectId ? info : row);
    const id = info ?? key2;
    const known2 = entries.get(id);
    if (known2) return known2.tree;
    const suffix = "id" in row && row.disambiguator && !info?.creation ? " · " + row.disambiguator : "";
    const tree = {
      kind: "worktree",
      key: key2,
      name: (info?.workspace || row.workspace || "기타 작업 공간") + suffix,
      current: "id" in row && row.id === current,
      children: [],
      branches: [],
      info
    };
    entries.set(id, { projectKey: JSON.stringify([projectId]), projectName, tree });
    return tree;
  }
  const recent2 = [...sessions2].sort((a, b) => b.updatedAt - a.updatedAt);
  const active3 = recent2.find((s) => s.id === current);
  if (active3) worktreeFor(active3);
  const seen = /* @__PURE__ */ new Set();
  for (const s of byPin(recent2, pins)) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const tree = worktreeFor(s);
    tree.children.push(s);
    const project = tree.info?.projectId || s.projectId;
    if (project) chatProjects.add(project);
  }
  for (const { tree } of entries.values()) sortSidebarChats(tree.children, pins);
  const empty = Array.from(catalog.values()).filter((w) => !!w && !entries.has(w));
  empty.sort(
    (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.sortOrder ?? 0) - (a.sortOrder ?? 0) || (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)
  );
  for (const row of empty) worktreeFor(row);
  const projects = /* @__PURE__ */ new Map();
  const placed = /* @__PURE__ */ new Set();
  for (const entry of entries.values()) {
    if (placed.has(entry)) continue;
    const path = [];
    let cursor = entry;
    while (cursor && !placed.has(cursor)) {
      placed.add(cursor);
      path.push(cursor);
      const parent2 = catalog.get(
        cursor.tree.info?.parentWorkspaceId ?? ""
      );
      cursor = parent2 && entries.get(parent2);
    }
    const cycle = cursor ? path.indexOf(cursor) : -1;
    for (const [i, { projectKey, projectName, tree }] of path.entries()) {
      tree.current = entry.tree.current && (cycle < 0 || i <= cycle);
      const parent2 = cycle >= 0 && i >= cycle ? void 0 : path[i + 1] ?? cursor;
      if (parent2) {
        parent2.tree.branches.push(tree);
        continue;
      }
      let project = projects.get(projectKey);
      if (!project) {
        project = {
          kind: "project",
          key: projectKey,
          name: projectName || "기타 프로젝트",
          rank: tree.info?.projectRank,
          current: false,
          children: []
        };
        projects.set(projectKey, project);
      }
      project.current ||= tree.current;
      project.children.push(tree);
    }
  }
  if (worktrees2.some((w) => w.manualRank !== void 0 || w.sidebarRank !== void 0)) {
    for (const entry of entries.values()) entry.tree.branches.sort(workspaceOrder);
    for (const project of projects.values()) project.children.sort(workspaceOrder);
  }
  return [...projects.values()].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity)).filter((project) => {
    const pending = [...project.children];
    for (const node of pending) {
      const id = node.info?.projectId;
      if (node.info?.creation || node.children.length || id && chatProjects.has(id)) return true;
      pending.push(...node.branches);
    }
    return false;
  });
}
function orderedTree(sessions2, current, pins, worktrees2, order, view, now = Date.now()) {
  const projects = sessionTree(sessions2, current, pins, worktrees2);
  return reorderProjectsInPlace(projects, current, pins, order, view, now);
}

// editor/lineage.ts
var pickerWidth = 398;
var indent = 25;
function branchFolds() {
  const chosen = /* @__PURE__ */ new Map();
  return {
    read(catalogue) {
      const folded = /* @__PURE__ */ new Set();
      for (const w of catalogue) {
        if (w.collapsed) folded.add("branches:" + workspaceGroup(w));
      }
      for (const [key2, closed] of chosen) {
        if (closed) folded.add(key2);
        else folded.delete(key2);
      }
      return folded;
    },
    toggle(key2, folded, temporary) {
      if (folded.has(key2)) folded.delete(key2);
      else folded.add(key2);
      if (!temporary) chosen.set(key2, folded.has(key2));
    }
  };
}
function ago(ts) {
  if (!ts) return "";
  const mins = Math.floor((Date.now() - ts) / 6e4);
  if (mins < 1) return "지금";
  if (mins < 60) return mins + "분";
  if (mins < 1440) return Math.floor(mins / 60) + "시간";
  return Math.floor(mins / 1440) + "일";
}
function sameTreeRows(before, after, mode = "labels") {
  if (before.length !== after.length) return false;
  const old = [];
  const next = [];
  for (let i = 0; i < before.length; i++) {
    const a = before[i], b = after[i];
    if (a.key !== b.key || a.ungrouped !== b.ungrouped || a.name !== b.name || a.current !== b.current || a.children.length !== b.children.length)
      return false;
    old.push(...a.children);
    next.push(...b.children);
  }
  for (let i = 0; i < old.length; i++) {
    const a = old[i], b = next[i];
    if (a.key !== b.key || a.name !== b.name || a.current !== b.current || a.branches.length !== b.branches.length || a.children.length !== b.children.length || !a.children.every((s, k) => {
      const next2 = b.children[k];
      if (s.ownerToken !== next2.ownerToken || mode === "searchByState" && s.state !== next2.state)
        return false;
      return sameSessionLabels(s, mode === "patchTitles" && s.title !== next2.title ? { ...next2, title: s.title } : next2);
    }))
      return false;
    const x = a.info, y = b.info;
    if (x !== y && (x?.workspaceId !== y?.workspaceId || x?.project !== y?.project || x?.projectId !== y?.projectId || x?.creation !== y?.creation || x?.main !== y?.main || x?.unread !== y?.unread || x?.sleeping !== y?.sleeping || x?.collapsed !== y?.collapsed || !!x?.lastActivityAt !== !!y?.lastActivityAt))
      return false;
    old.push(...a.branches);
    next.push(...b.branches);
  }
  return true;
}
function updateAges(ages, worktrees2) {
  for (const info of worktrees2) {
    const nodes = ages.get(info.workspaceId);
    if (!nodes || !info.lastActivityAt) continue;
    const time2 = ago(info.lastActivityAt);
    for (const node of nodes) if (node.textContent !== time2) node.textContent = time2;
  }
}
function terms(value) {
  return value.normalize().toLowerCase().match(/\S+/g) ?? [];
}
function projectLines(project, query, text2, folded) {
  const lines3 = [];
  const pending = [];
  function unmatched(words2, label2) {
    if (!words2.length) return words2;
    const value = label2.normalize().toLowerCase();
    return words2.filter((term) => !value.includes(term));
  }
  const words = unmatched(query, project.name);
  for (let i = project.children.length - 1; i >= 0; i--)
    pending.push({ item: project.children[i] });
  while (pending.length) {
    const { item, parent: parent2 } = pending.pop();
    const source = item.info?.project;
    const foreign = parent2 && source && item.info?.projectId !== parent2.item.info?.projectId;
    const name2 = foreign ? item.name + " · " + source : item.name;
    const remaining = unmatched(parent2?.remaining ?? words, name2);
    const chats = remaining.length ? item.children.filter((s) => remaining.every((term) => text2(s).includes(term))) : item.children;
    const line2 = {
      item,
      name: name2,
      parent: parent2,
      depth: parent2 ? parent2.depth + 1 : 0,
      remaining,
      chats,
      count: 0,
      last: true,
      branchKey: "branches:" + item.key
    };
    lines3.push(line2);
    if (!remaining.length && folded.has(line2.branchKey)) {
      line2.count = item.branches.length;
      continue;
    }
    for (let i = item.branches.length - 1; i >= 0; i--)
      pending.push({ item: item.branches[i], parent: line2 });
  }
  const matched = (line2) => !line2.remaining.length || line2.chats.length || line2.count;
  for (let i = lines3.length - 1; i >= 0; i--) {
    const line2 = lines3[i], parent2 = line2.parent;
    if (!parent2 || !matched(line2)) continue;
    line2.last = parent2.count++ === 0;
  }
  let hiddenBelow = Infinity;
  return lines3.filter((line2) => {
    if (!matched(line2) || line2.depth > hiddenBelow) return false;
    hiddenBelow = folded.has(line2.branchKey) ? line2.depth : Infinity;
    const parent2 = line2.parent;
    line2.rail = parent2 && !parent2.last && parent2.depth * indent < pickerWidth ? parent2 : parent2?.rail;
    return true;
  });
}
function projectMark({ key: key2, name: name2 }) {
  if (key2 === "working:") {
    const active3 = icon("activity");
    active3.classList.add("lineage-working");
    return active3;
  }
  if (key2 === "pinned:") return glyph("M12 17v5M5 17h14l-3-5V5l1-2H7l1 2v7Z");
  const mark = element("span", "lineage-mark");
  mark.ariaHidden = "true";
  mark.dataset.mark = suggestRepoMonogram(name2);
  if (mark.dataset.mark.length > 1 && /[^A-Z0-9]|[WM]/.test(mark.dataset.mark))
    mark.style.fontSize = "8px";
  return mark;
}
function projectButton(create) {
  const add = button("프로젝트 추가", "icon create-project");
  add.replaceChildren(glyph("M3 5h6l2 3h10v12H3z M12 11v6 M9 14h6"));
  add.ariaHasPopup = "dialog";
  add.onclick = (event) => {
    if (event.isTrusted && event.detail < 2 && add.isConnected && !add.disabled)
      create(add, { kind: "project" });
  };
  return add;
}
function projectTargets(workspaces) {
  const targets = /* @__PURE__ */ new Map();
  for (const w of workspaceCatalog(workspaces).values()) {
    if (!w?.creation || !w.projectId) continue;
    const key2 = JSON.stringify([w.projectId]);
    const group2 = targets.get(key2);
    if (group2) group2.push(w);
    else targets.set(key2, [w]);
  }
  for (const [key2, group2] of targets) {
    const main = group2.filter((w) => w.main);
    if (main.length === 1) targets.set(key2, main);
  }
  return targets;
}
var chatIcon = "M8 12h8M12 8v8M6 3h12a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H9l-6 2V6a3 3 0 0 1 3-3";
var menuTargets = /* @__PURE__ */ new WeakMap();
function currentTarget(space, candidates) {
  return candidates?.find(
    (w) => w.workspaceId === space.workspaceId && w.projectId === space.projectId && w.creation === space.creation
  );
}
function creationHeading(heading, item, create, targets) {
  const project = item.kind === "project";
  const spaces = project ? targets?.get(item.key) : item.info?.creation && [item.info];
  if (!create || !spaces?.length) return heading;
  const row = element("div", project ? "creation-row project-controls" : "creation-row");
  const label2 = item.name + (project ? "에 대한 프로젝트 작업" : "에 대한 워크스페이스 작업");
  const more = button(label2, project ? "icon project-actions" : "icon workspace-actions");
  more.replaceChildren(glyph("M5 12h.01M12 12h.01M19 12h.01"));
  const workspace2 = spaces[0];
  const newArea = workspace2.creation === "git" ? "새 워크트리 만들기" : "워크스페이스 만들기";
  const add = button(
    item.name + "에 대한 " + (project ? newArea : "새 채팅"),
    project ? "icon create-worktree" : "icon create-chat",
    "plus"
  );
  more.ariaHasPopup = add.ariaHasPopup = "dialog";
  more.dataset.key = "more:" + item.key;
  add.dataset.key = "add:" + item.key;
  menuTargets.set(more, spaces);
  menuTargets.set(add, spaces);
  heading.classList.add("creation-heading");
  row.append(heading, more, add);
  const showActions = (anchor, chooseArea = false) => {
    const list = anchor.closest(".rail-list,.picker-list");
    if (!list) return;
    const menu = popupMenu(anchor, anchor.title);
    if (!menu) return;
    menu.dialog.classList.add("creation-menu");
    const option = (name2, kind, space) => {
      const action2 = button(name2, "create-" + kind);
      action2.replaceChildren(
        kind === "chat" ? glyph(chatIcon) : icon("branch"),
        element("span", "clip", name2)
      );
      action2.onclick = (event) => {
        if (!event.isTrusted || event.detail > 1 || !menu.dialog.open) return;
        const current = list.querySelector(
          `button[data-key="${CSS.escape(anchor.dataset.key)}"]`
        );
        const target = current && currentTarget(space, menuTargets.get(current));
        if (!current?.isConnected || !target) {
          const close = button("닫기", "");
          close.onclick = () => menu.dismiss();
          menu.dialog.replaceChildren(element("div", "creation-expired", "대상이 바뀌었어요. 다시 선택하세요."), close);
          close.focus();
          return;
        }
        menu.dismiss();
        create(current, { kind, workspace: target });
      };
      menu.dialog.append(action2);
    };
    if (project) {
      for (const w of spaces) {
        const name2 = (chooseArea ? newArea : "새 채팅") + " · " + w.workspace;
        option(name2, chooseArea ? "worktree" : "chat", w);
      }
    } else {
      option("새 채팅", "chat", workspace2);
      if (workspace2.creation === "git") option("새 하위 워크트리", "child", workspace2);
    }
    if (spaces.length === 1) option(newArea, "worktree", workspace2);
    menu.open();
  };
  more.onclick = (event) => {
    if (event.isTrusted && event.detail < 2 && row.isConnected) showActions(more);
  };
  heading.oncontextmenu = (event) => {
    if (event.isTrusted && row.isConnected) {
      event.preventDefault();
      showActions(more);
    }
  };
  add.onclick = (event) => {
    if (!event.isTrusted || event.detail > 1 || !row.isConnected) return;
    if (spaces.length > 1) showActions(add, true);
    else create(add, { kind: project ? "worktree" : "chat", workspace: workspace2 });
  };
  return row;
}
function guides(row, line2) {
  if (!line2.parent) return;
  row.style.setProperty("--indent", line2.depth * indent + "px");
  row.classList.add("lineage-child");
  function stroke(kind, css) {
    const part = element("span", "lineage-stroke " + css);
    part.dataset.worktreeLineageGuide = kind;
    part.ariaHidden = "true";
    row.append(part);
    return part;
  }
  if (line2.last) stroke("branch", "lineage-elbow");
  else {
    stroke("rail", "lineage-vertical");
    stroke("rail", "lineage-tick");
  }
  for (let p = line2.rail; p; p = p.rail)
    stroke("rail", "lineage-ancestor").style.setProperty("--ancestor", p.depth * indent + "px");
}
function workspaceCard(line2, folded, toggle, surface, ages, create) {
  const { item, name: name2, branchKey, count, chats } = line2;
  const { info } = item;
  const picker2 = surface === "picker";
  const row = element("section", "lineage-row");
  const panel = element("div", "lineage-card");
  const childrenOpen = !folded.has(branchKey);
  const expanded = chats.length ? !folded.has(item.key) : childrenOpen;
  const interactive = !!(count || chats.length);
  const emptyChat = !interactive && info?.creation && create ? () => {
    if (heading.isConnected) create(heading, { kind: "chat", workspace: info });
  } : void 0;
  const heading = element(!picker2 && (interactive || emptyChat) ? "button" : "div", "lineage-title");
  if (heading instanceof HTMLButtonElement) heading.type = "button";
  heading.ariaLabel = heading.title = name2;
  if (info?.unread) heading.dataset.unread = "";
  heading.append(element("span", "lineage-name clip", name2));
  const description = [
    info?.unread && "읽지 않음",
    info?.main && "기본 워크스페이스",
    info?.sleeping && "절전 중"
  ].filter(Boolean);
  if (description.length) heading.ariaDescription = description.join(" · ");
  if (info?.main)
    heading.append(
      glyph(
        "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8 M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
        "lineage-home"
      )
    );
  const details = element("span", "lineage-details");
  if (info?.sleeping) {
    heading.classList.add("lineage-sleeping");
    details.append(
      glyph(
        "M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"
      )
    );
  }
  if (info?.lastActivityAt) {
    const age = element("span", "lineage-age", ago(info.lastActivityAt));
    const nodes = ages.get(info.workspaceId);
    if (nodes) nodes.push(age);
    else ages.set(info.workspaceId, [age]);
    details.append(age);
  }
  if (emptyChat) {
    heading.title = name2 + "에서 새 채팅";
    heading.ariaDescription = [...description, "새 채팅"].join(" · ");
    heading.onclick = (event) => {
      if (event.isTrusted && event.detail < 2) emptyChat();
    };
  } else if (interactive) {
    const key2 = chats.length ? item.key : branchKey;
    heading.ariaExpanded = String(expanded);
    heading.onclick = () => toggle(key2);
    if (chats.length) {
      const arrow = element("span", "lineage-arrow");
      arrow.append(icon("swap"));
      details.append(arrow);
    }
  }
  heading.append(details);
  panel.append(creationHeading(heading, item, create));
  let badge;
  if (count) {
    badge = element("button", "lineage-toggle");
    badge.type = "button";
    badge.ariaExpanded = String(childrenOpen);
    badge.ariaLabel = badge.title = "하위 워크스페이스 " + count + "개 " + (childrenOpen ? "숨기기" : "표시");
    badge.append(
      glyph(
        "M5 3h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2 M7 11v4a2 2 0 0 0 2 2h4 M15 13h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2"
      ),
      element("span", "", String(count)),
      icon("swap")
    );
    badge.onclick = () => toggle(branchKey);
    panel.append(badge);
  }
  const group2 = element("div", "lineage-chats");
  if (chats.length && expanded) panel.append(group2);
  if (!count && !chats.length) row.classList.add("lineage-empty");
  guides(row, line2);
  row.append(panel);
  return { row, panel, heading, badge, group: group2, expanded, emptyChat };
}
var lineageCss = `
.picker-list,.rail-list{container-type:inline-size}
.creation-row{position:relative;display:flex;align-items:center;gap:2px;min-width:0}
.creation-row>.creation-heading{min-width:0;flex:1}
.creation-row>.icon{position:absolute;right:0;width:22px;height:22px;padding:3px;opacity:0;pointer-events:none}
.creation-row>.icon:nth-child(2){right:23px}
.creation-row :is(.project-actions,.workspace-actions) svg{stroke-width:4}
.creation-row:is(:hover,:focus-within,:has(>[aria-selected=true]))>.icon,.lineage-empty .create-chat{opacity:1;pointer-events:auto}
.creation-row:is(:hover,:focus-within,:has(>[aria-selected=true]))>.creation-heading{padding-right:46px}
.creation-row:is(:hover,:focus-within,:has(>[aria-selected=true])) .lineage-details{display:none}
.lineage-empty .creation-row:not(:hover,:focus-within,:has(>[aria-selected=true]))>.creation-heading{padding-right:23px}
.creation-row .icon:enabled:hover{background:color-mix(in srgb,var(--tree-fg) 10%,transparent)}
.creation-menu button{max-width:100%;min-width:0}
.creation-menu button span{flex:1}
.creation-expired{padding:6px 8px;white-space:normal}
.creation-row.project-controls{position:sticky;top:0;z-index:1;background:var(--tree-bg)}
.creation-row.project-controls>.icon:last-child{right:4px}
.creation-row.project-controls>.icon:nth-child(2){right:27px}
.lineage-other{border-top:1px solid var(--line);margin:6px 6px 0;padding:7px 4px 3px;color:var(--muted);font-size:11px;font-weight:550}
.lineage-working{color:var(--success)}
.lineage-mark{flex:none;display:grid;place-items:center;width:16px;height:16px;background:light-dark(#f6dccb,#593824);color:light-dark(#6b3008,#f7d4b7);font:650 10px/1 var(--app-font);border-radius:4px;overflow:hidden}
.lineage-mark::before{content:attr(data-mark)}
.lineage-row{--offset:0px;position:relative;letter-spacing:.01rem;color:var(--tree-fg)}
.lineage-row+.lineage-row:not(.lineage-child){margin-top:6px}
.lineage-child{--offset:min(var(--indent),max(16px,100cqi - 117px));--junction:20px;padding-top:4px}
.lineage-empty{--junction:23px}
.lineage-stroke{--rail:color-mix(in srgb,var(--tree-fg) 22%,transparent);position:absolute;pointer-events:none;left:calc(var(--offset) - 8px);top:0;box-sizing:border-box}
.lineage-ancestor,.lineage-vertical{bottom:0;width:1px;background:var(--rail)}
.lineage-ancestor{left:calc(min(var(--ancestor),var(--offset)) - 8px);width:clamp(0px,calc(var(--offset) - var(--ancestor) - 3px),1px)}
.lineage-tick{top:var(--junction);margin-left:1px;width:12px;height:1px;background:var(--rail)}
.lineage-elbow{height:calc(var(--junction) + 1px);width:13px;border-bottom-left-radius:6px;border-left:1px solid var(--rail);border-bottom:1px solid var(--rail)}
.lineage-card{position:relative;container-type:inline-size;margin-left:calc(var(--offset) + 4px);padding:6px 8px 6px 10px;border:1px solid transparent;border-radius:10px}
.lineage-empty .lineage-card{padding-block:8px}
.lineage-card:hover,.lineage-card:has(.lineage-title[aria-selected=true]){background:color-mix(in srgb,var(--tree-fg) 4.5%,transparent)}
.lineage-card[data-current]{border-color:var(--orca-worktree-sidebar-active-border,transparent);background:var(--orca-worktree-sidebar-active,light-dark(color-mix(in srgb,var(--tree-fg) 7.5%,var(--tree-bg)),color-mix(in srgb,var(--tree-fg) 9%,var(--tree-bg))))}
.lineage-card .lineage-title{width:100%;display:flex;align-items:center;justify-content:flex-start;text-align:start;gap:8px;padding:0;font:400 13px/20px var(--app-font);letter-spacing:inherit;color:var(--tree-fg)}
.lineage-card .lineage-sleeping{color:color-mix(in oklab,var(--tree-fg) 52%,var(--tree-bg));--muted:color-mix(in oklab,var(--tree-fg) 34%,var(--tree-bg))}
.lineage-card .lineage-title[data-unread]{font-weight:600}
.lineage-card .lineage-title:enabled:hover{background:transparent}
.lineage-title[aria-expanded]{cursor:pointer}
.lineage-empty .creation-row .lineage-title{cursor:pointer}
.lineage-title svg{width:12px;height:12px;stroke-width:2}
.lineage-title .lineage-home,.lineage-details{color:var(--muted)}
.lineage-details,.lineage-arrow{display:flex;align-items:center;flex:none}
.lineage-details{margin-left:auto;gap:5px}
.lineage-details:not(:has(.lineage-arrow)){margin-right:6px}
.lineage-age{font-size:10px;color:color-mix(in oklab,var(--muted) 70%,transparent);text-align:right;font-variant-numeric:tabular-nums;min-width:25px;line-height:1}
.lineage-title[aria-expanded=false] .lineage-arrow,.lineage-toggle[aria-expanded=false] svg:last-child{transform:rotate(-90deg)}
.lineage-card .lineage-toggle{display:flex;width:fit-content;align-items:center;margin-top:6px;height:16px;border-radius:4px;padding:0 6px;gap:4px;font:500 10px/10px var(--app-font);font-variant-numeric:tabular-nums;letter-spacing:inherit;color:var(--tree-fg);background:light-dark(color-mix(in srgb,currentColor 8%,transparent),color-mix(in srgb,currentColor 10%,transparent));border:1px solid light-dark(color-mix(in srgb,currentColor 8%,transparent),color-mix(in srgb,currentColor 10%,transparent))}
.lineage-card .lineage-toggle:is(:hover,[data-selected]){background:light-dark(color-mix(in srgb,currentColor 14%,transparent),color-mix(in srgb,currentColor 16%,transparent));color:var(--tree-fg)}
.lineage-card :is(.lineage-toggle[data-selected],.lineage-title[aria-selected=true]):not(:hover){outline:1px solid var(--accent);outline-offset:1px;border-radius:4px}
.lineage-toggle svg{width:10px;height:10px;stroke-width:2}
.lineage-chats{display:flex;flex-direction:column;gap:2px;margin:2px 0 0 -8px}
@container (width < 180px){.lineage-details:has(.lineage-arrow) .lineage-age{display:none}}
@container (width < 145px){.lineage-details>:is(svg,.lineage-age){display:none}.lineage-card .lineage-title{gap:4px}}
`;

// editor/picker.ts
import {
  agentGlyph,
  agentStatusGlyph,
  agentStatusLabel,
  formatAgentTypeLabel
} from "./native-picker.mjs";

// editor/session-order-menu.ts
var sorts = {
  name: "이름",
  smart: "에이전트 활동",
  recent: "최근",
  repo: "프로젝트",
  manual: "수동"
};
function choices(label2, names, select2, segmented = false) {
  const node = element("div", "order-group");
  node.role = "group";
  node.ariaLabel = label2;
  const title2 = element("div", "order-heading", label2);
  const source = element("span", "", "Orca 설정");
  title2.append(source);
  const list = element("div", segmented ? "order-segments" : "order-list");
  const items = Object.keys(names).map((value) => {
    const item = button(names[value], "");
    item.role = "menuitemradio";
    item.tabIndex = -1;
    if (!segmented) item.prepend(glyph("M4 12l5 5L20 6"));
    if (value === "smart") item.title = "주의가 필요한 에이전트, 가장 최근 활동 순입니다.";
    if (value === "recent" && segmented) item.title = "가장 최근의 워크스페이스 활동";
    if (value === "manual")
      item.title = segmented ? "프로젝트를 끌거나 ⌥⇧↑↓로 옮기세요. 순서는 Grid에만 저장돼요." : "같은 그룹 안에서 워크스페이스나 채팅을 끌거나 ⌥⇧↑↓로 옮기세요.";
    item.onclick = () => select2(value);
    list.append(item);
    return { item, value };
  });
  node.append(title2, list);
  return {
    node,
    update(selected, inherited) {
      if (source.hidden !== !inherited) source.hidden = !inherited;
      for (const { item, value } of items) {
        const checked = String(value === selected);
        if (item.ariaChecked !== checked) item.ariaChecked = checked;
      }
    }
  };
}
function sessionOrderMenu(order, view, change, variant) {
  const node = element("div", "session-order");
  const trigger = button("", "session-order-button");
  const current = element("span");
  trigger.append(glyph("M4 6h9M4 12h6M4 18h3M17 4v16m-4-4 4 4 4-4"), current);
  trigger.ariaHasPopup = "menu";
  trigger.ariaExpanded = "false";
  const menu = element("div", "session-order-menu");
  menu.popover = "auto";
  menu.role = "menu";
  menu.ariaLabel = "세션 정렬";
  trigger.popoverTargetElement = menu;
  node.append(trigger, menu);
  function apply(patch) {
    update({ ...order, ...patch }, view);
    change(order);
  }
  const working = button("작업 중 먼저", "order-working");
  working.title = "작업 중인 채팅을 목록 맨 위에 모아 봐요.";
  working.prepend(icon("activity"));
  working.append(element("span", "order-switch"));
  working.role = "menuitemcheckbox";
  working.tabIndex = -1;
  working.onclick = () => apply({ workingFirst: !order.workingFirst });
  const sort = choices("정렬 기준", sorts, (sortBy) => apply({ sortBy }));
  const group2 = choices(
    "그룹화 기준",
    { none: "없음", "workspace-status": "상태", "pr-status": "PR", repo: "프로젝트" },
    (groupBy) => apply({ groupBy }),
    true
  );
  const projects = choices(
    "프로젝트 순서",
    { manual: "수동", recent: "최근" },
    (projectOrderBy) => apply({ projectOrderBy }),
    true
  );
  const reset = button("Orca 설정 따르기", "order-reset");
  reset.prepend(icon("sync"));
  reset.append(glyph("M4 12l5 5L20 6"));
  reset.role = "menuitem";
  reset.tabIndex = -1;
  reset.title = "Grid에서 바꾼 순서를 지우고 Orca의 정렬 설정을 따라요.";
  reset.onclick = () => {
    update(followOrca, view);
    change(followOrca);
  };
  menu.append(working, sort.node, group2.node, projects.node, reset);
  function update(next, sidebar) {
    order = next;
    view = sidebar;
    const by = order.sortBy === "orca" ? view.sortBy ?? "recent" : order.sortBy;
    const groups = order.groupBy === "orca" ? view.groupBy ?? "repo" : order.groupBy;
    const projectOrder = order.projectOrderBy === "orca" ? view.projectOrderBy ?? "manual" : order.projectOrderBy;
    sort.update(by, order.sortBy === "orca");
    group2.update(groups, order.groupBy === "orca");
    projects.update(projectOrder, order.projectOrderBy === "orca");
    if (groups !== "repo" && projects.node.contains(document.activeElement))
      group2.node.querySelector('[aria-checked="true"]')?.focus();
    projects.node.hidden = groups !== "repo";
    working.ariaChecked = String(order.workingFirst);
    reset.ariaCurrent = String(
      order.sortBy === "orca" && order.groupBy === "orca" && order.projectOrderBy === "orca" && !order.workingFirst
    );
    const caption = variant === "rail" && by === "smart" ? "활동" : sorts[by];
    if (current.textContent !== caption) current.textContent = caption;
    trigger.classList.toggle("working-first", order.workingFirst);
    trigger.title = [
      "정렬 기준",
      sorts[by],
      order.sortBy === "orca" && "Orca 설정",
      order.workingFirst && "작업 중 먼저"
    ].filter(Boolean).join(" · ");
    trigger.ariaLabel = trigger.title;
  }
  update(order, view);
  const isOpen = () => menu.matches(":popover-open");
  function close() {
    if (isOpen()) menu.hidePopover();
  }
  function revealFocus() {
    const item = document.activeElement;
    if (!item || !menu.contains(item)) return;
    const top = menu.getBoundingClientRect().top + menu.clientTop;
    const bottom = top + menu.clientHeight;
    const rect = item.getBoundingClientRect();
    if (rect.top < top) menu.scrollTop -= Math.ceil(top - rect.top);
    else if (rect.bottom > bottom) menu.scrollTop += Math.ceil(rect.bottom - bottom);
  }
  const size = new ResizeObserver(revealFocus);
  function focusItem(item) {
    item.focus({ preventScroll: true });
    revealFocus();
  }
  function open(first) {
    menu.showPopover({ source: trigger });
    focusItem(first);
  }
  menu.onbeforetoggle = (event) => {
    const opened = event.newState === "open";
    trigger.ariaExpanded = String(opened);
    if (opened) size.observe(menu);
    else size.disconnect();
  };
  trigger.onclick = (event) => {
    event.preventDefault();
    if (isOpen()) close();
    else open(working);
  };
  node.onpointerdown = node.onclick = (event) => event.stopPropagation();
  menu.onmousedown = (event) => {
    if (!event.target.closest("button")) event.preventDefault();
  };
  node.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && !node.contains(event.relatedTarget)) close();
  });
  node.onkeydown = (event) => {
    const key2 = event.key;
    if (key2 === "Escape" && !isOpen() && !event.repeat) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (key2 === "Escape" || key2 === "Tab" && isOpen()) {
      if (key2 === "Escape") event.preventDefault();
      close();
      trigger.focus({ preventScroll: true });
      return;
    }
    const modified = event.metaKey || event.altKey || event.ctrlKey || event.shiftKey;
    if (key2 === "Enter" || key2 === " ") {
      if (modified || event.repeat) event.preventDefault();
      return;
    }
    if (modified) return;
    const forward = key2 === "ArrowDown" || key2 === "ArrowRight";
    const back = key2 === "ArrowUp" || key2 === "ArrowLeft";
    if (!forward && !back && key2 !== "Home" && key2 !== "End") return;
    event.preventDefault();
    if (!isOpen()) return open(back || key2 === "End" ? reset : working);
    if (key2 === "Home") return focusItem(working);
    if (key2 === "End") return focusItem(reset);
    const items = Array.from(menu.querySelectorAll("button")).filter((b) => !b.closest("[hidden]"));
    const index = items.indexOf(event.target);
    focusItem(items[(index + (forward ? 1 : -1) + items.length) % items.length]);
  };
  function dispose() {
    close();
    node.remove();
  }
  return { node, update, close, dispose };
}
var sessionOrderCss = `
.session-order{display:flex;flex:none}
.session-order-button{height:25px;padding:3px 5px;gap:4px;font:500 12px/1 var(--app-font);color:var(--muted)}
.session-order-button[aria-expanded=true]{background:var(--hover);color:var(--fg)}
.session-order-button.working-first svg,.order-working[aria-checked=true] svg{color:var(--success)}
@media(max-width:260px){.picker-search .session-order-button span{display:none}}
.session-order-menu{--width:min(232px,100vw - 12px);position:fixed;inset:auto;position-area:bottom span-all;position-try-order:most-height;position-try-fallbacks:flip-block;left:clamp(6px,anchor(right) - var(--width),100vw - var(--width) - 6px);width:var(--width);max-height:calc(100% - 10px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;margin:4px 0;padding:5px;border:1px solid var(--line);border-radius:10px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 6px 24px #0002,0 1px 3px #0001;font:13px/1.4 var(--app-font)}
.session-order-menu button{width:100%;height:28px;justify-content:flex-start;gap:8px}
.order-switch{margin-left:auto;padding:2px;width:26px;flex:none;border-radius:8px;background:color-mix(in srgb,var(--fg) 48%,transparent)}
.order-switch::after{content:"";display:block;width:12px;height:12px;border-radius:50%;background:var(--bg);box-shadow:0 1px 2px #0002}
.order-working[aria-checked=true] .order-switch{background:var(--success)}
.order-working[aria-checked=true] .order-switch::after{margin-left:auto}
.order-group,.order-reset{margin-top:5px;border-top:1px solid var(--line)}
.order-heading{display:flex;justify-content:space-between;padding:7px 7px 4px;color:var(--muted);font-size:11px;font-weight:500}
.order-list [aria-checked=false] svg,.order-reset[aria-current=false] svg:last-child{visibility:hidden}
.order-list [aria-checked=true]{font-weight:600}
.order-segments{display:flex;gap:2px;padding:2px;background:color-mix(in srgb,var(--fg) 7%,transparent);border-radius:7px}
.order-segments button{height:24px;flex:1 0 auto;width:auto;justify-content:center;padding:0 5px;border-radius:5px;color:var(--muted);font-size:12px}
.order-segments button[aria-checked=true]{background:var(--bg);color:var(--fg);font-weight:600;box-shadow:0 1px 3px #0002}
.order-reset{color:var(--muted);font-size:12px;border-top-left-radius:0;border-top-right-radius:0}
.order-reset svg:last-child{margin-left:auto}
@media(max-width:220px){.session-order-menu button{gap:4px;padding-inline:3px}.order-segments button{font-size:11px}}
`;

// editor/session-reorder.ts
function manualList(list, change, notify) {
  const handles = /* @__PURE__ */ new Map();
  const groups = /* @__PURE__ */ new Map();
  let order;
  let cancelPress;
  let ignoreClick = false;
  function start2(next) {
    cancelPress?.();
    for (const element2 of handles.keys()) {
      delete element2.dataset.reorder;
      element2.removeAttribute("aria-keyshortcuts");
    }
    handles.clear();
    groups.clear();
    order = next;
  }
  function add(element2, kind, row, siblings) {
    if ((kind === "projects" ? order.projectOrderBy : order.sortBy) !== "manual") return;
    const id = manualId(kind, row);
    if (!id) return;
    let group2 = groups.get(siblings);
    if (!group2) {
      group2 = { fixed: [], rest: [] };
      groups.set(siblings, group2);
    }
    const peers = kind === "chats" && pinned.has(id) ? group2.fixed : group2.rest;
    const handle = { element: element2, id, kind, peers, siblings };
    peers.push(handle);
    function enable(item) {
      handles.set(item.element, item);
      item.element.dataset.reorder = kind;
      item.element.setAttribute("aria-keyshortcuts", "Alt+Shift+ArrowUp Alt+Shift+ArrowDown");
    }
    if (peers.length === 2) enable(peers[0]);
    if (peers.length > 1) enable(handle);
  }
  function move(source, target) {
    const { kind, peers, id } = source;
    const to = peers.indexOf(target);
    const index = to + Number(to > peers.indexOf(source));
    const visible = peers.map((row) => row.id);
    const all = source.siblings.flatMap((item) => {
      const key2 = manualId(kind, item);
      if (!key2 || kind === "chats" && pinned.has(key2) !== pinned.has(id)) return [];
      return [key2];
    });
    if (!canOrder(kind, all))
      return notify("이 그룹은 항목이 너무 많거나 구분할 수 없어 수동 순서를 저장할 수 없어요.");
    const next = moveInList(order, kind, visible, id, index, all);
    if (next !== order) change(next);
  }
  function keydown(e, row) {
    if (!e.isTrusted || e.isComposing || e.keyCode === 229 || !e.altKey || !e.shiftKey || e.metaKey || e.ctrlKey || e.key !== "ArrowUp" && e.key !== "ArrowDown")
      return false;
    const source = row && handles.get(row);
    if (!source) return false;
    e.preventDefault();
    e.stopPropagation();
    const { peers } = source;
    const target = peers[peers.indexOf(source) + (e.key === "ArrowDown" ? 1 : -1)];
    if (target && !e.repeat && !cancelPress) move(source, target);
    return true;
  }
  list.addEventListener(
    "click",
    (event) => {
      if (!ignoreClick || !event.detail) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true
  );
  list.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    cancelPress?.();
    ignoreClick = false;
    if (!event.isTrusted || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !(event.target instanceof Element))
      return;
    const row = event.target.closest("[data-reorder]");
    if (!row) return;
    const source = handles.get(row);
    if (source) track(event, source);
  });
  function track(event, source) {
    const row = source.element;
    const { pointerId, clientX, clientY } = event;
    const life = new AbortController();
    const capture = { signal: life.signal, capture: true };
    let target;
    let scroll = 0;
    let point = event;
    function clearTarget() {
      if (target) delete target.element.dataset.insert;
      target = void 0;
    }
    function stop() {
      life.abort();
      cancelPress = void 0;
      cancelAnimationFrame(scroll);
      clearTarget();
      delete list.dataset.reordering;
      delete row.dataset.moving;
      if (row.hasPointerCapture(pointerId)) row.releasePointerCapture(pointerId);
    }
    cancelPress = stop;
    function hit() {
      const node = document.elementFromPoint(point.clientX, point.clientY);
      if (!node || !list.contains(node)) return;
      const element2 = source.kind === "projects" ? node.closest(".picker-project,.rail-project")?.querySelector("[data-reorder=projects]") : source.kind === "workspaces" ? node.closest(".lineage-card")?.querySelector("[data-reorder=workspaces]") : node.closest("[data-reorder=chats]");
      const here = element2 && handles.get(element2);
      if (here && here !== source && here.peers === source.peers) return here;
    }
    function preview2() {
      cancelAnimationFrame(scroll);
      clearTarget();
      const bounds = list.getBoundingClientRect();
      const { clientX: x, clientY: y } = point;
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return;
      const step = y < bounds.top + 16 ? -9 : y > bounds.bottom - 16 ? 9 : 0;
      if (step && (step < 0 ? list.scrollTop > 0 : list.scrollTop + list.clientHeight < list.scrollHeight)) {
        list.scrollTop += step;
        scroll = requestAnimationFrame(preview2);
      }
      target = hit();
      if (!target) return;
      const { peers } = target;
      target.element.dataset.insert = peers.indexOf(source) < peers.indexOf(target) ? "after" : "before";
    }
    window.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerId !== pointerId) return;
        if (!(e.buttons & 1) || !row.isConnected) return stop();
        if (!ignoreClick) {
          if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 5) return;
          ignoreClick = true;
          row.setPointerCapture(pointerId);
          row.dataset.moving = "";
          list.dataset.reordering = "";
        }
        point = e;
        preview2();
        e.stopPropagation();
      },
      capture
    );
    window.addEventListener(
      "pointerup",
      (e) => {
        if (e.pointerId !== pointerId) return;
        point = e;
        const drop = target && hit() === target ? target : void 0;
        stop();
        if (drop) move(source, drop);
      },
      capture
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
        ignoreClick = true;
        stop();
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      capture
    );
    const lost = (e) => {
      if (e.pointerId === pointerId) stop();
    };
    window.addEventListener("pointercancel", lost, capture);
    window.addEventListener("lostpointercapture", lost, capture);
    window.addEventListener("blur", stop, { signal: life.signal });
    window.addEventListener("resize", stop, capture);
    document.addEventListener("visibilitychange", stop, capture);
  }
  return { start: start2, add, keydown, cancel: () => cancelPress?.() };
}
var reorderCss = `
:is(.picker,.session-rail) [data-reorder]{cursor:grab;user-select:none}
[data-reorder]::before{content:"";width:7px;height:12px;flex:none;background:radial-gradient(currentColor 1px,transparent 1.2px) 0 0/4px 4px;opacity:.45}
[data-reorder]:hover::before{opacity:.92}
[data-reordering],[data-reordering] [data-reorder]{cursor:grabbing}
[data-reordering] [data-moving]{opacity:.5}
:is(.picker,.session-rail) [data-insert=before]{box-shadow:inset 0 2px var(--fg)}
:is(.picker,.session-rail) [data-insert=after]{box-shadow:inset 0 -2px var(--fg)}
`;

// editor/picker.ts
var collapsed = branchFolds();
function label(s) {
  const base = [s.project, s.workspace].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ") || "기타 작업 공간";
  return s.disambiguator ? base + " · " + s.disambiguator : base;
}
function sessionState(state) {
  return agentStatusLabel(state) ?? statusLabel(state);
}
var modes2 = {
  add: ["새 탭으로 세션 추가", "new-tab"],
  change: ["현재 탭의 세션 바꾸기", "change-session"],
  fill: ["세션 선택", "new-tab"],
  "add-pane": ["새 칸에 세션 선택", "add-pane"],
  "split-right": ["오른쪽 칸에 세션 선택", "split-right"],
  "split-down": ["아래 칸에 세션 선택", "split-down"]
};
function chatRow(s, { places, current }, pick) {
  const row = element("div", "result compact-agent-row worktree-agent-row-hover");
  const agent = formatAgentTypeLabel(s.agent);
  let name2 = title(s);
  const location2 = places.get(s.id) ?? "";
  if (s.id === current) {
    row.dataset.current = "true";
    row.setAttribute("aria-current", "true");
  }
  const line2 = element("span", "clip picker-content");
  function caption() {
    line2.replaceChildren(element("span", "picker-name", name2));
    if (agent && agent !== name2) line2.append(element("span", "picker-agent", " - " + agent));
  }
  caption();
  let session = s;
  row.onclick = () => pick(session);
  let status2 = agentStatusGlyph(s.state);
  row.append(status2, agentGlyph(s.agent), line2);
  if (pinned.has(s.id)) row.append(element("span", "picker-open", "고정"));
  if (location2) row.append(element("span", "picker-open", location2));
  let age;
  const time2 = element("span", "picker-age");
  function update(next) {
    const text2 = ago(next.updatedAt);
    const changed = session.state !== next.state;
    const renamed = session.title !== next.title;
    session = next;
    if (!renamed && !changed && text2 === age) return;
    if (renamed) {
      name2 = title(next);
      caption();
    }
    if (changed) {
      const fresh = agentStatusGlyph(next.state);
      row.replaceChild(fresh, status2);
      status2 = fresh;
    }
    if (age !== text2) {
      age = text2;
      time2.textContent = text2;
      if (!text2) time2.remove();
      else if (!time2.parentNode) row.append(time2);
    }
    const details = [pinned.has(s.id) && "고정", agent, sessionState(next.state), text2, location2].filter(Boolean).join(" · ");
    row.title = name2 + "\n" + label(next) + " · " + details;
    row.setAttribute("aria-label", name2 + " · " + details);
  }
  update(s);
  return { row, update };
}
function picker(sessions2, destination, pick, origin, partial2, closed, worktrees2, settings4, changeOrder, create) {
  const { mode, current, places } = destination;
  const tab = origin.closest(".pane")?.querySelector(".choose");
  const anchor = mode !== "add" && tab || origin;
  const restoreFocus = keepFocus(origin);
  const box = element("section", "picker");
  const [heading, action2] = modes2[mode];
  box.setAttribute("aria-label", heading);
  const caption = element("div", "picker-title", heading);
  caption.append(keys(action2));
  const header2 = element("div", "picker-search");
  const input = element("input");
  input.placeholder = "프로젝트, 워크트리, 채팅, 에이전트 검색";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", "세션 검색");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-haspopup", "tree");
  const sort = sessionOrderMenu(settings4.order, settings4.view, changeOrder, "picker");
  const close = button("닫기", "icon picker-close", "close");
  const list = element("div", "picker-list");
  list.id = "grid-session-options";
  list.setAttribute("role", "tree");
  list.setAttribute("aria-label", "세션 목록");
  input.setAttribute("aria-controls", list.id);
  header2.append(icon("search"), input, sort.node, close);
  box.append(caption, header2, list);
  const notice2 = element("div", "picker-partial", "일부 작업 공간의 세션이 목록에서 빠졌어요.");
  notice2.hidden = !partial2;
  box.append(notice2);
  const buildTree = () => orderedTree(sessions2, current, pinned, worktrees2, settings4.order, settings4.view);
  let tree = buildTree();
  const rows = /* @__PURE__ */ new Map();
  const ages = /* @__PURE__ */ new Map();
  const searchIndex = /* @__PURE__ */ new Map();
  function searchText(s) {
    const cached = searchIndex.get(s);
    if (cached !== void 0) return cached;
    const text2 = [
      label(s),
      title(s),
      s.agent,
      formatAgentTypeLabel(s.agent),
      sessionState(s.state),
      s.id
    ].join(" ").normalize().toLowerCase();
    searchIndex.set(s, text2);
    return text2;
  }
  let query = [];
  const temporary = /* @__PURE__ */ new Set();
  let cursor = -1;
  let navigated = false;
  const moveNotice = element("div", "picker-partial");
  moveNotice.setAttribute("role", "status");
  const move = manualList(list, (next) => {
    navigated = true;
    changeOrder(next);
  }, (message) => {
    moveNotice.textContent = message;
    box.append(moveNotice);
  });
  const choices2 = [];
  const events = new AbortController();
  const { signal } = events;
  const dismiss = (restore3 = true) => {
    if (signal.aborted) return;
    events.abort();
    move.cancel();
    sort.dispose();
    closed();
    box.remove();
    origin.setAttribute("aria-expanded", "false");
    if (restore3 && origin.isConnected) restoreFocus();
  };
  const launch = create && ((_, intent) => {
    if (signal.aborted || !origin.isConnected) return;
    dismiss(false);
    create(origin, intent);
  });
  if (launch) header2.prepend(projectButton(launch));
  function choose2(s) {
    if (signal.aborted) return;
    dismiss();
    pick(s);
  }
  function position2() {
    if (!anchor.isConnected) return dismiss(false);
    const rect = anchor.getBoundingClientRect();
    const { innerWidth: innerWidth2, innerHeight: innerHeight2 } = window;
    const margin = 6;
    const below = innerHeight2 - rect.bottom - 4 - margin;
    const above = rect.top - 4 - margin;
    const flip = below < 340 && above > below;
    const height = Math.min(430, Math.max(150, flip ? above : below), innerHeight2 - 2 * margin);
    const width = Math.min(pickerWidth, innerWidth2 - 2 * margin);
    box.style.width = width + "px";
    box.style.maxHeight = height + "px";
    box.style.left = Math.max(margin, Math.min(Math.round(rect.left), innerWidth2 - margin - width)) + "px";
    const offset = Math.max(
      margin,
      Math.min(
        Math.round(flip ? innerHeight2 - rect.top + 4 : rect.bottom + 4),
        innerHeight2 - height - margin
      )
    );
    box.style.top = flip ? "auto" : offset + "px";
    box.style.bottom = flip ? offset + "px" : "auto";
  }
  function highlight2(index, scroll = false, restoreTop) {
    if (!choices2.length) return;
    function selected(row2, on) {
      if (row2 instanceof HTMLButtonElement) row2.toggleAttribute("data-selected", on);
      else row2.ariaSelected = String(on);
    }
    if (choices2[cursor]) selected(choices2[cursor].row, false);
    cursor = (index + choices2.length) % choices2.length;
    const row = choices2[cursor].row;
    selected(row, true);
    input.setAttribute("aria-activedescendant", row.id);
    if (restoreTop !== void 0) list.scrollTop = restoreTop;
    if (scroll) {
      const bounds = list.getBoundingClientRect();
      const position3 = row.getBoundingClientRect();
      const inset = choices2[cursor].parent < 0 ? 0 : parseFloat(getComputedStyle(list).scrollPaddingTop);
      if (position3.top < bounds.top + inset) list.scrollTop -= bounds.top + inset - position3.top;
      else if (position3.bottom > bounds.bottom) list.scrollTop += position3.bottom - bounds.bottom;
    }
  }
  function add(row, parent2, key2) {
    const index = choices2.length;
    choices2.push({ row, parent: parent2, key: key2 });
    if (parent2 >= 0) choices2[parent2].child ??= index;
    row.id = list.id + "-" + index;
    if (!(row instanceof HTMLButtonElement)) {
      row.setAttribute("role", "treeitem");
      row.ariaSelected = "false";
    }
    row.onpointermove = () => {
      if (cursor !== index) {
        navigated = true;
        highlight2(index);
      }
    };
    row.onmousedown = (e) => e.preventDefault();
    return index;
  }
  function draw2(keep, preserveScroll = false, fromTop = false) {
    const folded = query.length ? temporary : collapsed.read(worktrees2);
    const scroll = keep ? list.scrollTop : 0;
    moveNotice.remove();
    move.start(settings4.order);
    cursor = -1;
    choices2.length = 0;
    rows.clear();
    ages.clear();
    input.removeAttribute("aria-activedescendant");
    const fragment = document.createDocumentFragment();
    list.classList.toggle("has-worktrees", !!worktrees2.length);
    let target = -1;
    let firstChat = -1;
    function toggle(key2) {
      collapsed.toggle(key2, folded, !!query.length);
      draw2(key2);
      input.focus({ preventScroll: true });
    }
    function markCurrent(row, index) {
      row.setAttribute("aria-current", "true");
      row.append(element("span", "picker-open", "현재"));
      if (!query.length && mode !== "add") target = index;
    }
    function groupFor(heading2, group2) {
      group2.id = heading2.id + "-group";
      group2.setAttribute("role", "group");
      heading2.setAttribute("aria-owns", group2.id);
    }
    const targets = launch && projectTargets(worktrees2);
    for (const project of tree) {
      const lines3 = projectLines(project, query, searchText, folded);
      if (!lines3.length) continue;
      const frame2 = element("div", "picker-project");
      if (project.ungrouped && fragment.childElementCount)
        frame2.append(element("div", "lineage-other", "다른 세션"));
      fragment.append(frame2);
      let group2 = frame2;
      let projectIndex = -1;
      if (!project.ungrouped) {
        const heading2 = element("div", "picker-heading");
        const expanded = !folded.has(project.key);
        projectIndex = add(heading2, -1, project.key);
        heading2.setAttribute("aria-level", "1");
        heading2.ariaExpanded = String(expanded);
        heading2.ariaLabel = heading2.title = project.name;
        heading2.append(
          worktrees2.length || project.key === "working:" ? projectMark(project) : glyph(
            "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
            "picker-folder"
          )
        );
        const arrow = element("span", "picker-chevron");
        arrow.append(icon("swap"));
        heading2.append(element("span", "clip", project.name));
        if (!expanded && project.current) markCurrent(heading2, projectIndex);
        heading2.append(arrow);
        heading2.onclick = () => toggle(project.key);
        frame2.append(creationHeading(heading2, project, launch, targets));
        move.add(heading2, "projects", project, tree);
        if (!expanded) continue;
        group2 = element("div", "picker-group");
        groupFor(heading2, group2);
        frame2.append(group2);
      }
      const level = project.ungrouped ? 1 : 2;
      const parents = [projectIndex];
      const badges = /* @__PURE__ */ new Map();
      for (const line2 of lines3) {
        const { depth, item, chats, branchKey } = line2;
        const card = workspaceCard(line2, folded, toggle, "picker", ages, launch);
        const row = card.heading;
        group2.append(card.row);
        row.setAttribute("aria-level", String(depth + level));
        if (!line2.count && !chats.length && !card.emptyChat) {
          row.setAttribute("role", "treeitem");
          row.ariaDisabled = "true";
          continue;
        }
        move.add(row, "workspaces", item, line2.parent?.item.branches ?? project.children);
        const index = add(row, parents[depth], item.key);
        choices2[index].emptyChat = card.emptyChat;
        const parentBadge = badges.get(parents[depth]);
        if (parentBadge !== void 0) choices2[parentBadge].child ??= index;
        parents[depth + 1] = index;
        const direct = chats.some((s) => s.id === current);
        if (direct) card.panel.dataset.current = "true";
        if (direct && !card.expanded || !direct && item.current && folded.has(branchKey))
          markCurrent(row, index);
        if (card.badge) {
          card.badge.tabIndex = -1;
          card.badge.onmousedown = (e) => e.preventDefault();
          if (chats.length) badges.set(index, add(card.badge, index, branchKey));
          else if (keep === branchKey) keep = item.key;
        }
        if (!card.expanded || !chats.length) continue;
        groupFor(row, card.group);
        for (const s of chats) {
          const view = chatRow(s, destination, choose2);
          rows.set(s.id, view);
          const chat = view.row;
          chat.setAttribute("aria-level", String(depth + level + 1));
          move.add(chat, "chats", s, item.children);
          const chatIndex = add(chat, index, s.id);
          if (firstChat < 0) firstChat = chatIndex;
          const start2 = mode === "change" ? s.id === current : target < 0 && !places.has(s.id);
          if (!query.length && start2) target = chatIndex;
          card.group.append(chat);
        }
      }
    }
    if (!choices2.length) {
      const empty = element(
        "div",
        "picker-empty",
        sessions2.length || query.length ? "검색 결과가 없습니다." : launch ? "프로젝트를 추가해 새 채팅을 시작하세요." : "Orca에서 채팅을 먼저 시작하세요."
      );
      empty.setAttribute("role", "status");
      fragment.append(empty);
    }
    list.replaceChildren(fragment);
    const prior = keep ? choices2.findIndex((choice) => choice.key === keep) : -1;
    highlight2(
      prior >= 0 ? prior : target >= 0 && !fromTop ? target : Math.max(0, firstChat),
      !fromTop && (!preserveScroll || prior < 0),
      fromTop ? 0 : scroll
    );
  }
  close.onclick = () => dismiss();
  input.oninput = () => {
    temporary.clear();
    query = terms(input.value);
    navigated = false;
    draw2(void 0, false, settings4.order.workingFirst);
  };
  function update(latest, incomplete, catalogue, next) {
    if (signal.aborted) return;
    if (notice2.hidden !== !incomplete) notice2.hidden = !incomplete;
    const changedOrder = settings4.order !== next.order;
    if (settings4 !== next) sort.update(next.order, next.view);
    const unchanged = settings4 === next && catalogue === worktrees2 && latest.length === sessions2.length && latest.every((s, i) => {
      const before = sessions2[i];
      return before.state === s.state && before.updatedAt === s.updatedAt && before.ownerToken === s.ownerToken && sameSessionLabels(before, s);
    });
    if (!unchanged) {
      const prior = tree;
      const sameMode = !!worktrees2.length === !!catalogue.length;
      sessions2 = latest;
      worktrees2 = catalogue;
      settings4 = next;
      tree = buildTree();
      searchIndex.clear();
      if (changedOrder) {
        const keep = navigated || document.activeElement === input ? choices2[cursor]?.key : void 0;
        return draw2(keep, false, !keep);
      }
      if (!sameMode || !sameTreeRows(prior, tree, query.length ? "searchByState" : "patchTitles"))
        return draw2(choices2[cursor]?.key, true);
    }
    updateAges(ages, worktrees2);
    for (const s of sessions2) rows.get(s.id)?.update(s);
  }
  box.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      dismiss();
      return;
    }
    const choice = choices2[cursor];
    if (e.target === input && move.keydown(e, choice?.row)) return;
    if (e.target !== input || !choice || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const expanded = choice.row.getAttribute("aria-expanded");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      navigated = true;
      highlight2(cursor + (e.key === "ArrowDown" ? 1 : -1), true);
    } else if (e.key === "Enter" || e.key === " " && expanded !== null && !input.value) {
      e.preventDefault();
      if (e.repeat) return;
      if (choice.emptyChat) {
        if (e.isTrusted) choice.emptyChat();
      } else choice.row.click();
    } else if (!input.value && e.key === "ArrowLeft") {
      navigated = true;
      e.preventDefault();
      if (expanded === "true") choice.row.click();
      else if (choice.parent >= 0) highlight2(choice.parent, true);
    } else if (!input.value && e.key === "ArrowRight") {
      navigated = true;
      e.preventDefault();
      if (expanded === "false") choice.row.click();
      else if (expanded === "true" && choice.child !== void 0) highlight2(choice.child, true);
    }
  };
  function outside(e) {
    const target = e.target;
    if (!(target instanceof Element) || target.closest(".creation-menu")) return;
    if (!box.contains(target) && !origin.contains(target)) dismiss(false);
  }
  for (const type of ["pointerdown", "focusin"])
    document.addEventListener(type, outside, { capture: true, signal });
  window.addEventListener("resize", position2, { signal });
  document.addEventListener(
    "scroll",
    (e) => {
      if (e.target instanceof Node && e.target.contains(anchor)) position2();
    },
    { capture: true, signal }
  );
  origin.setAttribute("aria-haspopup", "tree");
  origin.setAttribute("aria-expanded", "true");
  document.body.append(box);
  position2();
  draw2(void 0, false, settings4.order.workingFirst);
  input.focus({ preventScroll: true });
  return { dismiss, update };
}
var pickerCss = `
.picker{--fg:var(--orca-foreground,light-dark(#0a0a0a,#f0f0f0));--muted:var(--orca-muted-foreground,light-dark(#696969,#acacac));--tree-bg:var(--orca-worktree-sidebar,light-dark(#f5f5f5,#2a2a2a));--tree-fg:var(--orca-worktree-sidebar-foreground,var(--fg));--tree-hover:var(--orca-worktree-sidebar-accent,light-dark(#eaeaea,#353535));--tree-focus:light-dark(color-mix(in srgb,var(--tree-fg) 12%,var(--orca-sidebar-accent,var(--tree-bg))),color-mix(in srgb,var(--orca-accent,#404040) 70%,transparent));position:fixed;z-index:90;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--orca-worktree-sidebar-border,var(--line));border-radius:10px;background:var(--tree-bg);color:var(--tree-fg);box-shadow:0 6px 24px #0002,0 1px 3px #0001;font:13px/1.5 var(--app-font);letter-spacing:.01rem}
.picker-title{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;padding:7px 9px 1px 12px;font-size:12px;font-weight:600}
.picker-search{display:flex;align-items:center;gap:7px;flex:none;padding:6px 8px 6px 12px;border-bottom:1px solid var(--line);color:var(--muted)}
.picker-search input{min-width:0;flex:1;height:26px;padding:0;background:transparent;color:var(--fg);border:0;outline:none;font:inherit}
.picker-list{overflow:auto;scroll-padding-top:28px;min-height:0;padding:1px 4px 0;overscroll-behavior:contain;scrollbar-width:thin;user-select:none}
.picker-project+.picker-project{margin-top:4px}
.picker-heading{display:flex;align-items:center;gap:6px;cursor:pointer;line-height:20px;border-radius:8px}
.picker-heading>.clip{flex:1}
:is(.picker-project,.project-controls)>.picker-heading{background:var(--tree-bg);height:28px;padding:0 4px 0 10px;font-weight:600;line-height:16px}
.picker-project>.picker-heading{position:sticky;top:-1px;z-index:1}
.picker-list.has-worktrees{scroll-padding-top:34px}
.has-worktrees .picker-heading{height:34px;margin-bottom:2px}
.has-worktrees .picker-heading[aria-expanded=true]:not(:hover,[aria-selected=true]) .picker-chevron{visibility:hidden}
.picker-heading .picker-folder{width:14px;height:14px;margin:0 1px;stroke-width:2}
.picker-chevron{display:flex;align-items:center;justify-content:center;flex:none;width:20px;height:20px;border-radius:8px;color:color-mix(in srgb,var(--muted) 80%,transparent)}
.picker-chevron svg{width:12px;height:12px;stroke-width:2}
.picker-heading[aria-expanded=false] .picker-chevron svg{transform:rotate(-90deg)}
.picker-heading:hover .picker-chevron,.picker-heading[aria-selected=true] .picker-chevron{background:var(--tree-hover);color:var(--tree-fg)}
.picker-heading[aria-selected=true]{background:var(--tree-hover)}
.picker .result{display:flex;align-items:center;gap:4px;min-width:0;cursor:pointer;padding:0 4px;height:24px;border-radius:6px;color:var(--muted);font-size:11px;line-height:1}
.picker .result:hover{background:var(--tree-hover)}
.picker .result:is([data-current],[aria-selected=true]){background:var(--tree-focus)}
.picker .result[aria-selected=true]:not([data-current]){box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tree-fg) 12%,transparent)}
.picker-name{color:color-mix(in oklab,var(--fg) 80%,transparent)}
.picker .result:is([data-current],[aria-selected=true]) .picker-name{color:var(--fg)}
.picker-content{flex:1}
.picker .result:is([data-current],[aria-selected=true]) .picker-agent{color:color-mix(in oklab,var(--fg) 80%,transparent)}
.picker-open,.picker-age{flex:none;white-space:nowrap;font-size:10px;line-height:14px;font-variant-numeric:tabular-nums}
.picker-age{min-width:24px;text-align:right;color:color-mix(in oklab,var(--muted) 85%,transparent)}
.picker .result:is([data-current],[aria-selected=true]) :is(.picker-open,.picker-age){color:color-mix(in oklab,var(--fg) 80%,transparent)}
@media(max-width:260px){.picker-age{display:none}}
@container (width < 170px){.picker-age,.picker-agent{display:none}.picker .result{gap:2px}}
@container (width < 125px){.picker .result .picker-open{display:none}}
.picker-partial{padding:6px 10px;border-top:1px solid var(--line);font-size:11px;color:var(--muted)}
@media(max-height:240px){.picker-title{display:none}}
@media(max-height:175px){.picker .picker-list{scroll-padding-top:0}.picker-project>.picker-heading{position:static}.picker-search{padding-block:2px}.picker-partial{padding-block:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
.picker-empty{padding:26px 10px;text-align:center;color:var(--muted);font-size:12px}
`;

// editor/creation.ts
import { agentGlyph as agentGlyph2 } from "./native-picker.mjs";
var errors = /* @__PURE__ */ new Map([
  ["invalid_params", "입력한 이름과 설정을 확인하세요."],
  ["invalid_path", "폴더 경로와 접근 권한을 확인하세요."],
  ["invalid_url", "저장소의 Git URL을 확인하세요. 비밀번호나 토큰은 넣을 수 없어요."],
  ["already_exists", "같은 이름이나 경로가 이미 있어요. 다른 이름이나 폴더를 선택하세요."],
  ["git_identity", "Git 사용자 이름과 이메일을 설정한 뒤 다시 시도하세요."],
  ["git_init", "Git 저장소를 초기화하지 못했어요. 생성된 폴더를 확인하세요."],
  ["conflict", "대상이 바뀌었거나 시간이 지났어요. 목록에서 다시 선택하세요."],
  ["not_permitted", "이 작업을 사용할 수 없어요. 프로젝트와 Orca의 플러그인 권한을 확인하세요."],
  ["rate_limited", "요청이 많아요. 잠시 뒤 다시 시도하세요."],
  ["unavailable", "Orca에 연결할 수 없어요. 잠시 뒤 다시 시도하세요."],
  ["timeout", "응답 시간이 지났어요. 목록에서 결과를 확인하세요."]
]);
var folderIcon = "M3 6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z";
function openCreation(anchor, intent, events) {
  if (!events.canRun() || document.querySelector("dialog[open]")) return;
  const dialog = element("dialog", "creation-dialog");
  const restore3 = keepFocus(anchor);
  const header2 = element("header");
  const title2 = element("strong");
  title2.id = "creation-title";
  dialog.setAttribute("aria-labelledby", title2.id);
  const close = button("닫기", "icon", "close");
  const context = element("div", "creation-target");
  const body = element("div", "creation-body");
  const status2 = element("div", "creation-status");
  const error = element("div", "creation-error");
  status2.setAttribute("role", "status");
  error.setAttribute("role", "alert");
  const done = button("완료", "creation-done");
  done.hidden = true;
  header2.append(title2, close);
  dialog.append(header2, context, body, status2, error, done);
  const controller = new AbortController();
  let pending = false;
  let composing = false;
  function dismiss(focus2 = true) {
    if (!dialog.open) return;
    controller.abort();
    dialog.close();
    dialog.remove();
    if (focus2) restore3();
  }
  close.onclick = done.onclick = () => dismiss();
  dialog.oncancel = (e) => {
    e.preventDefault();
    if (!composing && !close.disabled) dismiss();
  };
  dialog.addEventListener("compositionstart", () => composing = true);
  dialog.addEventListener("compositionend", () => composing = false);
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (e.defaultPrevented || e.isComposing || composing || e.keyCode === 229) return;
    if (e.repeat && e.key === "Enter") return e.preventDefault();
    const choices2 = body.querySelector(".creation-projects,.creation-agents");
    if (!choices2 || pending) return;
    const rows = Array.from(choices2.querySelectorAll("button:not([hidden])"));
    const index = rows.indexOf(document.activeElement);
    const search = e.target instanceof HTMLInputElement;
    if (!rows.length || index === -1 && !search) return;
    const down = e.key === "ArrowDown" || search && e.key === "Enter";
    if (!down && e.key !== "ArrowUp") return;
    e.preventDefault();
    const field2 = body.querySelector("input");
    if (index === 0 && !down && field2) return field2.focus();
    const next = index + (down ? 1 : -1);
    rows[search && !down ? rows.length - 1 : (next + rows.length) % rows.length].focus();
  };
  dialog.onpointerdown = (e) => {
    if (e.target !== dialog || close.disabled || e.button !== 0) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      dismiss();
  };
  function action2(name2, fn, css = "") {
    const b = button(name2, css);
    b.onclick = (e) => {
      if (e.isTrusted && e.detail < 2 && !pending && dialog.open && b.isConnected) fn();
    };
    return b;
  }
  function show(heading, target = "") {
    title2.textContent = heading;
    context.textContent = target;
    body.onkeydown = null;
    body.replaceChildren();
    error.textContent = "";
    dialog.scrollTop = 0;
  }
  function current() {
    if (dialog.open && dialog.isConnected && events.canRun()) return true;
    dismiss(false);
    return false;
  }
  async function request2(input) {
    if (!current()) throw { code: "conflict" };
    const long = input.action === "chooseFolder" || input.action === "project" && input.project.mode === "clone";
    const write2 = input.action === "project" || input.action === "worktree" || input.action === "chat";
    close.disabled = done.disabled = write2;
    frameBudget.spend();
    const answer = await orca.plugin.request("grid.creation", input, {
      signal: controller.signal,
      timeoutMs: long ? 12e4 : write2 ? 9e4 : 25e3
    });
    if (!current()) throw { code: "conflict" };
    return answer;
  }
  async function run(message, task) {
    if (pending || !dialog.open) return;
    const prior = document.activeElement;
    pending = body.inert = true;
    status2.textContent = message;
    error.textContent = "";
    try {
      await task();
    } catch (reason) {
      if (!current()) return;
      const code = reason?.code ?? "";
      const uncertain = close.disabled && (!errors.has(code) || code === "timeout" || code === "unavailable");
      if (uncertain || code === "conflict" || body.querySelector(".creation-agents")) {
        body.onkeydown = null;
        body.replaceChildren();
        done.hidden = false;
        if (uncertain || code === "conflict") void events.refresh().catch(() => {
        });
      }
      error.textContent = uncertain ? "결과를 확인하지 못했어요. 다시 만들기 전에 목록을 확인하세요." : errors.get(code) ?? "작업을 완료하지 못했어요. 대상과 설정을 확인하세요.";
    } finally {
      pending = body.inert = close.disabled = done.disabled = false;
      status2.textContent = "";
      if (current()) {
        const first = body.querySelector("input:not(:disabled),button:not(:disabled)");
        const target = prior instanceof HTMLElement && body.contains(prior) ? prior : first;
        (target ?? (done.hidden ? close : done)).focus({ preventScroll: true });
      }
    }
  }
  async function agents(workspaceId, token) {
    const result = await request2({ action: "agents", workspaceId, ...token ? { token } : {} });
    if (!("agents" in result)) throw { code: "unavailable" };
    if (!dialog.open) return;
    const choices2 = result.agents.slice().sort((a, b) => Number(b.default) - Number(a.default));
    if (!choices2.length) {
      body.append(element("p", "", "이 작업 공간에서 새 채팅을 시작할 수 있는 에이전트가 없어요."));
      return;
    }
    const list = element("div", "creation-agents");
    for (const agent of choices2) {
      const row = action2(agent.name, () => {
        void run("새 채팅을 여는 중…", async () => {
          const answer = await request2({ action: "chat", workspaceId, token: result.token, agent: agent.id });
          if (!("created" in answer)) throw { code: "action_failed" };
          dismiss(false);
          await events.created(answer.created).catch(() => events.notify("세션 목록에서 새 채팅을 선택하세요."));
        });
      });
      row.dataset.agent = agent.id;
      row.replaceChildren(agentGlyph2(agent.id), element("span", "clip", agent.name));
      if (agent.default) row.append(element("small", "", "기본"));
      list.append(row);
    }
    if (choices2.length > 5) {
      const search = element("input");
      search.placeholder = "에이전트 검색";
      search.ariaLabel = search.placeholder;
      const empty = element("p", "", "검색 결과가 없습니다.");
      empty.hidden = true;
      search.oninput = () => {
        const query = search.value.trim().toLowerCase();
        for (const row of list.querySelectorAll("button"))
          row.hidden = !(row.title + " " + row.dataset.agent).toLowerCase().includes(query);
        empty.hidden = !!list.querySelector("button:not([hidden])");
      };
      body.append(search);
      list.append(empty);
    }
    body.append(list);
  }
  async function created(result) {
    if (!("name" in result)) throw { code: "action_failed" };
    if (!dialog.open) return;
    show("새 채팅", result.name);
    done.hidden = close.disabled = done.disabled = false;
    status2.textContent = "작업 공간을 불러오는 중…";
    void events.refresh(result.workspaceId).catch(() => {
    });
    if (result.workspaceId) {
      context.textContent = result.name + " · 생성 완료";
      await agents(result.workspaceId, result.selection);
    } else {
      title2.textContent = "생성 완료";
      body.append(element("p", "", "세션 목록에서 작업 공간을 선택하세요."));
    }
  }
  function field(name2, label2, value = "") {
    const group2 = element("div", "creation-field");
    const input = element("input");
    input.id = "creation-" + name2;
    input.name = name2;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = value;
    const caption2 = element("label", "", label2);
    caption2.htmlFor = input.id;
    group2.append(caption2, input);
    body.append(group2);
    return input;
  }
  function submit(label2, fields2, create) {
    const commit = () => {
      if (!apply.disabled && !composing) void run(label2 + " 중…", create);
    };
    const apply = action2(label2, commit, "creation-submit");
    const update = () => {
      apply.disabled = fields2.some((f) => !f.value.trim());
    };
    for (const input of fields2) input.addEventListener("input", update);
    body.onkeydown = (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type === "text" && e.key === "Enter" && e.isTrusted && !composing && !e.isComposing && !e.repeat && e.keyCode !== 229) {
        e.preventDefault();
        commit();
      }
    };
    const actions2 = element("div", "creation-actions");
    actions2.append(action2("취소", () => dismiss()), apply);
    body.append(actions2);
    update();
    return update;
  }
  function project(mode, choose2 = false) {
    const label2 = mode === "new" ? "새 프로젝트 만들기" : mode === "clone" ? "URL에서 복제" : "폴더 추가";
    show(label2);
    void run("프로젝트 설정을 불러오는 중…", async () => {
      const defaults = await request2({ action: "projectInfo" });
      if (!("parentPath" in defaults)) throw { code: "unavailable" };
      if (!dialog.open) return;
      let token = defaults.token;
      async function grant() {
        if (token) return token;
        const result = await request2({ action: "projectInfo" });
        if (!("parentPath" in result)) throw { code: "unavailable" };
        return token = result.token;
      }
      if (!defaults.git && mode === "clone") {
        body.append(element("p", "", "저장소를 복제하려면 Git을 설치하세요."));
        return;
      }
      const url = mode === "clone" ? field("url", "Git URL") : void 0;
      if (url) url.placeholder = "https://github.com/owner/repo.git";
      const name2 = mode === "existing" ? void 0 : field("name", mode === "new" ? "프로젝트 이름" : "폴더 이름");
      if (name2) name2.maxLength = 128;
      if (url && name2) {
        let suggestion = "";
        url.oninput = () => {
          if (!name2.value || name2.value === suggestion) {
            suggestion = url.value.trim().replace(/\/+$/, "").split(/[/:]/).pop().replace(/\.git$/i, "");
            name2.value = suggestion;
          }
        };
      }
      const git = element("input");
      if (mode === "new") {
        const kinds2 = element("div", "creation-kinds");
        kinds2.ariaLabel = "프로젝트 유형";
        kinds2.setAttribute("role", "radiogroup");
        for (const value of ["git", "folder"]) {
          const item = element("label");
          const radio = value === "git" ? git : element("input");
          radio.type = "radio";
          radio.name = "kind";
          radio.value = value;
          radio.checked = defaults.git === (value === "git");
          radio.disabled = value === "git" && !defaults.git;
          item.append(radio, value === "git" ? "Git 저장소" : "폴더");
          kinds2.append(item);
        }
        body.append(kinds2);
      }
      const existing = mode === "existing";
      const path = existing ? field("path", "폴더 경로") : field("parentPath", "상위 폴더", defaults.parentPath);
      path.placeholder = "~/Projects";
      const browse = action2("폴더 선택", () => void run("폴더를 선택하세요.", pick), "creation-browse");
      browse.replaceChildren(glyph(folderIcon));
      path.parentElement.append(browse);
      async function pick() {
        const result = await request2({ action: "chooseFolder", token: await grant() });
        if ("path" in result && result.path) {
          path.value = result.path;
          update();
        }
      }
      const fields2 = [path];
      if (name2) fields2.push(name2);
      if (url) fields2.push(url);
      const update = submit(mode === "new" ? "프로젝트 생성" : mode === "clone" ? "복제" : "프로젝트 추가", fields2, async () => {
        const project2 = mode === "existing" ? { mode, path: path.value.trim() } : mode === "clone" ? { mode, url: url.value.trim(), parentPath: path.value.trim(), name: name2.value.trim() } : { mode, name: name2.value.trim(), kind: git.checked ? "git" : "folder", parentPath: path.value.trim() };
        const current2 = await grant();
        token = "";
        await created(await request2({ action: "project", token: current2, project: project2 }));
      });
      if (choose2) await pick();
    });
  }
  async function worktree({ kind, workspace: workspace2 }) {
    const { workspaceId } = workspace2;
    const folder = workspace2.creation === "folder";
    const child = kind === "child";
    const noun = folder ? "워크스페이스" : "워크트리";
    show("새 " + (child ? "하위 " : "") + noun, caption(workspace2));
    async function grant(token) {
      const result = await request2({ action: "worktreeInfo", workspaceId, ...token ? { token } : {} });
      if (!("token" in result)) throw { code: "unavailable" };
      return result;
    }
    let permit = await grant();
    let used = false;
    if (!dialog.open) return;
    const name2 = field("name", noun + " 이름");
    name2.maxLength = 128;
    const base = folder ? void 0 : field("baseBranch", "기준 브랜치");
    if (base) base.placeholder = child && "branch" in permit && permit.branch || "기본 브랜치";
    submit(noun + " 생성", [name2], async () => {
      if (used) {
        if (!("retry" in permit) || !permit.retry) throw { code: "conflict" };
        permit = await grant(permit.retry);
      }
      used = true;
      const branch = base?.value.trim();
      await created(await request2({
        action: "worktree",
        token: permit.token,
        workspaceId,
        child,
        name: name2.value.trim(),
        ...branch ? { baseBranch: branch } : {}
      }));
    });
  }
  function caption(workspace2) {
    return [.../* @__PURE__ */ new Set([workspace2.project, workspace2.workspace])].filter(Boolean).join(" / ");
  }
  document.body.append(dialog);
  dialog.showModal();
  if (intent.kind === "project") {
    show("프로젝트 추가");
    const menu = element("div", "creation-projects");
    for (const [mode, name2, path] of [
      ["existing", "폴더 찾아보기…", folderIcon],
      ["clone", "URL에서 복제…", "M8 14l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M16 10l2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0M7 17 17 7"],
      ["new", "새 프로젝트 만들기…", "M12 5v14M5 12h14"]
    ]) {
      const row = action2(name2, () => project(mode, mode === "existing"));
      row.prepend(glyph(path));
      menu.append(row);
    }
    const direct = action2("경로 직접 입력", () => project("existing"), "creation-direct");
    body.append(menu, direct);
    menu.querySelector("button").focus();
  } else if (intent.kind === "chat") {
    show("새 채팅", caption(intent.workspace));
    void run("에이전트를 불러오는 중…", () => agents(intent.workspace.workspaceId));
  } else {
    void run("작업 공간을 불러오는 중…", () => worktree(intent));
  }
}
var creationCss = `
.creation-dialog{width:min(398px,calc(100vw - 20px));max-width:none;max-height:calc(100vh - 20px);overflow:auto;margin:auto;padding:14px;border:1px solid var(--line);color:var(--fg);background:var(--orca-popover,var(--bg));border-radius:12px;box-shadow:0 8px 36px #0002;word-break:keep-all;overflow-wrap:anywhere}
.creation-dialog::backdrop{background:rgb(0 0 0/.25)}
.creation-dialog header,.creation-actions,.creation-kinds,.creation-kinds label{display:flex;align-items:center;gap:8px}
.creation-dialog header{justify-content:space-between;font-size:14px}
.creation-dialog .creation-target:not(:empty),.creation-dialog small,.creation-dialog p,.creation-direct,.creation-status,.creation-error{font-size:12px;color:var(--muted);line-height:1.5}
.creation-target:not(:empty){margin-top:3px}
.creation-body,.creation-projects,.creation-agents{display:flex;flex-direction:column;gap:4px}
.creation-body:not(:empty),.creation-error:not(:empty),.creation-status:not(:empty){margin-top:12px}
.creation-body[inert]{opacity:.62}
.creation-dialog .creation-error{color:var(--danger)}
.creation-dialog :is(.creation-projects,.creation-agents) button{justify-content:flex-start;gap:9px;min-height:32px;padding-inline:8px}
.creation-dialog .creation-direct{align-self:flex-start}
.creation-agents small{margin-left:auto}
.creation-agents>button>svg{width:16px;height:16px}
.creation-dialog input:not([type=radio]){width:100%;min-width:0;height:32px;padding:5px 9px;border:1px solid var(--line);border-radius:7px;background:var(--bg)}
.creation-dialog input:focus-visible{outline:1px solid var(--accent);outline-offset:1px}
.creation-field{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px;margin-bottom:6px}
.creation-field input:last-child{grid-column:1/-1}
.creation-field label{grid-column:1/-1;font-size:12px;font-weight:500}
.creation-dialog .creation-browse{width:32px;border:1px solid var(--line);color:var(--muted)}
.creation-kinds{flex-wrap:wrap;gap:16px;margin:0 0 8px}
.creation-kinds label{gap:5px;cursor:pointer}
.creation-kinds input[type=radio]{appearance:auto;margin:0;accent-color:var(--accent)}
.creation-kinds label:has(:disabled){opacity:.5;cursor:default}
.creation-actions{margin-top:6px;justify-content:flex-end;flex-wrap:wrap}
.creation-dialog .creation-done{float:right;margin-top:10px}
.creation-dialog :is(.creation-submit,.creation-done){padding:6px 14px;background:var(--accent);color:var(--orca-primary-foreground,var(--bg));font-weight:500}
.creation-dialog :is(.creation-submit,.creation-done):enabled:hover{color:var(--orca-primary-foreground,var(--bg));background:color-mix(in srgb,var(--accent) 90%,var(--bg))}
`;

// editor/rail.ts
function createRail(pick, close, refresh, sessionFor, removed, changeOrder, create) {
  const node = element("aside", "session-rail");
  node.setAttribute("aria-label", "그리드 세션");
  const header2 = element("div", "rail-head");
  const target = element("span", "rail-target");
  target.setAttribute("aria-live", "polite");
  const targetText = document.createTextNode("");
  target.append(targetText);
  const collapse = button("세션 목록 접기", "icon", "close");
  showKey(collapse, "session-list");
  collapse.onclick = close;
  const reopenButton = button("방금 뺀 것 되돌리기", "icon rail-reopen");
  showKey(reopenButton, "restore");
  reopenButton.replaceChildren(glyph("M3 12a9 9 0 1 1 3 7M3 5v7h6M12 7v5l4 2"));
  reopenButton.hidden = true;
  reopenButton.onclick = (e) => {
    if (e.isTrusted) removed.restore();
  };
  header2.append(icon("grid"), element("span", "", "그리드"), target, reopenButton, collapse);
  const field = element("div", "rail-search");
  const search = element("input");
  search.autocomplete = "off";
  search.spellcheck = false;
  search.placeholder = "세션 검색";
  search.setAttribute("aria-label", "그리드 세션 검색");
  const list = element("div", "rail-list");
  list.id = "grid-rail-list";
  search.setAttribute("aria-controls", list.id);
  let settings4 = initialSettings;
  const sort = sessionOrderMenu(settings4.order, settings4.view, changeOrder, "rail");
  const move = manualList(list, changeOrder, notify);
  field.append(icon("search"), search, sort.node);
  const addProject = create && projectButton(create);
  if (addProject) field.append(addProject);
  const notice2 = element("div", "rail-notice");
  notice2.setAttribute("role", "status");
  notice2.hidden = true;
  node.append(header2, field, list, notice2);
  let partial2 = false;
  let timer;
  function notify(message = "") {
    clearTimeout(timer);
    notice2.textContent = message || (partial2 ? "일부 작업 공간의 세션이 목록에서 빠졌어요." : "");
    notice2.hidden = !notice2.textContent;
    if (message) timer = setTimeout(() => notify(), 5500);
  }
  let sessions2 = [];
  let worktrees2 = [];
  let tree = [];
  const ages = /* @__PURE__ */ new Map();
  function useTree({ order, view }, catalogue) {
    return !!(catalogue.length || view.sortBy || view.groupBy || view.projectOrderBy || order.workingFirst || order.sortBy !== "orca" || order.groupBy !== "orca" || order.projectOrderBy !== "orca");
  }
  let grouped = false;
  const collapsed2 = branchFolds();
  const temporary = /* @__PURE__ */ new Set();
  let board2 = { version: 1, slots: [], splits: {} };
  let active3 = 0;
  let writable = false;
  let rows = /* @__PURE__ */ new Map();
  let groups = /* @__PURE__ */ new Map();
  const visible = [];
  const positions = /* @__PURE__ */ new Map();
  function show(item) {
    positions.set(item.row, visible.length);
    visible.push(item);
  }
  const empty = element("div", "picker-empty");
  empty.setAttribute("role", "status");
  let sending2 = /* @__PURE__ */ new Set();
  let dirty2 = true;
  let loadingPins = true;
  let pinning = Promise.resolve();
  function busy() {
    const id = board2.slots[active3];
    return !!id && sending2.has(id);
  }
  function refreshPins(value) {
    const next = readPinned(value);
    if (next.size === pinned.size && [...next].every((id) => pinned.has(id))) return;
    pinned.clear();
    for (const id of next) pinned.add(id);
    dirty2 = true;
    if (!node.hidden) draw2();
  }
  void orca.storage.get(pinKey).then(refreshPins).catch(() => {
  }).finally(() => {
    loadingPins = false;
  });
  async function setPin(id, enabled, current) {
    if (loadingPins) throw Error("busy");
    const stored = await orca.storage.get(pinKey);
    if (!current()) throw { code: "conflict" };
    const next = readPinned(stored);
    if (next.has(id) === enabled) return refreshPins(stored);
    if (!enabled) next.delete(id);
    else if (next.size >= 128) {
      notify("Grid에 고정한 채팅을 먼저 해제하세요.");
      return;
    } else next.add(id);
    const data = JSON.stringify([...next]);
    await orca.storage.set(pinKey, data);
    refreshPins(data);
  }
  let marked = /* @__PURE__ */ new Set();
  let markedWritable = false;
  function markSlots(redraw = false) {
    const text2 = active3 + 1 + "번 칸";
    if (targetText.data !== text2) targetText.data = text2;
    const unavailable = !removed.available();
    if (reopenButton.hidden !== unavailable) reopenButton.hidden = unavailable;
    if (reopenButton.disabled !== !writable) reopenButton.disabled = !writable;
    const places = placeNames(board2, active3);
    function markRow({ id, row, mark, markText, more, add }) {
      const marker = places.get(id) ?? "";
      const unassigned = !marker;
      const current = id === board2.slots[active3];
      const menuDisabled = !writable || sending2.has(id);
      if (row.ariaCurrent !== String(current)) row.ariaCurrent = String(current);
      if (row.disabled !== !writable) row.disabled = !writable;
      if (more.disabled !== menuDisabled) more.disabled = menuDisabled;
      if (add.hidden === unassigned) add.hidden = !unassigned;
      if (add.disabled !== !writable) add.disabled = !writable;
      if (mark.hidden !== unassigned) mark.hidden = unassigned;
      if (markText.data !== marker) markText.data = marker;
    }
    const next = /* @__PURE__ */ new Set([...sending2, ...places.keys()]);
    if (redraw || markedWritable !== writable) visible.forEach(markRow);
    else {
      for (const id of next) marked.add(id);
      for (const id of marked) {
        const item = rows.get(id);
        if (item) markRow(item);
      }
    }
    marked = next;
    markedWritable = writable;
  }
  function makeRow(id) {
    const wrap = element("div", "rail-row");
    const row = element("button", "rail-session");
    row.type = "button";
    const mark = element("span", "rail-mark");
    const markText = document.createTextNode("");
    mark.append(markText);
    const indicator = element("span", "dot");
    indicator.setAttribute("role", "img");
    const caption = element("span", "clip");
    row.replaceChildren(indicator, caption, mark);
    const more = button("", "icon rail-more");
    more.replaceChildren(glyph("M5 12h.01M12 12h.01M19 12h.01"));
    more.setAttribute("aria-haspopup", "dialog");
    const add = button("", "icon rail-add", "plus");
    wrap.append(row, add, more);
    function open(newTab2) {
      const s = sessionFor(id);
      if (s && writable) pick(s, newTab2);
    }
    row.onclick = (e) => {
      if (!row.disabled) open(e.metaKey);
    };
    add.onclick = () => open(true);
    function menu() {
      const s = sessionFor(id);
      if (!s || !writable || sending2.has(id)) return;
      const key2 = workspaceGroup(s);
      const index = active3, prior = board2.slots[active3];
      const canRun = () => {
        const next = sessionFor(id);
        return writable && !sending2.has(id) && !!next && next.ownerToken === s.ownerToken && workspaceGroup(next) === key2 && next.agent === s.agent && next.title === s.title;
      };
      sessionMenu(more, s, {
        canRun,
        pin: (enabled) => {
          const write2 = pinning.then(() => setPin(id, enabled, canRun));
          pinning = write2.catch(() => {
          });
          return write2;
        },
        notify,
        refresh: async (created) => {
          const replace = created && index === active3 && board2.slots[active3] === prior && !busy();
          await refresh(replace ? created : void 0);
          if (created && !placeNames(board2, active3).has(created))
            notify("새 채팅을 만들었어요. 세션 목록에서 선택하세요.");
        }
      });
    }
    more.onclick = (e) => {
      if (e.isTrusted) menu();
    };
    row.oncontextmenu = (e) => {
      if (e.isTrusted) {
        e.preventDefault();
        menu();
      }
    };
    return {
      id,
      wrap,
      row,
      mark,
      markText,
      more,
      add,
      indicator,
      caption,
      key: "",
      name: "",
      title: "",
      text: ""
    };
  }
  function updateTitle(item, s) {
    const { more, add, caption } = item;
    const name2 = title(s);
    item.title = s.title;
    item.text = [name2, subtitle(s), item.name, s.id].join(" ").normalize().toLowerCase();
    if (caption.textContent !== name2) caption.textContent = name2;
    const menuName = name2 + " 세션 메뉴";
    if (more.title !== menuName) {
      more.title = menuName;
      more.setAttribute("aria-label", menuName);
      add.title = name2 + " 새 탭으로 열기 (⌘클릭)";
      add.setAttribute("aria-label", name2 + " 새 탭으로 열기");
    }
  }
  function updateStatus({ indicator, row, name: name2 }, session) {
    const state = statusLabel(session.state);
    if (indicator.dataset.state !== session.state) indicator.dataset.state = session.state;
    if (indicator.ariaLabel !== state) {
      indicator.title = state;
      indicator.ariaLabel = state;
    }
    const tooltip2 = [
      title(session),
      name2,
      session.agent,
      state,
      pinned.has(session.id) && "Grid에 고정"
    ].filter(Boolean).join(" · ");
    if (row.title !== tooltip2) row.title = tooltip2;
  }
  function indexSessions(projected) {
    const nextRows = /* @__PURE__ */ new Map();
    const nextGroups = /* @__PURE__ */ new Map();
    for (const s of sessions2) {
      const item = rows.get(s.id) ?? makeRow(s.id);
      const { row, mark } = item;
      const fixed = pinned.has(s.id);
      item.name = label(s);
      item.key = workspaceGroup(s);
      updateTitle(item, s);
      updateStatus(item, s);
      const pin = row.querySelector(".rail-pin");
      if (fixed && !pin)
        row.insertBefore(glyph("M12 17v5M5 17h14l-3-5V5l1-2H7l1 2v7Z", "rail-pin"), mark);
      else if (!fixed) pin?.remove();
      if (!grouped && !nextGroups.has(item.key)) {
        let group2 = groups.get(item.key);
        if (!group2) {
          group2 = element("section", "rail-group");
          group2.append(element("div", "rail-heading clip"));
        }
        nextGroups.set(item.key, group2);
      }
      nextRows.set(s.id, item);
    }
    rows = nextRows;
    groups = nextGroups;
    tree = projected ?? (grouped ? orderedTree(sessions2, null, pinned, worktrees2, settings4.order, settings4.view) : []);
    dirty2 = false;
  }
  function flatSections(terms2) {
    const sections = /* @__PURE__ */ new Map();
    for (const s of byPin(sessions2, pinned)) {
      const item = rows.get(s.id);
      if (!terms2.every((term) => item.text.includes(term))) continue;
      const group2 = groups.get(item.key);
      let children = sections.get(group2);
      if (!children) {
        const heading = group2.firstElementChild;
        if (heading.title !== item.name) {
          group2.ariaLabel = item.name;
          heading.title = item.name;
          heading.textContent = item.name;
        }
        children = [];
        sections.set(group2, children);
      }
      children.push(s);
    }
    for (const [group2, children] of sections) {
      sortSidebarChats(children, pinned);
      const elements = [group2.firstElementChild];
      for (const s of children) {
        const item = rows.get(s.id);
        show(item);
        elements.push(item.wrap);
      }
      arrange(group2, elements);
    }
    for (const group2 of groups.values()) {
      if (!sections.has(group2)) arrange(group2, [group2.firstElementChild]);
    }
    return [...sections.keys()];
  }
  function projectSections(query) {
    const folded = query.length ? temporary : collapsed2.read(worktrees2);
    function toggle(key2) {
      collapsed2.toggle(key2, folded, !!query.length);
      draw2();
    }
    const sections = [];
    const launch = writable ? create : void 0;
    const targets = launch && projectTargets(worktrees2);
    for (const project of tree) {
      const lines3 = projectLines(project, query, (s) => rows.get(s.id).text, folded);
      if (!lines3.length) continue;
      const section = element("section", "rail-project");
      if (project.ungrouped && sections.length)
        section.append(element("div", "lineage-other", "다른 세션"));
      sections.push(section);
      if (!project.ungrouped) {
        const heading = button(project.name, "rail-project-heading");
        heading.replaceChildren(
          projectMark(project),
          element("span", "clip", project.name),
          icon("swap")
        );
        heading.ariaExpanded = String(!folded.has(project.key));
        heading.dataset.key = project.key;
        heading.onclick = () => toggle(project.key);
        section.append(creationHeading(heading, project, launch, targets));
        move.add(heading, "projects", project, tree);
        if (folded.has(project.key)) continue;
      }
      for (const line2 of lines3) {
        const { item, chats, branchKey } = line2;
        const card = workspaceCard(line2, folded, toggle, "rail", ages, launch);
        card.row.classList.add("rail-group");
        card.row.ariaLabel = line2.name;
        card.heading.dataset.key = item.key;
        if (line2.count || chats.length || card.emptyChat)
          move.add(card.heading, "workspaces", item, line2.parent?.item.branches ?? project.children);
        if (card.badge) card.badge.dataset.key = branchKey;
        section.append(card.row);
        if (!card.expanded) continue;
        for (const chat of chats) {
          const entry = rows.get(chat.id);
          show(entry);
          move.add(entry.row, "chats", chat, item.children);
          card.group.append(entry.wrap);
        }
      }
    }
    return sections;
  }
  function draw2(reset = false, projected) {
    const focus2 = document.activeElement;
    const focused = focus2 instanceof HTMLButtonElement && list.contains(focus2) ? focus2 : null;
    const top = reset ? 0 : list.scrollTop;
    if (dirty2) indexSessions(projected);
    const query = terms(search.value);
    move.start(settings4.order);
    visible.length = 0;
    positions.clear();
    ages.clear();
    const sections = grouped ? projectSections(query) : flatSections(query);
    if (!sections.length) {
      const message = sessions2.length || query.length ? "검색 결과가 없습니다." : "열린 채팅이 없습니다.";
      if (empty.textContent !== message) empty.textContent = message;
    }
    arrange(list, sections.length ? sections : [empty]);
    markSlots(true);
    list.scrollTop = top;
    if (focused && document.activeElement !== focused) {
      const key2 = focused.dataset.key;
      const next = key2 ? list.querySelector(`button[data-key="${CSS.escape(key2)}"]`) : focused;
      (next && list.contains(next) && !next.disabled ? next : search).focus({
        preventScroll: true
      });
    }
  }
  search.oninput = () => {
    temporary.clear();
    draw2(true);
  };
  node.onkeydown = (e) => {
    if (e.target instanceof HTMLElement && move.keydown(e, e.target)) return;
    if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!search.value) return close();
      search.value = "";
      draw2(true);
      search.focus();
      return;
    }
    if (!writable || !visible.length || e.target === collapse) return;
    if (e.key !== "Enter" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const step = e.key === "ArrowUp" ? -1 : 1;
    let index = step < 0 ? visible.length : -1;
    if (e.target !== search) {
      if (e.key === "Enter" || !(e.target instanceof HTMLButtonElement) || e.target.disabled)
        return;
      const current = positions.get(e.target);
      if (current === void 0) return;
      index = current;
    }
    do
      index += step;
    while (visible[index]?.row.disabled);
    const next = visible[index]?.row;
    if (!next && e.target === search) return;
    e.preventDefault();
    if (e.key === "Enter") {
      if (!e.repeat) next?.click();
    } else (next ?? search).focus();
  };
  function update(next, open, index, enabled, incomplete = false, inFlight = /* @__PURE__ */ new Set(), catalogue = worktrees2, preferences = settings4) {
    if (incomplete !== partial2) {
      partial2 = incomplete;
      notify();
    }
    sending2 = inFlight;
    if (addProject) {
      addProject.hidden = !enabled;
      if (enabled !== writable) dirty2 = true;
    }
    const orderChanged = settings4.order !== preferences.order;
    const reset = orderChanged && settings4.order.manual === preferences.order.manual;
    if (orderChanged) dirty2 = true;
    const changed = settings4 !== preferences;
    if (changed) sort.update(preferences.order, preferences.view);
    settings4 = preferences;
    const wasGrouped = grouped;
    grouped = useTree(settings4, catalogue);
    let projected;
    if (!dirty2 && (changed || next !== sessions2 || worktrees2 !== catalogue)) {
      dirty2 = changed || worktrees2 !== catalogue || next.length !== sessions2.length || next.some(
        (s, i) => !sameSessionLabels(s, sessions2[i]) || grouped && (s.updatedAt !== sessions2[i].updatedAt || s.state !== sessions2[i].state)
      );
      if (dirty2 && wasGrouped && grouped && !node.hidden) {
        projected = orderedTree(next, null, pinned, catalogue, settings4.order, settings4.view);
        dirty2 = !sameTreeRows(tree, projected, search.value ? "labels" : "patchTitles");
        if (!dirty2) tree = projected;
      }
      if (!dirty2) {
        if (!node.hidden) updateAges(ages, catalogue);
        for (let i = 0; i < next.length; i++) {
          const s = next[i];
          if (!projected && sessions2[i].state === s.state) continue;
          const item = rows.get(s.id);
          if (node.hidden) {
            dirty2 = true;
            break;
          }
          const renamed = item.title !== s.title;
          if (renamed) updateTitle(item, s);
          if (renamed || item.indicator.dataset.state !== s.state) updateStatus(item, s);
        }
      }
    }
    worktrees2 = catalogue;
    sessions2 = next;
    board2 = open;
    active3 = index;
    writable = enabled;
    if (node.hidden) return;
    if (dirty2) draw2(reset, projected);
    else markSlots();
  }
  function closeMenu() {
    move.cancel();
    sort.close();
  }
  function dispose() {
    move.cancel();
    sort.dispose();
  }
  return { node, search, update, closeMenu, dispose };
}
var railCss = lineageCss + sessionCss + `
.session-rail{display:flex;flex-direction:column;flex:none;width:clamp(180px,23vw,226px);min-height:0;height:100%;border-right:1px solid var(--line);background:var(--orca-sidebar,var(--bg));color:var(--orca-sidebar-foreground,var(--fg))}
.rail-head,.rail-search{display:flex;align-items:center;gap:7px;flex:none;padding:0 8px 0 12px}
.rail-head{height:36px;white-space:nowrap;font-size:12px;font-weight:550;border-bottom:1px solid var(--line)}
.rail-target,.rail-mark,.rail-heading{font-size:11px;color:var(--muted)}
.rail-target,.rail-mark{margin-left:auto;font-weight:400}
.rail-mark{flex:none}
.rail-search{height:34px;color:var(--muted);border-bottom:1px solid var(--line)}
.rail-search .create-project{margin-left:-4px;padding:3px}
.rail-search input{min-width:0;flex:1;color:var(--fg);font-size:12px}
.rail-search:focus-within{color:var(--fg);border-color:var(--muted)}
.rail-list{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:0 5px 8px}
.rail-heading{padding:11px 7px 3px;font-weight:550}
.rail-list{--tree-bg:var(--orca-worktree-sidebar,var(--orca-sidebar,var(--bg)));--tree-fg:var(--orca-worktree-sidebar-foreground,var(--fg));background:var(--tree-bg);color:var(--tree-fg)}
.rail-project+.rail-project{margin-top:6px}
.rail-list:has(.rail-project){scroll-padding-top:34px}
.rail-project-heading{position:sticky;top:0;z-index:1;display:flex;height:34px;width:100%;margin-bottom:3px;padding:0 8px 0 10px;gap:6px;border-radius:6px;font:600 13px/16px var(--app-font);letter-spacing:.01rem;background:var(--tree-bg)}
.project-controls>.rail-project-heading{position:static;z-index:auto}
.rail-project-heading .clip{flex:1;text-align:start}
.rail-project-heading>svg:first-child{width:16px;height:16px;flex:none}
.rail-project-heading>svg:last-child{width:12px;height:12px;opacity:.6}
.rail-project-heading[aria-expanded=true]:not(:hover,:focus-visible)>svg:last-child{visibility:hidden}
.rail-project-heading[aria-expanded=false]>svg:last-child{transform:rotate(-90deg)}
.lineage-chats .rail-session{min-height:24px;font-size:11px;padding:0 4px;gap:4px}
.lineage-chats .rail-mark{font-size:10px}
@container (width < 120px){.lineage-chats .rail-row:is(:hover,:focus-within) .rail-mark{display:none}}
.rail-row{display:flex;align-items:center;position:relative}
.rail-row>.icon{position:absolute;right:2px;opacity:0;pointer-events:none;padding:3px;flex:none}
.rail-row .rail-more svg{stroke-width:4;stroke-linecap:round}
.rail-row:is(:hover,:focus-within)>.icon{opacity:1;pointer-events:auto}
.rail-row:is(:hover,:focus-within) .rail-session{padding-right:24px}
.rail-row .rail-add{right:24px}
.rail-row:has(.rail-add:not([hidden])):is(:hover,:focus-within) .rail-session{padding-right:46px}
.rail-row .rail-pin{width:12px;height:12px;color:var(--muted);flex:none}
.rail-notice{font-size:11px;color:var(--muted);padding:6px 9px;border-top:1px solid var(--line);overflow-wrap:anywhere}
.rail-head .rail-reopen{padding:1px}
@media(max-width:890px){.rail-head:has(.rail-reopen:not([hidden]))>svg{display:none}}
.rail-session .clip{min-width:0}
.rail-session{display:flex;min-width:0;justify-content:flex-start;width:100%;gap:7px;text-align:left;min-height:28px;font-size:13px}
.rail-session[aria-current=true]{background:color-mix(in srgb,var(--fg) 9%,var(--bg));font-weight:500}
.rail-session[aria-current=true] .rail-mark{color:inherit}
`;

// editor/menu.ts
var presetsKey = "grid.presets.v1";
var fontKey = "grid.font.v1";
var font = 13;
function setTypography() {
  const css = document.documentElement.style;
  css.setProperty("--chat-size", font + "px");
  css.setProperty("--chat-ui-size", (font === 13 ? 14 : Math.min(20, font)) + "px");
  css.setProperty("--chat-line", Math.round(font * 20 / 13) + "px");
}
async function appearance() {
  const update = (s) => {
    updateTypography(s);
    if (s.cssFontFamily) document.documentElement.style.setProperty("--code-font", s.cssFontFamily);
    const family = getComputedStyle(document.documentElement).getPropertyValue("--orca-font-sans").trim();
    if (family && !/^["']?Geist["']?(,|$)/i.test(family))
      document.documentElement.style.setProperty("--chat-font", family);
    setTypography();
  };
  if (orca.host?.has?.("editor.readTypography")) {
    orca.on("editor.typography.changed", update);
    void orca.host.call("editor.readTypography").then(update).catch(() => {
    });
  }
  try {
    const size = await orca.storage.get(fontKey);
    if (typeof size === "number" && size >= 12 && size <= 28) font = size;
  } catch {
  }
  setTypography();
}
function glyph2(tree) {
  const svg = icon("grid");
  const paths3 = ["M3 4h18v16H3z"];
  function outline(t, x, y, w, h) {
    if (typeof t === "number") return;
    const row = t.axis === "x";
    const sum = t.parts.reduce((total2, [weight]) => total2 + weight, 0);
    let offset = 0;
    for (const [weight, child] of t.parts) {
      if (offset)
        paths3.push(
          row ? "M" + (x + w * offset) + " " + y + "v" + h : "M" + x + " " + (y + h * offset) + "h" + w
        );
      const size = weight / sum;
      if (row) outline(child, x + w * offset, y, w * size, h);
      else outline(child, x, y + h * offset, w, h * size);
      offset += size;
    }
  }
  outline(tree, 3, 4, 18, 16);
  svg.querySelector("path").setAttribute("d", paths3.join(" "));
  return svg;
}
function openLayout(anchor, options) {
  const pop = element("section", "layout-menu");
  pop.setAttribute("aria-label", "레이아웃 설정");
  pop.setAttribute("role", "dialog");
  const events = new AbortController(), { signal } = events;
  const restoreFocus = keepFocus(anchor);
  const close = (restore3 = true) => {
    if (signal.aborted) return;
    events.abort();
    pop.remove();
    anchor.setAttribute("aria-expanded", "false");
    if (restore3 && anchor.isConnected) restoreFocus();
  };
  function place() {
    if (!anchor.isConnected) return close(false);
    const r = anchor.getBoundingClientRect();
    const x = Math.max(5, Math.min(innerWidth - pop.offsetWidth - 5, r.right - pop.offsetWidth));
    const top = r.bottom + 4;
    const room = innerHeight - top - 5;
    pop.style.maxHeight = room >= 240 ? room + "px" : "";
    pop.style.left = x + "px";
    pop.style.top = Math.max(5, Math.min(innerHeight - pop.offsetHeight - 5, top)) + "px";
  }
  const commands = /* @__PURE__ */ new Map();
  function command2(action2, enabled, run, label2 = shortcuts[action2].label) {
    const item = button(label2, "menu-action");
    item.replaceChildren(element("span", "command-label", label2), keys(action2));
    if (enabled) item.setAttribute("aria-keyshortcuts", ariaKeys(action2));
    item.disabled = !enabled;
    item.onclick = () => {
      close();
      run();
    };
    commands.set(action2, item);
    return item;
  }
  const pane = element("div", "pane-commands");
  const target = `선택한 ${options.active + 1}번 칸`;
  pane.setAttribute("role", "group");
  pane.setAttribute("aria-label", target);
  pane.append(element("div", "section-title", target));
  for (const { action: action2, label: label2, enabled, run } of options.paneCommands)
    pane.append(command2(action2, enabled, run, label2));
  const allKeys = command2("all-shortcuts", true, openShortcuts, "단축키 전체 보기");
  const list = element("div", "layout-list");
  const current = boardTree(options.board);
  for (let n = 1; n <= MAX_PANES; n++) {
    const b = button(n + "분할", "count");
    b.dataset.count = String(n);
    const selected = n === options.board.slots.length;
    b.setAttribute("aria-pressed", String(selected));
    b.replaceChildren(glyph2(selected ? current : columns(n)), element("span", "", String(n)));
    b.disabled = !options.writable;
    b.onclick = () => {
      close();
      if (!selected) options.resize(n);
    };
    list.append(b);
  }
  const fill = button("최근 채팅 열기", "menu-action");
  fill.dataset.recent = "";
  fill.prepend(icon("plus"));
  fill.disabled = !options.recent;
  fill.onclick = () => {
    close();
    options.fill();
  };
  const count = options.board.slots.length;
  const append = command2("add-pane", options.writable && count < MAX_PANES, options.append);
  append.prepend(icon("split"));
  const rowLayout = command2("one-row", options.writable, () => options.resize(count));
  rowLayout.classList.add("row-layout");
  rowLayout.hidden = flat(current);
  rowLayout.prepend(glyph2(columns(3)));
  const reset = command2("balance", options.writable && count > 1, options.reset);
  reset.prepend(icon("reset"));
  const text2 = element("div", "text-settings");
  const value = button(font + "px", "font-reset");
  value.title = "기본 크기 복원";
  function size(n) {
    font = Math.min(28, Math.max(12, n));
    setTypography();
    value.textContent = font + "px";
    void orca.storage.set(fontKey, font).catch(() => issue("글자 크기를 저장하지 못했어요."));
  }
  value.onclick = () => size(13);
  const minus = button("글자 작게", "font-control");
  minus.textContent = "−";
  minus.onclick = () => size(font - 1);
  const plus = button("글자 크게", "font-control");
  plus.textContent = "+";
  plus.onclick = () => size(font + 1);
  text2.append(element("span", "", "글자 크기"), minus, value, plus);
  const presets = element("div", "presets");
  const row = element("form", "preset-edit");
  const input = element("input", "preset-input");
  input.placeholder = "현재 배치 이름";
  input.maxLength = 32;
  input.setAttribute("aria-label", input.placeholder);
  const save = button("저장", "save-preset");
  save.type = "submit";
  save.disabled = true;
  row.append(input, save);
  const message = element("div", "menu-error");
  message.setAttribute("role", "status");
  const issue = (reason) => {
    message.textContent = reason;
    place();
  };
  let all = null;
  let saving2 = false;
  async function store2(items) {
    if (!all || saving2) return;
    saving2 = true;
    save.disabled = true;
    try {
      await orca.storage.set(presetsKey, JSON.stringify(items));
      all = items;
      input.value = "";
      issue("");
      draw2();
    } catch {
      issue("배치 목록을 저장할 수 없어요.");
    } finally {
      saving2 = false;
      save.disabled = !all || !input.value.trim();
    }
  }
  function draw2() {
    presets.replaceChildren();
    for (const [i, item] of (all ?? []).entries()) {
      const saved = readSnapshot(item.layout, true);
      if (!saved) continue;
      const apply = button(item.name, "apply-preset");
      apply.replaceChildren(glyph2(boardTree(saved)), element("span", "clip", item.name));
      apply.disabled = !options.writable;
      apply.onclick = () => {
        close();
        options.apply(saved, item.active);
      };
      const del = button(item.name + " 삭제", "remove-preset icon", "close");
      del.onclick = () => {
        if (!all) return;
        if (del.textContent === "삭제") {
          void store2(all.filter((_, j) => j !== i));
          return;
        }
        del.textContent = "삭제";
        del.classList.add("error");
        del.onblur = () => {
          del.replaceChildren(icon("close"));
          del.classList.remove("error");
        };
      };
      const line2 = element("div", "preset-row");
      line2.append(apply, del);
      presets.append(line2);
    }
    place();
  }
  input.oninput = () => {
    save.disabled = !input.value.trim() || !all || saving2;
    issue("");
  };
  row.onsubmit = (e) => {
    e.preventDefault();
    const name2 = input.value.trim();
    if (!name2 || !all || saving2) return;
    if (all.length >= 12) return issue("저장한 배치가 12개예요. 하나를 지우고 저장하세요.");
    if (all.some((p) => p.name === name2)) return issue("이미 사용 중인 이름이에요.");
    void store2([...all, { name: name2, layout: snapshot(options.board), active: options.active }]);
  };
  const connection = button("실시간 응답 연결", "menu-action stream-connection");
  connection.prepend(icon("sync"));
  connection.onclick = () => {
    close();
    connectionDialog();
  };
  const releases = element("div", "quiet-settings");
  const realtime = button("실시간 업데이트 알림", "menu-action quiet-switch release-realtime");
  const disclosure = element(
    "div",
    "quiet-help release-disclosure",
    "켜면 Grid를 닫아도 Orca가 실행 중인 동안 Pusher에 연결해요. Pusher는 IP 주소를 볼 수 있어요. 채팅 내용은 보내지 않아요."
  );
  disclosure.id = "grid-release-help";
  const releaseStatus = element("div", "quiet-help release-status");
  releaseStatus.id = "grid-release-status";
  releaseStatus.setAttribute("role", "status");
  realtime.setAttribute("role", "switch");
  realtime.setAttribute("aria-describedby", disclosure.id + " " + releaseStatus.id);
  realtime.append(element("span", "quiet-track"));
  realtime.onclick = options.updates.toggle;
  const labels2 = {
    off: "Grid를 열어 둔 동안 정기 확인",
    connecting: "Pusher 연결 중…",
    connected: "Pusher 연결됨",
    fallback: "연결이 끊겨 정기 확인 중이에요."
  };
  options.updates.listen(signal, (mode, saving3, failed) => {
    if (!mode) {
      releases.replaceChildren();
    } else {
      if (!releases.hasChildNodes()) releases.append(realtime, disclosure, releaseStatus);
      realtime.setAttribute("aria-checked", String(mode !== "off"));
      realtime.setAttribute("aria-disabled", String(saving3));
      releaseStatus.classList.toggle("error", failed);
      const text3 = failed ? "업데이트 알림 설정을 변경하지 못했어요." : labels2[mode];
      if (releaseStatus.textContent !== text3) releaseStatus.textContent = text3;
    }
    if (pop.isConnected) place();
  });
  const previewCache = element("div", "quiet-settings");
  const remember = button("이전 이미지 미리보기 보관", "menu-action quiet-switch preview-switch");
  const explanation = element(
    "div",
    "quiet-help",
    "이 Mac에 암호화해 최대 7일간 보관해요. 끄면 보관한 미리보기를 지워요."
  );
  explanation.id = "grid-preview-help";
  remember.setAttribute("role", "switch");
  remember.setAttribute("aria-describedby", explanation.id);
  remember.append(element("span", "quiet-track"));
  previewCache.append(remember, explanation);
  previewCache.hidden = true;
  async function updatePreviews(enabled) {
    remember.setAttribute("aria-disabled", "true");
    try {
      const result = enabled === void 0 ? await readMenuSetting(signal, () => orca.plugin.request("grid.imageCache", {})) : await orca.plugin.request("grid.imageCache", { enabled });
      if (signal.aborted || typeof result?.enabled !== "boolean") return;
      remember.setAttribute("aria-checked", String(result.enabled));
      previewCache.hidden = false;
      if (pop.isConnected) place();
    } catch {
      if (!signal.aborted && enabled !== void 0) issue("이미지 보관 설정을 변경하지 못했어요.");
    } finally {
      remember.removeAttribute("aria-disabled");
    }
  }
  remember.onclick = (event) => {
    if (event.isTrusted && !remember.hasAttribute("aria-disabled"))
      void updatePreviews(remember.getAttribute("aria-checked") !== "true");
  };
  void updatePreviews();
  const quiet2 = element("div", "quiet-settings");
  const toggle = button("보이는 워크트리 알림 끄기", "menu-action quiet-switch");
  toggle.setAttribute("role", "switch");
  toggle.append(element("span", "quiet-track"));
  const help = element("div", "quiet-help", "기본으로 켜져 있어요. Orca에서 Grid를 보는 동안 칸에 보이는 채팅의 워크트리 알림을 잠시 꺼요. 같은 워크트리의 다른 채팅·터미널·승인 요청과 휴대폰 알림도 꺼져요. 다른 앱으로 가거나 Mac을 3분 동안 쓰지 않으면 다시 켜지고, 돌아와서 Grid가 보이면 다시 꺼져요.");
  help.id = "grid-quiet-help";
  const warning = element("div", "quiet-help error");
  warning.id = "grid-quiet-warning";
  warning.setAttribute("role", "status");
  toggle.setAttribute("aria-describedby", help.id + " " + warning.id);
  toggle.onclick = options.quiet.toggle;
  quiet2.append(toggle, help, warning);
  options.quiet.listen(signal, (status2, saving3) => {
    quiet2.hidden = !status2;
    if (!status2) return;
    if (saving3) toggle.setAttribute("aria-disabled", "true");
    else toggle.removeAttribute("aria-disabled");
    toggle.setAttribute("aria-checked", String(status2.enabled));
    const text3 = status2.issue === "restore" ? "Grid가 끈 알림을 아직 되돌리지 못했어요. 자동으로 다시 시도해요. 계속 보이면 Orca 사이드바에서 워크트리 이름 옆의 음소거 아이콘을 확인하세요." : status2.issue ? "보이는 채팅의 알림을 끄지 못해 알림이 올 수 있어요. 자동으로 다시 시도해요." : "";
    if (warning.textContent !== text3) warning.textContent = text3;
    if (pop.isConnected) place();
  });
  pop.append(
    element("div", "section-title", "전체 배치"),
    list,
    append,
    reset,
    rowLayout,
    fill,
    pane,
    allKeys,
    connection,
    quiet2,
    previewCache,
    releases,
    text2,
    element("div", "section-title", "저장한 배치"),
    presets,
    row,
    message,
    element(
      "div",
      "hints",
      "탭을 끌어 제목 줄에 놓으면 탭으로 추가 · 가장자리는 분할 · 가운데는 위치 교환\n⌥를 누르고 끌면 전체 너비나 높이로 배치"
    )
  );
  anchor.setAttribute("aria-expanded", "true");
  document.body.append(pop);
  place();
  const first = list.querySelector("[aria-pressed=true]:enabled");
  (first ?? pop.querySelector("button:enabled"))?.focus({ preventScroll: true });
  void readMenuSetting(signal, () => orca.storage.get(presetsKey)).then((raw) => {
    if (signal.aborted) return;
    const data = raw === null ? [] : JSON.parse(String(raw));
    if (!Array.isArray(data) || !data.every(
      (x) => x && typeof x.name === "string" && readSnapshot(x.layout, true) && Number.isInteger(x.active)
    ))
      throw Error();
    all = data;
    draw2();
    save.disabled = !input.value.trim();
  }).catch(() => {
    if (!signal.aborted) issue("배치 목록을 읽지 못했어요.");
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!pop.contains(e.target) && !anchor.contains(e.target)) close(false);
    },
    { signal, capture: true }
  );
  document.addEventListener(
    "focusin",
    (e) => {
      if (!pop.contains(e.target) && !anchor.contains(e.target)) close(false);
    },
    { signal }
  );
  pop.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      return close();
    }
    if (e.target === input) return;
    const shortcut = matchShortcut(e);
    if (shortcut && shortcut.action !== "go-neighbor" && e.isTrusted) {
      const item = commands.get(shortcut.action);
      if (!item || item.hidden || item.disabled) return;
      e.preventDefault();
      if (!shortcut.repeat) item.click();
      return;
    }
    if (!gridKeysHeld(e) && /^\d$/.test(e.key))
      list.querySelector('[data-count="' + e.key + '"]')?.click();
  };
  window.addEventListener("resize", place, { signal });
  return () => close();
}
var menuCss = `
.layout-menu{position:fixed;z-index:80;max-height:calc(100vh - 10px);overflow:auto;overscroll-behavior:contain;width:min(294px,calc(100vw - 10px));border:1px solid var(--line);border-radius:10px;background:var(--orca-popover,var(--bg));color:var(--orca-popover-foreground,var(--fg));box-shadow:0 6px 24px #0002,0 1px 3px #0001;font-size:12px;padding:5px;scrollbar-width:thin}
.layout-menu .section-title{padding:5px 8px;color:var(--muted);font-size:11px;font-weight:550}
.pane-commands{border-block:1px solid var(--line);padding-block:3px;margin-block:3px}
.layout-list{display:grid;grid-template-columns:repeat(${MAX_PANES},1fr);gap:3px;margin:0 5px 6px}
@media(max-width:759px){.layout-list{grid-template-columns:repeat(4,1fr)}}
.count{flex-direction:column;gap:1px;color:var(--muted);padding:4px 0;font-size:11px}
.count svg{width:23px;height:23px;stroke-width:1.5}
.count[aria-pressed=true]{color:var(--fg);background:var(--hover);box-shadow:inset 0 0 0 1px var(--line)}
.layout-menu .menu-action,.apply-preset{width:100%;justify-content:flex-start;padding:6px 8px;gap:9px}
.menu-action .command-label{min-width:0;white-space:normal;word-break:keep-all;overflow-wrap:anywhere;text-align:left}
.menu-action .keys{margin-left:auto}
.layout-menu .quiet-switch{white-space:normal;text-align:left}
.quiet-track{margin-left:auto;display:flex;flex:none;width:26px;height:16px;padding:2px;border-radius:999px;background:var(--muted)}
.quiet-track::before{content:"";width:12px;height:12px;border-radius:50%;background:var(--bg)}
.quiet-switch[aria-checked=true] .quiet-track{background:var(--accent);justify-content:flex-end}
.quiet-switch[aria-disabled=true]{opacity:.46;cursor:default}
.quiet-help{padding:0 8px 4px;line-height:16px;font-size:11px;color:var(--muted);text-wrap:pretty}
.quiet-help.error{color:var(--danger)}
.quiet-help.error:empty{padding:0}
.preset-row,.preset-edit,.text-settings{display:flex;gap:4px;align-items:center}
.text-settings{border-block:1px solid var(--line);margin:4px 0;padding:4px 8px}
.text-settings span{flex:1}
.font-control{font-size:15px}
.preset-edit{margin:4px 5px}
.preset-input{flex:1;min-width:0;padding:5px 7px;border:1px solid var(--line);border-radius:6px}
.preset-input:focus{border-color:var(--muted)}
.apply-preset{flex:1;min-width:0}
.save-preset{background:var(--hover)}
.menu-error{font-size:11px;color:var(--danger);padding-inline:6px}
.hints{border-top:1px solid var(--line);padding:7px 7px 3px;white-space:pre-line;font-size:11px;color:var(--muted);line-height:1.7;margin-top:7px}
`;

// editor/pane-drag.ts
function stripDrop({ slot: target, tabs }, x) {
  const next = tabs.find((tab) => x < tab.x + tab.width / 2);
  if (next) return { target, zone: "strip", at: next.at, mark: next.x - 1 };
  const last = tabs[tabs.length - 1];
  if (!last) return { target, zone: "strip", at: 0 };
  return { target, zone: "strip", at: last.at + 1, mark: last.x + last.width + 1 };
}
function paneDrop(panes, from, point, alt = false, apart = false) {
  let nearest;
  let reach = 6;
  for (const pane of panes) {
    const dx = Math.max(pane.x - point.x, 0, point.x - pane.x - pane.width);
    const dy = Math.max(pane.y - point.y, 0, point.y - pane.y - pane.height);
    const distance = Math.hypot(dx, dy);
    if (distance > reach) continue;
    nearest = pane;
    if (!distance) break;
    reach = distance;
  }
  if (!nearest) return;
  const { slot: target, width, height, header: header2 } = nearest;
  const own = from === target;
  const x = point.x - nearest.x;
  const y = point.y - nearest.y - header2;
  if (y < 0) return own && !apart ? void 0 : stripDrop(nearest, point.x);
  if (own && y < 18) return;
  const body = height - header2;
  const bottom = y > body * 0.8;
  const pullStraightDown = own && bottom;
  let zone;
  if (pullStraightDown) zone = "down";
  else if (x < width * 0.2) zone = "left";
  else if (x > width * 0.8) zone = "right";
  else if (y < body * 0.2) zone = "up";
  else if (bottom) zone = "down";
  else return own ? void 0 : { target, zone: "center" };
  return own && !apart || alt ? { target, zone, outer: true } : { target, zone };
}
function scrollStep(at, size) {
  if (at < 0 || at > size) return 0;
  const band = Math.min(36, size / 3);
  const distance = Math.min(at, size - at);
  if (distance >= band) return 0;
  const speed = Math.ceil((1 - distance / band) * 14);
  return at < band ? -speed : speed;
}
function dragDelay(down, event, sampled) {
  if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) <= 12) return;
  return sampled ? 0 : Math.max(0, 50 - (event.timeStamp - down.timeStamp));
}
var labels = {
  left: "왼쪽에 놓기",
  right: "오른쪽에 놓기",
  up: "위에 놓기",
  down: "아래에 놓기",
  center: "위치 교환",
  strip: "탭으로 추가"
};
function showDrag(handle, owner, root2, stage3, down, tab, actions2, signal) {
  const from = Number(owner.dataset.slot);
  const origin = root2.getBoundingClientRect();
  const view = stage3.getBoundingClientRect();
  const width = stage3.clientWidth, height = stage3.clientHeight;
  const panes = Array.from(
    root2.querySelectorAll(":scope > .pane[data-slot]:not([hidden])"),
    (pane) => {
      const box = pane.getBoundingClientRect();
      return {
        slot: Number(pane.dataset.slot),
        x: box.left - origin.left,
        y: box.top - origin.top,
        width: box.width,
        height: box.height,
        header: pane.querySelector(".pane-head").getBoundingClientRect().height,
        // Read when needed, because a new title or state changes the widths during a drag.
        get tabs() {
          const shift = box.left - origin.left - pane.getBoundingClientRect().left;
          return Array.from(pane.querySelectorAll(".pane-head [data-tab]"), (node, at) => {
            const { left, width: width2 } = node.getBoundingClientRect();
            return { at, x: left + shift, width: width2 };
          }).filter(({ width: width2 }) => width2);
        }
      };
    }
  );
  const grabbed = handle.getBoundingClientRect();
  const offsetX = handle.contains(down.target) ? down.clientX - grabbed.left : grabbed.width / 2;
  const offsetY = down.clientY - grabbed.top;
  const ghost = document.createElement("div");
  ghost.className = "grid-drag-tab";
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.width = Math.max(94, grabbed.width) + "px";
  ghost.style.height = grabbed.height + "px";
  for (const node of handle.children)
    if (node.checkVisibility()) ghost.append(node.cloneNode(true));
  const overlay = document.createElement("div");
  overlay.setAttribute("role", "status");
  const label2 = document.createElement("span");
  const title2 = document.createElement("bdi");
  const action2 = document.createTextNode("");
  label2.append(title2, action2);
  const mark = document.createElement("i");
  overlay.append(label2, mark);
  let anchor = null;
  const lifted = handle.closest(tab ? ".tab" : ".tab-strip");
  lifted?.classList.add("drag-origin");
  root2.classList.add("dragging");
  document.body.append(ghost);
  let point = down;
  let alt = down.altKey;
  let current;
  let frame2 = 0;
  const apart = () => !!tab && !!handle.closest(".many");
  const sameTarget2 = (next) => JSON.stringify(next) === JSON.stringify(current);
  const paneOf2 = ({ target: target2 }) => panes.find(({ slot }) => slot === target2);
  function target(event, outer) {
    const x = event.clientX - view.left;
    const y = event.clientY - view.top;
    if (x < 0 || x > width || y < 0 || y > height) return;
    const at = { x: x + stage3.scrollLeft, y: y + stage3.scrollTop };
    return paneDrop(panes, from, at, outer, apart());
  }
  function show(next, result) {
    const pane = paneOf2(next);
    const own = next.target === from;
    const strip = next.zone === "strip";
    const outer = !strip && !!next.outer;
    const { x, y, width: width2, height: height2 } = strip ? { ...pane, height: pane.header } : result;
    overlay.dataset.gridDrop = next.zone;
    overlay.toggleAttribute("data-outer", outer);
    overlay.style.cssText = `left:${x}px;top:${y}px;width:${width2}px;height:${height2}px`;
    mark.hidden = next.mark === void 0;
    if (next.mark !== void 0) mark.style.left = next.mark - x + "px";
    if (!strip && !outer && !own) {
      anchor = root2.querySelector('.pane[data-slot="' + next.target + '"] .choose');
      anchor?.setAttribute("data-drop-target", "");
    }
    const beside2 = pane.tabs.length ? anchor?.querySelector(".clip")?.textContent : "";
    title2.textContent = beside2 ?? "";
    action2.data = (outer ? "맨 " : "") + labels[next.zone];
    if (strip && own) action2.data = "탭 순서 바꾸기";
    if (next.zone === "center" && apart() && !pane.tabs.length) action2.data = "여기로 옮기기";
    if (!overlay.isConnected) root2.append(overlay);
  }
  function paint() {
    frame2 = 0;
    const x = point.clientX - view.left, y = point.clientY - view.top;
    if (x >= 0 && x <= width && y >= 0 && y <= height) {
      const dx = scrollStep(x, width), dy = scrollStep(y, height);
      if (dx || dy) stage3.scrollBy(dx, dy);
    }
    const next = target(point, alt);
    if (!sameTarget2(next)) {
      current = next;
      const result = next && actions2.preview(next, tab);
      anchor?.removeAttribute("data-drop-target");
      anchor = null;
      if (next && result) show(next, result);
      else overlay.remove();
    }
    let top = point.clientY - offsetY;
    if (next?.zone === "strip") {
      const pane = paneOf2(next);
      top = view.top - stage3.scrollTop + pane.y + pane.header + 6;
    }
    ghost.style.transform = `translate3d(${point.clientX - offsetX}px,${top}px,0)`;
  }
  function schedule() {
    if (!frame2) frame2 = requestAnimationFrame(paint);
  }
  stage3.addEventListener("scroll", schedule, { signal });
  signal.addEventListener("abort", () => {
    if (frame2) cancelAnimationFrame(frame2);
    anchor?.removeAttribute("data-drop-target");
    overlay.remove();
    ghost.remove();
    lifted?.classList.remove("drag-origin");
    root2.classList.remove("dragging");
  });
  return {
    update(event) {
      if ("clientX" in event) point = event;
      alt = event.altKey;
      schedule();
    },
    drop(event) {
      const next = target(event, event.altKey);
      if (sameTarget2(next) && overlay.isConnected) return next;
      return next && actions2.preview(next, tab) ? next : void 0;
    }
  };
}
function dragTitle(shown, owner, actions2) {
  const head = shown.closest(".pane-head");
  let cancelPress;
  let ignoreClick = false;
  function afterDrag(event) {
    if (ignoreClick && event.detail && head.contains(event.target)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  owner.addEventListener("click", afterDrag, true);
  owner.addEventListener("dblclick", afterDrag, true);
  owner.addEventListener(
    "pointerdown",
    (down) => {
      if (cancelPress || !down.isPrimary || down.button !== 0) return;
      ignoreClick = false;
      const whole = down.target === head;
      const handle = whole ? shown : down.target.closest(".choose,.tab-go");
      const grab = whole ? head : handle;
      const tab = whole ? void 0 : handle?.closest("[data-tab]")?.dataset.tab;
      const allowed = () => !!grab?.isConnected && !handle?.disabled && actions2.canDrag(tab);
      const root2 = owner.parentElement, stage3 = root2?.parentElement;
      if (!handle || !grab || !root2 || !stage3 || root2.classList.contains("dragging") || !allowed())
        return;
      const controller = new AbortController();
      const { signal } = controller;
      const capture = { signal, capture: true };
      const id = down.pointerId;
      let drag;
      let confirmation;
      const finish = (drop) => {
        if (signal.aborted) return;
        cancelPress = void 0;
        window.clearTimeout(confirmation);
        controller.abort();
        if (grab.hasPointerCapture(id)) grab.releasePointerCapture(id);
        if (drop) actions2.move(drop, tab);
        else if (drag) actions2.cancel();
      };
      const cancel = () => finish();
      cancelPress = cancel;
      grab.setPointerCapture(id);
      const move = (event) => {
        if (!drag) {
          const wait = dragDelay(down, event, confirmation !== void 0);
          window.clearTimeout(confirmation);
          confirmation = void 0;
          if (wait === void 0) return;
          if (wait) {
            confirmation = window.setTimeout(() => move(event), wait);
            return;
          }
          ignoreClick = true;
          if (!allowed() || root2.classList.contains("dragging")) return cancel();
          drag = showDrag(handle, owner, root2, stage3, down, tab, actions2, signal);
          const changes2 = new MutationObserver(() => {
            if (!handle.isConnected || owner.parentElement !== root2 || root2.parentElement !== stage3)
              cancel();
          });
          for (let node = handle.parentElement; node; node = node.parentElement)
            changes2.observe(node, { childList: true });
          signal.addEventListener("abort", () => changes2.disconnect());
        }
        drag.update(event);
      };
      window.addEventListener(
        "pointermove",
        (event) => {
          if (event.pointerId !== id) return;
          if (!(event.buttons & 1)) return cancel();
          move(event);
        },
        capture
      );
      window.addEventListener(
        "pointerup",
        (event) => {
          if (event.pointerId !== id) return;
          if (confirmation !== void 0) move(event);
          finish(drag && allowed() ? drag.drop(event) : void 0);
        },
        capture
      );
      const lost = (event) => {
        if (event.pointerId === id) cancel();
      };
      window.addEventListener("pointercancel", lost, capture);
      window.addEventListener("lostpointercapture", lost, capture);
      const key2 = (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Alt") drag?.update(event);
        if (event.key === "Escape" && event.type === "keydown") {
          event.preventDefault();
          event.stopImmediatePropagation();
          ignoreClick = true;
          cancel();
        }
      };
      window.addEventListener("keydown", key2, capture);
      window.addEventListener("keyup", key2, capture);
      window.addEventListener("blur", cancel, { signal });
      window.addEventListener("resize", cancel, { signal });
      document.addEventListener("visibilitychange", cancel, { signal });
      document.addEventListener("compositionstart", cancel, capture);
    },
    true
  );
  return () => cancelPress?.();
}
var dragCss = `
 .pane-head{touch-action:none}
 .grid.dragging{overflow:clip}
 .dragging,.dragging :is(.pane-head,.choose,.tab-go){cursor:grabbing!important;user-select:none}
 .drag-origin{opacity:.5}
 .dragging .choose[data-drop-target]{color:var(--fg);background:rgba(59,130,246,.15);box-shadow:inset 0 0 0 1px rgba(59,130,246,.55)}
 .grid-drag-tab{position:fixed;top:0;left:0;z-index:10001;pointer-events:none;will-change:transform;display:flex;align-items:center;gap:5px;padding:4px 8px;border:1px solid var(--line);border-radius:6px;background:var(--orca-popover,var(--bg));color:var(--fg);box-shadow:0 4px 16px #0002,0 1px 3px #0002;font-size:12px;font-weight:500;letter-spacing:normal;white-space:nowrap}
 .grid-drag-tab svg{width:13px;height:13px;color:var(--muted)}
 [data-grid-drop]{position:absolute;z-index:9;pointer-events:none;display:flex;align-items:flex-start;justify-content:center;border:2px solid rgba(59,130,246,.5);border-radius:6px;background:rgba(59,130,246,.2)}
 [data-grid-drop=center]{border-style:dashed}
 [data-grid-drop] i{position:absolute;top:2px;bottom:2px;width:3px;margin-left:-3.5px;border-radius:2px;background:rgb(59,130,246)}
 [data-grid-drop] span{position:sticky;top:44px;left:8px;right:8px;margin-top:12px;padding:3px 9px;display:flex;align-items:center;gap:6px;max-width:calc(100% - 16px);font-size:11px;font-weight:500;white-space:nowrap;color:var(--fg);background:var(--orca-popover,var(--bg));border-radius:6px;box-shadow:0 1px 6px #0002}
 [data-grid-drop=strip] span{position:absolute;top:100%;left:auto;right:auto;margin-top:38px}
 [data-grid-drop] bdi{overflow:hidden;text-overflow:ellipsis;color:var(--muted)}
 [data-grid-drop] bdi:empty{display:none}
`;

// editor/interaction.ts
function sessionStamp(row) {
  return row.updatedAt + "-" + row.state;
}
function paneStatus(row, history, unreadFrom) {
  if (row.state === "waiting" || row.state === "blocked" || row.state === "failed") return row.state;
  const state = history?.stamp === sessionStamp(row) ? history.state : row.state;
  return unreadFrom !== void 0 && (state === "done" || state === "idle") ? "finished" : state;
}
function received(row) {
  return row.role !== "user" || row.recallable === false && !row.steering;
}
function grew(before, after) {
  return (after.text?.length ?? 0) > (before.text?.length ?? 0) || (after.output?.length ?? 0) > (before.output?.length ?? 0) || (after.detail?.length ?? 0) > (before.detail?.length ?? 0) || (after.images?.length ?? 0) > (before.images?.length ?? 0);
}
function firstNew(previous, next, missed) {
  if (!next.length) return void 0;
  const anchor = missed === void 0 ? void 0 : previous[missed];
  const first = (at) => {
    const idx2 = next.findIndex((row, i) => i >= at && received(row));
    return idx2 < 0 ? void 0 : idx2;
  };
  if (!previous.length) return first(0);
  if (next[0].itemId && previous[0].itemId) {
    if (anchor?.itemId) {
      const index = next.findIndex((row) => row.itemId === anchor.itemId);
      if (index >= 0) return index;
      if (anchor.sequence != null) {
        const at = next.findIndex(
          (row) => row.sequence != null && row.sequence >= anchor.sequence
        );
        if (at >= 0) return first(at);
      }
      return first(0);
    }
    const known2 = new Map(previous.map((row) => [row.itemId, row]));
    const end = previous.at(-1)?.sequence;
    const idx2 = next.findIndex((row) => {
      if (!received(row)) return false;
      const prior2 = known2.get(row.itemId);
      if (prior2) return grew(prior2, row);
      return row.sequence == null || end == null || row.sequence >= end;
    });
    return idx2 < 0 ? void 0 : idx2;
  }
  const prior = previous.map((v) => JSON.stringify(v)), incoming = next.map((v) => JSON.stringify(v));
  for (let n = Math.min(prior.length, incoming.length); n > 0; n--) {
    if (incoming[0] !== prior[prior.length - n]) continue;
    if (incoming.slice(0, n).every((v, i) => v === prior[prior.length - n + i]))
      return first(missed === void 0 ? n : Math.max(0, missed + n - prior.length));
  }
  if (anchor) return first(0);
  const idx = next.findIndex(
    (row, i) => received(row) && (row.kind !== "tool" ? incoming[i] !== prior[i] : !!previous[i] && grew(previous[i], row))
  );
  return idx < 0 ? void 0 : idx;
}

// editor/main.ts
setImageLoader(loadChatImage);
style(
  pickerCss + creationCss + sessionOrderCss + reorderCss + menuCss + dragCss + railCss + queueCss + workerDockCss + questionCss + findCss + markdownCss + imagesCss + fileMenuCss + filePaneCss + previewStyles + attachmentsCss + connectionCss + replyCss + suggestionCss + optionsCss + tabStripCss + shortcutCss
);
void appearance();
void loadFilePreference();
document.documentElement.lang = "ko";
var sync = button("다시 시도", "icon", "sync");
var notice = element("div", "status");
var noticeText = element("span");
notice.append(noticeText, sync);
notice.setAttribute("role", "status");
notice.hidden = true;
var stage2 = element("div", "stage");
var root = element("main", "grid");
var frame = element("div", "grid-frame");
var workspace = element("div", "grid-workspace");
var toolbar = element("div", "grid-toolbar");
toolbar.setAttribute("role", "group");
toolbar.setAttribute("aria-label", "그리드 관리");
toolbar.hidden = true;
var railButton = button("그리드 세션 목록 열기", "icon grid-toggle", "sidebar");
var restorePane = button("원래 크기로 복원", "icon restore-pane", "shrink");
showKey(restorePane, "zoom");
restorePane.onclick = () => toggleZoom(active2);
var layoutButton = button("분할 및 배치", "icon layout-trigger", "panels");
layoutButton.append(icon("swap"));
layoutButton.setAttribute("aria-haspopup", "dialog");
layoutButton.setAttribute("aria-expanded", "false");
showKey(layoutButton, "layout-menu");
layoutButton.onclick = layoutMenu;
var addPane = button(shortcuts["add-pane"].label, "icon add-column", "split");
addPane.onclick = () => extendGrid("add-pane");
toolbar.append(railButton, restorePane, layoutButton, addPane);
var nativeInputSizing = CSS.supports("field-sizing", "content");
var compact = matchMedia("(max-width: 759px)");
var railKey = "grid.rail.open.v1";
var partial = false;
var rail = createRail(
  (s, newTab2) => {
    if (!writeable() || !lookup.has(s.id)) return;
    if (compact.matches) showRail(false);
    select(active2, s, newTab2);
  },
  closeRail,
  (id) => refreshCreated(id, active2),
  (id) => lookup.get(id),
  { available: () => removals.available({ board, active: active2 }, known), restore: restoreRemoved },
  (next) => preference.change(next),
  (anchor, intent) => startCreation(active2, anchor, intent)
);
rail.node.id = "grid-sessions";
rail.node.hidden = true;
showKey(railButton, "session-list");
railButton.setAttribute("aria-controls", rail.node.id);
railButton.setAttribute("aria-expanded", "false");
railButton.onclick = () => showRail(true);
compact.addEventListener("change", () => {
  if (compact.matches && !rail.node.hidden) showRail(false, false);
});
stage2.append(root);
workspace.append(toolbar, stage2);
frame.append(rail.node, workspace);
var wantFocus = document.activeElement === document.body ? { from: "startup" } : void 0;
function cancelFocus() {
  wantFocus = void 0;
}
document.addEventListener("pointerdown", cancelFocus, true);
document.addEventListener("focusin", cancelFocus, true);
document.addEventListener("keydown", (event) => {
  if (event.key === "Tab") cancelFocus();
}, true);
document.body.replaceChildren(notice, frame);
var filesPane = createFilePane(
  frame,
  () => {
    requestAnimationFrame(
      () => cells2[active2]?.node.scrollIntoView({ block: "nearest", inline: "nearest" })
    );
  },
  () => valid3 && !doc.readOnly && !muted,
  () => giveFocus(active2)
);
var [doc, railOpen] = await Promise.all([
  start(),
  compact.matches ? false : orca.storage.get(railKey).catch(() => false)
]);
var board = { version: 1, slots: [null], splits: {} };
var valid3 = false;
var muted = false;
function suspended() {
  return document.hidden || pageHidden() && !document.hasFocus();
}
var parked = suspended();
var storageKey = "";
var write = createWriter(orca.storage);
var widths = columnWidths(orca.storage);
var sharedLayout;
var saving = false;
var saveNumber = 0;
var revision = 0;
var active2 = 0;
var zoomed = false;
var menuClose;
var focusKey = () => storageKey + ".focus";
var menuOpen = () => !!document.querySelector(
  '.layout-menu,.picker,.session-order-menu:popover-open,[data-reordering],.session-options,.file-menu,.pane-options,dialog[open],[data-grid-picker=portal] [data-slot="popover-content"][data-state=open]'
);
function filesPaneFocused() {
  return !!document.activeElement?.closest(".file-pane");
}
var savedFocus;
var focusWrite = createLatest();
function rememberFocus() {
  if (!valid3 || doc.readOnly || !storageKey || active2 === savedFocus) return;
  const index = active2;
  const key2 = focusKey();
  savedFocus = index;
  focusWrite.send(async () => {
    try {
      await orca.storage.set(key2, index);
    } catch (error) {
      if (retryAfter(error) !== void 0) throw error;
      if (savedFocus === index) savedFocus = void 0;
    }
  });
}
var layout;
function disposeLayout() {
  layout?.dispose();
  layout = void 0;
}
var sessionPicker;
var sessions = [];
var worktrees = [];
var settings3 = initialSettings;
var sidebarView = initialSettings.view;
var listOrder = observeOrder();
var lastTreeRead = -Infinity;
var treeFlight;
var lookup = /* @__PURE__ */ new Map();
var lastList = 0;
var online = false;
var listFlight;
var readingChoices = false;
var choicesAfter = -Infinity;
var cells2 = [];
var resting = /* @__PURE__ */ new Map();
var MAX_RESTING = 12;
var everyCell = () => [...cells2, ...resting.values()];
var tabMemory = createTabMemory();
var removals = createHistory();
var known = (id) => lookup.has(id);
var hiddenTabs = () => allTabs(board).filter((id) => !board.slots.includes(id));
var quiet = visibleWorkspaces(stage2, () => {
  if (!valid3 || !online || muted) return [];
  const audible = new Set(hiddenTabs().map((id) => lookup.get(id)?.workspaceId));
  return cells2.flatMap(({ id, scope, loaded, stale, node, body, stream, disposed }) => {
    const chat = id && lookup.get(id);
    if (!chat || !scope || !loaded || stale || disposed || node.hidden || body.hidden) return [];
    return chat.workspaceId && audible.has(chat.workspaceId) ? [] : [{ id, scope, stream }];
  });
});
var cliOwners = /* @__PURE__ */ new WeakMap();
var sending = /* @__PURE__ */ new Set();
var pendingDelivery = /* @__PURE__ */ new WeakMap();
var draftFor = createDraftStore(
  (draft) => pendingDelivery.has(draft) || chatRecovery(draft) === "protected" || everyCell().some((cell) => cell.draft === draft)
);
var writeable = () => valid3 && !doc.readOnly;
function updateRail() {
  rail.update(sessions, board, active2, writeable(), partial, sending, worktrees, settings3);
}
function refreshLists(order = settings3.order) {
  settings3 = listOrder(order, sidebarView, sessions, worktrees);
  sessionPicker?.update(sessions, partial, worktrees, settings3);
  updateRail();
}
function refreshWorktrees(fresh = false) {
  if (treeFlight || !fresh && Date.now() - lastTreeRead < 1e4) return treeFlight;
  treeFlight = readWorktrees(fresh);
  return treeFlight;
}
async function readWorktrees(fresh) {
  try {
    await requestSlot();
    const next = await orca.plugin.request("grid.worktrees", { fresh }, { timeoutMs: 8500 });
    if (!Array.isArray(next?.worktrees) || muted || !valid3) return;
    const view = next.view ?? {};
    const sameView = JSON.stringify(view) === JSON.stringify(sidebarView);
    if (sameView && JSON.stringify(next.worktrees) === JSON.stringify(worktrees)) return;
    if (!sameView) sidebarView = view;
    worktrees = next.worktrees;
    refreshLists();
  } catch {
  } finally {
    lastTreeRead = Date.now();
    treeFlight = void 0;
  }
}
function closeRail() {
  showRail(false);
  giveFocus(active2);
}
function toggleRail() {
  if (rail.node.hidden) showRail(true);
  else closeRail();
}
function refreshChoices() {
  if (muted || suspended() || !valid3 || !online) return;
  if (!listFlight && performance.now() >= choicesAfter) void poll(true, "inventory");
  void refreshWorktrees();
}
function showRail(open, interactive = true) {
  if (!open) rail.closeMenu();
  rail.node.hidden = !open;
  if (open && interactive) refreshChoices();
  railButton.hidden = open;
  railButton.setAttribute("aria-expanded", String(open));
  updateRail();
  for (const cell of cells2) cell.strip.fit();
  if (!interactive) return;
  if (!compact.matches) void orca.storage.set(railKey, open).catch(() => {
  });
  if (open) rail.search.focus({ preventScroll: true });
}
var saveError2 = "";
var connectionError = "";
var passing = "";
var passingTimer;
function showNote(text2) {
  clearTimeout(passingTimer);
  passing = text2;
  if (text2) passingTimer = setTimeout(showNote, 5e3, "");
  announce();
}
function announce() {
  const error = saveError2 || connectionError;
  const stale = cells2.some((c) => c.stale);
  const lasting = error || (stale ? "일부 대화를 갱신하지 못했어요." : "") || (!valid3 ? "잘못된 그리드 파일입니다. Source에서 내용을 확인하세요." : doc.readOnly ? "읽기 전용입니다. 변경하려면 편집 가능한 파일로 여세요." : "");
  const text2 = error || passing || lasting;
  if (noticeText.textContent !== text2) noticeText.textContent = text2;
  notice.classList.toggle("passing", !lasting);
  const hideSync = !(saveError2 || connectionError || stale);
  if (sync.hidden !== hideSync) sync.hidden = hideSync;
  if (notice.hidden !== !text2) notice.hidden = !text2;
}
function sameOwner(a, b) {
  return a.id === b?.id && a.agent === b.agent && a.workspaceId === b.workspaceId && a.ownerToken === b.ownerToken;
}
function controls2(previous) {
  if (sync.disabled !== !!listFlight) sync.disabled = !!listFlight;
  for (const cell of cells2) {
    if (previous && cell.id) {
      const before = previous.get(cell.id);
      const after = lookup.get(cell.id);
      if (before && after && sameOwner(before, after) && before.state === after.state && sameSessionLabels(before, after)) {
        if (before.updatedAt !== after.updatedAt) cell.updateIndicator();
        cell.updateTabs();
        continue;
      }
    }
    cell.update();
  }
  updateRail();
  announce();
}
function focus(index) {
  if (index < 0 || index >= cells2.length) return;
  const changed = active2 !== index;
  active2 = index;
  if (changed) {
    prioritizeOptions(cells2[index].id);
    rememberFocus();
    updateRail();
  }
  cells2[index].readIfFollowing();
  cells2.forEach((c, i) => c.node.classList.toggle("selected", i === index));
}
function persist() {
  if (!valid3 || doc.readOnly) return;
  const gen = revision;
  const seq = ++saveNumber;
  saving = true;
  void write(storageKey, board).then(
    () => {
      if (gen === revision && seq === saveNumber) {
        saving = false;
        saveError2 = "";
        sharedLayout?.resume();
        announce();
      }
    },
    () => {
      if (gen === revision && seq === saveNumber) {
        saving = false;
        saveError2 = "배치 자동 저장 실패 · 새로고침 버튼으로 다시 시도하세요.";
        announce();
      }
    }
  );
}
function giveFocus(index) {
  const c = cells2[index];
  if (!c) return;
  if (zoomed && index !== active2) {
    zoomed = false;
    position();
  }
  focus(index);
  if (compact.matches && !rail.node.hidden) showRail(false);
  c.node.scrollIntoView({ block: "nearest", inline: "nearest" });
  wantFocus = void 0;
  if (c.vacant()) {
    (c.change.disabled ? layoutButton : c.change).focus({ preventScroll: true });
    return;
  }
  if (c.questions.blocking()) {
    c.questions.node.focus({ preventScroll: true });
    return;
  }
  if (c.queue.editing()) {
    c.queue.node.querySelector("textarea")?.focus({ preventScroll: true });
    return;
  }
  if (c.input.disabled) {
    c.stream.focus({ preventScroll: true });
    if (document.activeElement === c.stream) wantFocus = { cell: c, from: c.stream };
    return;
  }
  focusInput(c);
}
function focusInput(c) {
  if (document.activeElement === c.input) return;
  c.input.focus({ preventScroll: true });
  const pos = c.draft.position;
  if (pos) c.input.setSelectionRange(...pos);
}
function finishFocus() {
  if (!wantFocus?.cell) return;
  const { cell: c, from } = wantFocus;
  if (cells2[active2] !== c || c.node.hidden || c.vacant() || !writeable() || c.stale || c.questions.blocking() || c.queue.editing() || keysBlocked()) return cancelFocus();
  if (c.input.disabled) return;
  if (document.activeElement !== document.body && document.activeElement !== from)
    return cancelFocus();
  if (!document.hasFocus() || pageHidden()) return;
  cancelFocus();
  if (!visibleInStage(c.input, stage2.getBoundingClientRect())) return;
  focusInput(c);
  if ((from === c.compose || from === c.stream) && c.input.selectionStart !== c.input.selectionEnd)
    c.input.selectionStart = c.input.selectionEnd;
}
function nameOf(id) {
  const chat = lookup.get(id);
  return chat ? title(chat) : lastList ? "세션 다시 선택" : "불러오는 중…";
}
function tabRow(id) {
  const chat = lookup.get(id);
  return {
    id,
    name: nameOf(id),
    detail: chat ? subtitle(chat) : "",
    state: tabMemory.failed(id) ? "failed" : tabMemory.finished(id) ? "finished" : chat?.state,
    locked: sending.has(id)
  };
}
function goToTab(id) {
  const pane = paneOf(board, id);
  if (pane < 0) return;
  if (board.slots[pane] === id || setBoard({ board: showTab(board, pane, id), active: pane }))
    giveFocus(pane);
}
function stepTab(step) {
  const tabs = tabsOf(board, active2);
  if (tabs.length < 2) return showNote("이 칸에는 다른 탭이 없어요.");
  const at = tabs.indexOf(board.slots[active2]) + step;
  goToTab(tabs[(at + tabs.length) % tabs.length]);
}
function select(index, { id }, add = false) {
  if (paneOf(board, id) >= 0) return goToTab(id);
  if (!writeable() || !cells2[index] || !lookup.has(id)) return;
  const next = add ? addTab(board, index, id) : replaceTab(board, index, id);
  if (!next) noteTabLimit();
  else if (setBoard({ board: next, active: index })) giveFocus(index);
}
function noteTabLimit() {
  showNote(`탭은 ${MAX_TABS}개까지 열 수 있어요.`);
}
async function refreshCreated(id, index, cell = cells2[index], current) {
  const generation = revision;
  const selection = new AbortController();
  const stop = () => selection.abort();
  for (const type of ["pointerdown", "keydown", "compositionstart", "input"])
    document.addEventListener(type, stop, { capture: true, signal: selection.signal });
  try {
    for (const ms of [0, 240, 620, 1e3]) {
      if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
      if (generation !== revision || current && !current()) return;
      await poll(true, "inventory");
      if (generation !== revision || current && !current() || !id || muted || !writeable()) return;
      if (selection.signal.aborted || suspended() || cell !== cells2[index] || active2 !== index || cell.busy() || filesPaneFocused() || menuOpen()) break;
      const session = lookup.get(id);
      if (!session) continue;
      if (compact.matches) showRail(false);
      select(index, session, !cell.vacant());
      return;
    }
  } finally {
    selection.abort();
  }
  showNote("새 채팅을 만들었어요. 세션 목록에서 선택하세요.");
}
function startCreation(index, anchor, intent) {
  const cell = cells2[index];
  const gen = revision;
  const canRun = () => !muted && gen === revision && writeable() && !frame.inert && cells2[index] === cell;
  if (!cell || !canRun()) return;
  if (intent.kind === "chat" && allTabs(board).length >= MAX_TABS) return noteTabLimit();
  focus(index);
  openCreation(anchor, intent, {
    canRun,
    async refresh() {
      await treeFlight;
      if (canRun()) await refreshWorktrees(true);
    },
    created: (id) => refreshCreated(id, index, cell, canRun),
    notify: showNote
  });
}
function newTab(index = active2) {
  const cell = cells2[index];
  if (!cell) return;
  const add = !cell.vacant();
  if ((add || !cell.id) && allTabs(board).length >= MAX_TABS) return noteTabLimit();
  choose(index, add ? cell.add : cell.change, add ? "add" : "fill");
}
function changeSession(index = active2) {
  if (cells2[index]) choose(index, cells2[index].change);
}
function choose(index, anchor, mode = cells2[index].vacant() ? "fill" : "change") {
  if (!writeable()) return;
  const toggle = anchor.getAttribute("aria-expanded") === "true";
  sessionPicker?.dismiss();
  menuClose?.();
  if (toggle) return;
  refreshChoices();
  const gen = revision;
  sessionPicker = picker(
    sessions,
    {
      mode,
      current: board.slots[index],
      places: placeNames(board, index)
    },
    (s) => {
      if (gen === revision && writeable()) select(index, s, mode === "add");
    },
    anchor,
    partial,
    () => {
      sessionPicker = void 0;
    },
    worktrees,
    settings3,
    preference.change,
    (target, intent) => startCreation(index, target, intent)
  );
}
function fillRecent() {
  if (!writeable()) return;
  const open = allTabs(board);
  const picks = recent(sessions, [...board.slots, ...open]).slice(0, MAX_TABS - open.length);
  if (!picks.length) return showNote("더 불러올 채팅이 없어요. Orca에서 새 채팅을 열어 주세요.");
  const slots = board.slots.map((id) => id ?? picks.shift()?.id ?? null);
  if (setBoard({ board: { ...board, slots }, active: active2 })) giveFocus(active2);
}
function leavingCells(next) {
  const open = new Set(allTabs(next));
  return everyCell().filter(({ id }) => id && !open.has(id));
}
function setBoard(change, kind) {
  if (!writeable()) return false;
  const next = normalize(change.board);
  const index = Math.max(0, Math.min(change.active, next.slots.length - 1));
  const open = new Set(allTabs(next));
  const leaving = allTabs(board).filter((id) => !open.has(id));
  const going = leavingCells(next);
  if (leaving.some((id) => sending.has(id)) || going.some((c) => c.delivering())) {
    showNote("전송 중인 채팅은 전송이 끝나면 뺄 수 있어요.");
    return false;
  }
  if (going.some((c) => c.queue.editing())) {
    showNote("편집 중인 대기 메시지를 저장하거나 취소한 뒤 칸을 바꾸세요.");
    return false;
  }
  const moved = prepareMove(cells2);
  if (kind !== "restore") removals.record({ board, active: active2 }, next);
  if (board.tree !== next.tree || board.slots.length !== next.slots.length)
    void widths.remember(storageKey, board, next).catch(() => showNote("칸 너비를 저장하지 못했어요."));
  if (kind === "bulk" || index !== active2 || next.slots.length !== cells2.length) zoomed = false;
  board = next;
  active2 = index;
  draw();
  moved?.(cells2);
  if (kind === "bulk" ? leaving.length : leaving.length > 1)
    showNote(
      `채팅 ${leaving.length}개를 Grid에서 뺐어요. ${keyText("restore")}로 되돌릴 수 있어요.`
    );
  else if (leaving.length || kind === "restore") showNote("");
  persist();
  rememberFocus();
  return true;
}
function shownBefore(pane, id) {
  return tabMemory.latest(tabsOf(board, pane).filter((tab) => tab !== id));
}
function takeOffTab(id = board.slots[active2]) {
  if (!id) return takeOffPane(active2);
  const pane = paneOf(board, id);
  if (pane < 0) return;
  if (tabsOf(board, pane).length < 2) return takeOffPane(pane);
  const next = removeTab(board, pane, id, shownBefore(pane, id));
  if (setBoard({ board: next, active: pane })) giveFocus(pane);
}
function canRemovePane(index) {
  return writeable() && (cells2.length > 1 || !!board.slots[index]);
}
function takeOffPane(index) {
  if (!canRemovePane(index)) return;
  if (setBoard(closePane(board, index, active2))) giveFocus(active2);
}
function restoreRemoved() {
  if (!writeable()) return;
  const back = removals.restore({ board, active: active2 }, known);
  if (!back) return showNote("되돌릴 채팅이 없어요.");
  if (setBoard(back, "restore")) giveFocus(active2);
  else removals.record(back, board);
}
function canAddPane() {
  return writeable() && board.slots.length < MAX_PANES;
}
function extendGrid(action2, index = active2) {
  if (!writeable()) return;
  if (!canAddPane()) return showNote(`칸은 ${MAX_PANES}개까지 만들 수 있어요.`);
  const next = action2 === "add-pane" ? addColumn(board) : insertPane(board, index, action2 === "split-right" ? "x" : "y", null);
  openPane(next, action2);
}
function openPane(next, action2) {
  if (!setBoard(next)) return;
  giveFocus(next.active);
  choose(next.active, cells2[next.active].change, action2);
}
async function changeCount(count) {
  const before = board;
  const menu = menuClose;
  let remembered;
  let missed = false;
  if (count > 1) {
    try {
      remembered = await widths.read(storageKey, count);
    } catch {
      missed = true;
    }
    if (menu !== menuClose || board !== before || !writeable() || muted || keysBlocked()) return;
  }
  const next = selectColumns(board, count, active2, remembered);
  const selected = board.slots[active2];
  const index = selected ? next.slots.indexOf(selected) : active2;
  if (!setBoard({ board: next, active: index }, "bulk")) return;
  giveFocus(active2);
  if (missed && count >= before.slots.length) showNote("저장한 칸 너비를 읽지 못했어요.");
}
function toggleZoom(index) {
  if (cells2.length < 2) return;
  sessionPicker?.dismiss();
  menuClose?.();
  focus(index);
  const moved = prepareMove(cells2);
  zoomed = !zoomed;
  position();
  moved?.(cells2);
  giveFocus(index);
}
function balancePanes() {
  if (!writeable() || board.slots.length < 2) return;
  zoomed = false;
  board = balance(board);
  position();
  cells2[active2].node.scrollIntoView({ block: "nearest", inline: "nearest" });
  persist();
}
function layoutMenu() {
  const { index } = cells2[active2];
  const toggle = layoutButton.getAttribute("aria-expanded") === "true";
  sessionPicker?.dismiss();
  menuClose?.();
  if (toggle) return;
  menuClose = openLayout(layoutButton, {
    board,
    active: active2,
    quiet,
    updates,
    paneCommands: [
      {
        action: "split-right",
        label: "오른쪽으로 나누기",
        enabled: canAddPane(),
        run: () => extendGrid("split-right", index)
      },
      {
        action: "split-down",
        label: "아래로 나누기",
        enabled: canAddPane(),
        run: () => extendGrid("split-down", index)
      },
      {
        action: "zoom",
        label: zoomed ? "원래 크기로 복원" : "칸 확대",
        enabled: cells2.length > 1,
        run: () => toggleZoom(index)
      },
      {
        action: "remove-pane",
        label: shortcuts["remove-pane"].label,
        enabled: canRemovePane(index),
        run: () => takeOffPane(index)
      }
    ],
    writable: writeable(),
    recent: writeable() && online && !!sessions.length && board.slots.includes(null),
    resize: changeCount,
    fill: fillRecent,
    append: () => extendGrid("add-pane"),
    reset: balancePanes,
    apply: (saved, index2) => {
      if (setBoard({ board: saved, active: index2 }, "bulk")) giveFocus(active2);
    }
  });
}
function usable(action2) {
  if (action2 === "remove-pane" || action2 === "remove-tab") return canRemovePane(active2);
  return writeable() || !shortcuts[action2].edits;
}
function runShortcut({ action: action2, code }) {
  switch (action2) {
    case "new-tab":
      return newTab();
    case "previous-tab":
      return stepTab(-1);
    case "next-tab":
      return stepTab(1);
    case "remove-tab":
      return takeOffTab();
    case "restore":
      return restoreRemoved();
    case "change-session":
      return changeSession();
    case "add-pane":
    case "split-right":
    case "split-down":
      return extendGrid(action2);
    case "balance":
      return balancePanes();
    case "one-row":
      if (!flat(boardTree(board))) return changeCount(board.slots.length);
      return;
    case "go-pane":
      return giveFocus(Number(code.at(-1)) - 1);
    case "go-neighbor": {
      const { boxes } = geometry(boardTree(board), stage2.clientWidth, stage2.clientHeight);
      return giveFocus(neighbor(boxes, active2, code));
    }
    case "remove-pane":
      return takeOffPane(active2);
    case "zoom":
      return toggleZoom(active2);
    case "session-list":
      return toggleRail();
    case "layout-menu":
      return layoutMenu();
    case "all-shortcuts":
      return openShortcuts();
  }
}
function keysBlocked() {
  return frame.inert || !cells2[active2] || menuOpen() || root.matches(".dragging,.resizing");
}
window.addEventListener(
  "keydown",
  (e) => {
    if (e.isTrusted && !e.repeat && (e.metaKey || e.ctrlKey)) frameBudget.key();
  },
  { capture: true, passive: true }
);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || keysBlocked()) return;
  const { reply, input } = cells2[active2];
  if (reply.active() && !input.disabled) {
    e.preventDefault();
    reply.clear();
    input.focus({ preventScroll: true });
  } else if (zoomed) {
    e.preventDefault();
    toggleZoom(active2);
  }
});
onShortcut(
  (e) => {
    const claimed = e.defaultPrevented && !(e.key === "Enter" && e.target instanceof Element && e.target.closest(".ProseMirror"));
    const match = matchShortcut(e, claimed);
    if (!match || keysBlocked()) return;
    if (match.action !== "go-neighbor") {
      if (!usable(match.action)) return;
      if (filesPaneFocused() && shortcuts[match.action].chatOnly) return;
    }
    return match;
  },
  (match) => {
    if (!match.repeat) runShortcut(match);
  }
);
document.addEventListener(
  "pointerdown",
  (e) => {
    if (compact.matches && !rail.node.hidden && !rail.node.contains(e.target) && !e.target.closest(".creation-menu, .creation-dialog"))
      showRail(false);
  },
  true
);
function repeatable(target) {
  if (target.matches(".pane-head")) return "header";
  if (target.closest(".tab-close")) return "tab";
  if (target.closest(".pane-head>.close")) return "pane";
}
var firstClick;
document.addEventListener(
  "click",
  (e) => {
    const target = e.target;
    const part = repeatable(target);
    if (e.detail < 2) firstClick = part;
    else if (target.closest(".pane-head,.grid-toolbar") && (!part || part !== firstClick))
      e.stopPropagation();
  },
  true
);
var Cell = class {
  constructor(index, id) {
    this.id = id;
    this.moveTo(index);
    this.stream.addEventListener("pointerdown", (event) => {
      if (event.isPrimary && this.following && this.unreadFrom !== void 0)
        this.holdDivider(event.pointerId);
    }, true);
    this.node.onpointerdown = (event) => {
      focus(this.index);
      if (event.button === 0 && event.target === this.input && this.input.disabled && writeable())
        wantFocus = { cell: this, from: document.body };
    };
    this.node.addEventListener("focusin", () => focus(this.index));
    this.change.onclick = () => changeSession(this.index);
    this.add.onclick = () => newTab(this.index);
    this.remove.onclick = () => takeOffPane(this.index);
    this.pick.onclick = () => choose(this.index, this.pick);
    this.pick.prepend(icon("plus"));
    this.pick.append(keys("new-tab"));
    const extras = element("div", "extras");
    extras.append(this.zoom, this.finder.button);
    this.head.append(this.strip.node, this.add, extras, this.remove);
    this.strip.watch();
    showKey(this.pick, "new-tab");
    showKey(this.add, "new-tab");
    showKey(this.zoom, "zoom");
    showKey(this.remove, "remove-pane");
    for (const { dataset } of [this.pick, this.change]) dataset.hintAt = "start";
    let beforeDrag = index;
    let restoreFocus = () => {
    };
    this.head.addEventListener(
      "pointerdown",
      () => {
        beforeDrag = active2;
        restoreFocus = keepFocus();
      },
      true
    );
    const place = (drop, id2) => {
      if (zoomed && drop.zone !== "strip") return;
      const from = this.index;
      return applyDrop({ board, from, id: id2, next: id2 && shownBefore(from, id2) }, drop);
    };
    this.cancelDrag = dragTitle(this.change, this.node, {
      canDrag: (id2) => !this.disposed && !this.node.hidden && writeable() && (cells2.length > 1 && !zoomed || !!id2 && tabsOf(board, this.index).length > 1) && !menuOpen() && !root.matches(".resizing") && !cells2.some((c) => c.editing),
      preview: (drop, id2) => {
        const next = place(drop, id2);
        if (!next) return;
        return geometry(boardTree(next.board), stage2.clientWidth, stage2.clientHeight).boxes[next.active];
      },
      move: (drop, id2) => {
        const next = place(drop, id2);
        if (next && setBoard(next)) giveFocus(next.active);
      },
      cancel: () => {
        if (cells2[this.index] !== this || !cells2[beforeDrag]) return;
        focus(beforeDrag);
        const { activeElement } = document;
        const lost = activeElement === document.body || this.head.contains(activeElement);
        if (!document.hasFocus() || !lost) return;
        giveFocus(beforeDrag);
        restoreFocus();
      }
    });
    this.head.title = "탭을 다른 제목 줄로 끌어 옮기거나 가장자리로 끌어 분할\n빈 곳을 끌어 칸 전체 이동 · 두 번 클릭해 확대 또는 복원";
    this.head.ondblclick = (e) => {
      if (e.target === this.head && firstClick === "header") toggleZoom(this.index);
    };
    this.zoom.onclick = () => toggleZoom(this.index);
    const inner = element("div", "empty-inner");
    this.recentButton.onclick = fillRecent;
    inner.append(this.pick, this.recentButton, holdTip());
    this.empty.append(inner);
    this.historyStatus.setAttribute("role", "status");
    this.historyStatus.hidden = true;
    this.body.append(
      this.finder.bar,
      this.stream,
      this.bottom,
      this.workerDock.node,
      this.historyStatus
    );
    this.stream.tabIndex = 0;
    this.node.addEventListener(
      "keydown",
      (event) => {
        if (!fileShortcut(event)) return;
        this.openDraft(event);
        if (!event.defaultPrevented) this.openFile(event);
      },
      true
    );
    for (const type of ["click", "auxclick", "contextmenu"]) {
      this.node.addEventListener(type, (event) => this.openDraft(event), true);
      this.node.addEventListener(type, (event) => this.openFile(event));
    }
    this.stream.addEventListener("grid-image-size", () => this.end());
    this.stream.addEventListener("grid-agent-layout", (event) => {
      if (this.following || this.historyPaused || this.node.hidden || !(event.target instanceof HTMLElement) || event.target.getBoundingClientRect().bottom > this.stream.getBoundingClientRect().top) return;
      const detail = event.detail;
      detail.restore = this.keepPosition("refresh");
    });
    this.node.addEventListener("grid-image-expired", () => {
      this.version = void 0;
      void this.refresh(true);
    });
    this.stream.setAttribute("aria-label", "대화 기록");
    this.stream.addEventListener(
      "wheel",
      (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || event.deltaY >= 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY) || this.stream.scrollTop > (this.historyStatus.hidden ? 1 : 600) || !this.older && !this.shifted && !this.historyStart)
          return;
        for (let node = event.target; node && node !== this.stream; node = node.parentElement) {
          if (node.scrollHeight <= node.clientHeight) continue;
          const style2 = getComputedStyle(node);
          if (/^(auto|scroll)$/.test(style2.overflowY) && (node.scrollTop > 0 || style2.overscrollBehaviorY !== "auto"))
            return;
        }
        void this.fetchOlder();
      },
      { passive: true }
    );
    this.stream.addEventListener("keydown", (event) => {
      if (event.key === "Home" || (event.ctrlKey || event.metaKey) && event.code === "KeyA")
        this.showLoadedHistory();
      if (event.target === this.stream && this.stream.scrollTop <= 1 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && ["PageUp", "ArrowUp", "Home"].includes(event.key))
        void this.fetchOlder();
    });
    this.stream.onscroll = () => {
      if (this.node.hidden || !this.stream.clientHeight) return;
      const top = this.stream.scrollTop;
      const gap = this.stream.scrollHeight - this.stream.clientHeight - top;
      if (gap <= 4) {
        if (top > this.previousTop) this.resumeFollowing();
        else if (!this.olderRequest) this.following = true;
      } else if (top < this.previousTop) this.following = false;
      const atBottom = gap < 48 && (this.following || this.unreadFrom === void 0);
      if (this.bottom.hidden !== atBottom) this.bottom.hidden = atBottom;
      if (this.historyStatus.hidden && !this.following && top < this.previousTop && top < 600)
        void this.fetchOlder();
      if (!this.historyStatus.hidden && !this.olderRequest && (top > 600 || top > 0 && this.following))
        this.historyStatus.hidden = true;
      this.previousTop = top;
      this.readIfFollowing();
    };
    this.bottom.hidden = true;
    this.bottom.onclick = () => this.followLatest();
    this.observer = new ResizeObserver(() => this.layoutHistory());
    this.observer.observe(this.stream);
    this.node.addEventListener("keydown", this.questions.keydown);
    const compose = this.compose;
    const meta = element("div", "meta");
    this.note.setAttribute("role", "status");
    this.attachments = createAttachments(this.input, this.node, () => {
      if (!this.id) return;
      this.draft.files = this.attachments.items();
      this.backup();
      if (!this.draft.uncertain) this.draft.note = void 0;
      this.update();
      this.end();
    });
    meta.append(
      this.attachments.button,
      this.options.permission,
      this.where,
      this.state,
      this.options.model,
      this.send,
      this.stop
    );
    compose.append(this.reply.node, this.attachments.node, this.suggestion.node, meta);
    let marginPress;
    compose.onpointerdown = (event) => {
      marginPress = event.button === 0 && (event.target === compose || event.target === meta) ? event : void 0;
    };
    compose.onclick = (event) => {
      const down = marginPress;
      marginPress = void 0;
      if (!down || event.target !== down.target || !event.isTrusted || Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) >= 4 || !document.getSelection()?.isCollapsed) return;
      wantFocus = { cell: this, from: compose };
      finishFocus();
    };
    this.workspaceButton.append(this.workspaceLabel);
    this.workspaceButton.onclick = (e) => {
      if (!e.isTrusted || e.detail > 1 || this.disposed || !this.id) return;
      const draft = this.draft;
      void this.openOriginal().catch(() => {
        if (!this.disposed && draft === this.draft) {
          draft.note = "원본 채팅을 열지 못했어요.";
          this.update();
        }
      });
    };
    this.streamButton.onclick = (e) => {
      if (e.isTrusted) connectionDialog();
    };
    this.context.append(this.workspaceButton, this.streamButton);
    this.foot.append(
      this.questions.node,
      this.queue.node,
      this.note,
      this.commandAnchor,
      compose,
      this.context
    );
    this.node.append(this.head, this.empty, this.body, this.foot);
    this.input.rows = 1;
    const remember = () => {
      if (this.loaded) this.draft.position = [this.input.selectionStart, this.input.selectionEnd];
    };
    const syncInput = () => {
      this.recalled = void 0;
      remember();
      if (this.id) {
        this.draft.text = this.input.value;
        const clearNote = !!this.draft.note && !this.draft.uncertain;
        if (clearNote) this.draft.note = void 0;
        this.backup();
        if (clearNote) this.update();
        else this.updateInput();
        this.grow();
      }
    };
    this.input.addEventListener("compositionstart", () => {
      this.editing = true;
      this.suggestion.update();
    });
    const finishComposition = () => {
      if (!this.editing) return;
      this.editing = false;
      syncInput();
      if ((this.recheck || this.questions.blocking()) && !this.disposed && this.index >= 0)
        this.update();
      if (this.stale) void this.refresh(true);
    };
    this.input.addEventListener("compositionend", finishComposition);
    this.input.onblur = () => {
      finishComposition();
      remember();
      void flushChat(this.draft);
    };
    this.input.onselect = remember;
    this.input.oninput = syncInput;
    this.input.addEventListener("beforeinput", (e) => {
      if (this.recheck && !e.isComposing) e.preventDefault();
      else preventCompositionBreak(e, this.editing);
    }, true);
    const guardTransfer = (e) => {
      if (this.recheck) e.preventDefault();
    };
    this.node.addEventListener("paste", guardTransfer, true);
    this.node.addEventListener("drop", guardTransfer, true);
    this.input.onkeydown = (e) => {
      if (this.recheck) return;
      if (this.commands.keydown(e) || this.editing || e.isComposing || e.keyCode === 229) return;
      const steer = (e.metaKey || e.ctrlKey) && e.key === "Enter";
      if (e.isTrusted && !e.altKey && (e.key === "Escape" || steer) && !menuOpen()) {
        if (e.key === "Escape" && this.turnKey && !this.reply.active() && !zoomed && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) void this.interrupt(true);
          return;
        }
        if (steer) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            if (e.shiftKey || !this.input.value.trim() && !this.attachments.items().length)
              void this.steerHead();
            else void this.submit(true);
          }
          return;
        }
      }
      if (this.suggestion.keydown(e, menuOpen)) return;
      if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !this.attachments.items().length && (this.recalled || !this.input.value && e.key === "ArrowUp") && visualEdge(this.input, e.key === "ArrowUp" ? "start" : "end")) {
        const items = this.recalled?.items ?? recallItems(this.entries);
        if (items.length) {
          e.preventDefault();
          const index2 = Math.min(
            items.length - 1,
            (this.recalled?.index ?? -1) + (e.key === "ArrowUp" ? 1 : -1)
          );
          this.input.value = items[index2] ?? "";
          this.draft.skills = void 0;
          this.input.setSelectionRange(this.input.value.length, this.input.value.length);
          this.commands.reset();
          this.input.dispatchEvent(new InputEvent("input"));
          if (index2 >= 0) this.recalled = { items, index: index2 };
          return;
        }
      }
      if (e.key !== "Enter" || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      if (e.isTrusted && !e.repeat) void this.submit();
    };
    this.send.onclick = (e) => {
      if (e.isTrusted && e.detail < 2) void this.submit();
    };
    this.stop.onclick = (e) => {
      if (e.isTrusted && e.detail < 2) void this.interrupt();
    };
    this.update();
  }
  id;
  node = element("section", "pane");
  draft = { text: "", files: [] };
  input = element("textarea");
  suggestion = suggestionField(this.input);
  promptSuggestion;
  question;
  compose = element("div", "compose");
  commandAnchor = element("div");
  commandTarget(card) {
    const { id, scope } = this;
    const agent = id && lookup.get(id)?.agent;
    if (!id || !scope || !agent || this.recheck || !online || this.disposed || this.stale || scope !== this.draft.scope)
      return;
    const next = card ? card.editAgent ?? card.targetAgent : this.draft.pick?.agent;
    return {
      id,
      scope,
      agent,
      ...next && next !== agent ? { pickedAgent: next } : {},
      ...card ? { editing: true } : {}
    };
  }
  commands = createCommandMenu(this.input, this.commandAnchor, {
    target: () => this.commandTarget(),
    marks: () => this.draft.skills ?? [],
    setMarks: (marks) => {
      this.draft.skills = marks.length ? marks : void 0;
    },
    dispatch: (session) => void this.submit(false, session)
  });
  questions = createQuestions(
    () => !this.disposed && active2 === this.index && !this.node.hidden && !menuOpen(),
    async (answer) => {
      const id = this.id;
      if (!id || !valid3 || !online || doc.readOnly || this.stale || this.disposed || this.question?.key !== answer.key || sending.has(id))
        throw { code: "conflict" };
      sending.add(id);
      this.update();
      try {
        const result = await orca.plugin.request("grid.answer", { id, ...answer });
        if (result.accepted !== true) throw Error("unconfirmed");
      } finally {
        sending.delete(id);
        if (!this.disposed) this.update();
      }
    },
    () => {
      if (!this.disposed) {
        this.version = void 0;
        this.update();
        void this.refresh(true);
      }
    },
    () => this.id
  );
  slash = createSlash(
    this.input,
    () => this.openOriginal(),
    (id) => this.options.openModel(id),
    () => {
      this.optionsRead = 0;
      void this.refresh(true);
    },
    async (signal, requireChoices) => !this.settings || requireChoices && !this.settings.models.length ? this.loadModels(signal) : this.settings,
    async (key2, value, version2) => {
      await this.changeOptions({ [key2]: value }, version2);
      if (this.draft.pick) this.selectAgent(void 0);
    }
  );
  submittedSuggestion;
  head = element("div", "pane-head");
  change = button("세션 변경", "choose");
  indicator = element("span", "dot");
  strip = createTabStrip(this.change, goToTab, takeOffTab);
  add = button("새 탭으로 세션 추가", "icon new-tab", "plus");
  zoom = button("확대", "icon maximize", "zoom");
  recentButton = button("최근 채팅 열기", "recent");
  cancelDrag;
  version;
  liveRevision;
  entries = [];
  historyStart = 0;
  scope;
  ownerToken;
  older;
  // Display-only command changes may move the first row of the 100-row
  // window. Only grid.read may supply a cursor for the new boundary.
  shifted = false;
  requestEarlier = false;
  historyKey;
  olderRequest;
  historyStatus = element("div", "history-status");
  historyPaused = false;
  historyFrame = 0;
  triedFill = false;
  expandedHistory;
  renderState = { state: "", truncated: false };
  settings;
  optionsRead = 0;
  context = element("div", "chat-context");
  workspaceLabel = element("span", "clip");
  workspaceButton = button("원본 채팅 열기", "context-workspace", "branch");
  streamButton = button("실시간 응답 연결", "context-stream", "activity");
  optionRevision = 0;
  changingOption = false;
  options = createOptions({
    change: (values, version2) => this.changeOptions(values, version2),
    select: (pick) => this.selectAgent(pick),
    reveal: () => this.openOriginal(),
    load: (signal) => this.loadModels(signal),
    focus: () => {
      if (!this.disposed && !this.node.hidden && active2 === this.index && !this.input.disabled)
        this.input.focus({ preventScroll: true });
    },
    error: (note) => {
      if (this.disposed || this.draft.uncertain) return;
      this.draft.note = note;
      this.update();
    }
  });
  selectAgent(pick) {
    const id = this.id;
    if (!id || this.disposed || !this.scope || this.scope !== this.draft.scope || doc.readOnly || !valid3 || !online || this.stale || sending.has(id) || pick && (pick.pickedFromAgent !== lookup.get(id)?.agent || !this.queueView?.key))
      throw { code: "conflict" };
    this.draft.pick = pick;
    this.commands.reset();
    if (!this.draft.uncertain) this.draft.note = void 0;
    this.backup();
    this.update();
  }
  async loadModels(life) {
    const { id, scope, ownerToken } = this;
    if (!id || this.changingOption) throw { code: "conflict" };
    const revision2 = ++this.optionRevision;
    const signal = AbortSignal.any([life, AbortSignal.timeout(6500)]);
    const check4 = () => {
      signal.throwIfAborted();
      if (this.disposed || this.node.hidden || !online || this.stale || !lookup.has(id) || this.id !== id || this.scope !== scope || revision2 !== this.optionRevision)
        throw { code: "conflict" };
    };
    for (const delay of [0, 350, 800, 1600]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      check4();
      await requestSlot();
      check4();
      const result = await orca.plugin.request(
        "grid.options",
        { id, action: "catalog", ownerToken, scope },
        { signal }
      );
      check4();
      if (result.listingInProgress) continue;
      this.settings = result;
      this.optionsRead = Date.now();
      this.update();
      return result;
    }
    throw { code: "unavailable" };
  }
  async changeOptions(values, version2) {
    const { id, ownerToken, scope } = this;
    if (!id || this.disposed || doc.readOnly || !online || !valid3 || this.stale || !lookup.has(id) || this.changingOption || this.settings?.version !== version2 || sending.has(id))
      throw { code: "conflict" };
    this.changingOption = true;
    const revision2 = ++this.optionRevision;
    this.optionsRead = 0;
    this.update();
    try {
      for (const key2 of ["model", "effort", "serviceTier", "fastMode"]) {
        const value = values[key2];
        if (value === void 0) continue;
        const settings4 = this.settings;
        if (!settings4 || settings4.agent !== lookup.get(id)?.agent || this.stale || this.id !== id || this.scope !== scope || this.ownerToken !== ownerToken || lookup.get(id)?.ownerToken !== ownerToken)
          throw { code: "conflict" };
        const selected = key2 === "model" || key2 === "effort" ? settings4[key2] : settings4.speed?.key === key2 ? settings4.speed.value : void 0;
        if (selected === value) continue;
        const result = await orca.plugin.request("grid.options", {
          id,
          action: "set",
          ownerToken,
          scope,
          key: key2,
          value,
          version: settings4.version
        });
        if (this.disposed || revision2 !== this.optionRevision || this.id !== id)
          throw { code: "conflict" };
        this.settings = result;
      }
      this.optionsRead = Date.now();
    } finally {
      this.changingOption = false;
      if (!this.disposed) this.update();
    }
  }
  async openOriginal() {
    if (!this.id || !this.queueView?.key || this.disposed || !online) throw Error("unavailable");
    await orca.plugin.request("grid.reveal", { id: this.id, key: this.queueView.key });
  }
  fileNotice = "";
  openDraft(event) {
    if (!event.isTrusted || this.disposed || !(event.target instanceof Element)) return;
    const button2 = event.target.closest(
      "button.attachment-file,button.attachment-thumb"
    );
    const draft = button2 && draftFiles.get(button2);
    const { id, scope } = this;
    if (!button2 || !draft || !id || !scope || button2.disabled) return;
    if (button2.classList.contains("attachment-thumb") && !event.shiftKey && event.type === "click")
      return;
    const currentLink = () => !this.disposed && this.id === id && this.scope === scope && this.node.contains(button2) ? button2 : void 0;
    activateFile(
      event,
      button2,
      { id, scope, draft: draft.file },
      {
        currentLink,
        editor: (_anchor, { openCopy }) => draft.show(openCopy),
        fail: (error) => {
          if (currentLink()) this.showFileNotice(openFileError(error));
        }
      }
    );
  }
  showFileNotice(message) {
    this.fileNotice = message;
    this.update();
    setTimeout(() => {
      if (!this.disposed && this.fileNotice === message) {
        this.fileNotice = "";
        this.update();
      }
    }, 5e3);
  }
  openFile(event) {
    if (!event.isTrusted || this.disposed || !(event.target instanceof Element)) return;
    if ("button" in event && event.type === "auxclick" && event.button !== 1) return;
    const selector = "button[data-file-href],button[data-attachment-key]";
    const button2 = event.target.closest(selector);
    const { id, scope } = this;
    if (!button2 || !id) return;
    const container = [this.stream, this.questions.node, this.queue.node].find(
      (node) => node.contains(button2)
    );
    if (!container) return;
    event.preventDefault();
    const { fileHref: href, attachmentKey: key2, attachmentName: name2 } = button2.dataset;
    const changedRow = ".changed-files .file-row";
    const fromChange = container === this.stream && href?.startsWith("/") && button2.matches(changedRow);
    const messageId = (node) => node.closest("[data-tool-id]")?.dataset.toolId ?? node.closest("[data-message-id]")?.dataset.messageId;
    const fromMessage = !fromChange && container === this.stream && href && messageId(button2);
    const source = href && scope ? {
      id,
      scope,
      href,
      ...fromChange ? { fromChange: true } : fromMessage ? { fromMessage } : {}
    } : void 0;
    const currentLink = () => {
      if (this.disposed || this.id !== id || this.scope !== scope) return;
      if (container.contains(button2) && (!fromChange || button2.matches(changedRow)) && (!fromMessage || messageId(button2) === fromMessage))
        return button2;
      return Array.from(container.querySelectorAll(selector)).find(
        (candidate) => href ? candidate.dataset.fileHref === href && (!fromChange || candidate.matches(changedRow)) && (!fromMessage || messageId(candidate) === fromMessage) : !!key2 && candidate.dataset.attachmentKey === key2
      );
    };
    const fail2 = (error) => {
      if (!currentLink()) return;
      const message = scope ? openFileError(error) : "로컬 채팅에 연결된 뒤 파일을 열 수 있어요.";
      this.showFileNotice(message);
    };
    if (this.fileNotice) {
      this.fileNotice = "";
      this.update();
    }
    const target = source ?? (key2 && name2 ? { key: key2, name: name2 } : void 0);
    if (!scope || !target) return fail2(Error("unavailable"));
    activateFile(event, button2, target, {
      direct: button2.classList.contains("file-row"),
      currentLink,
      editor: (anchor, hint) => {
        if (key2?.startsWith("image:") && anchor instanceof HTMLButtonElement) preview(anchor);
        else void filesPane.open(target, anchor, hint);
      },
      fail: fail2
    });
  }
  recalled;
  unreadFrom;
  editing = false;
  draftKey;
  recheck;
  inventoryChanged(before, after) {
    if (!before) {
      if (!after || !this.recheck) return false;
      if (this.recheck.agent !== after.agent || this.recheck.workspaceId !== after.workspaceId)
        this.input.blur();
      return true;
    }
    if (sameOwner(before, after) || !this.loaded && !this.readPending && !this.recheck)
      return false;
    this.retireOwner(before, !after && partial);
    return !!after;
  }
  retireOwner(before, incomplete) {
    ++this.queueRevision;
    ++this.optionRevision;
    this.settings = void 0;
    this.optionsRead = 0;
    this.pauseHistory();
    this.triedFill = false;
    this.older = void 0;
    this.shifted = false;
    this.expandedHistory = void 0;
    this.historyKey = void 0;
    this.live = false;
    this.ownerToken = void 0;
    this.version = void 0;
    this.liveRevision = void 0;
    this.turnKey = void 0;
    this.queueView = void 0;
    this.question = void 0;
    this.queueOffline = true;
    this.lastRead = 0;
    const check4 = this.recheck ??= { agent: before.agent, workspaceId: before.workspaceId };
    if (!incomplete || !this.editing || !this.scope || !this.draftKey || !before.agent || this.draft.scope !== this.scope || this.input !== document.activeElement) {
      this.input.blur();
      return;
    }
    if (check4.timer) return;
    check4.timer = window.setTimeout(() => {
      if (this.recheck === check4 && this.editing) this.input.blur();
    }, 2e3);
    window.setTimeout(() => {
      if (this.recheck === check4 && !this.disposed && !this.node.hidden && this.vacant() && !listFlight && !muted && !suspended()) void poll(true, this);
    }, 250);
  }
  remove = button("칸 빼기", "icon close", "close");
  pick = button("세션 선택", "pick");
  empty = element("div", "empty");
  body = element("div", "body");
  stream = element("div", "transcript");
  workerDock = createWorkerDock(this.stream);
  finder = createFind(
    this.stream,
    () => ({
      id: this.id,
      scope: this.scope,
      entries: this.entries,
      older: !!this.older || this.shifted,
      active: active2 === this.index && !this.node.hidden
    }),
    () => {
      this.following = false;
    },
    () => this.showLoadedHistory()
  );
  restoring = false;
  backupWarning = "";
  backup(owner = this.draft) {
    if (this.restoring || !valid3 || doc.readOnly) return;
    const pending = pendingDelivery.get(owner);
    backUpChat(
      owner,
      (message) => {
        if (!this.disposed && owner === this.draft && this.backupWarning !== message) {
          this.backupWarning = message;
          this.update();
        }
      },
      pending?.text === owner.text ? pending.nonce : void 0
    );
  }
  bottom = button("최신 메시지", "latest", "down");
  foot = element("div", "foot");
  queueView;
  queueOffline = false;
  queueRevision = 0;
  queueKeys = /* @__PURE__ */ new Map();
  attachments;
  reply = createReply(
    () => {
      const agent = this.id && lookup.get(this.id)?.agent;
      return agent ? agent[0].toUpperCase() + agent.slice(1) : "Agent";
    },
    () => {
      if (!this.id || this.disposed) return;
      this.draft.reply = this.reply.snapshot() ?? void 0;
      this.backup();
    }
  );
  queue = createQueue(
    (action2, card, editId, text2, files, move, refs) => this.queueAction(action2, card, editId, text2, files, move, refs),
    () => {
      if (!this.disposed && !this.input.disabled && active2 === this.index && !this.node.hidden)
        this.input.focus({ preventScroll: true });
    },
    (card) => this.commandTarget(card)
  );
  where = element("span", "where clip");
  state = element("span", "state clip");
  send = button("메시지 전송", "send", "send");
  stop = button("에이전트 중지", "stop", "stop");
  stopping = false;
  turnKey;
  live = false;
  observation;
  get observedState() {
    return this.observation?.state;
  }
  note = element("div", "note");
  index = -1;
  stale = "";
  stamp = "";
  lastRead = 0;
  readPending;
  openingToken;
  pendingOpening;
  again = false;
  loaded = false;
  following = true;
  previousTop = 0;
  readingPress;
  disposed = false;
  lastLabel = "";
  observer;
  grow() {
    if (nativeInputSizing) return;
    this.input.style.height = "auto";
    this.input.style.height = this.input.scrollHeight + "px";
  }
  refreshSuggestion() {
    const allowed = this.id && this.live && online && !this.stale && !this.disposed && !this.editing && !this.changingOption && this.questions.node.hidden && !this.queue.editing() && !this.queueView?.cards.length && !this.queueView?.pause && !this.attachments.items().length && !this.draft.uncertain && !sending.has(this.id) && this.observedState === "done" && this.promptSuggestion?.id !== this.submittedSuggestion;
    this.suggestion.update(allowed ? this.promptSuggestion : void 0);
  }
  resumeFollowing() {
    this.requestEarlier = false;
    if (this.expandedHistory === "reading" || !this.expandedHistory && this.olderRequest) {
      this.expandedHistory = "returned";
      this.triedFill = false;
    }
    this.cancelOlder();
    this.following = true;
  }
  followLatest() {
    this.resumeFollowing();
    this.clearUnread();
    this.end();
  }
  end() {
    if (this.following && !this.disposed && !this.readingPress) {
      const { scrollTop, scrollHeight, clientHeight } = this.stream;
      if (scrollHeight - clientHeight - scrollTop > 0.5) this.stream.scrollTop = scrollHeight;
      this.previousTop = this.stream.scrollTop;
      if (!this.bottom.hidden) this.bottom.hidden = true;
    }
  }
  away() {
    return !this.following || document.hidden || this.node.hidden || active2 !== this.index;
  }
  readIfFollowing() {
    if (!this.readingPress && this.unreadFrom !== void 0 && !this.away())
      this.clearUnread();
  }
  // Removing the divider at pointerdown can clamp scrollTop and move a link
  // out from under the pointer. Let the browser complete or cancel the click.
  holdDivider(pointerId) {
    this.readingPress?.abort();
    const press = new AbortController();
    this.readingPress = press;
    const capture = { capture: true, signal: press.signal };
    const finish = (event) => {
      if (event instanceof PointerEvent && event.pointerId !== pointerId) return;
      press.abort();
      requestAnimationFrame(() => {
        if (this.readingPress !== press) return;
        this.readingPress = void 0;
        this.readIfFollowing();
        this.end();
      });
    };
    window.addEventListener("pointerup", finish, capture);
    window.addEventListener("pointercancel", finish, capture);
    window.addEventListener("dragend", finish, capture);
    window.addEventListener("blur", finish, { signal: press.signal });
    document.addEventListener("visibilitychange", finish, capture);
    window.addEventListener("pointerdown", finish, capture);
    window.addEventListener("pointermove", (event) => {
      if (!event.buttons) finish(event);
    }, capture);
  }
  cancelReadingPress() {
    this.readingPress?.abort();
    this.readingPress = void 0;
  }
  markUnread(index) {
    const first = this.unreadFrom === void 0;
    this.unreadFrom = index;
    if (!first) return;
    this.bottom.classList.add("has-unread");
    this.bottom.replaceChildren(icon("down"), document.createTextNode("새 메시지"));
    if (!this.following) this.bottom.hidden = false;
  }
  clearUnread() {
    this.cancelReadingPress();
    this.unreadFrom = void 0;
    this.updateIndicator();
    this.bottom.classList.remove("has-unread");
    this.bottom.replaceChildren(icon("down"));
    const divider = this.stream.querySelector(".unread");
    if (divider) {
      this.observer.unobserve(divider);
      divider.remove();
      if (this.following) this.previousTop = this.stream.scrollTop;
    }
  }
  rememberDraft() {
    if (!this.loaded) return;
    this.draft.position = [this.input.selectionStart, this.input.selectionEnd];
    if (!this.node.hidden)
      this.draft.scroll = {
        following: this.following,
        top: this.stream.scrollTop,
        firstItem: this.historyStart ? this.entries[this.historyStart].itemId : void 0
      };
  }
  restoreDraft(next) {
    if (this.draft !== next) this.rememberDraft();
    if (hasDraft(this.draft) && !hasDraft(next) && !next.note)
      next.note = "대화가 바뀌어 이전 초안을 분리했어요.";
    this.restoring = true;
    this.backupWarning = "";
    this.draft = next;
    this.input.value = next.text;
    if (next.position) this.input.setSelectionRange(...next.position);
    if (wantFocus?.cell === this) {
      const selected = this.input.selectionStart !== this.input.selectionEnd;
      if (this.loaded || next.note || next.uncertain || selected && wantFocus.from !== this.stream)
        cancelFocus();
    }
    this.commands.reset();
    this.attachments.reset(next.files);
    if (next.reply) this.reply.set(next.reply.author, next.reply.text);
    else this.reply.clear();
    this.restoring = false;
    this.following = next.scroll?.following ?? true;
    this.previousTop = next.scroll?.top ?? 0;
    this.grow();
  }
  /** Its pane on screen, or -1 behind another tab. */
  moveTo(index) {
    this.index = index;
    if (index < 0) {
      this.cancelReadingPress();
      delete this.node.dataset.slot;
      delete this.node.dataset.number;
    } else {
      this.node.dataset.slot = String(index);
      this.node.dataset.number = String(index + 1);
      this.node.style.setProperty("reading-order", String(index - MAX_PANES));
    }
  }
  /** Has no chat, or one that was closed in Orca. The pane then offers "세션 선택" in its middle. */
  vacant() {
    return !this.id || !!lastList && !known(this.id);
  }
  /** A message or an answer is on its way, or the queue is being emptied. That ends with the Cell. */
  delivering() {
    return !!this.id && sending.has(this.id) || this.questions.busy() || this.queue.removing();
  }
  /** In the middle of something that would be lost with this Cell. */
  busy() {
    return this.delivering() || this.editing || this.changingOption || this.steering || this.stopping || this.slash.busy() || this.queue.editing() || !!this.node.querySelector("[data-opening-file]");
  }
  pauseHistory() {
    this.historyPaused = true;
    this.finder.rest();
    clearAgentLoads(this.stream);
    this.requestEarlier = false;
    if (this.olderRequest && this.following) this.triedFill = false;
    this.cancelOlder();
  }
  // Resume only after the worker has revalidated the displayed conversation.
  resumeHistory() {
    if (!this.historyPaused) return;
    this.historyPaused = false;
    resumeAgentLoads(this.stream);
    this.finder.wake();
    if (this.following) this.scheduleHistoryLayout();
  }
  /** Goes behind another tab with everything in place. It neither reads nor reports until then. */
  rest() {
    this.pauseHistory();
    this.rememberDraft();
    void flushChat(this.draft);
    this.cancelDrag();
    this.commands.close();
    if (wantFocus?.cell === this) cancelFocus();
    this.moveTo(-1);
    this.node.hidden = true;
    this.node.classList.remove("selected", "zoomed", "steady");
  }
  dispose() {
    this.cancelReadingPress();
    window.clearTimeout(this.recheck?.timer);
    this.rememberDraft();
    this.readPending = void 0;
    void flushChat(this.draft);
    this.slash.dispose();
    this.commands.dispose();
    this.finder.dispose();
    this.workerDock.dispose();
    clearAgentLoads(this.stream);
    this.cancelOlder();
    this.options.dispose();
    this.attachments.dispose();
    this.queue.dispose();
    this.questions.dispose();
    this.cancelDrag();
    if (wantFocus?.cell === this) cancelFocus();
    this.disposed = true;
    cancelAnimationFrame(this.historyFrame);
    this.observer.disconnect();
    this.strip.dispose();
    this.node.remove();
  }
  updateTabs() {
    if (this.index < 0) return;
    const tabs = tabsOf(board, this.index);
    const many = tabs.length > 1;
    this.head.classList.toggle("many", many);
    const unused = many || board.slots.length === 1 && !this.id;
    if (this.remove.hidden !== unused) this.remove.hidden = unused;
    if (this.add.disabled === writeable()) this.add.disabled = !writeable();
    this.strip.update(tabs.map(tabRow), tabs.indexOf(this.id), this.index, writeable());
    const vacant = this.vacant();
    const hideFind = !this.id || !known(this.id);
    if (this.add.hidden !== vacant || this.finder.button.hidden !== hideFind) {
      this.add.hidden = vacant;
      this.finder.button.hidden = hideFind;
      this.strip.fit();
    }
  }
  updateIndicator() {
    const row = this.id && lookup.get(this.id);
    if (!row) {
      this.change.removeAttribute("aria-description");
      return;
    }
    const state = paneStatus(row, this.stale ? void 0 : this.observation, this.unreadFrom);
    if (this.indicator.dataset.state === state && this.change.ariaDescription) return;
    this.indicator.dataset.state = state;
    this.indicator.title = state === "finished" ? "미확인 완료" : statusLabel(state);
    this.change.ariaDescription = this.indicator.title;
  }
  update() {
    const id = this.id;
    const s = !this.recheck && id && lookup.get(id);
    const info = id ? nameOf(id) : "세션 선택";
    const label2 = info + "\n" + (s ? subtitle(s) + " · 가장자리로 끌어 분할, 가운데에서 위치 교환" : "");
    this.updateTabs();
    this.updateIndicator();
    if (label2 !== this.lastLabel) {
      this.lastLabel = label2;
      showKey(this.change, "change-session", id ? label2 + "\n세션 바꾸기" : info);
      this.change.setAttribute("aria-label", id ? info + " · 세션 바꾸기" : info);
      this.change.replaceChildren(
        ...s ? [this.indicator] : [],
        element("span", "clip", info),
        icon("swap")
      );
      this.input.setAttribute("aria-label", info + " 메시지 입력");
      this.where.textContent = s ? subtitle(s) : "";
      this.where.title = label2;
      this.workspaceLabel.textContent = s ? [s.project, s.workspace].filter((name2, i, parts) => name2 && parts.indexOf(name2) === i).join(" · ") : "";
      this.workspaceButton.title = this.workspaceLabel.textContent + " · 원본 채팅 열기";
    }
    const working = s && (this.observedState ?? s.state) === "working";
    const state = s && !this.loaded && !this.stale ? "불러오는 중…" : s && (this.observedState ?? s.state) !== "done" && (this.observedState ?? s.state) !== "idle" ? statusLabel(this.observedState ?? s.state) : "";
    if (this.state.textContent !== state) this.state.textContent = state;
    const liveTitle = this.live ? "실시간 응답 연결됨" : "저장된 대화 자동 갱신";
    if (this.state.title !== liveTitle) {
      this.state.title = liveTitle;
      this.streamButton.setAttribute("aria-pressed", String(this.live));
      this.streamButton.title = liveTitle + " · 연결 설정";
      this.streamButton.setAttribute("aria-label", this.streamButton.title);
    }
    this.workspaceButton.disabled = !this.queueView?.key || !online;
    const hideRecent = this.index !== board.slots.indexOf(null) || !online || !sessions.length;
    if (this.recentButton.hidden !== hideRecent) this.recentButton.hidden = hideRecent;
    this.recentButton.disabled = !writeable();
    const mode = working ? "queued" : "send";
    if (this.send.dataset.mode !== mode) {
      this.send.dataset.mode = mode;
      this.send.title = working ? "대기열에 추가 (Enter)" : "전송 (Enter) · 줄바꿈 (Shift+Enter)";
      this.send.setAttribute("aria-label", working ? "대기열에 추가" : "메시지 전송");
      this.send.replaceChildren(icon("send"));
    }
    this.change.disabled = this.remove.disabled = this.pick.disabled = !writeable() || !!(id && sending.has(id));
    const vacant = this.vacant();
    const localOnly = !!this.recheck?.timer && this.editing && writeable() && (partial || !vacant);
    const empty = vacant || !!this.recheck;
    if (this.empty.hidden === empty) this.empty.hidden = !empty;
    if (this.body.hidden !== empty) this.body.hidden = empty;
    this.foot.classList.toggle("local-preedit", localOnly);
    const hideFooter = !s && !localOnly;
    if (this.foot.hidden !== hideFooter) this.foot.hidden = hideFooter;
    const blocked = !s || doc.readOnly || !this.loaded || !!(id && sending.has(id));
    this.questions.update(
      this.question,
      !blocked && online && valid3 && !this.stale && !!this.scope,
      !this.editing && document.activeElement === this.input && !this.input.value
    );
    const blocking = this.questions.blocking();
    const finishHere = blocking && this.editing && !blocked;
    this.compose.hidden = blocking && !finishHere;
    const disabled = blocked || blocking;
    this.input.disabled = disabled && !localOnly && !finishHere;
    if (disabled || !online || this.stale) this.commands.close();
    this.reply.setDisabled(disabled);
    if (s && this.draft.pick && s.agent !== this.draft.pick.pickedFromAgent) {
      this.draft.pick = void 0;
      this.commands.reset();
      this.backup();
    }
    if (s && this.settings && this.settings.agent !== s.agent) {
      this.settings = void 0;
      ++this.optionRevision;
      this.optionsRead = 0;
    }
    if (this.context.hidden !== !this.settings) this.context.hidden = !this.settings;
    if (this.where.hidden !== !!this.settings) this.where.hidden = !!this.settings;
    const hideState = !!this.settings && !this.stale;
    if (this.state.hidden !== hideState) this.state.hidden = hideState;
    const queuedAgent = this.queueView?.cards.find(
      (card) => card.targetAgent && s && card.targetAgent !== s.agent
    )?.targetAgent;
    this.options.update(
      this.settings && id && s ? {
        id,
        scope: this.scope ?? "",
        settings: this.settings,
        pick: this.draft.pick,
        queuedAgent,
        working: !!working,
        writable: !this.input.disabled && online && !this.stale && !this.changingOption && !!this.scope
      } : void 0,
      !!this.queueView?.key && online && !!s
    );
    this.attachments.setDisabled(
      disabled || !this.queueView?.key || !!this.stale || !online
    );
    this.stop.disabled = disabled || !online || !!this.stale || this.stopping;
    this.updateInput();
    if (wantFocus?.cell === this) finishFocus();
    this.note.replaceChildren();
    const warning = this.stale || this.draft.uncertain && this.draft.note || this.backupWarning || this.fileNotice || this.draft.note || (this.queueOffline && this.draft.scope ? "대화 연결을 확인 중이에요. 초안은 그대로 유지돼요." : this.queueOffline ? "기본 대화 모드 · 대기열 연결 중" : "") || (this.queueView?.cards.length ? "" : this.draft.turn?.notice) || "";
    if (this.note.hidden !== !warning) this.note.hidden = !warning;
    this.note.classList.toggle("error", !!this.stale || !!this.draft.uncertain);
    if (warning) this.note.textContent = warning;
    if (id && this.draft.uncertain) {
      const acknowledge = button("기록 확인함", "ack");
      acknowledge.onclick = () => {
        this.draft.uncertain = false;
        this.backup();
        this.draft.note = void 0;
        this.update();
      };
      this.note.append(acknowledge);
    }
  }
  updateInput() {
    const working = (this.observedState ?? (this.id && lookup.get(this.id)?.state)) === "working";
    const hasContent = !!this.input.value.trim() || this.attachments.items().length > 0;
    this.refreshSuggestion();
    const disabled = !!this.recheck || this.questions.blocking() || this.input.value.length > TEXT_LIMIT || this.changingOption || this.input.disabled || !online || !!this.stale || !hasContent || sendRoute(this.draft, this.queueView?.key) === "blocked" || !!this.draft.uncertain;
    if (disabled !== this.send.disabled) this.send.disabled = disabled;
    const hideStop = !working || !this.turnKey || hasContent || !!this.draft.uncertain;
    if (hideStop !== this.stop.hidden) this.stop.hidden = hideStop;
    const hideSend = !hideStop || !!this.draft.uncertain;
    if (hideSend !== this.send.hidden) this.send.hidden = hideSend;
  }
  async queueAction(action2, card, editId, text2, files, move, refs) {
    const id = this.id;
    const key2 = this.queueKeys.get(editId) ?? this.queueView?.key;
    if (!id || !key2) throw Error("unavailable");
    if (action2 !== "release" && (this.disposed || doc.readOnly || !valid3 || !online || this.queueOffline || this.stale || !lookup.has(id)))
      throw Error("unavailable");
    if (action2 === "acquire") this.queueKeys.set(editId, key2);
    try {
      const execute = (attachments) => orca.plugin.request(
        "grid.queue",
        {
          id,
          key: key2,
          action: action2,
          editId,
          messageId: card.id,
          fingerprint: card.fingerprint,
          ...move ? { move } : {},
          ...attachments !== void 0 ? { attachments } : {},
          ...refs?.length ? { skillRefs: refs } : {},
          ...action2 === "sendAll" ? { batchKey: card.batchKey } : {},
          ...action2 === "resume" ? { batchKey: card.pauseKey } : {},
          ...text2 === void 0 ? {} : { text: text2 }
        },
        { timeoutMs: 3e4 }
      );
      if (!files) return await execute();
      let renewed = 0;
      return await withUploads(id, files, execute, async () => {
        if (this.disposed || !online || key2 !== this.queueView?.key || doc.readOnly || !valid3)
          throw Error("session changed");
        if (Date.now() - renewed > 25e3) {
          await this.queueAction("renew", card, editId);
          renewed = Date.now();
        }
      });
    } finally {
      if (action2 === "release") this.queueKeys.delete(editId);
      if (!this.disposed && action2 !== "acquire" && action2 !== "renew") {
        this.queueRevision++;
        this.version = void 0;
        void this.refresh(true);
      }
    }
  }
  acceptsReply(patch) {
    return !this.disposed && !this.node.hidden && !document.hidden && !this.stale && online && this.id === patch.id && lookup.has(patch.id) && this.live && !!this.liveRevision && !!this.scope && (patch.role === "assistant" || patch.role === "reasoning" || patch.role === "tool-output") && typeof patch.itemId === "string" && !!patch.itemId && typeof patch.text === "string" && typeof patch.from === "string" && !!patch.from && typeof patch.to === "string" && !!patch.to && patch.from !== patch.to;
  }
  holdOpening(token) {
    if (!token || typeof token !== "string" || token.length > 64) return false;
    if (this.live && !this.stale && this.openingToken === token) return true;
    if (!this.readPending) return false;
    if (this.readPending === "queued") return true;
    if (this.pendingOpening && this.pendingOpening !== token) this.again = true;
    this.pendingOpening = token;
    return true;
  }
  holdReply(patch) {
    const pending = this.readPending;
    if (!pending) return false;
    if (pending === "queued" || this.again) return true;
    const last = pending.at(-1);
    if (!this.acceptsReply(patch) || this.editing || last && last.to !== patch.from || pending.some((part) => part.from === patch.to) || pending.length >= 8 || pending.reduce((n, part) => n + part.text.length, patch.text.length) > 1e5)
      this.again = true;
    else pending.push(patch);
    return true;
  }
  finishRead(scope, received2, openingToken) {
    if (received2) this.openingToken = openingToken;
    if (this.pendingOpening && (!received2 || openingToken !== this.pendingOpening)) this.again = true;
    this.pendingOpening = void 0;
    const pending = this.readPending;
    this.readPending = void 0;
    if (!pending || pending === "queued" || !pending.length || this.disposed || this.again) return;
    if (!received2 || this.scope !== scope || this.editing || !this.live) {
      this.again = true;
      return;
    }
    if (pending.at(-1)?.to === received2) return;
    const start2 = pending.findIndex((patch) => patch.from === received2);
    if (start2 < 0) {
      this.again = true;
      return;
    }
    const top = this.following ? void 0 : this.stream.scrollTop;
    for (let i = start2; i < pending.length; i++) {
      if (!this.appendReply(pending[i])) {
        this.again = true;
        break;
      }
    }
    if (top === void 0) this.end();
    else this.stream.scrollTop = top;
  }
  appendReply(patch) {
    if (this.readPending || !this.acceptsReply(patch) || this.liveRevision !== patch.from)
      return false;
    const index = this.entries.findIndex((entry) => entry.itemId === patch.itemId);
    const item = this.entries[index];
    if (!item) return false;
    let next;
    if (patch.role === "tool-output") {
      const tool2 = appendToolOutput(item, patch);
      if (!tool2 || this.entries.some((row, i) => i !== index && row.itemId === patch.itemId))
        return false;
      next = tool2;
    } else {
      if (item.kind !== "message" || item.role !== patch.role || item.shortened || !item.text || item.text.length !== patch.offset || patch.offset + patch.text.length > 1e5)
        return false;
      next = { ...item, text: item.text + patch.text };
    }
    this.liveRevision = patch.to;
    if (!patch.text) return true;
    this.version = void 0;
    this.entries[index] = next;
    const firstUnread = this.unreadFrom === void 0 && this.away();
    if (firstUnread) {
      this.markUnread(index);
      this.updateIndicator();
      this.historyStart = Math.min(this.historyStart, index);
    }
    if (!appendTranscript(this.stream, item, next) || firstUnread) this.renderHistory();
    else this.finder.update();
    return true;
  }
  matchesTurn(patch) {
    return !this.disposed && !this.node.hidden && !this.body.hidden && this.loaded && online && !this.readPending && !this.recheck && !this.stale && this.live && !this.question && !this.expandedHistory && !this.requestEarlier && !this.olderRequest && !this.queueView?.cards.length && !!this.id && this.id === patch.id && !!this.scope && this.scope === patch.scope && !!this.ownerToken && this.ownerToken === patch.ownerToken && lookup.get(this.id)?.ownerToken === patch.ownerToken && !!this.liveRevision && this.liveRevision === patch.from && !!this.renderState.activeTurn && this.renderState.activeTurn === patch.activeTurn;
  }
  applyActivity(patch) {
    if (!this.matchesTurn(patch) || this.renderState.state !== "working" || this.queueView?.pause || this.promptSuggestion || typeof patch.to !== "string" || !patch.to || patch.to === patch.from || typeof patch.text !== "string" || patch.text.length > 256 || patch.text.includes("\0") || !updateActivity(this.stream, patch)) return false;
    this.renderState.activity = patch.text;
    this.liveRevision = patch.to;
    this.version = void 0;
    return true;
  }
  stageRun(run) {
    if (!this.matchesTurn(run) || !this.canTrimHistory()) return false;
    const next = applyShellRun(this.entries, run);
    if (!next) return false;
    if (this.away()) {
      const index = firstNew(this.entries, next, this.unreadFrom);
      if (index !== void 0) this.markUnread(index);
      else if (this.unreadFrom !== void 0) this.clearUnread();
      this.updateIndicator();
    }
    if (run.drop) {
      this.older = void 0;
      this.shifted = true;
      this.renderState.truncated = true;
    }
    this.historyStart = Math.max(0, this.historyStart - run.drop);
    this.entries = next;
    this.liveRevision = run.to;
    this.version = void 0;
    return true;
  }
  async refreshOptions(id, first = false) {
    if (this.node.hidden || this.changingOption || this.options.picking() || this.slash.busy())
      return;
    const every = this.settings && !frameBudget.canPoll() ? 3e4 : 8e3;
    if (Date.now() - this.optionsRead <= every) return;
    this.optionsRead = Date.now();
    const generation = ++this.optionRevision;
    const { ownerToken, scope } = this;
    const current = () => !this.disposed && generation === this.optionRevision && this.id === id && this.scope === scope && this.ownerToken === ownerToken && lookup.get(id)?.ownerToken === ownerToken;
    const visible = () => current() && !this.node.hidden && !muted && !suspended();
    try {
      const grouped = first && ownerToken && scope && active2 !== this.index && cells2.filter((c) => c.id && !c.node.hidden).length >= 6 ? await initialOptions(id, ownerToken, scope, visible) : void 0;
      if (!visible()) throw { code: "cancelled" };
      if (grouped === null) return;
      const settings4 = grouped ?? await readWithRetry(async () => {
        await requestSlot(visible);
        if (!visible()) throw { code: "cancelled" };
        return orca.plugin.request("grid.options", {
          id,
          action: "get",
          ownerToken,
          scope
        });
      });
      if (!visible()) throw { code: "cancelled" };
      if (this.settings?.version === settings4?.version) return;
      this.settings = settings4;
    } catch (error) {
      if (!current()) return;
      if (errorCode(error) === "cancelled" || errorCode(error) === "rate_limited") {
        this.optionsRead = 0;
        return;
      }
      if (!this.settings) return;
      this.settings = void 0;
    }
    this.update();
  }
  async refresh(force = false) {
    const id = this.id;
    const s = id && lookup.get(id);
    if (!id || !s || this.disposed || !online || this.node.hidden || muted || suspended()) return;
    if (this.loaded && !this.recheck) void this.refreshOptions(id);
    if (this.readPending) {
      this.again = this.again || force;
      return;
    }
    const stamp = sessionStamp(s);
    const age = Date.now() - this.lastRead;
    if (!force && this.loaded && stamp === this.stamp && age < (this.question?.pending ? 800 : this.queueView?.pause && this.queueView.cards.length ? 350 : this.live ? frameBudget.canPoll() ? 5e3 : 12500 : s.state === "working" || this.observedState === "working" || this.queueView?.cards.length ? 440 : this.queueOffline ? 5e3 : 12500))
      return;
    if (!force && this.stale && age < 6500) return;
    this.readPending = "queued";
    const scope = this.scope;
    const wasReady = this.loaded && !this.stale;
    let received2;
    let openingToken;
    let redraw = true;
    const revision2 = this.queueRevision;
    try {
      const data = await readWithRetry(async () => {
        const current = () => !this.disposed && !this.node.hidden && !muted && !suspended() && lookup.has(id) && revision2 === this.queueRevision;
        while (this.live && wakingLease && current()) await wakingLease.ready;
        await requestSlot(current);
        if (!current()) throw { code: "cancelled" };
        this.again = false;
        this.readPending = [];
        const trim = this.trimOnRead();
        return orca.plugin.request(
          "grid.read",
          {
            id,
            limit: 100,
            ...this.version && !trim ? { ifVersion: this.version } : {},
            ...!this.loaded || trim || this.shifted ? { retainHistory: false } : this.olderRequest || this.expandedHistory ? { retainHistory: true } : {}
          },
          { timeoutMs: 3e4 }
        );
      });
      if (this.disposed || this.node.hidden || data.id !== this.id || !lookup.has(id) || muted || suspended()) return;
      if (revision2 !== this.queueRevision) {
        this.again = true;
        return;
      }
      const checking = this.recheck;
      if (!data.unchanged && data.ownerToken !== s.ownerToken) {
        this.retireOwner(s, false);
        this.stale = describeError({ code: "conflict" });
        this.lastRead = Date.now();
        if (!checking && !listFlight) void poll(true, "inventory");
        return;
      }
      if (checking) {
        if (data.unchanged || !data.scope && (this.scope || this.draft.scope) || this.draftKey && !data.draftKey || this.scope && data.scope === this.scope && this.draftKey !== data.draftKey) {
          this.input.blur();
          throw { code: "unavailable" };
        }
        if (data.scope !== this.scope || checking.agent !== s.agent || checking.workspaceId !== s.workspaceId) this.input.blur();
      }
      this.lastRead = Date.now();
      this.stamp = stamp;
      openingToken = data.openingToken;
      redraw = !data.unchanged || !!this.stale;
      this.stale = "";
      if (data.unchanged) {
        this.liveRevision = data.liveRevision;
        if (this.version && this.version === data.version) received2 = data.liveRevision;
        this.resumeHistory();
        return;
      }
      const nextDraft = draftFor.prepare(id, data.scope);
      const first = !this.loaded || this.draft !== nextDraft || !!data.scope && !!data.draftKey && !doc.readOnly && chatRecovery(nextDraft) === "new";
      if (first && !this.editing && data.scope && data.draftKey && !doc.readOnly) {
        await restoreChat(nextDraft, JSON.stringify([storageKey, id, data.draftKey]));
        if (this.disposed || this.node.hidden || muted || suspended() || revision2 !== this.queueRevision || !lookup.has(id) || draftFor.prepare(id, data.scope) !== nextDraft) {
          this.version = void 0;
          this.again = true;
          return;
        }
      }
      if (first && this.editing) {
        this.stale = "대화가 바뀌었어요. 입력 조합을 마치면 새 대화를 불러와요.";
        this.version = void 0;
        return;
      }
      if (!data.scope && !nextDraft.scope) {
        const prior = cliOwners.get(nextDraft);
        if (hasDraft(nextDraft) && (checking || prior && prior !== data.ownerToken)) {
          nextDraft.uncertain = true;
          nextDraft.note = "대화 연결이 바뀌었어요. 이전에 쓴 글과 보낼 대화를 확인하세요. ";
        }
        if (data.ownerToken) cliOwners.set(nextDraft, data.ownerToken);
      }
      if (this.scope !== data.scope) {
        if (this.loaded) {
          ++this.optionRevision;
          this.settings = void 0;
          this.optionsRead = 0;
        }
        this.fileNotice = "";
        this.unreadFrom = void 0;
        this.recalled = void 0;
      }
      if (this.scope !== data.scope || this.historyKey !== data.historyKey) {
        this.expandedHistory = void 0;
        this.triedFill = false;
        this.cancelOlder();
        this.historyKey = data.historyKey;
      }
      if (first) {
        this.clearUnread();
        this.restoreDraft(draftFor(id, data.scope));
      }
      if (checking) {
        window.clearTimeout(checking.timer);
        this.recheck = void 0;
      }
      this.ownerToken = data.ownerToken;
      this.draftKey = data.draftKey;
      this.scope = data.scope;
      if (data.scope) void filesPane.resume(id, data.scope);
      if (this.expandedHistory === "returned" && this.canTrimHistory())
        this.expandedHistory = void 0;
      if (this.expandedHistory || this.olderRequest) {
        const firstId = data.entries[0]?.itemId;
        const overlap = firstId ? this.entries.findIndex((row) => row.itemId === firstId) : -1;
        if (overlap < 0) {
          this.expandedHistory = void 0;
          this.cancelOlder();
        } else if (overlap > 0) {
          if (typeof this.expandedHistory === "object")
            this.expandedHistory.firstMessage = data.entries.find((e) => e.kind === "message")?.itemId;
          const current = new Set(data.entries.map((row) => row.itemId));
          const prefix2 = this.entries.slice(0, overlap).filter((row) => !current.has(row.itemId));
          data.entries = prefix2.concat(data.entries);
        }
      }
      if (!this.expandedHistory && !this.olderRequest) {
        this.older = data.older;
        this.shifted = false;
      }
      const restore3 = this.keepPosition(first ? "draft" : "refresh");
      if (!first && this.away()) {
        const index = firstNew(this.entries, data.entries, this.unreadFrom);
        if (index !== void 0) this.markUnread(index);
        else if (this.unreadFrom !== void 0) this.clearUnread();
      }
      if (first && this.following && this.finder.bar.hidden) {
        this.historyStart = recentHistoryStart(data.entries, data.activeTurn);
      } else if (first || this.historyStart) {
        const firstShown = first ? this.draft.scroll?.firstItem : this.entries[this.historyStart].itemId;
        const next = firstShown ? data.entries.findIndex((row) => row.itemId === firstShown) : 0;
        this.historyStart = this.finder.bar.hidden ? recentHistoryStart(data.entries, data.activeTurn, Math.min(next, this.unreadFrom ?? next)) : 0;
      }
      this.entries = data.entries;
      this.live = !!data.live;
      this.promptSuggestion = data.promptSuggestion;
      if (data.scope) closeQuestions(id, data.question);
      this.question = data.question;
      this.turnKey = data.turnKey;
      this.observation = data.state ? { state: data.state, stamp } : void 0;
      this.queueOffline = !data.queue;
      this.queueView = data.queue;
      this.queue.update(
        this.queueView?.cards ?? [],
        !!data.queue && valid3 && !doc.readOnly,
        this.queueView?.pause,
        (data.state ?? s.state) === "working"
      );
      this.version = data.version;
      this.liveRevision = data.liveRevision;
      this.loaded = true;
      this.renderState = {
        state: data.state ?? s.state,
        activeTurn: data.activeTurn,
        truncated: data.truncated && !this.expandedHistory,
        startedAt: data.startedAt,
        activity: data.activity
      };
      this.renderHistory();
      this.resumeHistory();
      this.workerDock.update(data.workers ?? [], data.scope);
      if (restore3) restore3();
      else this.scheduleHistoryLayout();
      if (first || checking) {
        void this.refreshOptions(id, first && !checking);
        if (cells2.every((c) => !c.id || c.node.hidden || c.loaded))
          void flushInitialOptions();
      }
      received2 = data.liveRevision;
    } catch (e) {
      if (this.disposed || muted || suspended()) return;
      if (revision2 !== this.queueRevision) {
        this.again = true;
        return;
      }
      this.lastRead = Date.now();
      if (errorCode(e) === "cancelled" || errorCode(e) === "rate_limited" && this.loaded) return;
      if (errorCode(e) === "conflict" && !this.stale) this.again = true;
      this.stale = describeError(e);
      this.queue.update(
        this.queueView?.cards ?? [],
        false,
        this.queueView?.pause,
        s.state === "working"
      );
      this.version = void 0;
      announce();
    } finally {
      this.finishRead(scope, received2, openingToken);
      if (!this.disposed) {
        if (!this.stale && this.draft.turn) void followTurn(id, this.draft);
        if (scope !== this.scope || wasReady !== (this.loaded && !this.stale)) quiet.update();
        if (redraw) {
          this.update();
          if (!this.stale) announce();
        }
        if (this.requestEarlier) {
          const retry = this.shifted && this.again && scope === this.scope && !suspended();
          if (!retry) {
            this.requestEarlier = false;
            if (scope !== this.scope || this.node.hidden || suspended() || muted) {
              this.finishOlder(false);
            } else if (this.shifted || this.stale) {
              this.finishOlder(true);
            } else if (this.older) void this.fetchOlder();
            else this.finishOlder(false);
          }
        }
        if (this.again) {
          this.again = false;
          void this.refresh(true);
        }
      }
    }
  }
  renderHistory(stagedRun = false) {
    const entries = this.historyStart ? this.entries.slice(this.historyStart) : this.entries;
    renderTranscript(this.stream, entries, {
      ...this.renderState,
      stagedRun,
      ownerToken: this.ownerToken,
      observer: this.observer,
      context: this.id && this.scope ? { id: this.id, scope: this.scope } : void 0,
      onReply: doc.readOnly || !this.queueView?.key || !this.scope ? void 0 : (author, text2, row) => {
        if (this.disposed || this.input.disabled || !this.id || !online || this.stale || !valid3)
          return;
        this.reply.set(author, text2, row);
        this.input.focus({ preventScroll: true });
      },
      unreadFrom: this.unreadFrom === void 0 ? void 0 : this.unreadFrom - this.historyStart,
      older: !!this.older || this.shifted || this.historyStart > 0
    });
    this.finder.update();
  }
  // Reordering reused nodes can change margins without resizing any observed box.
  scheduleHistoryLayout() {
    if (this.historyFrame) return;
    this.historyFrame = requestAnimationFrame(() => {
      this.historyFrame = 0;
      this.layoutHistory();
    });
  }
  layoutHistory() {
    if (this.disposed || this.node.hidden || this.historyPaused || !this.loaded) return;
    const stream = this.stream;
    if (this.historyStart && stream.clientHeight && stream.scrollHeight < stream.clientHeight + 600)
      this.showLoadedHistory();
    else this.end();
    if (!this.following || this.olderRequest || this.historyStart || this.expandedHistory || !this.older)
      return;
    if (stream.scrollHeight > stream.clientHeight) this.triedFill = false;
    else if (!this.triedFill && this.canFillHistory()) void this.fetchOlder(true);
  }
  canFillHistory() {
    const stream = this.stream;
    if (this.stale || this.body.hidden || !stream.clientHeight || stream.scrollHeight > stream.clientHeight || !this.entries.some((entry) => entry.agentKey || entry.roster?.length) || !this.canChangeHistory() || !visibleInStage(stream, stage2.getBoundingClientRect())) return false;
    let last = stream.lastElementChild;
    while (last?.hasAttribute("hidden")) last = last.previousElementSibling;
    return !!last && stream.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom > parseFloat(getComputedStyle(stream).paddingBottom) + 1;
  }
  trimOnRead() {
    const retained = this.expandedHistory;
    if (!retained || retained === "reading" || !this.canTrimHistory()) return false;
    if (retained === "returned") return true;
    const id = retained.firstMessage;
    const row = id && this.stream.querySelector(`:scope > [data-item-id="${CSS.escape(id)}"]`);
    if (!row || row.hasAttribute("hidden") || row.getBoundingClientRect().top > this.stream.getBoundingClientRect().top) return false;
    this.expandedHistory = "returned";
    this.triedFill = false;
    return true;
  }
  canTrimHistory() {
    return !this.olderRequest && this.canChangeHistory();
  }
  canChangeHistory() {
    if (!this.following || this.readingPress || !this.finder.bar.hidden) return false;
    const focus2 = document.activeElement;
    if (focus2 !== this.stream && this.stream.contains(focus2)) return false;
    const selection = document.getSelection();
    return !selection || selection.isCollapsed || !selection.containsNode(this.stream, true);
  }
  cancelOlder() {
    this.olderRequest?.abort();
    this.olderRequest = void 0;
    this.historyStatus.hidden = true;
  }
  finishOlder(failed, fill = false) {
    if (failed)
      this.historyStatus.textContent = "이전 대화를 불러오지 못했어요. 위로 스크롤하면 다시 시도합니다.";
    this.historyStatus.hidden = !failed;
    if (!fill && this.stream.scrollHeight <= this.stream.clientHeight) this.following = true;
  }
  showLoadedHistory() {
    if (!this.historyStart) return;
    this.historyStart = 0;
    this.prependHistory();
  }
  keepPosition(mode) {
    if (this.following) return;
    const stream = this.stream;
    const top = mode === "draft" ? this.draft.scroll?.top ?? 0 : stream.scrollTop;
    const height = mode === "prepend" ? stream.scrollHeight : 0;
    const anchors = [];
    if (mode !== "draft") {
      const viewport = stream.getBoundingClientRect();
      const capture = (parent2) => {
        for (const node of parent2.children) {
          const box = node.getBoundingClientRect();
          if (box.top >= viewport.bottom) break;
          if (box.bottom <= viewport.top + 1) continue;
          if (box.top < viewport.top && node.matches(".agent-cluster[open]")) {
            const members = node.querySelector(".agent-members");
            if (members && members.getBoundingClientRect().top <= viewport.top + 1) {
              capture(members);
              continue;
            }
          }
          anchors.push({ node, offset: box.top - viewport.top });
        }
      };
      capture(stream);
    }
    return () => {
      const edge = stream.getBoundingClientRect().top;
      let target = height ? top + stream.scrollHeight - height : top;
      for (const { node, offset } of anchors) {
        let row = node;
        if (!stream.contains(node)) {
          const id = node.getAttribute("data-item-id");
          const agent = node.getAttribute("data-agent");
          if (id) row = stream.querySelector(`:scope > [data-item-id="${CSS.escape(id)}"]`);
          else if (agent) row = stream.querySelector(`[data-agent="${CSS.escape(agent)}"]`);
          else continue;
        }
        const box = row?.getBoundingClientRect();
        if (!box?.height) continue;
        target = stream.scrollTop + box.top - edge - offset;
        break;
      }
      stream.scrollTop = target;
      this.previousTop = stream.scrollTop;
      this.bottom.hidden = this.unreadFrom === void 0 && stream.scrollHeight - stream.scrollTop - stream.clientHeight < 48;
    };
  }
  prependHistory(entries) {
    const restore3 = this.keepPosition("prepend");
    if (entries) {
      if (!this.following) this.expandedHistory = "reading";
      this.entries = [...entries, ...this.entries];
      this.renderState.truncated = false;
      if (this.unreadFrom !== void 0) this.unreadFrom += entries.length;
    }
    this.renderHistory();
    if (restore3) restore3();
    else this.end();
  }
  async fetchOlder(fill = false) {
    if (this.historyStart) {
      this.following = false;
      this.showLoadedHistory();
      return;
    }
    const id = this.id, scope = this.scope;
    if (!id || !scope || !this.older && !this.shifted || this.olderRequest || this.disposed || this.node.hidden || !online || suspended() || muted)
      return;
    if (this.requestEarlier) return;
    if (!fill) {
      this.following = false;
      this.historyStatus.textContent = "이전 대화 불러오는 중…";
      this.historyStatus.hidden = false;
    }
    if (this.shifted) {
      this.requestEarlier = true;
      if (!this.readPending) void this.refresh(true);
      return;
    }
    const controller = new AbortController();
    this.olderRequest = controller;
    const active3 = () => !controller.signal.aborted && !this.disposed && !this.node.hidden && !suspended() && !muted && this.scope === scope && this.id === id && (!fill || online && this.following && !this.stale && !this.body.hidden);
    let failed = false;
    const seen = /* @__PURE__ */ new Set();
    try {
      while (active3() && this.older && seen.size < (fill ? 2 : 8)) {
        const token = this.older;
        if (seen.has(token)) {
          this.older = void 0;
          break;
        }
        seen.add(token);
        const read2 = async () => {
          await requestSlot(active3);
          if (!active3() || fill && !this.canFillHistory()) return;
          if (fill) this.triedFill = true;
          return orca.plugin.request("grid.older", { id, token }, { signal: controller.signal });
        };
        const result = fill ? await read2() : await readWithRetry(read2);
        if (!result || result.id !== id || result.scope !== scope || !active3()) return;
        if (fill && !this.canFillHistory()) return;
        const ids = new Set(this.entries.map((entry) => entry.itemId));
        const rows = result.entries.filter(({ itemId }) => {
          if (!itemId || ids.has(itemId)) return false;
          ids.add(itemId);
          return true;
        });
        this.older = result.older && !seen.has(result.older) ? result.older : void 0;
        if (fill && !this.expandedHistory)
          this.expandedHistory = { firstMessage: this.entries.find((e) => e.kind === "message")?.itemId };
        if (rows.length) {
          this.prependHistory(rows);
          if (!fill || this.stream.scrollHeight > this.stream.clientHeight) break;
        }
        if (!this.older || !fill && this.following) break;
      }
    } catch {
      failed = active3() && !!this.older && seen.has(this.older);
    } finally {
      if (this.olderRequest === controller) {
        this.olderRequest = void 0;
        this.finishOlder(failed, fill);
      }
    }
  }
  steering = false;
  async steerHead() {
    const head = this.queueView?.cards[0];
    if (!head?.sendable || head.status || this.queueView?.pause || this.queue.editing() || this.steering || this.input.disabled || this.queue.node.querySelector("[aria-busy=true]"))
      return;
    this.steering = true;
    try {
      await this.queueAction("send", head, newId());
    } catch (e) {
      if (!this.disposed) {
        this.draft.note = describeError(e);
        this.update();
      }
    } finally {
      this.steering = false;
    }
  }
  async interrupt(shortcut = false) {
    const id = this.id, turnKey = this.turnKey;
    if (!id || !turnKey || !shortcut && this.stop.hidden || this.stop.disabled || doc.readOnly || this.disposed || this.stopping)
      return;
    const draft = this.draft;
    this.stopping = true;
    this.update();
    try {
      await orca.plugin.request("grid.stop", { id, turnKey });
    } catch {
      draft.note = "작업 상태가 바뀌었을 수 있어요. 원본 채팅에서 확인하세요.";
    } finally {
      this.stopping = false;
      if (!this.disposed) {
        this.update();
        void this.refresh(true);
      }
    }
  }
  // A lost receipt must leave a recoverable draft that cannot be resent with Enter.
  async protectDelivery(kind, nonce, current, request2) {
    const owner = this.draft;
    const { text: text2 } = owner;
    if (!current() || pendingDelivery.has(owner)) throw { code: "conflict" };
    pendingDelivery.set(owner, { text: text2, nonce });
    let phase = "saving";
    try {
      this.backup(owner);
      await flushChat(owner, true);
      phase = "checking";
      if (!current()) throw { code: "conflict" };
      phase = "sent";
      const response = await request2();
      if (!response?.accepted || kind === "message" && response.id !== this.id) throw Error();
      phase = "accepted";
      return response;
    } catch (error) {
      if (phase === "saving") {
        if (!this.disposed && owner === this.draft)
          showNote(
            kind === "command" ? "초안을 저장하지 못해 명령을 실행하지 않았어요." : "초안을 저장하지 못해 전송하지 않았어요."
          );
        throw { code: "draft_failed" };
      }
      const code = errorCode(error);
      const refused2 = ["invalid_params", "not_permitted", "too_large", "stale_skill"].includes(code || "") || kind === "command" && code === "conflict";
      if (phase === "sent" && !refused2 && owner.text === text2) {
        owner.uncertain = true;
        owner.note = kind === "command" ? "명령 결과를 확인할 수 없어요. 원본 채팅을 확인한 후 다시 실행하세요. " : "전송 여부가 불확실해요. 기록을 확인한 후 다시 보내세요. ";
      }
      throw error;
    } finally {
      pendingDelivery.delete(owner);
      if ((phase === "checking" || phase === "sent") && !owner.uncertain && owner.text === text2)
        this.backup(owner);
    }
  }
  async submit(steer = false, menuSession) {
    if (this.slash.busy()) return;
    const id = this.id;
    const chat = id && lookup.get(id);
    const owner = this.draft;
    const draft = this.input.value;
    const { files, reply } = owner;
    const key2 = this.queueView?.key;
    const route = sendRoute(owner, key2);
    if (!id || this.disposed || this.send.disabled || doc.readOnly || !online || !chat || sending.has(id) || !draft.trim() && !files.length || route === "blocked" || pendingDelivery.has(owner) || owner.uncertain)
      return;
    let message = draft;
    const sendingChat = { ...chat };
    const sendingAgent = sendingChat.agent;
    const ownerToken = this.ownerToken;
    const queueRevision = this.queueRevision;
    const pick = owner.pick;
    const refs = skillRefs(draft, owner.skills);
    if (refs.length > 16) {
      owner.note = "한 번에 선택한 스킬 파일은 16개까지 보낼 수 있어요.";
      this.update();
      return;
    }
    const current = () => !this.disposed && this.id === id && owner === this.draft && owner.text === draft && owner.pick === pick && owner.files === files && owner.reply === reply && sameOwner(sendingChat, lookup.get(id)) && ownerToken === sendingChat.ownerToken && ownerToken === this.ownerToken && queueRevision === this.queueRevision && key2 === this.queueView?.key && this.input.value === draft && !this.changingOption && !this.stale && online && writeable();
    if (draft.startsWith("/")) {
      const canRun = () => current() && !sending.has(id);
      const command2 = await this.slash.submit({
        id,
        key: key2,
        text: draft,
        agent: sendingAgent,
        pickedSkill: !!owner.skills?.some((mark) => mark.at === 0 && draft.startsWith(mark.token)),
        catalog: () => menuSession ? Promise.resolve(menuSession) : this.commands.session(),
        attached: !!(files.length || owner.reply),
        canRun,
        dispatch: (args) => this.protectDelivery(
          "command",
          args.nonce,
          canRun,
          () => orca.plugin.request("grid.slash", args, { timeoutMs: 11e4 })
        )
      });
      if (command2?.prompt) {
        this.backup(owner);
        message = command2.prompt;
      } else if (command2) {
        const cell = everyCell().find((c) => c.draft === owner);
        if (command2.accepted && owner.text === draft) {
          owner.text = "";
          owner.skills = void 0;
          if (cell && cell.input.value === draft) {
            cell.input.value = "";
            cell.commands.reset();
            cell.input.dispatchEvent(new Event("input"));
          } else this.backup(owner);
        }
        if (command2.note && !owner.uncertain) owner.note = command2.note;
        cell?.update();
        return;
      }
      if (!canRun()) return;
    }
    if (steer && !key2) {
      owner.note = "이 채팅에서 즉시 전달하려면 로컬 연결이 필요해요.";
      this.update();
      return;
    }
    const text2 = this.reply.value(message);
    const suggestionAtSend = this.promptSuggestion?.id;
    if (text2.length > 16e3) {
      owner.note = "인용문을 포함한 메시지가 16,000자를 넘어요. 내용을 줄인 뒤 보내세요.";
      this.update();
      return;
    }
    const from = document.activeElement;
    if (from === this.input || from === this.send) wantFocus = { cell: this, from };
    owner.turn = void 0;
    sending.add(id);
    let dispatched = false;
    owner.note = files.length ? "첨부파일 업로드 중…" : "전송 중…";
    controls2();
    try {
      const nonce = newId();
      const dispatch = (parts) => this.protectDelivery("message", nonce, current, () => {
        if (!parts) {
          if (pick) throw { code: "invalid_params" };
          dispatched = true;
          return orca.plugin.request(
            "grid.send",
            { id, text: text2, nonce, ...ownerToken ? { ownerToken } : {} },
            { timeoutMs: 32e3 }
          );
        }
        if (!key2 || !parts.every((p) => typeof p === "string"))
          throw { code: "invalid_params" };
        const pinCurrent = this.options.supportsSwitch() || !!this.queueView?.cards.some((card) => card.targetAgent);
        const selection = deliveredPick(pick, sendingAgent, pinCurrent);
        dispatched = true;
        return orca.plugin.request(
          "grid.sendFiles",
          {
            id,
            text: text2,
            nonce,
            attachments: parts,
            key: key2,
            ...refs.length ? { skillRefs: refs } : {},
            ...selection,
            ...steer && !pick ? { steer: true } : {}
          },
          { timeoutMs: 32e3 }
        );
      });
      const response = files.length ? await withUploads(
        id,
        files,
        dispatch,
        async () => {
          if (!current()) throw Error("session changed");
        },
        key2 ? { nonce, key: key2 } : void 0
      ) : await dispatch(route === "native" ? [] : void 0);
      owner.text = "";
      owner.skills = void 0;
      owner.files = [];
      owner.reply = void 0;
      owner.note = void 0;
      owner.position = void 0;
      this.backup(owner);
      const cell = everyCell().find((c) => c.draft === owner);
      if (!cell) return;
      cell.submittedSuggestion = suggestionAtSend;
      if (cell.promptSuggestion?.id === suggestionAtSend) cell.promptSuggestion = void 0;
      cell.reply.clear();
      cell.recalled = void 0;
      if (files.length) cell.attachments.reset([]);
      if (cell.input.value === draft) cell.input.value = "";
      cell.commands.reset();
      const receipt = response.delivery === "admitted_queued" ? steer && !pick ? "전달 요청됨" : "대기열에 추가했어요." : "전송됨";
      owner.note = receipt;
      if (response.requestId) {
        owner.turn = { requestId: response.requestId };
        void followTurn(id, owner);
      }
      cell.followLatest();
      setTimeout(() => {
        if (owner.note === receipt) {
          owner.note = void 0;
          controls2();
        }
      }, 3500);
    } catch (e) {
      const code = errorCode(e);
      if (code === "draft_failed") owner.note = "초안을 저장하지 못해 전송하지 않았어요.";
      else if (!dispatched) owner.note = "전송을 준비하지 못했어요. 초안을 유지했어요.";
      else if (!owner.uncertain) owner.note = describeError(e);
      if (this.index < 0) tabMemory.fail(id);
      if (this.node.hidden) showNote(nameOf(id) + " 채팅 · " + owner.note);
    } finally {
      sending.delete(id);
      controls2();
      if (!this.disposed) this.grow();
      if (dispatched && !this.disposed && owner === this.draft) {
        if (!pick) void this.refresh(true);
        else {
          if (listFlight) await listFlight;
          if (!this.disposed && online && lookup.get(id)?.agent === sendingAgent)
            void poll(true, this);
          else void this.refresh(true);
        }
      }
    }
  }
};
async function followTurn(id, draft) {
  const turn = draft.turn;
  if (!turn || turn.waiting) return;
  const current = () => cells2.find((c) => c.draft === draft && !c.node.hidden && !c.disposed);
  turn.waiting = true;
  try {
    while (!muted && !suspended() && current()) {
      frameBudget.spend();
      const status2 = await orca.plugin.request(
        "grid.wait",
        { id, requestId: turn.requestId },
        { timeoutMs: 15e3 }
      );
      if (draft.turn !== turn || status2.id !== id) return;
      if (status2.done) {
        draft.turn = void 0;
        if (!draft.uncertain)
          draft.note = status2.outcome === "success" ? void 0 : status2.outcome === "failure" ? "작업 실패 · 원본 채팅을 확인하세요." : "작업이 취소됐어요.";
        if (!muted && !suspended()) void current()?.refresh(true);
        return;
      }
      turn.notice = status2.blockedOn ? "원본 채팅에서 응답이 필요해요." : status2.stage === "queued" ? "대기열에서 기다리는 중" : "";
      current()?.update();
    }
  } catch (error) {
    if (draft.turn === turn && errorCode(error) !== "rate_limited") draft.turn = void 0;
  } finally {
    turn.waiting = false;
    turn.notice = void 0;
    current()?.update();
  }
}
var visibleKey;
var visibleAt = 0;
var visibleReport = createLatest();
var wakingLease;
function waitForVisible() {
  let done;
  const ready = new Promise((resolve) => done = resolve);
  function release2() {
    if (wakingLease?.release !== release2) return;
    clearTimeout(timer);
    wakingLease = void 0;
    done();
  }
  const timer = setTimeout(release2, 1250);
  wakingLease = { ready, release: release2 };
}
function reportVisible() {
  const ids = muted || suspended() ? [] : cells2.flatMap((c) => c.id && !c.node.hidden ? [c.id] : []);
  const key2 = JSON.stringify(ids);
  const now = performance.now();
  if (key2 === visibleKey && now - visibleAt < 1e4) return;
  if (!ids.length) wakingLease?.release();
  else if (visibleKey === "[]" && cells2.some((c) => c.live && !c.node.hidden)) waitForVisible();
  const wake = wakingLease;
  visibleKey = key2;
  visibleAt = now;
  const send = async () => {
    try {
      await orca.plugin.request("grid.visible", {
        ids,
        shellRuns: true,
        activities: true,
        openings: true,
        verify: true
      });
    } catch (error) {
      if (retryAfter(error) !== void 0) throw error;
      if (visibleKey === key2 && visibleAt === now) {
        visibleKey = void 0;
        wake?.release();
      }
      return;
    }
    if (visibleKey === key2 && visibleAt === now) wake?.release();
  };
  if (ids.length) visibleReport.send(send);
  else visibleReport.now(send);
}
orca.plugin.on("grid.changed", ({ ids, appends, runs: runs2, checks, openings }) => {
  if (muted || suspended() || !Array.isArray(ids)) return;
  const patches = [];
  const follow = [];
  for (const cell of cells2) {
    if (!cell.id || cell.node.hidden || !ids.includes(cell.id)) continue;
    const matching = Array.isArray(appends) ? appends.filter((item) => item?.id === cell.id) : [];
    const commands = Array.isArray(runs2) ? runs2.filter((item) => item?.id === cell.id) : [];
    const check4 = Array.isArray(checks) && checks.find((item) => item?.id === cell.id);
    if (Array.isArray(openings)) {
      const notices = openings.filter((item) => item?.id === cell.id);
      if (notices.length) {
        if (notices.length === 1 && !matching.length && !commands.length && !check4 && cell.holdOpening(notices[0].token)) continue;
        void cell.refresh(true);
        continue;
      }
    }
    if (check4) {
      if (!matching.length && !commands.length && check4.revision && check4.revision === cell.liveRevision && cell.live && !cell.stale) continue;
      void cell.refresh(true);
      continue;
    }
    if (commands.length) {
      if (commands.length === 1 && !matching.length && cell.stageRun(commands[0])) follow.push(cell);
      else void cell.refresh(true);
      continue;
    }
    const patch = matching.length === 1 ? matching[0] : void 0;
    if (patch && patch.role !== "activity" && cell.holdReply(patch)) continue;
    if (patch)
      patches.push({
        cell,
        patch,
        top: cell.following || patch.role === "activity" ? void 0 : cell.stream.scrollTop
      });
    else void cell.refresh(true);
  }
  for (const cell of follow) cell.renderHistory(true);
  const scroll = [];
  for (const { cell, patch, top } of patches) {
    if (patch.role === "activity") {
      if (!cell.applyActivity(patch)) void cell.refresh(true);
    } else if (!cell.appendReply(patch)) void cell.refresh(true);
    else if (patch.text) {
      if (top === void 0) follow.push(cell);
      else scroll.push({ cell, top });
    }
  }
  for (const { cell, top } of scroll) cell.stream.scrollTop = top;
  if (follow.length)
    requestAnimationFrame(() => {
      for (const cell of follow) if (!cell.node.hidden) cell.end();
    });
});
function followLayoutChange() {
  for (const cell of cells2) if (!cell.node.hidden && cell.loaded) cell.end();
}
function position() {
  toolbar.hidden = false;
  restorePane.hidden = !zoomed;
  addPane.disabled = !canAddPane();
  if (addPane.disabled) {
    clearKey(addPane);
    addPane.title = writeable() ? `칸은 ${MAX_PANES}개까지 만들 수 있어요.` : "읽기 전용입니다.";
  } else if (!addPane.dataset.hint) showKey(addPane, "add-pane");
  const woken = [];
  cells2.forEach((cell, i) => {
    const hidden = zoomed && i !== active2;
    if (cell.node.hidden !== hidden) {
      cell.node.hidden = hidden;
      if (hidden) {
        cell.pauseHistory();
        cell.node.classList.remove("steady");
      } else woken.push(cell);
    }
    cell.node.classList.toggle("zoomed", zoomed && i === active2);
    const single = cells2.length === 1;
    if (cell.zoom.hidden !== single) cell.zoom.hidden = single;
    const name2 = zoomed ? "원래 크기로 복원" : "확대";
    if (cell.zoom.getAttribute("aria-label") === name2) return;
    cell.zoom.setAttribute("aria-label", name2);
    showKey(cell.zoom, "zoom");
    cell.zoom.replaceChildren(icon(zoomed ? "shrink" : "zoom"));
  });
  const shown = cells2.filter((c) => !c.node.hidden);
  quiet.update();
  reportVisible();
  for (const cell of woken) void cell.refresh(true);
  if (!shown.length) return disposeLayout();
  const tree = zoomed ? 0 : boardTree(board);
  const min = minimum(tree);
  root.style.minWidth = min.width + "px";
  root.style.minHeight = min.height + "px";
  const nodes = shown.map((c) => c.node);
  if (!layout?.reuse(nodes, tree)) {
    disposeLayout();
    layout = layoutGrid(
      root,
      nodes,
      tree,
      (next) => {
        if (!writeable() || zoomed) return;
        board = saveTree(board, next);
        persist();
      },
      followLayoutChange,
      {
        active: () => active2,
        writable: () => writeable() && !zoomed,
        append: (tree2) => {
          if (!canAddPane() || muted || keysBlocked()) return;
          const next = addColumn(board);
          openPane({ ...next, board: saveTree(next.board, tree2) }, "add-pane");
        }
      }
    );
  }
  for (const cell of shown) {
    cell.updateTabs();
    cell.strip.fit();
  }
  followLayoutChange();
}
function draw() {
  menuClose?.();
  sessionPicker?.dismiss();
  const open = new Set(allTabs(board));
  const previous = new Set(cells2);
  const samePanes = cells2.length === board.slots.length;
  const added = [];
  const woken = [];
  let before;
  cells2 = board.slots.map((id, index) => {
    let cell = Array.from(previous).find((c) => c.id === id);
    if (cell) previous.delete(cell);
    else if (id && (cell = resting.get(id))) {
      resting.delete(id);
      woken.push(cell);
    } else {
      cell = new Cell(index, id);
      if (before) before.node.after(cell.node);
      else root.prepend(cell.node);
      added.push(cell);
    }
    if (cell.index !== index) cell.moveTo(index);
    return before = cell;
  });
  for (const cell of previous) {
    const { id } = cell;
    if (!id || !open.has(id)) {
      cell.dispose();
      continue;
    }
    if (sending.has(id) || (cell.observedState ?? lookup.get(id)?.state) === "working")
      tabMemory.leaveWorking(id, lookup.get(id));
    cell.rest();
    resting.set(id, cell);
  }
  const forget = ([id, cell]) => {
    resting.delete(id);
    cell.dispose();
  };
  [...resting].filter(([id]) => !open.has(id)).forEach(forget);
  surplus(resting, MAX_RESTING, (c) => c.busy()).forEach(forget);
  tabMemory.show(board.slots.filter((id) => id !== null));
  for (const { id, node } of [...added, ...woken])
    node.classList.toggle("steady", samePanes && !!id);
  position();
  focus(Math.min(active2, cells2.length - 1));
  controls2(lookup);
  for (const cell of woken) cell.update();
  for (const c of added) {
    c.grow();
    void c.refresh();
  }
}
function receiveLayout(next) {
  const selected = cells2[active2];
  const { id } = selected ?? {};
  const shown = id ? next.slots.indexOf(id) : -1;
  const { activeElement } = document;
  const typing = activeElement?.matches("textarea") && selected?.node.contains(activeElement);
  if (shown < 0 && typing && document.hasFocus()) return false;
  if (leavingCells(next).some((c) => c.queue.editing() || c.delivering())) return false;
  const index = shown < 0 && id ? paneOf(next, id) : shown;
  if (index < 0) zoomed = false;
  active2 = index >= 0 ? index : Math.min(active2, next.slots.length - 1);
  board = next;
  draw();
  return true;
}
function canReceiveLayout() {
  return valid3 && !muted && !saving && !saveError2 && !document.hidden && !menuOpen() && !root.matches(".dragging, .resizing") && !workspace.querySelector(
    "[data-grid-divider]:active, .pane-head button:active, .grid-toolbar :active"
  ) && !everyCell().some((c) => c.editing || c.changingOption);
}
var launcher;
async function load4(text2) {
  const readOnly = doc.readOnly;
  if (valid3 && launcher?.text === text2 && launcher.readOnly === readOnly && cells2.some((cell) => cell.editing))
    return;
  launcher = { text: text2, readOnly };
  const gen = ++revision;
  sharedLayout?.dispose();
  sharedLayout = void 0;
  saving = false;
  zoomed = false;
  toolbar.hidden = true;
  menuClose?.();
  valid3 = false;
  sessionPicker?.dismiss();
  disposeLayout();
  everyCell().forEach((c) => c.dispose());
  cells2 = [];
  resting.clear();
  tabMemory = createTabMemory();
  removals = createHistory();
  passing = "";
  quiet.update();
  saveError2 = "";
  const seed = parseBoard(text2);
  if (!seed) {
    controls2();
    return;
  }
  try {
    const key2 = layoutKey(seed);
    frameBudget.spend(3);
    const [restored, index] = await Promise.all([
      restore(orca.storage, seed),
      orca.storage.get(key2 + ".focus").catch(() => null)
    ]);
    if (gen !== revision) return;
    storageKey = key2;
    savedFocus = typeof index === "number" ? index : void 0;
    board = restored;
    active2 = typeof index === "number" && Number.isInteger(index) && index >= 0 && index < board.slots.length ? index : 0;
  } catch {
    if (gen !== revision) return;
    saveError2 = "저장된 배치를 읽지 못했어요. 새로고침 버튼으로 다시 시도하세요.";
    controls2();
    return;
  }
  valid3 = true;
  if (!doc.readOnly) void filesPane.restore(storageKey);
  draw();
  cells2[active2].node.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (wantFocus?.from === "startup") {
    if (gen === 1 && writeable() && cells2[active2].id) wantFocus.cell = cells2[active2];
    else cancelFocus();
  }
  if (!seed.slots.some(Boolean)) {
    sharedLayout = followLayout(
      orca.storage,
      storageKey,
      canReceiveLayout,
      () => board,
      receiveLayout
    );
    sharedLayout.refresh();
  }
}
var welcome = offerStreamWelcome(
  () => !muted && online && writeable() && !menuOpen() && !document.hidden && board.slots.every((slot) => !slot)
);
function poll(force = false, target) {
  if (listFlight && readingChoices && force && target !== "inventory")
    return listFlight.then(() => poll(true, target));
  if (listFlight) return listFlight;
  readingChoices = target === "inventory";
  reportVisible();
  listFlight = (async () => {
    let previous;
    try {
      const data = await readWithRetry(async () => {
        await requestSlot();
        return orca.plugin.request("grid.list", force ? { fresh: true } : {}, {
          timeoutMs: 16e3
        });
      });
      partial = !!data.partial;
      if (online && (!force || target)) previous = lookup;
      const prior = lookup;
      sessions = data.sessions;
      lookup = new Map(sessions.map((x) => [x.id, x]));
      for (const c of everyCell()) {
        if (!c.id || !c.inventoryChanged(prior.get(c.id), lookup.get(c.id))) continue;
        if (target && target !== c) void c.refresh(true);
      }
      for (const id of hiddenTabs()) {
        const row = lookup.get(id);
        if (row) tabMemory.observe(id, row);
      }
      settings3 = listOrder(settings3.order, sidebarView, sessions, worktrees);
      sessionPicker?.update(sessions, partial, worktrees, settings3);
      if (force || lastTreeRead === -Infinity || sessionPicker || !rail.node.hidden) {
        if (!sessions.length || sessions.some((s) => s.workspaceId))
          void refreshWorktrees(force && !target);
      }
      online = true;
      lastList = Date.now();
      connectionError = "";
    } catch (e) {
      lastList = Date.now();
      if (online && errorCode(e) === "rate_limited") return;
      online = false;
      connectionError = describeError(e);
    } finally {
      if (readingChoices) choicesAfter = performance.now() + 1e3;
      readingChoices = false;
      listFlight = void 0;
      controls2(previous);
      quiet.update();
    }
    if (target === "inventory") return;
    if (target) void target.refresh(true);
    else for (const c of cells2) void c.refresh(force);
    void welcome();
  })();
  return listFlight;
}
sync.onclick = () => {
  if (saveError2) {
    if (valid3) persist();
    else void load4(doc.value);
  }
  void poll(true);
};
registerGridShortcut(showNote);
registerHints(
  frame,
  stage2,
  // The file editor keeps some of the keys, so there the hints would promise too much.
  () => !keysBlocked() && !filesPaneFocused(),
  (action2) => {
    if (action2 === "add-pane" || action2 === "split-right") return canAddPane();
    if (action2 === "balance" && board.slots.length === 1) return false;
    if (action2 === "one-row" && flat(boardTree(board))) return false;
    return usable(action2);
  }
);
doc.onReplace((value) => void load4(value));
function syncVisibility() {
  const hidden = suspended();
  if (muted || hidden === parked) return;
  parked = hidden;
  reportVisible();
  if (parked) {
    for (const cell of cells2) cell.pauseHistory();
    if (!frame.inert) updates.fold();
    void flushAll();
  } else if (valid3) {
    updates.refresh();
    sharedLayout?.refresh();
    void poll(true);
  }
}
function updateBlockReason() {
  const listed = (id) => !!id && lookup.has(id);
  const cell = everyCell().find((c) => listed(c.id) && (hasDraft(c.draft) || c.input.value));
  const chat = lookup.get(pendingQuestionSession(listed) ?? draftFor.pendingSession(listed) ?? cell?.id ?? "");
  if (chat) return title(chat) + " 채팅에 보내지 않은 내용이 있어요.";
  const edited = everyCell().find((c) => listed(c.id) && c.queue.editing());
  if (edited) return nameOf(edited.id) + " 채팅에 편집 중인 대기 메시지가 있어요.";
  if (filesPane.hasPendingChanges()) return "편집 중인 파일을 먼저 저장해 주세요.";
  if (!canReceiveLayout() || sending.size || everyCell().some((c) => c.delivering()) || cells2.some((c) => listed(c.id) && (c.observedState ?? lookup.get(c.id ?? "")?.state) === "working"))
    return "진행 중인 작업을 먼저 마쳐 주세요.";
}
var updates = updateNotice({
  frame,
  available: () => !muted && valid3 && !doc.readOnly && !suspended(),
  blocked: updateBlockReason,
  flush: async () => {
    await Promise.all([filesPane.flush(true), ...Array.from(draftFor.all(), (d) => flushChat(d, true))]);
  }
});
layoutButton.before(updates.trigger);
var releaseChanges = orca.plugin.on("grid.updateChanged", updates.refresh);
function tick() {
  if (muted) return;
  syncVisibility();
  if (!parked && valid3) {
    if (!doc.readOnly) updates.check();
    sharedLayout?.resume();
    for (const c of cells2) {
      if (c.node.hidden) continue;
      refreshElapsed(c.stream);
      refreshWorkerClocks(c.body);
    }
    if (!listFlight) {
      const every = !online ? 12e3 : frameBudget.canPoll() ? 3500 : 7e3;
      if (Date.now() - lastList >= every) void poll();
      else for (const c of cells2) void c.refresh();
    }
  }
  if (!muted)
    setTimeout(
      tick,
      parked ? 4500 : cells2.some(
        (c) => c.id && !c.node.hidden && ((c.observedState ?? lookup.get(c.id)?.state) === "working" || !!(c.queueView?.pause && c.queueView.cards.length))
      ) ? 450 : 1850
    );
}
async function flushAll() {
  const layout2 = write.flush();
  focusWrite.flush();
  await Promise.allSettled([
    layout2,
    widths.flush(),
    filesPane.flush(),
    ...everyCell().map((c) => flushChat(c.draft))
  ]);
}
var draftFlush = orca.on?.("editor.flush", flushAll);
window.addEventListener("blur", () => void flushAll());
document.addEventListener("visibilitychange", () => {
  syncVisibility();
  if (!pageHidden()) finishFocus();
});
window.addEventListener("focus", () => {
  if (parked) syncVisibility();
  else sharedLayout?.refresh();
  if (wantFocus) requestAnimationFrame(finishFocus);
});
window.addEventListener(
  "pagehide",
  () => {
    void flushAll();
    draftFlush?.dispose();
    releaseChanges.dispose();
    preference.dispose();
    rail.dispose();
    muted = true;
    sharedLayout?.dispose();
    reportVisible();
    disposeLayout();
    everyCell().forEach((c) => c.dispose());
    filesPane.dispose();
    doc.dispose();
  },
  { once: true }
);
var preference = sessionPreference(
  orca.storage,
  refreshLists,
  () => showNote("세션 정렬 설정을 저장하지 못했어요. 이 창에서는 계속 사용할 수 있어요.")
);
if (!compact.matches && railOpen === true)
  showRail(true, false);
await load4(doc.value);
await poll();
void tick();
