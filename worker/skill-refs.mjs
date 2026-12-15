import {
  menuReport,
  readCatalogCapabilities,
  readCatalogCommands,
  readCatalogSupport,
  skillFileId,
  validAgentId,
  validSkillName,
  validSkillPath,
} from "./catalog.mjs";
import {
  MAX_SKILL_REFS,
  nativeChatSessionSkills,
  pickedSkillsInText,
  prepareQueuedMessageEditText,
} from "./native-commands.mjs";

function refuse(code) {
  throw Object.assign(new Error(code), { code });
}

export function readSkillRefs(refs = []) {
  if (!Array.isArray(refs)) refuse("invalid_params");
  if (refs.length > MAX_SKILL_REFS) refuse("too_large");
  return Array.from(refs, (ref) => {
    if (
      !validSkillName(ref?.name) ||
      typeof ref.file !== "string" ||
      !/^[0-9a-f]{64}$/.test(ref.file) ||
      Object.keys(ref).some((key) => key !== "name" && key !== "file")
    )
      refuse("invalid_params");
    return { name: ref.name, file: ref.file };
  });
}

export function editableSkills(skills) {
  return (
    skills === undefined ||
    (Array.isArray(skills) &&
      skills.length <= MAX_SKILL_REFS &&
      skills.every(
        (ref) =>
          validSkillName(ref?.name) &&
          validSkillPath(ref.path) &&
          Object.keys(ref).every((key) => key === "name" || key === "path"),
      ))
  );
}

export function sameTargetGeneration(target, latest) {
  return (
    latest?.runtimeId === target.runtimeId &&
    latest.sessionId === target.sessionId &&
    latest.worktreeId === target.worktreeId &&
    latest.agent === target.agent &&
    latest.generation === target.generation
  );
}

export async function resolveSkills(call, target, signal, { epoch, agent, text, refs, original }) {
  if (refs.length && (!target.worktreeId || !validAgentId(target.agent) || !validAgentId(agent)))
    refuse("not_permitted");
  const capabilities = await readCatalogCapabilities(call, target, signal);
  const capability = original
    ? "agent-session.queued-message-skills-edit.v1"
    : "agent-session.send-skills.v1";
  if ((refs.length || original?.skills?.length) && !capabilities.includes(capability))
    refuse("not_permitted");
  const reported = refs.length
    ? menuReport((await readCatalogCommands(call, target, agent, signal, capabilities)).commands)
    : undefined;
  if (original && text.startsWith("/")) {
    const { goals, modes, mcpPanel } = await readCatalogSupport(call, target, signal, capabilities);
    if (!prepareQueuedMessageEditText(target.agent, reported, goals, modes, mcpPanel)(text))
      refuse("invalid_params");
  }
  if (!refs.length && !original?.skills?.length) return;
  const rows = nativeChatSessionSkills(agent, reported);
  const selected = refs.map(({ name, file }) => {
    const match = rows?.find(
      (row) =>
        row.name === name &&
        !row.unavailableReason &&
        row.path &&
        skillFileId(target, epoch, agent, row.path) === file,
    );
    if (!match) refuse("stale_skill");
    return { name, path: match.path };
  });
  if (!original) return pickedSkillsInText(text, selected);
  const kept = (original.skills ?? []).filter((old) => !selected.some((s) => s.name === old.name));
  const skills = pickedSkillsInText(text, [...kept, ...selected], ["$", "/"]);
  if (skills.length > MAX_SKILL_REFS) refuse("too_large");
  return skills;
}
