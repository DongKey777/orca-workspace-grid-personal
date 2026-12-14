import {
  isPendingNativeChatVisualDirectiveTail,
  parseNativeChatVisualDirectiveLine,
} from "./file-policy.mjs";

const marker = "::orca-visual{";
const tailStart = (source) => Math.max(source.lastIndexOf("\n"), source.lastIndexOf("\r")) + 1;

function pending(line) {
  if (line.length > 512 || !isPendingNativeChatVisualDirectiveTail(line)) return false;
  const part = line.trimStart();
  return marker.startsWith(part) || part.startsWith(marker);
}

export function withoutPendingVisual(source) {
  if (!source.includes("::", Math.max(0, source.length - 512))) return source;
  const start = tailStart(source);
  return pending(source.slice(start)) ? source.slice(0, start) : source;
}

export function touchesVisual(before, after) {
  if (!after.includes("::", Math.max(0, before.length - 512))) return false;
  const start = tailStart(before);
  return (
    pending(before.slice(start)) ||
    pending(after.slice(tailStart(after))) ||
    /(?:^|[\r\n]) {0,3}::orca-visual\{/.test(after.slice(start))
  );
}

export function visualLines(source) {
  if (!source.includes(marker)) return;
  const lines = source.split(/\r\n?|\n/);
  const first = lines.findIndex((line) => line.trim());
  const visuals = [];
  let fence;
  let listIndent = 0;
  for (let i = first; i < lines.length && visuals.length < 8; i++) {
    const line = lines[i];
    if (fence) {
      const close = /^ {0,3}(\x60{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (close?.startsWith(fence)) fence = undefined;
      continue;
    }
    if (!line.trim()) continue;
    if (listIndent && line.length - line.trimStart().length >= listIndent) continue;
    const list = /^( {0,3}(?:[-+*]|\d{1,9}[.)]))([ \t]+|$)/.exec(line);
    listIndent = list ? list[1].length + (list[2].length > 4 ? 1 : list[2].length || 1) : 0;
    if (listIndent) continue;
    fence = /^ {0,3}(\x60{3,}(?=[^\x60]*$)|~{3,})/.exec(line)?.[1];
    if (fence || !line.includes(marker)) continue;
    const parsed = parseNativeChatVisualDirectiveLine(line);
    if (parsed) visuals.push({ line: i - first, ...parsed });
  }
  return visuals.length ? visuals : undefined;
}
