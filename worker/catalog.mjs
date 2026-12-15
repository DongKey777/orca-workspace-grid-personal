import { createHash, randomBytes } from "node:crypto";
import { chatScope, tail } from "./session-scope.mjs";
import {
  commandCopy,
  expandCompactSkillDiscovery,
  getNativeChatAgentProfile,
  isNativeChatSkillForAgent,
  isTokenSafe,
  nativeChatForkSupport,
  nativeChatSessionSkills,
  skillDirectoryName,
  sliceAtCodeUnitLimit,
  stripUnsafeDisplayCharacters,
  structuredSessionSlashCommands,
  withNativeChatOrcaCommands,
  withNativeChatSideChatCommands,
} from "./native-commands.mjs";

const session = (id) =>
  typeof id === "string" && /^[\w-]{8,128}$/.test(id) && !id.startsWith("term_");
export const validAgentId = (value) =>
  typeof value === "string" && /^[a-zA-Z][\w-]{0,63}$/.test(value);
const digest = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const keys = new Set(["id", "scope", "agent", "pickedAgent", "part", "refresh", "cursor"]);

function refuse(code = "conflict") {
  throw Object.assign(new Error(code), { code });
}
function check(signal) {
  if (signal?.aborted) refuse("cancelled");
}

function validate(input) {
  const { id, scope, agent, pickedAgent, part, refresh, cursor } = input ?? {};
  if (
    !session(id) ||
    !digest(scope) ||
    !validAgentId(agent) ||
    (pickedAgent !== undefined && !validAgentId(pickedAgent)) ||
    (part !== "session" && part !== "scan") ||
    (refresh !== undefined && (part !== "scan" || refresh !== true)) ||
    (cursor !== undefined && !digest(cursor)) ||
    Object.keys(input).some((key) => !keys.has(key))
  )
    refuse("invalid_params");
}

export function skillFileId({ sessionId, worktreeId }, epoch, menuAgent, path) {
  return createHash("sha256")
    .update(JSON.stringify([sessionId, worktreeId, epoch, menuAgent, path]))
    .digest("hex");
}

export function validSkillPath(value) {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    value.length <= 4096 &&
    !/[\\\x00-\x1f\x7f]/.test(value) &&
    value
      .slice(1)
      .split("/")
      .every((part) => part && part !== "." && part !== "..")
  );
}

export async function readCatalogCapabilities(call, { runtimeId }, signal) {
  const host = await call(runtimeId, "status.get", {}, signal);
  if (host?.runtimeId !== undefined && host.runtimeId !== runtimeId) refuse();
  if (!Array.isArray(host?.capabilities)) refuse("unavailable");
  return host.capabilities;
}

export async function readCatalogCommands(call, target, menuAgent, signal, capabilities) {
  const { runtimeId, sessionId, agent } = target;
  const params = { sessionId };
  if (menuAgent !== agent) {
    const flags = capabilities ?? (await readCatalogCapabilities(call, target, signal));
    if (!flags.includes("agent-session.picked-agent-commands.v1")) refuse("not_permitted");
    params.pickedAgent = { agent: menuAgent };
  }
  check(signal);
  const result = await call(runtimeId, "agentSession.commands", params, signal);
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    (result.commands !== undefined && !Array.isArray(result.commands)) ||
    (result.commandsPending !== undefined && typeof result.commandsPending !== "boolean")
  )
    refuse("unavailable");
  return result;
}

// Host controls stay with the active session, even when the next message has another provider.
export async function readCatalogSupport(call, target, signal, capabilities) {
  const { runtimeId, sessionId, agent } = target;
  const [options, registry, flags] = await Promise.all([
    call(runtimeId, "agentSession.options", { sessionId }, signal),
    call(runtimeId, "agentSession.agents", {}, signal),
    capabilities ?? readCatalogCapabilities(call, target, signal),
  ]);
  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    !Array.isArray(registry?.agents)
  )
    refuse("unavailable");
  const registered = registry.agents.find((item) => item?.agent === agent);
  return {
    goals:
      !!options.threadGoal &&
      typeof options.threadGoal === "object" &&
      !Array.isArray(options.threadGoal),
    modes: ["plan", "default"].includes(options.current?.interactionMode),
    mcpPanel:
      registered?.capabilities?.mcpServers === true && flags.includes("agent-session.mcp.v1"),
    conversationCommands: Array.isArray(options.conversationCommands)
      ? options.conversationCommands
      : [],
    compactInstructions: options.compactInstructions === true,
    usage: options.accountUsage === true,
    fork: nativeChatForkSupport(
      flags.includes("agentSession.create.fork.v1") ? "supported" : "unsupported",
      registered,
      options.forkSupport,
    ),
    sessionNeverStarted: options.sessionNeverStarted === true,
  };
}

const pathText = /(?:^|[\s"'(`=:[<])(?:~\/|\.{1,2}\/|\/[^/\s]*\/|[a-z]:[\\/]|file:)|\\/i;
export const validSkillName = (name) =>
  typeof name === "string" &&
  isTokenSafe(name) &&
  !pathText.test(name) &&
  !name.startsWith("/") &&
  !/(?:^|\/)\.{1,2}(?:\/|$)/.test(name);
function copy(value, limit = 240) {
  const line =
    typeof value === "string" && sliceAtCodeUnitLimit(stripUnsafeDisplayCharacters(value), limit);
  return line && !pathText.test(line) ? line : undefined;
}

export function menuReport(commands) {
  return commands?.flatMap((row) => {
    if (!validSkillName(row?.name) || (row.kind !== "command" && row.kind !== "skill")) return [];
    if (row.path !== undefined && !validSkillPath(row.path)) return [];
    return [
      {
        name: row.name,
        kind: row.kind,
        description: copy(row.description),
        argumentHint: copy(row.argumentHint, 80),
        ...(row.path ? { path: row.path } : {}),
        ...(row.unavailableReason
          ? { unavailableReason: copy(row.unavailableReason) ?? "사용할 수 없습니다." }
          : {}),
        ...(row.kindUnspecified === true ? { kindUnspecified: true } : {}),
        ...(row.builtin === true ? { builtin: true } : {}),
        ...(row.mcp === true ? { mcp: true } : {}),
      },
    ];
  });
}

function reportSkills(menuAgent, reported, fileId) {
  const skills = nativeChatSessionSkills(menuAgent, reported);
  if (!skills) return;
  const totals = new Map();
  const ordinal = new Map();
  for (const { name } of skills) totals.set(name, (totals.get(name) ?? 0) + 1);
  return skills.map((skill) => {
    if (!skill.path) return skill;
    const row = { ...skill, path: fileId(skill.path) };
    if (totals.get(skill.name) > 1) {
      const rank = (ordinal.get(skill.name) ?? 0) + 1;
      ordinal.set(skill.name, rank);
      row.locationLabel = "파일 " + rank;
    }
    return row;
  });
}

async function sessionPart(call, target, menuAgent, page, fileId, signal) {
  const flags = await readCatalogCapabilities(call, target, signal);
  check(signal);
  const [report, support] = await Promise.all([
    readCatalogCommands(call, target, menuAgent, signal, flags),
    readCatalogSupport(call, target, signal, flags),
  ]);
  const { goals, modes, mcpPanel, conversationCommands, compactInstructions, usage, fork } =
    support;
  const reported = menuReport(report.commands);
  const rows = structuredSessionSlashCommands(target.agent, conversationCommands, reported, {
    compactInstructions,
    interactionModeSupported: modes,
    mcpPanel,
    menuAgent,
  });
  let commands = withNativeChatOrcaCommands(rows, {
    resume: commandCopy.resume,
    resumeArgumentHint: commandCopy.resumeArgumentHint,
    ...(usage ? { usage: commandCopy.usage } : {}),
    ...(fork.kind === "known" ? { fork: commandCopy.fork } : {}),
  });
  let sideUnavailable = false;
  if (fork.kind !== "none") {
    const unavailableReason =
      fork.kind === "unknown"
        ? commandCopy.notReady
        : support.sessionNeverStarted
          ? commandCopy.noReply
          : page.working && fork.fork === "tip"
            ? commandCopy.replyRunning
            : null;
    commands = withNativeChatSideChatCommands(commands, { ...commandCopy, unavailableReason });
    sideUnavailable = unavailableReason !== null;
  }
  const sessionSkills = reportSkills(menuAgent, reported, fileId);
  return {
    part: "session",
    commands,
    ...(sessionSkills !== undefined ? { sessionSkills } : {}),
    ...(report.commandsPending !== undefined ? { commandsPending: report.commandsPending } : {}),
    ...(sideUnavailable ? { sideUnavailable: true } : {}),
    goals,
    modes,
    mcpPanel,
  };
}

async function scanPart(call, target, menuAgent, refresh, fileId, signal) {
  const profile = getNativeChatAgentProfile(menuAgent);
  if (!profile) return { part: "scan", skills: [] };
  // Floating chats pin a launch directory. Local unary RPC cannot recover it, and the
  // workspace setting can move independently. The session report still uses the pin.
  if (target.worktreeId === "global-floating-terminal") refuse("unavailable");
  const result = await call(
    target.runtimeId,
    "skills.discover",
    {
      worktreeId: target.worktreeId,
      agent: menuAgent,
      compact: true,
      ...(refresh ? { refresh } : {}),
    },
    signal,
  );
  const compact = result?.compact === true;
  if (!Array.isArray(result?.skills) || !Array.isArray(compact ? result.roots : result.sources))
    refuse("unavailable");
  const scanned = compact
    ? expandCompactSkillDiscovery(result.roots, result.skills.filter(Boolean))
    : result.skills.filter(
        (skill) => skill?.installed === true && isNativeChatSkillForAgent(menuAgent, skill, result),
      );
  const skills = [];
  for (const skill of scanned) {
    if (
      !validSkillPath(skill.skillFilePath) ||
      !["home", "repo", "bundled", "plugin"].includes(skill.sourceKind)
    )
      continue;
    const pluginName = skill.pluginName;
    if (pluginName !== undefined && !validSkillName(pluginName)) continue;
    const folder = typeof skill.directoryPath === "string" && skillDirectoryName(skill);
    const directoryPath = validSkillName(folder) ? folder : undefined;
    const name = validSkillName(skill.name) ? skill.name : directoryPath;
    if (!name) continue;
    const description = copy(skill.description);
    skills.push({
      name,
      sourceKind: skill.sourceKind,
      skillFilePath: fileId(skill.skillFilePath),
      ...(description ? { description } : {}),
      ...(pluginName ? { pluginName } : {}),
      ...(directoryPath ? { directoryPath } : {}),
    });
  }
  return { part: "scan", skills };
}

// Keep replies below Orca’s 1 MiB panel message limit.
function pagesOf(view) {
  const budget = 800_000;
  if (Buffer.byteLength(JSON.stringify(view)) <= budget) return [view];
  const fields =
    view.part === "scan"
      ? ["skills"]
      : view.sessionSkills
        ? ["commands", "sessionSkills"]
        : ["commands"];
  const empty = () => {
    const page = { ...view };
    for (const field of fields) page[field] = [];
    return page;
  };
  const pages = [empty()];
  let bytes = 0;
  for (const field of fields) {
    for (const row of view[field]) {
      const size = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (bytes + size > budget) {
        pages.push(empty());
        bytes = 0;
      }
      pages.at(-1)[field].push(row);
      bytes += size;
    }
  }
  return pages;
}

export function createCatalog(call, targetFor, validateSelection) {
  const pending = new Map();
  const opening = new Map();

  function context(target, scope, pickedAgent) {
    const key = JSON.stringify([
      scope,
      target.generation,
      target.agent,
      pickedAgent,
      target.sessionId,
      target.runtimeId,
      target.worktreeId,
    ]);
    if (!opening.has(key)) {
      const read = tail(call, target, 1)
        .then(async (page) => {
          if (!page.epoch || chatScope(target, page.epoch) !== scope) refuse();
          if (pickedAgent) {
            if (!validateSelection) refuse("not_permitted");
            await validateSelection(target, target.agent, { agent: pickedAgent });
          }
          return { epoch: page.epoch, working: page.working };
        })
        .finally(() => opening.delete(key));
      opening.set(key, read);
    }
    return opening.get(key);
  }

  function next(owner, pages) {
    const page = pages.shift();
    if (!pages.length) return page;
    const cursor = randomBytes(32).toString("hex");
    if (pending.size >= 8) pending.delete(pending.keys().next().value);
    const timer = setTimeout(() => pending.delete(cursor), 30_000);
    timer.unref?.();
    pending.set(cursor, { owner, pages, timer });
    return { ...page, cursor };
  }

  return async function catalog(input, signal, caller) {
    validate(input);
    if (!caller || !call) refuse("not_permitted");
    check(signal);
    const { id, scope, part, agent, pickedAgent, refresh, cursor } = input;
    const menuAgent = pickedAgent ?? agent;
    const target = await targetFor(id, signal, !cursor);
    check(signal);
    if (
      !session(target?.sessionId) ||
      typeof target.runtimeId !== "string" ||
      !target.runtimeId ||
      typeof target.worktreeId !== "string" ||
      !target.worktreeId
    )
      refuse("not_permitted");
    if (target.agent !== agent) refuse();
    const { generation } = target;
    const owner = JSON.stringify([
      caller,
      id,
      scope,
      generation,
      agent,
      pickedAgent,
      part,
      refresh,
    ]);
    const entry = cursor && pending.get(cursor);
    if (cursor && entry?.owner !== owner) refuse("not_permitted");
    let view;
    if (!entry) {
      const page = await context(target, scope, pickedAgent);
      check(signal);
      const fileId = (path) => skillFileId(target, page.epoch, menuAgent, path);
      view =
        part === "session"
          ? await sessionPart(call, target, menuAgent, page, fileId, signal)
          : await scanPart(call, target, menuAgent, refresh, fileId, signal);
      check(signal);
    }
    const { epoch } = await tail(call, target, 1, signal);
    check(signal);
    const current = await targetFor(id, signal, false);
    if (
      !epoch ||
      !current ||
      current.generation !== generation ||
      current.agent !== agent ||
      chatScope(current, epoch) !== scope
    )
      refuse();
    check(signal);
    if (entry) {
      if (!pending.delete(cursor)) refuse();
      clearTimeout(entry.timer);
      return next(owner, entry.pages);
    }
    return next(owner, pagesOf(view));
  };
}
