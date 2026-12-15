import { assert, test } from "orca/testing";
import type { SkillFileId } from "./command-data";
import { editedSkillMarks, skillMarkFits } from "./skill-marks";
import type { SkillMark } from "./command-data";

const first: SkillMark = { name: "doc", token: "$doc", file: "a".repeat(64) as SkillFileId, at: 0 };
const second: SkillMark = { ...first, file: "b".repeat(64) as SkillFileId, at: 5 };

test("editing around a pick keeps its file and follows the textarea's UTF-16 offsets", () => {
  const moved = editedSkillMarks([first], "$doc ", "한글🙂 $doc ", 5);
  assert.deepEqual(moved, [{ ...first, at: 5 }]);
  assert.deepEqual(editedSkillMarks(moved, "한글🙂 $doc ", "$doc ", 0), [first]);
  assert.deepEqual(editedSkillMarks([first], "$doc ", "$doc, please", 12), [first]);
  assert.equal(first.at, 0);
});

test("deleting either of two identical tokens preserves just the other chosen file", () => {
  const picks = [first, second];
  assert.deepEqual(editedSkillMarks(picks, "$doc $doc ", "$doc ", 0), [{ ...second, at: 0 }]);
  assert.deepEqual(editedSkillMarks(picks, "$doc $doc ", "$doc ", 5), [first]);
  assert.deepEqual(editedSkillMarks([first], "$doc ", "$doc $doc ", 5), [{ ...first, at: 5 }]);
});

test("replacing a selection with identical text clears its choice; typing a token never picks", () => {
  assert.deepEqual(editedSkillMarks([first], "$doc ", "$doc ", 2, [2, 2]), [first]);
  assert.deepEqual(editedSkillMarks([first], "$doc ", "$doc ", 4, [0, 4]), []);
  assert.deepEqual(editedSkillMarks([first], "$doc ", "$DOC ", 4, [1, 4]), []);
  assert.deepEqual(editedSkillMarks([first], "$doc ", "$doc-one ", 8), []);
  assert.deepEqual(editedSkillMarks([], "$doc-one ", "$doc ", 4), []);
  assert.deepEqual(editedSkillMarks([first], "$doc ", "$doc $doc ", 9, [0, 4]), []);
});

test("draft picks require the selected token and native send boundaries", () => {
  const slash = { name: "skill:build", token: "/skill:build", at: 1 };
  assert.equal(skillMarkFits(" /skill:build.", slash), true);
  assert.equal(skillMarkFits("x/skill:build", slash), false);
  assert.equal(skillMarkFits(" /skill:build:other", slash), false);
  assert.equal(skillMarkFits("$doc-build", first), false);
  assert.equal(skillMarkFits("$doc!", first), true);
  assert.equal(skillMarkFits("$doc", { ...first, at: -1 }), false);
  assert.equal(skillMarkFits("$doc", { ...first, name: "else" }), false);
  assert.equal(skillMarkFits("xdoc", { ...first, token: "xdoc" }), false);
});
