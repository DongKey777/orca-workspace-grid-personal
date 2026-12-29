import { canSteerInput } from "./steer.mjs";
import { actionKey, withCurrentTarget } from "./session-scope.mjs";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, normalize } from "node:path";
import { fingerprint } from "./queue-model.mjs";
import { readSelection } from "./picker.mjs";
import { readSkillRefs, resolveSkills, sameTargetGeneration } from "./skill-refs.mjs";

const SESSION = /^[A-Za-z0-9_-]{8,128}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_FILE = 50 * 1024 * 1024;
const MAX_CHUNK = 36 * 1024;
const IDLE_MS = 5 * 60 * 1000;
// Eight simultaneous 64 MiB messages need about 33 minutes at 36 KiB per
// 134 ms budget slot. Even continuous progress must have a finite lifetime.
const MAX_BATCH_MS = 45 * 60 * 1000;
const fields = {
  start: ["name", "size", "previous", "delivery"],
  append: ["token", "offset", "content"],
  commit: ["token"],
  abort: ["token"],
};
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function refuse(code = "invalid_params") {
  throw Object.assign(new Error(code), { code });
}

function validate(input, caller, allowed) {
  if (
    typeof caller !== "string" ||
    !caller ||
    !allowed ||
    typeof input?.id !== "string" ||
    !SESSION.test(input.id) ||
    input.id.startsWith("term_") ||
    Object.keys(input).some((k) => k !== "id" && !allowed.includes(k))
  )
    refuse();
}

function check(signal) {
  if (signal?.aborted) refuse("cancelled");
}

function sameOwner(a, b) {
  return sameTargetGeneration(a, b) && a.ownerToken === b.ownerToken;
}

function deliveryOf(value) {
  if (value === undefined) return;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((field) => field !== "key" && field !== "nonce") ||
    typeof value.nonce !== "string" ||
    !UUID.test(value.nonce) ||
    typeof value.key !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.key)
  )
    refuse();
  return { nonce: value.nonce, key: value.key };
}

function fileName(name) {
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name === "." ||
    name === ".." ||
    /[\\/\x00-\x1f\x7f]/.test(name)
  )
    refuse();
  if (Buffer.byteLength(name) > 200) refuse("too_large");
}

function committedFile(result, upload) {
  const { path, name, byteLength } = result ?? {};
  fileName(name);
  if (
    typeof path !== "string" ||
    !isAbsolute(path) ||
    path !== normalize(path) ||
    path.length > 4096 ||
    /[\x00-\x1f\x7f]/.test(path) ||
    basename(path) !== name ||
    name === ".upload.part" ||
    basename(dirname(path)) !== upload.uploadId ||
    basename(dirname(dirname(path))) !== "agent-session-attachments" ||
    byteLength !== upload.size
  )
    refuse("conflict");
  return { path, name, image: /\.(?:png|jpe?g|gif|webp)$/i.test(name) };
}

function sendBody(text, files) {
  const blocks = [];
  const refs = files.map(({ path, image }) => {
    if (image) {
      blocks.push({ type: "image-ref", path });
      return "[Image #" + blocks.length + "]";
    }
    if (!/[\s@]/.test(path)) return "@" + path;
    if (path.includes('"') && !path.includes("'")) return "@'" + path + "'";
    return '@"' + path.replaceAll('"', '\\"') + '"';
  });
  blocks.unshift({
    type: "text",
    text: [text.trimEnd(), refs.join(" ")].filter(Boolean).join("\n"),
  });
  if (Buffer.byteLength(JSON.stringify(blocks)) > 256 * 1024) refuse("too_large");
  return { kind: "message", role: "user", blocks };
}

export function createUploads(
  call,
  targetFor,
  validateSelection,
  { now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {},
) {
  const tickets = new Map();
  const pending = new Set();
  const sends = new Map();
  let starting = 0;

  async function current(id, signal, fresh = true) {
    check(signal);
    const target = await targetFor(id, signal, fresh);
    check(signal);
    if (
      !call ||
      !target?.runtimeId ||
      !target.sessionId ||
      !SESSION.test(target.sessionId) ||
      target.sessionId.startsWith("term_")
    )
      refuse("not_permitted");
    return target;
  }

  function abort(entry) {
    return call(entry.target.runtimeId, "agentSessionAttachment.uploadAbort", {
      uploadId: entry.uploadId,
    }).catch(() => {});
  }

  // A new file may only follow a committed tail, so at most one upload needs aborting.
  // Only the host may reclaim committed files. A raced commit may already have succeeded.
  function forget(batch) {
    clearTimer(batch.timer);
    let cleanup;
    for (const token of batch.tokens) {
      const entry = tickets.get(token);
      tickets.delete(token);
      if (entry && !entry.file) cleanup = abort(entry);
    }
    batch.tokens.length = 0;
    return cleanup;
  }

  function active(batch) {
    // Timers may be delayed while the host is asleep.
    if (batch.tokens.length && now() >= batch.deadline) void forget(batch);
    return batch.tokens.length > 0;
  }

  function ticket(id, token, caller) {
    const entry = tickets.get(token);
    if (!entry || entry.id !== id || caller !== entry.caller || !active(entry.batch))
      refuse("not_permitted");
    return entry;
  }

  function touch(batch) {
    const time = now();
    if (!batch.tokens.length || time >= batch.deadline) refuse("cancelled");
    clearTimer(batch.timer);
    batch.deadline = Math.min(batch.expires, time + IDLE_MS);
    batch.timer = setTimer(() => void forget(batch), batch.deadline - time);
    batch.timer.unref?.();
  }

  async function verify(entry, signal, fresh = false) {
    const latest = await current(entry.id, signal, fresh);
    if (!sameOwner(entry.target, latest) || !active(entry.batch)) refuse("conflict");
  }

  async function checkedPage(target, key, signal) {
    const { runtimeId, sessionId } = target;
    const history = await call(
      runtimeId,
      "agentSession.history",
      { sessionId, direction: "tail", limit: 1 },
      signal,
    );
    const page = history?.page;
    if (
      !history?.ok ||
      page?.sessionId !== sessionId ||
      !page.epoch ||
      !Number.isSafeInteger(page.fence) ||
      page.fence <= 0 ||
      key !== actionKey(target, page)
    )
      refuse("conflict");
    return page;
  }

  async function start(input, signal, caller) {
    const { id, name, size, previous } = input;
    fileName(name);
    if (!Number.isSafeInteger(size) || size < 0) refuse();
    if (size > MAX_FILE) refuse("too_large");
    const delivery = deliveryOf(input.delivery);
    if (delivery && sends.has(delivery.nonce.toLowerCase())) refuse("conflict");
    const prior = previous === undefined ? undefined : ticket(id, previous, caller);
    if (prior) {
      const batch = prior.batch;
      if (batch.delivery?.nonce !== delivery?.nonce || batch.delivery?.key !== delivery?.key)
        refuse("not_permitted");
      if (!prior.file || prior.busy || batch.tokens.at(-1) !== previous) refuse("conflict");
      // Questions may bundle multiple independent answers with per-answer limits.
      if (delivery && (batch.tokens.length >= 64 || batch.size + size > 64 * 1024 * 1024))
        refuse("too_large");
    }
    if (tickets.size + starting >= 256) refuse("rate_limited");
    starting++;
    if (prior) prior.busy = true;
    try {
      const target = await current(id, signal);
      if (prior && (!active(prior.batch) || !sameOwner(prior.target, target))) {
        await forget(prior.batch);
        refuse("conflict");
      }
      if (delivery && !prior) await checkedPage(target, delivery.key, signal);
      const { uploadId } = await withCurrentTarget(target, signal, () => {
        check(signal);
        if (prior && !active(prior.batch)) refuse("cancelled");
        return call(
          target.runtimeId,
          "agentSessionAttachment.uploadStart",
          { sessionId: target.sessionId, name, byteLength: size },
          signal,
        );
      });
      if (typeof uploadId !== "string" || !UUID.test(uploadId)) refuse("conflict");
      try {
        if (!sameOwner(target, await current(id, signal, false)) || (prior && !active(prior.batch)))
          refuse("conflict");
      } catch (error) {
        await abort({ target, uploadId });
        if (prior) await forget(prior.batch);
        throw error;
      }
      const batch = prior?.batch ?? {
        tokens: [],
        size: 0,
        delivery,
        deadline: Infinity,
        expires: now() + MAX_BATCH_MS,
      };
      const token = randomUUID();
      tickets.set(token, { id, caller, target, uploadId, size, received: 0, batch });
      batch.tokens.push(token);
      batch.size += size;
      if (!prior) touch(batch);
      return { token };
    } finally {
      starting--;
      if (prior) prior.busy = false;
    }
  }

  async function upload(input, signal, caller) {
    const action = input?.action;
    if (typeof action !== "string" || !Object.hasOwn(fields, action)) refuse();
    validate(input, caller, ["action", ...fields[action]]);
    const { id, token } = input;
    check(signal);
    if (action === "start") return start(input, signal, caller);
    const entry = ticket(id, token, caller);
    if (action === "abort") {
      await forget(entry.batch);
      return {};
    }
    if (entry.busy || entry.file) refuse("conflict");
    entry.busy = true;
    const { uploadId, target, batch } = entry;
    try {
      if (action === "append") {
        const { offset, content } = input;
        if (
          offset !== entry.received ||
          typeof content !== "string" ||
          content.length > (MAX_CHUNK * 4) / 3 ||
          (!content && entry.size !== 0)
        )
          refuse();
        const bytes = Buffer.from(content, "base64");
        const next = offset + bytes.length;
        if (bytes.toString("base64") !== content || next > entry.size) refuse();
        if (!target.whenCurrent) await verify(entry, signal);
        const result = await withCurrentTarget(target, signal, () => {
          if (!active(batch)) refuse("cancelled");
          return call(
            target.runtimeId,
            "agentSessionAttachment.uploadAppend",
            { uploadId, offset, contentBase64: content },
            signal,
          );
        });
        // Recheck ownership after an asynchronous append without forcing a full
        // agent list on every 36 KiB. The inventory already has a freshness bound.
        if (result?.receivedBytes !== next) refuse("conflict");
        await verify(entry, signal);
        entry.received = next;
        if (bytes.length) touch(batch);
        return { received: next };
      }
      if (entry.received !== entry.size) refuse("conflict");
      await verify(entry, signal, true);
      const result = await withCurrentTarget(target, signal, () => {
        if (!active(batch)) refuse("cancelled");
        return call(target.runtimeId, "agentSessionAttachment.uploadCommit", { uploadId }, signal);
      });
      if (!active(batch)) refuse("cancelled");
      entry.file = committedFile(result, entry);
      await verify(entry, signal);
      return { token };
    } catch (error) {
      await forget(batch);
      throw error;
    } finally {
      entry.busy = false;
    }
  }

  function resolve(id, target, caller, tokens, delivery) {
    if (!Array.isArray(tokens) || tokens.length > 64 || new Set(tokens).size !== tokens.length)
      refuse();
    let imageCount = 0,
      imageBytes = 0;
    const first = tickets.get(tokens[0])?.batch;
    return tokens.map((token, index) => {
      const entry = ticket(id, token, caller);
      const { batch } = entry;
      if (!entry.file || entry.busy || !target || !sameOwner(entry.target, target))
        refuse("not_permitted");
      if (
        (batch.delivery || first?.delivery) &&
        (batch !== first ||
          batch.delivery.nonce !== delivery?.nonce ||
          batch.delivery.key !== delivery?.key ||
          batch.tokens.length !== tokens.length ||
          batch.tokens[index] !== token)
      )
        refuse("not_permitted");
      if (entry.file.image) {
        imageCount++;
        imageBytes += entry.size;
        if (imageCount > 20 || imageBytes > 64 * 1024 * 1024) refuse("too_large");
      }
      return { ...entry.file };
    });
  }

  async function submit(
    { id, text, nonce, attachments, key, steer, fromAgent, targetSelection, skillRefs },
    signal,
    caller,
  ) {
    const target = await current(id, signal);
    const { runtimeId, sessionId } = target;
    if (targetSelection) {
      if (!validateSelection) refuse("not_permitted");
      await validateSelection(target, fromAgent, targetSelection, signal);
    }
    let page = await checkedPage(target, key, signal);
    let skills;
    if (skillRefs.length) {
      skills = await resolveSkills(call, target, signal, {
        epoch: page.epoch,
        agent: targetSelection?.agent ?? target.agent,
        text,
        refs: skillRefs,
      });
      page = await checkedPage(target, key, signal);
    }
    const switching = targetSelection && targetSelection.agent !== target.agent;
    let immediate = steer === true && !switching && canSteerInput(page);
    if (immediate && target.agent !== "codex") {
      const options = await call(runtimeId, "agentSession.options", { sessionId }, signal).catch(
        () => null,
      );
      check(signal);
      immediate = options?.steering === "inject";
    }
    if (targetSelection || skillRefs.length) {
      const latest = await current(id, signal);
      if (!sameOwner(target, latest) || (targetSelection && latest.agent !== fromAgent))
        refuse("conflict");
    }
    const body = sendBody(text, resolve(id, target, caller, attachments, { nonce, key }));
    if (skills?.length) body.skills = skills;
    const controls = immediate ? { body } : { body, delivery: "queue-if-active" };
    if (targetSelection) controls.targetSelection = targetSelection;
    const envelope = {
      sessionId,
      clientOperationId: Date.now() + "-" + nonce.replaceAll("-", "").toLowerCase(),
      expectedRuntimeFence: page.fence,
      payloadFingerprint: fingerprint("agentSession.send", sessionId, controls),
    };
    check(signal);
    const result = await withCurrentTarget(target, signal, () => {
      const batches = new Set();
      for (const token of attachments) {
        const entry = tickets.get(token);
        if (!entry || entry.busy || !active(entry.batch)) refuse("conflict");
        batches.add(entry.batch);
      }
      // Retire the tickets before dispatch. A timeout may mean the host accepted the message.
      for (const batch of batches) forget(batch);
      return call(runtimeId, "agentSession.send", { envelope, ...controls }, signal);
    });
    const value = result?.value;
    if (!result?.ok || typeof value?.clientMessageId !== "string" || !value.clientMessageId)
      refuse("action_failed");
    const queued = value.queued?.state === "waiting";
    if (
      !queued &&
      !["pending", "accepted"].includes(value.submission?.dispatchState) &&
      value.queued?.state !== "dispatched"
    )
      refuse("action_failed");
    return { id, accepted: true, delivery: queued ? "admitted_queued" : "admitted_submitted" };
  }

  async function send(input, signal, caller) {
    validate(input, caller, [
      "text",
      "nonce",
      "attachments",
      "key",
      "steer",
      "fromAgent",
      "targetSelection",
      "skillRefs",
    ]);
    const { id, text, nonce, attachments, key, steer } = input;
    if (
      (steer !== undefined && typeof steer !== "boolean") ||
      typeof nonce !== "string" ||
      !UUID.test(nonce) ||
      typeof text !== "string" ||
      text.includes("\0") ||
      typeof key !== "string" ||
      !/^[a-f0-9]{64}$/.test(key) ||
      !Array.isArray(attachments) ||
      (!attachments.length && !text.trim())
    )
      refuse();
    if (text.length > 16000) refuse("too_large");
    const targetSelection = readSelection(input);
    const skillRefs = readSkillRefs(input.skillRefs);
    const digest = hash([
      id,
      caller,
      text,
      attachments,
      key,
      steer === true,
      input.fromAgent,
      targetSelection,
      skillRefs,
    ]);
    const nonceKey = nonce.toLowerCase();
    const prior = sends.get(nonceKey);
    if (prior) {
      if (prior.digest !== digest) refuse("conflict");
      return prior.promise;
    }
    if (pending.has(id)) refuse("conflict");
    if (sends.size >= 512) {
      const oldest = [...sends].find(([, sent]) => sent.done);
      if (!oldest) refuse("rate_limited");
      sends.delete(oldest[0]);
    }
    pending.add(id);
    const sent = { digest };
    sent.promise = submit({ ...input, targetSelection, skillRefs }, signal, caller).finally(() => {
      sent.done = true;
      pending.delete(id);
    });
    sends.set(nonceKey, sent);
    return sent.promise;
  }
  return { upload, resolve, send };
}
