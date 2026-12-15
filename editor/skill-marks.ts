import type { SkillMark } from "./command-data";

export function skillMarkFits(text: string, { at, token, name }: SkillMark): boolean {
  return (
    Number.isSafeInteger(at) &&
    at >= 0 &&
    (token === "$" + name || (token === "/" + name && (!at || /\s/.test(text[at - 1])))) &&
    text.startsWith(token, at) &&
    !/[\w:-]/.test(text.charAt(at + token.length))
  );
}

export function editedSkillMarks(
  marks: SkillMark[],
  previous: string,
  text: string,
  caret: number,
  selection?: [number, number],
): SkillMark[] {
  if (!marks.length || (previous === text && selection?.[0] === selection?.[1])) return marks;
  const delta = text.length - previous.length;
  const from = Math.min(selection?.[0] ?? caret, caret, caret - delta);
  const to = Math.max(selection?.[1] ?? 0, caret - delta);
  const result: SkillMark[] = [];
  for (let mark of marks) {
    if (mark.at >= to) {
      if (delta) mark = { ...mark, at: mark.at + delta };
    } else if (mark.at + mark.token.length > from) continue;
    if (skillMarkFits(text, mark)) result.push(mark);
  }
  return result.length === marks.length && result.every((mark, i) => mark === marks[i])
    ? marks
    : result;
}
