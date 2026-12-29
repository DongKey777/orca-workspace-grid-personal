import { withCurrentTarget } from "./session-scope.mjs";
import { createHash, randomUUID } from "node:crypto";
import { fingerprint } from "./queue-model.mjs";

const SESSION = /^[A-Za-z0-9_-]{8,128}$/;
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const valid = (value, max = 256) =>
  typeof value === "string" &&
  !!value &&
  value.length <= max &&
  value.trim() === value &&
  !/[\x00-\x1f\x7f]/.test(value);
function refuse(code) {
  throw Object.assign(new Error(code), { code });
}
function check(signal) {
  if (signal?.aborted) refuse("cancelled");
}
function ownerKey(id, { runtimeId, sessionId, agent, worktreeId, ownerToken }) {
  return hash([runtimeId, id, sessionId, agent, worktreeId, ownerToken]);
}

function choices(rows, key) {
  const unique = new Map();
  for (const row of rows) {
    const value = row?.[key];
    if (!valid(value, key === "id" ? 256 : 64) || unique.has(value)) continue;
    const choice = { [key]: value, label: valid(row.label, 512) ? row.label : value };
    if (key === "id") {
      const levels = Array.isArray(row.efforts) ? row.efforts : [];
      const extra = Array.isArray(row.chatEfforts) ? row.chatEfforts : [];
      choice.efforts = row.effortsKnown === false ? [] : choices([...levels, ...extra], "value");
      if (choice.efforts.some((e) => e.value === row.defaultEffort))
        choice.defaultEffort = row.defaultEffort;
    }
    unique.set(value, choice);
  }
  return [...unique.values()];
}

// A provider tier is a model-specific ID, not a translated label. Some agents
// instead expose a boolean Fast toggle through the string-valued setOption RPC.
function speedControl(raw, view) {
  const { current, listedModelIds } = raw;
  if (
    !view.models.length ||
    !view.model ||
    (view.fallbackModel && view.fallbackModel !== view.model)
  )
    return;
  const listed = (row) =>
    valid(row?.id) &&
    (listedModelIds === undefined ||
      (Array.isArray(listedModelIds) && listedModelIds.includes(row.id)));
  const model =
    raw.models.find((m) => listed(m) && m.id === view.model) ??
    raw.models.find((m) => listed(m) && m.id !== "default" && m.resolvedModel === view.model);
  if (!model) return;
  if (Array.isArray(model.serviceTiers) && model.serviceTiers.length) {
    const tiers = choices(model.serviceTiers, "value").filter((t) => t.value !== "default");
    if (!tiers.length) return;
    return {
      key: "serviceTier",
      choices: [{ value: "default", label: "Standard" }, ...tiers],
      ...(valid(current.serviceTier, 64) ? { value: current.serviceTier } : {}),
    };
  }
  if (raw.fastModeSupport?.supported !== true || model.supportsFastMode !== true) return;
  return {
    key: "fastMode",
    choices: [
      { value: "false", label: "Standard" },
      { value: "true", label: "Fast" },
    ],
    value: String(
      typeof current.fastMode === "boolean" ? current.fastMode : model.defaultFastMode === true,
    ),
    ...(current.fastModeState === "cooldown" ? { cooldown: true } : {}),
  };
}

function selected(view, key) {
  return view.speed?.key === key ? view.speed.value : view[key];
}

function project(target, raw) {
  const current = raw?.current;
  if (
    !current ||
    typeof current !== "object" ||
    Array.isArray(current) ||
    (raw.models !== undefined && !Array.isArray(raw.models))
  )
    refuse("unavailable");
  const view = {
    agent: target.agent,
    models: raw.modelsKnown === false ? [] : choices(raw.models ?? [], "id"),
  };
  for (const name of ["model", "effort", "fallbackModel", "reportedEffort"]) {
    if (valid(current[name])) view[name] = current[name];
  }
  if (valid(current.permissionMode, 64)) {
    view.permissionSource = current.permissionMode;
    view.permission =
      current.permissionMode === "own" && valid(current.reportedPermissionMode, 64)
        ? current.reportedPermissionMode
        : current.permissionMode;
  }
  if (current.interactionMode === "plan" || current.interactionMode === "default")
    view.interactionMode = current.interactionMode;
  const speed = speedControl(raw, view);
  if (speed) view.speed = speed;
  if (
    raw.accountUsage === true ||
    raw.canSwitchAccount === true ||
    raw.canSwitchAntigravityAccount === true
  )
    view.accountControls = true;
  if (Buffer.byteLength(JSON.stringify(view)) > 800000) refuse("too_large");
  return view;
}

export function createOptions(call, targetFor) {
  const cache = new Map();
  const reads = new Map();
  const catalogs = new Map();
  const writes = new Set();

  async function read({ id, target, owner, action }, signal) {
    const { runtimeId, sessionId, agent } = target;
    const [raw, history] = await Promise.all([
      call(runtimeId, "agentSession.options", { sessionId }, signal),
      call(runtimeId, "agentSession.history", { sessionId, direction: "tail", limit: 1 }, signal),
    ]);
    const page = history?.page;
    if (
      !history?.ok ||
      page?.sessionId !== sessionId ||
      !page.epoch ||
      !Number.isSafeInteger(page.fence) ||
      page.fence <= 0
    )
      refuse("conflict");
    let view = project(target, raw);
    if (action !== "get" && !view.models.length) {
      check(signal);
      const catalog = await call(
        runtimeId,
        "agentSession.modelCatalog",
        { agent, sessionId },
        signal,
      );
      const latest = await targetFor(id, signal, false);
      if (!latest || ownerKey(id, latest) !== owner) refuse("conflict");
      if (catalog?.listingInProgress === true) view.listingInProgress = true;
      else if (
        (catalog?.origin === "probe" || catalog?.origin === "live-session") &&
        !catalog.listingInProgress &&
        !catalog.unavailable &&
        !catalog.waitExpired &&
        Array.isArray(catalog.models)
      )
        view = project(target, { ...raw, modelsKnown: true, models: catalog.models });
    }
    const version = hash([owner, page.epoch, page.fence, view]);
    return { view: { ...view, version }, fence: page.fence, epoch: page.epoch };
  }

  return async function options(input, signal) {
    const { id, action, key, value, version } = input ?? {};
    const set = action === "set";
    const allowed = set ? ["id", "action", "key", "value", "version"] : ["id", "action"];
    if (
      (!set && action !== "get" && action !== "catalog") ||
      typeof id !== "string" ||
      !SESSION.test(id) ||
      id.startsWith("term_") ||
      Object.keys(input).some((k) => !allowed.includes(k)) ||
      (set &&
        (!["model", "effort", "serviceTier", "fastMode"].includes(key) ||
          !valid(value, key === "model" ? 256 : 64) ||
          typeof version !== "string" ||
          !/^[a-f0-9]{64}$/.test(version)))
    )
      refuse("invalid_params");
    check(signal);
    const target = await targetFor(id, signal, action !== "get");
    check(signal);
    if (
      !target ||
      !valid(target.sessionId, 128) ||
      !SESSION.test(target.sessionId) ||
      target.sessionId.startsWith("term_") ||
      !valid(target.agent, 80) ||
      !valid(target.runtimeId) ||
      !target.worktreeId
    )
      refuse("not_permitted");
    const { runtimeId, sessionId } = target;
    const owner = ownerKey(id, target);
    const context = { id, target, owner, action };
    if (writes.has(owner)) refuse("conflict");
    if (!set) {
      const old = action === "get" && cache.get(owner);
      if (old && Date.now() < old.expires) return old.view;
      const active = action === "catalog" ? catalogs : reads;
      if (!active.has(owner)) {
        // A single reader closing must not cancel another pane's pending read.
        const pending = read(context)
          .then(({ view }) => {
            if (active.get(owner) !== pending) refuse("conflict");
            if (action === "get") {
              if (cache.size >= 24) cache.delete(cache.keys().next().value);
              cache.set(owner, { view, expires: Date.now() + 3000 });
            }
            return view;
          })
          .finally(() => {
            if (active.get(owner) === pending) active.delete(owner);
          });
        active.set(owner, pending);
      }
      const view = await active.get(owner);
      check(signal);
      return view;
    }
    writes.add(owner);
    reads.delete(owner);
    catalogs.delete(owner);
    cache.delete(owner);
    try {
      const before = await read(context, signal);
      check(signal);
      const { view } = before;
      if (view.version !== version) refuse("conflict");
      const supported =
        key === "model"
          ? view.models.some((m) => m.id === value)
          : key === "effort"
            ? view.models.find((m) => m.id === view.model)?.efforts.some((e) => e.value === value)
            : view.speed?.key === key &&
              view.speed.choices.some((choice) => choice.value === value);
      if (!supported) refuse("not_permitted");
      if (selected(view, key) === value) return view;
      const method = "agentSession.setOption";
      const fields = { key, value };
      const envelope = {
        sessionId,
        clientOperationId: Date.now() + "-" + randomUUID().replaceAll("-", ""),
        expectedRuntimeFence: before.fence,
        payloadFingerprint: fingerprint(method, sessionId, fields),
      };
      const result = await withCurrentTarget(target, signal, () =>
        call(runtimeId, method, { envelope, ...fields }, signal),
      );
      if (result?.ok !== true || result.value?.key !== key || result.value?.value !== value)
        refuse("action_failed");
      check(signal);
      const after = await read(context, signal);
      if (
        after.fence !== before.fence ||
        after.epoch !== before.epoch ||
        !after.view.models.length ||
        selected(after.view, key) !== value
      )
        refuse("conflict");
      return after.view;
    } finally {
      writes.delete(owner);
    }
  };
}
