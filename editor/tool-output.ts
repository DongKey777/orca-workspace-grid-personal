import type { Entry } from "./transcript";
import type { ReplyAppend } from "./protocol";

type ToolOutput = Extract<ReplyAppend, { role: "tool-output" }>;
const fields = new Set([
  "id",
  "from",
  "to",
  "itemId",
  "role",
  "fromRevision",
  "revision",
  "offset",
  "text",
]);

export function appendToolOutput(item: Entry, patch: ToolOutput): Entry | undefined {
  if (
    patch.role !== "tool-output" ||
    typeof patch.id !== "string" ||
    !patch.id ||
    typeof patch.itemId !== "string" ||
    !patch.itemId ||
    patch.itemId.length > 512 ||
    typeof patch.from !== "string" ||
    !patch.from ||
    typeof patch.to !== "string" ||
    !patch.to ||
    patch.from === patch.to ||
    item.kind !== "tool" ||
    item.name !== "shell" ||
    item.state !== "running" ||
    item.itemId !== patch.itemId ||
    item.revision !== patch.fromRevision ||
    item.shortened ||
    item.hostTruncated ||
    item.settled ||
    item.agentKey ||
    item.file ||
    item.files ||
    item.changed ||
    item.images ||
    item.roster ||
    item.embeddedCalls ||
    !Number.isSafeInteger(patch.fromRevision) ||
    patch.fromRevision < 1 ||
    !Number.isSafeInteger(patch.revision) ||
    patch.revision < patch.fromRevision ||
    !Number.isSafeInteger(patch.offset) ||
    patch.offset <= 0 ||
    typeof item.output !== "string" ||
    item.output.length !== patch.offset ||
    typeof patch.text !== "string" ||
    !patch.text ||
    patch.offset + patch.text.length > 12000 ||
    Object.keys(patch).some((key) => !fields.has(key))
  )
    return;
  return { ...item, output: item.output + patch.text, revision: patch.revision };
}
