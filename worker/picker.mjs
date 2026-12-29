import { chatSelector } from "./session-actions.mjs";

// Orca 1.4.309's NATIVE_CHAT_AGENTS in TUI_AGENT_AUTO_PICK_ORDER.
const agents = new Map([
  ["claude", "Claude"],
  ["codex", "Codex"],
  ["antigravity", "Antigravity"],
  ["grok", "Grok"],
  ["copilot", "GitHub Copilot"],
  ["opencode2", "OpenCode 2"],
  ["opencode", "OpenCode"],
  ["mimo-code", "MiMo Code"],
  ["dsh", "DeepSeek Harness"],
  ["qoder-cn", "Qoder CLI China"],
  ["pi", "Pi"],
  ["omp", "OMP"],
  ["gemini", "Gemini"],
  ["goose", "Goose"],
  ["kilo", "Kilocode"],
  ["kiro", "Kiro"],
  ["aug", "Auggie"],
  ["cline", "Cline"],
  ["cursor", "Cursor"],
  ["droid", "Droid"],
  ["kimi", "Kimi"],
  ["qwen-code", "Qwen Code"],
  ["hermes", "Hermes"],
  ["devin", "Devin"],
  ["codebuddy", "CodeBuddy"],
]);

const session = (id) =>
  typeof id === "string" && /^[\w-]{8,128}$/.test(id) && !id.startsWith("term_");
const agentId = (id) => typeof id === "string" && /^[A-Za-z][\w-]{0,63}$/.test(id);
const valid = (value, max = 256) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= max &&
  value === value.trim() &&
  !/[\x00-\x1f\x7f]/.test(value);
const display = (value, max) =>
  valid(value, max) && !/(?:^|[\s"'(=:])(?:[a-z]:[\\/]|~?\/\S|\.{1,2}\/|file:)|\\/i.test(value);

function refuse(code) {
  throw Object.assign(new Error(code), { code });
}

function check(signal) {
  if (signal?.aborted) refuse("cancelled");
}

function only(input, keys) {
  return (
    input !== null &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Object.keys(input).every((key) => keys.includes(key))
  );
}

function rows(raw, key) {
  const result = new Map();
  const model = key === "id";
  for (const row of Array.isArray(raw) ? raw : []) {
    const value = row?.[key];
    if (!display(value, model ? 256 : 64) || result.has(value)) continue;
    const entry = { [key]: value, label: display(row.label, 512) ? row.label : value };
    if (display(row.description, 4096)) entry.description = row.description;
    if (model) {
      if (!Array.isArray(row.efforts)) continue;
      entry.isDefault = row.isDefault === true;
      entry.efforts = rows(row.efforts, "value");
      for (const field of ["chatEfforts", "serviceTiers"])
        if (Array.isArray(row[field])) entry[field] = rows(row[field], "value");
      for (const field of ["supportsFastMode", "defaultFastMode", "supportsAutoMode"])
        if (typeof row[field] === "boolean") entry[field] = row[field];
      for (const field of ["levelVariants", "isLegacy", "hidden"])
        if (row[field] === true) entry[field] = true;
      if (row.effortsKnown === false) entry.effortsKnown = false;
      if (display(row.defaultEffort, 64)) entry.defaultEffort = row.defaultEffort;
      if (row.declaredDefaultEffort === null || display(row.declaredDefaultEffort, 64))
        entry.declaredDefaultEffort = row.declaredDefaultEffort;
      if (row.resolvedModel === null || display(row.resolvedModel))
        entry.resolvedModel = row.resolvedModel;
    }
    result.set(value, entry);
  }
  return [...result.values()];
}

function projectCatalog(raw) {
  const catalog = { origin: "unknown" };
  if (raw?.listingInProgress === true) catalog.listingInProgress = true;
  if (raw?.waitExpired === true) catalog.waitExpired = true;
  const reason = raw?.unavailable?.reason;
  if (["notSignedIn", "cliMissing", "agentCommandNotRunnable"].includes(reason))
    catalog.unavailable = { reason };
  if (!["probe", "live-session"].includes(raw?.origin) || !Array.isArray(raw.models))
    return catalog;
  catalog.origin = raw.origin;
  catalog.models = rows(raw.models, "id");
  catalog.fetchedAt = Number.isSafeInteger(raw.fetchedAt) && raw.fetchedAt >= 0 ? raw.fetchedAt : 0;
  if (typeof raw.listingNamesConfiguredModel === "boolean")
    catalog.listingNamesConfiguredModel = raw.listingNamesConfiguredModel;
  for (const key of ["defaultHoldsInEveryWorkspace", "modelsDifferByWorkspace"])
    if (raw[key] === true) catalog[key] = true;
  const fast = raw.fastModeSupport;
  if (typeof fast?.supported === "boolean") {
    catalog.fastModeSupport = { supported: fast.supported };
    if (display(fast.reason, 128)) catalog.fastModeSupport.reason = fast.reason;
  }
  return catalog;
}

function structured(raw) {
  const result = {},
    options = {};
  if (display(raw?.model)) result.model = raw.model;
  for (const key of ["effort", "serviceTier"]) if (display(raw?.[key], 64)) options[key] = raw[key];
  if ([true, false, "true", "false"].includes(raw?.fastMode))
    options.fastMode = String(raw.fastMode);
  if (Object.keys(options).length) result.options = options;
  return result;
}

function owner(target) {
  if (
    !valid(target?.runtimeId) ||
    !session(target.sessionId) ||
    !agentId(target.agent) ||
    !valid(target.worktreeId, 4096)
  )
    refuse("not_permitted");
  return JSON.stringify([
    target.runtimeId,
    target.sessionId,
    target.worktreeId,
    target.agent,
    target.generation,
  ]);
}

// A pin has no options:
// Orca treats even an empty options record as overriding the live selection.
export function readSelection(input) {
  if (!Object.hasOwn(input, "targetSelection") && !Object.hasOwn(input, "fromAgent")) return;
  const { fromAgent, targetSelection: pick } = input;
  if (!agentId(fromAgent) || !only(pick, ["agent", "options"]) || !agentId(pick.agent))
    refuse("invalid_params");
  if (!Object.hasOwn(pick, "options")) return { agent: pick.agent };
  const keys = ["model", "effort", "fastMode", "serviceTier"];
  if (!only(pick.options, keys) || !Object.keys(pick.options).length) refuse("invalid_params");
  const options = {};
  for (const key of keys) {
    if (!Object.hasOwn(pick.options, key)) continue;
    const value = pick.options[key];
    if (!display(value, key === "model" ? 256 : 64)) refuse("invalid_params");
    options[key] = value;
  }
  if (options.fastMode && (!["true", "false"].includes(options.fastMode) || options.serviceTier))
    refuse("invalid_params");
  return { agent: pick.agent, options };
}

function verifyOptions(raw, options) {
  if (!Array.isArray(raw?.models) || raw.unavailable || raw.listingInProgress || raw.waitExpired)
    refuse("not_permitted");
  const matches = raw.models.filter((row) =>
    options.model ? row?.id === options.model : row?.isDefault === true,
  );
  if (matches.length !== 1) refuse("not_permitted");
  const { models, fastModeSupport } = projectCatalog({ ...raw, models: matches });
  const model = models?.[0];
  if (!model) refuse("not_permitted");
  const levels = [...model.efforts, ...(model.chatEfforts ?? [])];
  if (
    options.effort &&
    (model.effortsKnown === false ||
      model.levelVariants ||
      !levels.some((choice) => choice.value === options.effort))
  )
    refuse("not_permitted");
  const tiers = model.serviceTiers?.filter((t) => t.value !== "default");
  if (
    options.fastMode &&
    (tiers?.length || !model.supportsFastMode || fastModeSupport?.supported === false)
  )
    refuse("not_permitted");
  if (
    options.serviceTier &&
    (!tiers?.length ||
      (options.serviceTier !== "default" &&
        !tiers.some((tier) => tier.value === options.serviceTier)))
  )
    refuse("not_permitted");
}

export function createPicker(call, targetFor) {
  const capabilities = new Map();
  const menus = new Map();

  function status(runtimeId) {
    const old = capabilities.get(runtimeId);
    if (old && Date.now() < old.until) return old.pending;
    if (capabilities.size >= 8) capabilities.delete(capabilities.keys().next().value);
    const entry = { until: Infinity };
    entry.pending = call(runtimeId, "status.get", {})
      .then((host) => {
        if (
          (host?.runtimeId !== undefined && host.runtimeId !== runtimeId) ||
          !Array.isArray(host?.capabilities)
        )
          refuse("unavailable");
        return {
          canSwitch: host.capabilities.includes("agent-session.switch-provider.v2"),
          relist: host.capabilities.includes("agent-session.model-catalog.relist.v1"),
          selectedModel: host.capabilities.includes("agent-session.model-catalog.model-efforts.v1"),
        };
      })
      .catch(() => {
        entry.until = Date.now() + 3000;
        return { canSwitch: false };
      });
    capabilities.set(runtimeId, entry);
    return entry.pending;
  }

  async function discover(target, signal, wanted) {
    const { runtimeId, worktreeId } = target;
    const data = await call(
      runtimeId,
      "preflight.installedAgents",
      {
        worktreeId,
        ...(worktreeId === "global-floating-terminal" ? {} : { worktreeHostId: "local" }),
      },
      signal,
    );
    check(signal);
    const { defaultTuiAgent, disabledTuiAgents = [] } = data?.settings ?? {};
    if (!Array.isArray(data?.agents) || !Array.isArray(disabledTuiAgents)) refuse("unavailable");
    const candidates = [...agents.keys()].filter(
      (id) =>
        id !== target.agent &&
        (!wanted || id === wanted) &&
        data.agents.includes(id) &&
        !disabledTuiAgents.includes(id),
    );
    const supported = await Promise.all(
      candidates.map(async (agent) => {
        const support = await call(
          runtimeId,
          "agentSession.createSupport",
          {
            worktree: chatSelector(target),
            agent,
          },
          signal,
        ).catch(() => null);
        if (support?.supported === true) return [agent, structured(support.seedOptions)];
      }),
    );
    check(signal);
    return { defaults: new Map(supported.filter(Boolean)), defaultTuiAgent };
  }

  async function creationAgents({ runtimeId, worktreeId, identityKey }, signal, wanted) {
    check(signal);
    if (!call || !valid(runtimeId) || !valid(worktreeId, 4096) || (wanted && !agents.has(wanted)))
      refuse("not_permitted");
    const { defaults, defaultTuiAgent } = await discover(
      { runtimeId, worktreeId, identityKey },
      signal,
      wanted,
    );
    return [...defaults.keys()]
      .map((id) => ({ id, name: agents.get(id), default: id === defaultTuiAgent }))
      .sort((a, b) => Number(b.default) - Number(a.default));
  }

  function catalog(target, flags, { agent, selectedModel, relist }, signal) {
    return call(
      target.runtimeId,
      "agentSession.modelCatalog",
      {
        agent,
        ...(agent === target.agent
          ? { sessionId: target.sessionId }
          : { worktree: "id:" + target.worktreeId }),
        ...(flags.relist && relist ? { relist } : {}),
        ...(flags.selectedModel && selectedModel ? { selectedModel } : {}),
      },
      signal,
    );
  }

  async function picker(input, signal) {
    const { id, action, agent, selectedModel, relist } = input ?? {};
    const opening = action === "agents";
    if (
      !session(id) ||
      !only(
        input,
        opening ? ["id", "action"] : ["id", "action", "agent", "selectedModel", "relist"],
      ) ||
      (!opening && (action !== "models" || !agentId(agent))) ||
      (selectedModel !== undefined && !display(selectedModel)) ||
      (relist !== undefined && relist !== true)
    )
      refuse("invalid_params");
    check(signal);
    if (!call) refuse("not_permitted");
    const target = await targetFor(id, signal);
    const key = owner(target);
    const { runtimeId, sessionId, agent: activeAgent } = target;
    const flags = await status(runtimeId);
    check(signal);
    let view, defaults;
    if (opening) {
      const menu = flags.canSwitch ? await discover(target, signal).catch(() => null) : null;
      defaults = menu?.defaults ?? new Map();
      const ids = [...defaults.keys(), activeAgent];
      const order = [menu?.defaultTuiAgent, ...agents.keys()];
      ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      view = {
        activeAgent,
        canSwitch: flags.canSwitch,
        agents: ids.map((agent) => ({ agent, label: agents.get(agent) ?? agent })),
      };
    } else {
      const active = agent === activeAgent;
      const seed = menus.get(key)?.get(agent);
      if (!active && (!flags.canSwitch || !seed)) refuse("not_permitted");
      const [raw, live] = await Promise.all([
        catalog(target, flags, input, signal),
        active
          ? call(runtimeId, "agentSession.options", { sessionId }, signal).catch(() => null)
          : null,
      ]);
      view = {
        activeAgent,
        agent,
        catalog: projectCatalog(raw),
        structured: active ? structured(live?.current) : seed,
      };
    }
    check(signal);
    if (owner(await targetFor(id, signal)) !== key) refuse("conflict");
    check(signal);
    if (Buffer.byteLength(JSON.stringify(view)) > 800000) refuse("too_large");
    if (opening) {
      if (menus.size >= 24) menus.delete(menus.keys().next().value);
      menus.set(key, defaults);
    }
    return view;
  }

  async function validateSelection(target, fromAgent, pick, signal) {
    owner(target);
    if (fromAgent !== target.agent) refuse("conflict");
    const flags = await status(target.runtimeId);
    check(signal);
    if (!flags.canSwitch) refuse("not_permitted");
    if (pick.agent === target.agent) {
      if (pick.options) refuse("not_permitted");
      return;
    }
    if (!agents.has(pick.agent)) refuse("not_permitted");
    const { defaults } = await discover(target, signal, pick.agent);
    if (!defaults.has(pick.agent)) refuse("not_permitted");
    if (pick.options) {
      const raw = await catalog(target, flags, pick, signal);
      check(signal);
      verifyOptions(raw, pick.options);
    }
  }

  return { picker, validateSelection, creationAgents };
}
