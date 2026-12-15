import { isSkillFileId, type CatalogInput, type ScanPart, type SessionPart } from "./command-data";
import { requestSlot } from "./requests";

type Catalog = ScanPart | SessionPart;

const digest = (value: string) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function validate(page: Catalog, part: Catalog["part"]) {
  if (page?.part !== part || (page.cursor !== undefined && !digest(page.cursor)))
    throw Error("conflict");
  if (page.part === "scan") {
    if (
      !Array.isArray(page.skills) ||
      !page.skills.every((row) => typeof row?.name === "string" && isSkillFileId(row.skillFilePath))
    )
      throw Error("conflict");
    return;
  }
  if (
    typeof page.goals !== "boolean" ||
    typeof page.modes !== "boolean" ||
    typeof page.mcpPanel !== "boolean" ||
    (page.sideUnavailable !== undefined && page.sideUnavailable !== true) ||
    (page.commandsPending !== undefined && typeof page.commandsPending !== "boolean") ||
    !Array.isArray(page.commands) ||
    !page.commands.every((row) => typeof row?.name === "string") ||
    (page.sessionSkills !== undefined &&
      (!Array.isArray(page.sessionSkills) ||
        !page.sessionSkills.every(
          (row) =>
            typeof row?.name === "string" && (row.path === undefined || isSkillFileId(row.path)),
        )))
  )
    throw Error("conflict");
}

export async function readCatalog(input: CatalogInput, signal: AbortSignal): Promise<Catalog> {
  let merged: Catalog | undefined;
  let request = input;
  const seen = new Set<string>();
  for (;;) {
    signal.throwIfAborted();
    await requestSlot();
    signal.throwIfAborted();
    const page = await orca.plugin.request("grid.catalog", request, { signal, timeoutMs: 25000 });
    signal.throwIfAborted();
    validate(page, input.part);
    const { cursor, ...data } = page;
    if (!merged) merged = data;
    else if (merged.part === "scan" && data.part === "scan") {
      merged.skills.push(...data.skills);
    } else if (merged.part === "session" && data.part === "session") {
      if (
        merged.goals !== data.goals ||
        merged.modes !== data.modes ||
        merged.mcpPanel !== data.mcpPanel ||
        merged.sideUnavailable !== data.sideUnavailable ||
        merged.commandsPending !== data.commandsPending ||
        !!merged.sessionSkills !== !!data.sessionSkills
      )
        throw Error("conflict");
      merged.commands.push(...data.commands);
      if (data.sessionSkills) merged.sessionSkills?.push(...data.sessionSkills);
    } else throw Error("conflict");
    if (!cursor) return merged;
    if (seen.has(cursor) || seen.size >= 128) throw Error("conflict");
    seen.add(cursor);
    request = { ...input, cursor };
  }
}
