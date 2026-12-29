import { assert, test } from "orca/testing";
import { createHash, randomUUID } from "node:crypto";
import { createUploads } from "./uploads.mjs";
import { fingerprint } from "./queue-model.mjs";

const id = "session_one",
  panel = "editor_1";
const owner = {
  sessionId: "019abb88-aabb-7aaa-8ddd-aaaaa1234ddd",
  runtimeId: "runtime1",
  agent: "codex",
  worktreeId: "wt_1",
};
const key = createHash("sha256")
  .update(JSON.stringify([owner.runtimeId, owner.sessionId, "epoch", 1]))
  .digest("hex");

function fixture(clock) {
  const files = new Map();
  const sent = [];
  const reads = [];
  const settings = { target: owner, fence: 1, approved: true };
  const service = createUploads(
    async (rid, method, args) => {
      assert.equal(rid, owner.runtimeId);
      const entry = files.get(args.uploadId);
      if (method === "agentSessionAttachment.uploadStart") {
        if (settings.beforeStart) await settings.beforeStart();
        const uploadId = "a0000000-b000-4000-8888-" + String(888_888_888_881 + files.size);
        files.set(uploadId, {
          name: args.name,
          path: "/tmp/test profile/agent-session-attachments/" + uploadId + "/" + args.name,
          byteLength: args.byteLength,
          received: 0,
        });
        return { uploadId };
      }
      if (method === "agentSessionAttachment.uploadAppend") {
        assert.equal(args.offset, entry.received);
        entry.received += Buffer.from(args.contentBase64, "base64").length;
        if (settings.beforeAck) await settings.beforeAck();
        return { receivedBytes: entry.received + (settings.extraByte ? 1 : 0) };
      }
      if (method === "agentSessionAttachment.uploadCommit") {
        assert.equal(entry.received, entry.byteLength);
        return { ...entry, path: settings.path ?? entry.path };
      }
      if (method === "agentSessionAttachment.uploadAbort") {
        entry.aborted = true;
        return { aborted: true };
      }
      if (method === "agentSession.options") {
        if (settings.optionsFailure) throw Error("options unavailable");
        return { steering: settings.steering };
      }
      if (method === "status.get") {
        reads.push({ method, args });
        return {
          runtimeId: rid,
          capabilities: settings.capabilities ?? ["agent-session.send-skills.v1"],
        };
      }
      if (method === "agentSession.commands") {
        reads.push({ method, args });
        await settings.onCommands?.();
        return { commands: settings.commands };
      }
      if (method === "agentSession.history")
        return {
          ok: true,
          page: {
            sessionId: owner.sessionId,
            fence: settings.fence,
            epoch: "epoch",
            ...settings.page,
          },
        };
      if (method === "agentSession.send") {
        sent.push(args);
        if (settings.timeout) throw Error("timeout");
        return {
          ok: settings.approved,
          value: {
            clientMessageId: "test",
            ...(settings.submission
              ? { submission: { dispatchState: settings.submission } }
              : { queued: { state: "waiting" } }),
          },
        };
      }
      throw Error("Unexpected call");
    },
    async () => settings.target,
    async (target, fromAgent, pick) => {
      assert.equal(fromAgent, target.agent);
      assert.deepEqual(pick, { agent: "codex", options: { model: "gpt" } });
    },
    clock,
  );
  const upload = (input, caller = panel) => service.upload({ id, ...input }, undefined, caller);
  async function add(name = "보기.png", content = "c2FtcGxl", start = {}) {
    const size = Buffer.from(content, "base64").length;
    const { token } = await upload({ action: "start", name, size, ...start });
    assert.deepEqual(await upload({ action: "append", token, offset: 0, content }), {
      received: size,
    });
    assert.deepEqual(await upload({ action: "commit", token }), { token });
    return token;
  }
  const send = (attachments, extra = {}) =>
    service.send(
      { id, key, nonce: randomUUID(), text: "안녕 ", attachments, ...extra },
      undefined,
      panel,
    );
  return { service, files, sent, settings, upload, add, send, reads };
}

test("mixed uploads reproduce Orca's fenced, ordered attachment operation without exposing paths to the panel", async () => {
  const { sent, files, add, send } = fixture();
  const tokens = [await add(), await add("예제 이미지.txt")];
  const reply = await send(tokens);
  assert.deepEqual(reply, { id, accepted: true, delivery: "admitted_queued" });
  const [image, file] = files.values();
  const [{ body, delivery, envelope }] = sent;
  assert.deepEqual(body.blocks, [
    { type: "text", text: '안녕\n[Image #1] @"' + file.path + '"' },
    { type: "image-ref", path: image.path },
  ]);
  assert.equal(delivery, "queue-if-active");
  assert.equal(envelope.sessionId, owner.sessionId);
  assert.equal(envelope.expectedRuntimeFence, 1);
  assert.match(envelope.clientOperationId, /^\d{13}-[0-9a-f]{32}$/);
  // Independently computed by Orca v1.4.308's structuredAgentSessionMessageSendMutation.
  assert.equal(
    envelope.payloadFingerprint,
    "348c916e4065df02f3ca5f355faad98783967e507fbcbbdf9d772f9936b69773",
  );
  assert.doesNotMatch(JSON.stringify([tokens, reply]), /agent-session-attachments/);
});

test("tickets reject a different tab, chat, worktree or runtime and cannot be forged with paths", async () => {
  const { service, files, add, upload } = fixture();
  const token = await add();
  const list = () => service.resolve(id, owner, panel, [token]);
  const [file] = list();
  assert.equal(file.image, true);
  assert.equal(file.path, [...files.values()][0].path);
  assert.throws(() => service.resolve(id, owner, "other", [token]), /not_permitted/);
  assert.throws(() => service.resolve("other_chat", owner, panel, [token]), /not_permitted/);
  for (const k of ["runtimeId", "sessionId", "worktreeId"])
    assert.throws(
      () => service.resolve(id, { ...owner, [k]: "changed" }, panel, [token]),
      /not_permitted/,
    );
  assert.throws(() => service.resolve(id, owner, panel, [file.path]), /not_permitted/);
  assert.throws(() => service.resolve(id, owner, panel, [token, token]), /invalid_params/);
  await assert.rejects(upload({ action: "abort", token }, "other"), /not_permitted/);
  await upload({ action: "abort", token });
  assert.throws(list, /not_permitted/);
  assert.equal([...files.values()][0].aborted, undefined);
});
test("invalid sizes, paths and parent navigation fail before staging any files", async () => {
  const { upload, files } = fixture();
  for (const input of [
    { name: "../x" },
    { name: "a\\b" },
    { name: ".." },
    { name: "한".repeat(67) },
    { size: -1 },
    { size: 50 * 1024 * 1024 + 1 },
    { path: "/tmp/x" },
    { action: ["start"] },
    { id: "term_1234567" },
  ])
    await assert.rejects(upload({ action: "start", name: "x", size: 1, ...input }));
  assert.equal(files.size, 0);
});
test("offset errors, corrupt bytes, inconsistent acknowledgements or a retargeted commit abort the host upload", async () => {
  for (const variant of [
    "offset",
    "content",
    "excess",
    "incomplete",
    "ack",
    "retarget",
    "redirect",
  ]) {
    const { upload, files, settings } = fixture();
    const { token } = await upload({ action: "start", name: "x", size: 1 });
    if (variant === "ack") settings.extraByte = true;
    const append = (extra) =>
      upload({ action: "append", offset: 0, content: "eA==", token, ...extra });
    if (["incomplete", "retarget", "redirect"].includes(variant)) {
      if (variant !== "incomplete") await append();
      if (variant === "retarget") settings.target = { ...owner, sessionId: "other_session" };
      if (variant === "redirect") settings.path = "/other/file.txt";
      await assert.rejects(upload({ action: "commit", token }));
    } else {
      const args = {
        offset: { offset: 1 },
        content: { content: "x?" },
        excess: { content: "eHg=" },
      };
      await assert.rejects(append(args[variant]));
    }
    assert.equal([...files.values()][0].aborted, true, variant);
  }
});
test("double clicks and uncertain writes never duplicate a queued or submitted attachment", async () => {
  for (const mode of ["queued", "pending", "accepted", "timeout", "unknown", "rejected"]) {
    const { settings, send, sent, add } = fixture();
    if (mode === "timeout") settings.timeout = true;
    else if (mode !== "queued") settings.submission = mode;
    const files = [await add()];
    const nonce = randomUUID();
    const original = send(files, { nonce, text: "" });
    const replay = send(files, { nonce, text: "" });
    await assert.rejects(send(files, { nonce, text: "different" }), /conflict/);
    const results = await Promise.allSettled([original, replay]);
    assert.equal(sent.length, 1);
    assert.equal(
      results[0].status,
      ["timeout", "unknown", "rejected"].includes(mode) ? "rejected" : "fulfilled",
    );
    assert.deepEqual(results[0], results[1]);
    await assert.rejects(send(files), /not_permitted/);
    assert.equal(sent.length, 1);
  }
});
test("a stale queue key and excess images cannot dispatch; empty files remain file mentions", async () => {
  const { settings, sent, send, add } = fixture();
  const token = await add("empty.txt", "");
  settings.fence = 2;
  await assert.rejects(send([token]), /conflict/);
  settings.fence = 1;
  const images = [];
  for (let i = 0; i < 21; i++) images.push(await add());
  await assert.rejects(send(images), /too_large/);
  assert.equal(sent.length, 0);
  await send([token], { text: "" });
  assert.equal(sent[0].body.blocks.length, 1);
  assert.match(sent[0].body.blocks[0].text, /@".*empty\.txt"$/);
});

test("a text-only reply uses the same checked session and rejects a stale fence before dispatch", async () => {
  const { settings, sent, send, reads } = fixture();
  const text = "> Replying to my earlier message:\n> 질문\n\n답장";
  await assert.rejects(send([], { text: "  " }), /invalid_params/);
  await send([], { text });
  assert.deepEqual(sent[0].body.blocks, [{ type: "text", text }]);
  settings.fence = 2;
  await assert.rejects(send([], { text }), /conflict/);
  assert.equal(sent.length, 1);
  assert.deepEqual(reads, []);
});

const skill = { name: "review", path: "/work/one/SKILL.md" };
const other = { ...skill, path: "/work/two/SKILL.md" };
const ref = ({ name, path }, agent = "codex", epoch = "epoch") => ({
  name,
  file: createHash("sha256")
    .update(JSON.stringify([owner.sessionId, owner.worktreeId, epoch, agent, path]))
    .digest("hex"),
});

test("a picked file survives native send with attachments, same-name choices and nonce replay", async () => {
  const { sent, settings, add, send, reads } = fixture();
  settings.commands = [skill, other].map((entry) => ({ ...entry, kind: "skill" }));
  const attachments = [await add()];
  const fields = {
    text: "$review, $review",
    nonce: randomUUID(),
    skillRefs: [ref(other), ref(other)],
  };
  const results = await Promise.all([send(attachments, fields), send(attachments, fields)]);
  assert.deepEqual(results[0], results[1]);
  assert.doesNotMatch(JSON.stringify(results), /SKILL\.md|\/work/);
  assert.deepEqual(
    reads.map((r) => r.method),
    ["status.get", "agentSession.commands"],
  );
  assert.deepEqual(reads[1].args, { sessionId: owner.sessionId });
  assert.equal(sent.length, 1);
  const { envelope, ...payload } = sent[0];
  assert.deepEqual(payload.body.skills, [other]);
  assert.equal(payload.body.blocks[1].type, "image-ref");
  assert.equal(
    envelope.payloadFingerprint,
    fingerprint("agentSession.send", owner.sessionId, payload),
  );
  await assert.rejects(send(attachments, { ...fields, skillRefs: [ref(skill)] }), {
    code: "conflict",
  });
  settings.commands = [];
  await assert.rejects(send([], { text: "$review", skillRefs: [ref(other)] }), {
    code: "stale_skill",
  });
  assert.equal(sent.length, 1);
});

test("a switched send checks the picked agent's catalog and only includes literal dollar mentions", async () => {
  const { settings, sent, send, reads } = fixture();
  settings.target = { ...owner, agent: "claude" };
  settings.commands = [{ kind: "skill", ...skill }];
  settings.capabilities = [
    "agent-session.send-skills.v1",
    "agent-session.picked-agent-commands.v1",
  ];
  const targetSelection = { agent: "codex", options: { model: "gpt" } };
  const fields = { fromAgent: "claude", targetSelection, skillRefs: [ref(skill)], steer: true };
  await send([], { ...fields, text: "$review!" });
  assert.deepEqual(reads[1].args, { sessionId: owner.sessionId, pickedAgent: { agent: "codex" } });
  assert.deepEqual(sent[0].body.skills, [skill]);
  assert.deepEqual(sent[0].targetSelection, targetSelection);
  assert.equal(sent[0].delivery, "queue-if-active");
  await send([], { ...fields, text: "/review $review-more $review:tag" });
  assert.ok(!Object.hasOwn(sent[1].body, "skills"));
  settings.capabilities.pop();
  await assert.rejects(send([], { ...fields, text: "$review" }));
  assert.equal(sent.length, 2);
});

test("malformed, scanned-only, unavailable and stale references cannot dispatch or consume a ticket", async () => {
  const { settings, send, sent, add, reads } = fixture();
  const attachments = [await add()];
  const submit = (skillRefs) => send(attachments, { text: "$review", skillRefs });
  for (const invalid of [
    null,
    {},
    [null],
    [skill],
    [{ ...ref(skill), path: skill.path }],
    [{ name: "review", file: skill.path }],
    [{ ...ref(skill), name: "bad name" }],
  ])
    await assert.rejects(submit(invalid), { code: "invalid_params" });
  await assert.rejects(submit(Array(17).fill(ref(skill))), { code: "too_large" });
  assert.deepEqual(reads, []);
  const row = { ...skill, kind: "skill" };
  for (const commands of [
    undefined,
    [],
    [{ ...row, kind: "command" }],
    [{ ...row, path: other.path }],
    [{ ...row, name: "other" }],
    [{ ...row, unavailableReason: "offline" }],
  ]) {
    settings.commands = commands;
    await assert.rejects(submit([ref(skill)]), { code: "stale_skill" });
  }
  settings.commands = [row];
  for (const stale of [ref(skill, "claude"), ref(skill, "codex", "last")])
    await assert.rejects(submit([stale]), { code: "stale_skill" });
  settings.capabilities = [];
  await assert.rejects(submit([ref(skill)]), { code: "not_permitted" });
  settings.capabilities = undefined;
  settings.onCommands = () => (settings.target = { ...owner, generation: 2 });
  await assert.rejects(submit([ref(skill)]), { code: "conflict" });
  assert.equal(sent.length, 0);
  settings.target = owner;
  settings.onCommands = undefined;
  await submit([ref(skill)]);
  assert.equal(sent.length, 1);
});

test("a slow skill read cannot outlive its attachment or original conversation", async () => {
  for (const reason of ["revoke", "fence", "epoch"]) {
    const { settings, sent, upload, add, send } = fixture();
    const token = await add();
    settings.commands = [{ kind: "skill", ...skill }];
    settings.onCommands = () => {
      if (reason === "revoke") return upload({ action: "abort", token });
      if (reason === "fence") settings.fence++;
      if (reason === "epoch") settings.page = { epoch: "new" };
    };
    await assert.rejects(send([token], { text: "$review", skillRefs: [ref(skill)] }), {
      code: reason === "revoke" ? "not_permitted" : "conflict",
    });
    assert.deepEqual(sent, []);
  }
});

test("an explicit alternate send joins the active turn, including its files and exact payload fingerprint", async () => {
  const { settings, sent, send, add } = fixture();
  settings.page = { working: true, actionablePromptIds: [], queuedMessages: [] };
  settings.submission = "accepted";
  const token = await add("note.txt");
  const nonce = randomUUID();
  const response = await send([token], { nonce, steer: true });
  assert.equal(response.delivery, "admitted_submitted");
  assert.equal(sent.length, 1);
  const { envelope, ...fields } = sent[0];
  assert.deepEqual(Object.keys(fields), ["body"]);
  assert.match(fields.body.blocks[0].text, /note\.txt"/);
  assert.equal(
    envelope.payloadFingerprint,
    fingerprint("agentSession.send", owner.sessionId, { body: fields.body }),
  );
  await assert.rejects(send([token], { nonce }), { code: "conflict" });
  await assert.rejects(send([], { steer: "true" }), { code: "invalid_params" });
  assert.equal(sent.length, 1);
});

test("default sends still queue; alternate respects idle turns, prompt holds and pending commands", async () => {
  const { settings, sent, send } = fixture();
  const page = { working: true, actionablePromptIds: [], queuedMessages: null };
  const command = { state: "waiting", body: { command: { name: "compact" } } };
  settings.page = page;
  await send([]);
  assert.equal(sent[0].delivery, "queue-if-active");
  for (const override of [
    { working: false },
    { actionablePromptIds: ["waiting"] },
    { queuedMessages: [command] },
    { queuedMessages: undefined },
    { actionablePromptIds: undefined },
  ]) {
    settings.page = { ...page, ...override };
    await send([], { steer: true });
    assert.equal(sent.at(-1).delivery, "queue-if-active");
  }
  for (const override of [
    { queuedMessages: [{ ...command, paused: true }] },
    { queuedMessages: [{ ...command, state: "returned" }] },
    { queuedMessages: [{ state: "waiting", body: { kind: "message" } }] },
  ]) {
    settings.page = { ...page, ...override };
    await send([], { steer: true });
    assert.equal("delivery" in sent.at(-1), false);
  }
});

test("non-Codex providers must advertise live injection for direct follow-ups", async () => {
  const { settings, sent, send } = fixture();
  settings.target = { ...owner, agent: "claude" };
  settings.page = { working: true, actionablePromptIds: [], queuedMessages: [] };
  for (const steering of [undefined, "queue", "inject"]) {
    settings.steering = steering;
    await send([], { steer: true });
    assert.equal(sent.at(-1).delivery, steering === "inject" ? undefined : "queue-if-active");
  }
  settings.optionsFailure = true;
  await send([], { steer: true });
  assert.equal(sent.at(-1).delivery, "queue-if-active");
});

function uploadClock() {
  let time = 0;
  const timers = new Map();
  return {
    now: () => time,
    setTimer(fn, delay) {
      timers.set(fn, time + delay);
      return fn;
    },
    clearTimer(fn) {
      timers.delete(fn);
    },
    advance(ms, fire = true) {
      time += ms;
      if (fire) for (const [fn, at] of timers) if (at <= time) fn();
    },
    timers,
  };
}

test("only progress in the same delivery keeps earlier files usable past five minutes", async () => {
  const clock = uploadClock();
  const { add, upload, send, service, sent } = fixture(clock);
  const delivery = { nonce: randomUUID(), key };
  const first = await add("first.txt", "YQ==", { delivery });
  const other = await add("old.txt");
  const { token } = await upload({ action: "start", previous: first, delivery, name: "second.txt", size: 2 });
  clock.advance(240_000);
  await upload({ action: "append", token, offset: 0, content: "Yg==" });
  clock.advance(240_000);
  assert.throws(() => service.resolve(id, owner, panel, [other]), /not_permitted/);
  await upload({ action: "append", token, offset: 1, content: "Yw==" });
  await upload({ action: "commit", token });
  assert.throws(() => service.resolve(id, owner, panel, [first]), /not_permitted/);
  await assert.rejects(send([first, token]), /not_permitted/);
  assert.equal(sent.length, 0);
  await send([first, token], delivery);
  assert.match(sent[0].body.blocks[0].text, /first\.txt.*second\.txt/);
  assert.equal(clock.timers.size, 0);
});

test("a second file cannot splice into another panel, operation or upload chain", async () => {
  const { add, upload, files } = fixture();
  const delivery = { nonce: randomUUID(), key };
  const previous = await add("one.txt", "eA==", { delivery });
  const start = { action: "start", name: "two.txt", size: 1, previous, delivery };
  await assert.rejects(upload(start, "other"), /not_permitted/);
  await assert.rejects(upload({ ...start, id: "other_chat" }), /not_permitted/);
  await assert.rejects(upload({ ...start, delivery: undefined }), /not_permitted/);
  await assert.rejects(upload({ ...start, delivery: { ...delivery, nonce: randomUUID() } }), /not_permitted/);
  await assert.rejects(upload({ ...start, delivery: { ...delivery, key: "f".repeat(64) } }), /not_permitted/);
  const { token } = await upload(start);
  await assert.rejects(upload(start), /conflict/);
  assert.equal(files.size, 2);
  await upload({ action: "abort", token: previous });
  await assert.rejects(upload({ action: "append", token, offset: 0, content: "QQ==" }), /not_permitted/);
  assert.deepEqual([...files.values()].map((file) => !!file.aborted), [false, true]);
});

test("a late reply never refreshes an expired, aborted or reassigned upload", async () => {
  for (const field of ["expired", "abort", "ownerToken", "sessionId", "generation", "worktreeId"]) {
    const clock = uploadClock();
    const { add, upload, settings, files, service } = fixture(clock);
    const first = await add();
    const { token } = await upload({ action: "start", name: "two", size: 2, previous: first });
    settings.beforeAck = async () => {
      if (field === "expired") clock.advance(300_001, false);
      else if (field === "abort") await upload({ action: "abort", token });
      else settings.target = { ...owner, [field]: "other_chat" };
    };
    await assert.rejects(upload({ action: "append", token, offset: 0, content: "YQ==" }));
    assert.throws(() => service.resolve(id, owner, panel, [first]), /not_permitted/);
    assert.equal([...files.values()][1].aborted, true);
    assert.equal(clock.timers.size, 0);
  }
});

test("new starts do not renew a stalled transfer and real progress has an absolute lifetime", async () => {
  for (const progressing of [false, true]) {
    const clock = uploadClock();
    const { add, upload, service, files } = fixture(clock);
    const first = await add();
    clock.advance(240_000);
    const { token } = await upload({ action: "start", name: "last", size: 20, previous: first });
    if (progressing) {
      for (let offset = 0; offset < 11; offset++) {
        if (offset) clock.advance(240_000);
        await upload({ action: "append", token, offset, content: "YQ==" });
      }
    }
    assert.equal(service.resolve(id, owner, panel, [first]).length, 1);
    clock.advance(60_001);
    assert.throws(() => service.resolve(id, owner, panel, [first]), /not_permitted/);
    assert.equal([...files.values()][1].aborted, true);
    assert.equal(clock.timers.size, 0);
  }
});

test("a cancelled batch cannot be revived by an in-flight start", async () => {
  for (const outcome of ["cancel", "target"]) {
    const clock = uploadClock();
    const { upload, add, settings, service, files } = fixture(clock);
    const first = await add();
    settings.beforeStart = async () => {
      if (outcome === "cancel") await upload({ action: "abort", token: first });
      else settings.target = { ...owner, ownerToken: "replacement" };
    };
    await assert.rejects(
      upload({ action: "start", previous: first, name: "two", size: 1 }),
      /conflict|cancelled/,
    );
    assert.throws(() => service.resolve(id, owner, panel, [first]), /not_permitted/);
    assert.deepEqual([...files.values()].map((f) => !!f.aborted), [false, true]);
    assert.equal(clock.timers.size, 0);
  }
});

test("a stale action key fails before staging and a delivery cannot omit, reverse or substitute a file", async () => {
  const { add, send, files, sent, upload } = fixture();
  await assert.rejects(
    add("x", "YQ==", { delivery: { key: "0".repeat(64), nonce: randomUUID() } }),
    /conflict/,
  );
  assert.equal(files.size, 0);
  for (const operation of ["omit", "reverse", "substitute"]) {
    const delivery = { key, nonce: randomUUID() };
    const a = await add("a", "YQ==", { delivery });
    const b = await add("b", "Yg==", { delivery, previous: a });
    const other = await add("independent");
    const parts = operation === "omit" ? [a] : operation === "reverse" ? [b, a] : [other, b];
    await assert.rejects(send(parts, delivery), /not_permitted/);
    await upload({ action: "abort", token: a });
    await upload({ action: "abort", token: other });
  }
  assert.equal(sent.length, 0);
});

test("a pending start reserves its place until the host replies", async () => {
  const { upload, files } = fixture();
  const start = () => upload({ action: "start", name: "x", size: 1 });
  const outcomes = await Promise.allSettled(Array.from({ length: 257 }, start));
  const tokens = outcomes.filter((x) => x.status === "fulfilled").map((x) => x.value.token);
  assert.equal(tokens.length, 256);
  assert.equal(files.size, 256);
  assert.deepEqual(outcomes.filter((x) => x.status === "rejected").map((x) => x.reason.code), ["rate_limited"]);
  for (const token of tokens) await upload({ action: "abort", token });
  const next = await start();
  await upload({ action: "abort", token: next.token });
});
