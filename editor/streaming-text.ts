// Blink can shape an entire long paragraph again on every append. Isolate
// lines the browser has already wrapped, leaving an ordinary growing text node.
const prefix = new WeakMap<HTMLElement, HTMLSpanElement>();
let graphemes: Intl.Segmenter | undefined;
const minTail = 3072;
// A fragment starts a new bidi context. Keep other scripts and direction
// controls in one paragraph so the browser sees the complete logical run.
const contextual = /\p{Bidi_Control}|[^\p{Script=Common}\p{Script=Inherited}\p{Script=Latin}\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function lineStart(text: Text) {
  const value = text.data;
  // Leave the last lines free to rewrap as the current word grows.
  let high = value.length - 256;
  let low = Math.max(0, high - 1024);
  const range = document.createRange();
  const top = (at: number) => {
    range.setStart(text, at);
    range.setEnd(text, at + 1);
    return range.getBoundingClientRect().top;
  };
  const y = top(high);
  if (top(low) >= y) return;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (top(mid) < y) low = mid;
    else high = mid;
  }
  // Different fonts can shift the top of a glyph within the same line.
  if (top(high) - top(low) < 8 || !/^[\p{L}\p{N}]/u.test(value.slice(high, high + 2))) return;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  if (graphemes.segment(value).containing(high)?.index === high) return high;
}

function watchLines(block: HTMLElement, first: HTMLSpanElement, width: number) {
  prefix.set(block, first);
  block.dataset.wrapped = "";
  // Only the first fixed span is observed. A growing tail never resizes it.
  let height: number | undefined;
  const watch = new ResizeObserver(([entry]) => {
    const rect = entry.contentRect;
    height ??= rect.height;
    if (Math.abs(width - rect.width) < 0.01 && height === rect.height) return;
    watch.disconnect();
    // Let the spans flow inline at the new width, preserving any selection.
    requestAnimationFrame(() => {
      if (prefix.get(block) === first) delete block.dataset.wrapped;
    });
  });
  watch.observe(first);
}

function growingTail(
  block: HTMLElement,
  first: HTMLSpanElement | undefined,
  tail: Text,
  after: string,
): Text | undefined {
  const reflow = first && block.dataset.wrapped === undefined;
  if (!block.isConnected || (!reflow && tail.length < minTail) || block.matches(":active"))
    return tail;
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed && selection.containsNode(block, true)) return tail;
  if (reflow) {
    prefix.delete(block);
    block.textContent = after;
    return;
  }
  if (
    typeof Intl.Segmenter !== "function" ||
    (!first && contextual.test(after)) ||
    getComputedStyle(block).direction !== "ltr"
  )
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

export function appendPlainText(block: HTMLElement, before: string, after: string) {
  const tail = block.lastChild;
  const first = prefix.get(block);
  if (
    !(tail instanceof Text) ||
    block.firstChild !== (first ?? tail) ||
    block.textContent !== before
  )
    return false;
  const suffix = after.slice(before.length);
  if (first && contextual.test(suffix)) delete block.dataset.wrapped;
  growingTail(block, first, tail, after)?.appendData(suffix);
  return true;
}
