// Tokenize fenced code as plain text. Keep large outputs cheap and copyable.
const languages = new Set(
  "js jsx ts tsx javascript typescript java kotlin kt scala go golang rs rust c cpp cs csharp swift python py ruby rb php sql bash sh shell zsh json jsonc yaml yml css html xml vue svelte toml dockerfile".split(
    " ",
  ),
);
const keywords = new Set(
  "abstract and as async await break case catch class const continue data def default do else elif enum export extends false final finally fn for foreach from func function fun if implements import in instanceof interface is lambda let match mut namespace new none null of or package private protected public record return static struct switch this throw throws true try type typeof undefined use val var void when where while with yield select join left inner outer right group by order insert update create table into values not delete set limit having on distinct echo then fi done".split(
    " ",
  ),
);
const tokens =
  /(?:\/\/|#|--)[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\\n])*`?|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b|[a-zA-Z_$][\w$]*/g;

function tokenClass(word: string, next: string) {
  if (/^(?:\/\/|#|--|\/\*)/.test(word)) return "syntax-comment";
  if (/^["'`]/.test(word)) return "syntax-string";
  if (/^\d/.test(word)) return "syntax-number";
  if (keywords.has(word.toLowerCase())) return "syntax-key";
  if (next === "(" || /^[A-Z]/.test(word)) return "syntax-name";
}

// Appending data keeps any selected range in a growing string or comment.
function extendText(node: ChildNode | null, value: string) {
  if (!(node instanceof Text) || !value.startsWith(node.data)) return false;
  if (node.length < value.length) node.appendData(value.slice(node.length));
  return true;
}

type Checkpoint = { span: HTMLSpanElement; offset: number; count: number };

// The returned writer accepts the growing contents of the same open fence.
export function highlight(code: HTMLElement, source: string, language: string) {
  const supported = languages.has(language.toLowerCase());
  let stable: Checkpoint | undefined;

  function draw(text: string) {
    const enabled = supported && text.length <= 32000;
    if (!enabled) stable = undefined;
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
      const lastBreak = text.lastIndexOf("\n");
      const scan = new RegExp(tokens);
      scan.lastIndex = cursor;
      for (const match of text.matchAll(scan)) {
        const word = match[0];
        const offset = match.index!;
        const token = tokenClass(word, text[offset + word.length]);
        if (!token) continue;
        if (++count > 1200) break;
        const gap = text.slice(cursor, offset);
        const old = node?.nextSibling;
        let span: HTMLSpanElement;
        if (
          node instanceof Text &&
          node.data === gap &&
          old instanceof HTMLSpanElement &&
          old.className === token &&
          extendText(old.firstChild, word)
        ) {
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
    const rest = text.slice(cursor);
    if (node?.nextSibling || !extendText(node, rest)) {
      discardTail();
      code.append(rest);
    }
  }

  draw(source);
  return draw;
}
