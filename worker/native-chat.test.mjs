import { assert, test } from "orca/testing";
import { createHash, randomUUID } from "node:crypto";
import { createGrid } from "./grid.mjs";
import { callNative } from "./local.mjs";
import { fingerprint } from "./queue-model.mjs";

const id = "visible_chat";
function fixture(imageStore) {
  let runtimeId = "runtime-a";
  const received = [];
  const text = (text) => ({ kind: "message", role: "user", blocks: [{ type: "text", text }] });
  const user = {
    messageId: "card_1234",
    body: text("원본"),
    state: "waiting",
    position: 0,
    batchRevision: "batch-1",
  };
  const page = {
    sessionId: "native_chat",
    fence: 1,
    epoch: "epoch-a",
    items: [
      { itemId: "a", body: text("안녕") },
      {
        itemId: "b",
        body: {
          kind: "tool-call",
          name: "shell",
          state: "running",
          input: { command: "echo example" },
          output: { head: "example" },
        },
      },
      { itemId: "c", agentId: "child", body: text("not in root") },
    ],
    queuedMessages: [user],
    working: true,
    actionablePromptIds: [],
    latestTurn: { turn: { startedAt: 800, state: "running" } },
  };
  const h = createHash("sha256").update(page.sessionId).digest("hex");
  const agent = {
    kind: "chat",
    agent: "codex",
    hostId: "local",
    orcaSessionId: id,
    paneKey:
      "structured-agent-session-" +
      page.sessionId +
      ":" +
      [
        h.slice(0, 8),
        h.slice(8, 12),
        "4" + h.slice(13, 16),
        "a" + h.slice(17, 20),
        h.slice(20, 32),
      ].join("-"),
  };
  const agents = [agent];
  const reads = { list: 0, before: 0 };
  const grid = createGrid(
    async ([verb]) => {
      if (verb === "list") {
        reads.list++;
        return { agents, runtimeId };
      }
      if (verb === "read") return { kind: "chat", orcaSessionId: id, entries: [] };
      throw Error("Unexpected CLI mutation");
    },
    async (owner, method, params) => {
      assert.equal(owner, runtimeId);
      if (method === "agentSession.history") {
        if (params.direction === "before") reads.before++;
        assert.equal(params.sessionId, page.sessionId);
        if (page.offline) throw Error("unavailable");
        if (params.direction === "before" && page.before) return page.before();
        return { ok: true, page };
      }
      received.push({ method, params });
      if (method === "agentSession.item" && page.fullItem) return { item: page.fullItem };
      if (method === "agentSessionAttachment.readTextChunk" && page.fullItem)
        return { size: 1, bytesRead: 1, contentBase64: "QQ==", eof: true };
      if (method === "status.get")
        return {
          runtimeId,
          capabilities: page.capabilities ?? [
            "agent-session.queued-message-skills-edit.v1",
            "agent-session.picked-agent-commands.v1",
          ],
        };
      if (method === "agentSession.commands") {
        page.onCommands?.();
        return { commands: page.commands };
      }
      if (method === "agentSession.options") return { current: {}, conversationCommands: [] };
      if (method === "agentSession.agents")
        return { agents: [{ agent: agent.agent, capabilities: {} }] };
      if (method === "files.readChatImage" || method === "agentSessionAttachment.read")
        return page.preview;
      if (method === "agentSession.queuedMessageEditHold")
        return {
          status: params.action === "release" ? "released" : "held",
          remainingMs: 120000,
          fingerprint: params.expectedBodyFingerprint,
        };
      if (method === "agentSession.queuedMessageUpdate") {
        user.body = text(params.text);
        return { ok: true, value: { status: "updated", messageId: user.messageId } };
      }
      if (method === "agentSession.queuedMessageDelete") {
        page.queuedMessages = [];
        return { ok: true, value: { deleted: true, messageId: user.messageId } };
      }
      if (method === "agentSession.queuedMessagesSendAll")
        return { ok: true, value: { clientMessageId: "batched" } };
      throw Error("Unexpected native mutation");
    },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    imageStore,
  );
  async function actions() {
    const {
      queue: {
        cards: [card],
        key,
      },
    } = await grid.read({ id });
    const request = {
      id,
      key,
      editId: randomUUID(),
      messageId: card.id,
      fingerprint: card.fingerprint,
    };
    return (action, fields = {}, panel = "editor-1") =>
      grid.queue({ ...request, action, ...fields }, undefined, panel);
  }
  return {
    grid,
    agent,
    agents,
    reads,
    actions,
    page,
    user,
    received,
    restart() {
      runtimeId = "runtime-b";
    },
  };
}

test("native chat history and queue match the local pane after /clear, without exposing routing fields", async () => {
  const { grid, page } = fixture();
  const r = await grid.read({ id });
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[1].detail, "echo example");
  assert.equal(r.entries[1].output, "example");
  assert.equal(r.queue.cards[0].text, "원본");
  assert.equal(r.startedAt, 800);
  assert.doesNotMatch(JSON.stringify(r), /runtime-a|native_chat|not in root/);
  assert.equal((await grid.read({ id, ifVersion: r.version })).unchanged, true);
  page.queuedMessages = [];
  assert.deepEqual((await grid.read({ id, ifVersion: r.version })).queue.cards, []);
});
test("a lease from another editor cannot save and stale text cannot be deleted", async () => {
  const { grid, actions, received } = fixture();
  const act = await actions();
  await assert.rejects(act("update", { text: "without hold" }));
  await act("acquire");
  await assert.rejects(act("update", { text: "other" }, "editor-2"));
  await act("update", { text: "편집" });
  await act("release");
  assert.equal((await grid.read({ id })).queue.cards[0].text, "편집");
  await assert.rejects(act("delete"));
  await (
    await actions()
  )("delete");
  assert.deepEqual((await grid.read({ id })).queue.cards, []);
  assert.deepEqual(
    received.map((r) => r.method),
    [
      "agentSession.queuedMessageEditHold",
      "agentSession.queuedMessageUpdate",
      "agentSession.queuedMessageEditHold",
      "agentSession.queuedMessageDelete",
    ],
  );
});

const first = { name: "review", path: "/project/one/SKILL.md" };
const second = { name: "review", path: "/project/two/SKILL.md" };
const retained = { name: "build", path: "/project/build/SKILL.md" };
function editFixture() {
  const f = fixture();
  f.agent.worktreeId = "workspace";
  f.user.body.blocks[0].text = "$review /build";
  f.user.body.skills = [first, retained];
  f.page.commands = [{ ...second, kind: "skill" }];
  const pick = (agent = "codex") => ({
    name: second.name,
    file: createHash("sha256")
      .update(
        JSON.stringify([f.page.sessionId, f.agent.worktreeId, f.page.epoch, agent, second.path]),
      )
      .digest("hex"),
  });
  const updates = () => f.received.filter((r) => r.method === "agentSession.queuedMessageUpdate");
  return { ...f, pick, updates };
}

test("queue edits remove deleted picks including the last one, and preserve only whole mentions", async () => {
  for (const [text, expected] of [
    ["before /build, $review-next", [retained]],
    ["before $review:more folder/build", []],
  ]) {
    const { actions, updates, grid } = editFixture();
    assert.doesNotMatch(JSON.stringify((await grid.read({ id })).queue), /SKILL\.md/);
    const edit = await actions();
    await edit("acquire");
    await edit("update", { text });
    assert.deepEqual(updates()[0].params.skills, expected);
  }
});

test("queued skill picks replace same-name files on the card's own agent under the original lease", async () => {
  const { actions, pick, updates, user, received, page } = editFixture();
  user.targetAgent = "claude";
  user.body.blocks.push({ type: "image-ref", path: "/project/photo.png" });
  const edit = await actions();
  const fields = { text: "before /build /review", skillRefs: [pick("claude")], attachments: [] };
  await assert.rejects(edit("acquire", { skillRefs: fields.skillRefs }), {
    code: "invalid_params",
  });
  await edit("acquire");
  await assert.rejects(edit("update", fields, "editor-2"), { code: "conflict" });
  assert.equal(received.length, 1);
  await assert.rejects(edit("update", { ...fields, skillRefs: [pick()] }), { code: "stale_skill" });
  await edit("update", fields);
  const commands = received.find((r) => r.method === "agentSession.commands");
  assert.deepEqual(commands.params, {
    sessionId: page.sessionId,
    pickedAgent: { agent: "claude" },
  });
  assert.equal(updates().length, 1);
  const { envelope, ...payload } = updates()[0].params;
  assert.deepEqual(payload.skills, [retained, second]);
  assert.deepEqual(payload.images, []);
  assert.equal(
    envelope.payloadFingerprint,
    fingerprint("agentSession.queuedMessageUpdate", page.sessionId, payload),
  );
});

test("invalid or unavailable picks and stale queue edits fail before the native mutation", async () => {
  const { actions, updates, pick, page, agent } = editFixture();
  const edit = await actions();
  await edit("acquire");
  const save = (skillRefs) => edit("update", { text: "$review", skillRefs });
  await assert.rejects(save([second]), { code: "invalid_params" });
  page.capabilities = [];
  await assert.rejects(save([pick()]), { code: "not_permitted" });
  delete page.capabilities;
  page.onCommands = () => (agent.worktreeId = "changed");
  await assert.rejects(save([pick()]), { code: "conflict" });
  assert.deepEqual(updates(), []);
});

test("a slow skill read cannot outlive the queue lease, card, provider or runtime fence", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  for (const change of ["lease", "body", "provider", "fence"]) {
    const { actions, updates, pick, page, user } = editFixture();
    const edit = await actions();
    await edit("acquire");
    page.onCommands = () => {
      if (change === "lease") now += 120001;
      if (change === "body") user.body.blocks[0].text = "changed";
      if (change === "provider") user.targetAgent = "claude";
      if (change === "fence") page.fence++;
    };
    await assert.rejects(edit("update", { text: "$review", skillRefs: [pick()] }), {
      code: "conflict",
    });
    assert.deepEqual(updates(), []);
  }
});

test("changing the queue card's provider invalidates a lease even when the body is unchanged", async () => {
  const { actions, pick, updates, user } = editFixture();
  const edit = await actions();
  await edit("acquire");
  user.targetAgent = "claude";
  await assert.rejects(edit("update", { text: "/review", skillRefs: [pick("claude")] }), {
    code: "conflict",
  });
  assert.deepEqual(updates(), []);
});

test("paused and returned cards keep the provider for edits without pinning the next send", async () => {
  for (const state of [{ paused: true }, { state: "returned" }]) {
    const { actions, grid, pick, updates, user } = editFixture();
    Object.assign(user, state, { targetAgent: "claude" });
    const [card] = (await grid.read({ id })).queue.cards;
    assert.equal(card.targetAgent, undefined);
    assert.equal(card.editAgent, "claude");
    const edit = await actions();
    await edit("acquire");
    await assert.rejects(edit("update", { text: "/review", skillRefs: [pick()] }), {
      code: "stale_skill",
    });
    await edit("update", { text: "/review", skillRefs: [pick("claude")] });
    assert.deepEqual(updates()[0].params.skills, [second]);
  }
});

test("an edit cannot replace a queue card with a host command or exceed 16 merged skill files", async () => {
  const { actions, updates, user, pick } = editFixture();
  user.body.skills = Array.from({ length: 16 }, (_, i) => ({ name: "old" + i, path: "/old/" + i }));
  const previous = user.body.skills.map((skill) => "$" + skill.name).join(" ");
  user.body.blocks[0].text = previous;
  const edit = await actions();
  await edit("acquire");
  await assert.rejects(edit("update", { text: "/clear" }), { code: "invalid_params" });
  await assert.rejects(edit("update", { text: previous + " $review", skillRefs: [pick()] }), {
    code: "too_large",
  });
  assert.deepEqual(updates(), []);
});
test("reconnect rejects earlier controls and never retargets a restarted, remote or cleared session", async () => {
  const { actions, grid, page, agent, received, restart } = fixture();
  const old = await actions();
  restart();
  await assert.rejects(old("delete"));
  const current = await actions();
  page.fence++;
  await assert.rejects(current("delete"));
  const other = await actions();
  agent.hostId = "other";
  await assert.rejects(other("delete"));
  assert.equal((await grid.read({ id })).queue, undefined);
  assert.equal(received.length, 0);
});
test("a read outage falls back to CLI and the next native read recovers the queue without replay", async () => {
  const { page, grid, received } = fixture();
  page.offline = true;
  const offline = await grid.read({ id });
  assert.equal(offline.queue, undefined);
  delete page.offline;
  const restored = await grid.read({ id, ifVersion: offline.version });
  assert.equal(restored.queue.cards.length, 1);
  assert.equal(received.length, 0);
  await assert.rejects(callNative("unused", "arbitrary.method", {}), { code: "not_permitted" });
});
test("batch sends require an unchanged complete queue, explicit idle state and no pending prompts", async () => {
  const { page, user, actions, received } = fixture();
  page.queuedMessages.push({ ...user, messageId: "second", position: 1 });
  const act = await actions();
  const send = () => act("sendAll", { batchKey: "batch-1" });
  await assert.rejects(send());
  delete page.working;
  await assert.rejects(send());
  page.working = false;
  page.actionablePromptIds = ["approval"];
  await assert.rejects(send());
  page.actionablePromptIds = [];
  await assert.rejects(act("sendAll", { batchKey: "old" }));
  await send();
  assert.equal(received.length, 1);
  assert.deepEqual(received[0].params.batch.messageIds, ["card_1234", "second"]);
});

const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1XcAAAAASUVORK5CYII=";
const inline = { type: "image-ref", url: "data:image/png;base64," + pixel };
const message = (role, ...blocks) => ({ body: { kind: "message", role, blocks } });
const words = (text) => ({ type: "text", text });

test("a viewed file survives restart with a new grant, without retaining queued photos", async () => {
  const previews = new Map();
  const cache = {
    get: (key) => previews.get(key),
    put: (key, image) => previews.set(key, image),
  };
  const path = "/tmp/example-preview.png";
  const file = { type: "image-ref", path };
  const load = async (panel, epoch = "epoch-a") => {
    const f = fixture(cache);
    if (panel !== "first") f.restart();
    f.agent.worktreeId = "worktree-1";
    f.page.epoch = epoch;
    f.page.items = [
      { itemId: "view-1", revision: 1, ...message("assistant", words("Viewed image"), file) },
    ];
    f.user.body.blocks.push({ type: "image-ref", path: "/tmp/queued.png" });
    const data = await f.grid.read({ id }, undefined, panel);
    const { key } = data.entries[0].images[0];
    const image = (imageKey = key, fresh = false) =>
      f.grid.image({ key: imageKey, offset: 0, fresh }, undefined, panel);
    return { ...f, data, key, image };
  };
  const first = await load("first");
  first.page.preview = { isImage: true, isBinary: true, mimeType: "image/png", content: pixel };
  assert.equal((await first.image()).content, pixel);
  assert.equal((await first.image(first.data.queue.cards[0].imageRefs[0].key)).content, pixel);
  assert.equal(previews.size, 1);
  const reopened = await load("second");
  assert.notEqual(reopened.key, first.key);
  await assert.rejects(reopened.image(first.key), { code: "not_permitted" });
  assert.equal((await reopened.image()).content, pixel);
  assert.equal(reopened.received.filter((r) => r.method === "files.readChatImage").length, 0);
  await assert.rejects(reopened.image(reopened.key, true));
  await assert.rejects((await load("cleared", "new-epoch")).image());
});

test("viewed, generated and pasted images keep their own blocks, not plaintext placeholders", async () => {
  const { grid, page } = fixture();
  page.items = [
    message("assistant", words("Viewed image"), inline),
    message("assistant", inline, inline),
    message("user", words("[Image #1] 설명과 `[Image #1]`"), inline),
    message("user", words("[Image #1]")),
  ];
  const result = await grid.read({ id }, undefined, "panel");
  assert.deepEqual(
    result.entries.map((r) => r.text),
    ["Viewed image", "", "설명과 `[Image #1]`", "[Image #1]"],
  );
  assert.deepEqual(
    result.entries.map((r) => r.images?.length ?? 0),
    [1, 2, 1, 0],
  );
  assert.ok(!JSON.stringify(result).includes(pixel));
  const { key } = result.entries[0].images[0];
  const picture = await grid.image({ key, offset: 0 }, undefined, "panel");
  assert.equal(picture.content, pixel);
  assert.equal(picture.type, "image/png");
  assert.equal(
    (await grid.read({ id, ifVersion: result.version }, undefined, "panel")).unchanged,
    true,
  );
});

test("chat image reads are bound to the editor, the displayed message and the local runtime", async () => {
  const { grid, page, restart } = fixture();
  page.items = [message("assistant", inline)];
  const r = await grid.read({ id }, undefined, "here");
  const { key } = r.entries[0].images[0];
  const req = { key, offset: 0 };
  await assert.rejects(grid.image(req, undefined, "elsewhere"), { code: "not_permitted" });
  assert.throws(() => grid.image({ ...req, path: "/unrelated.png" }, undefined, "here"), {
    code: "invalid_params",
  });
  restart();
  await grid.list({ fresh: true });
  await assert.rejects(grid.image(req, undefined, "here"), { code: "conflict" });
  page.items = [];
  await grid.read({ id }, undefined, "here");
  await assert.rejects(grid.image(req, undefined, "here"), { code: "not_permitted" });
});

test("external URL, SVG, broken bytes and prose cannot load files or make web requests", async () => {
  const { grid, page, received } = fixture();
  page.items = [
    message(
      "assistant",
      words("![example](https://invalid.example/file.png)"),
      ...[
        "https://invalid.example/p.png",
        "data:image/svg+xml;base64,PHN2Zy8+",
        "data:image/png;base64,bm90IGFuIGltYWdl",
      ].map((url) => ({ type: "image-ref", url })),
    ),
  ];
  const r = await grid.read({ id }, undefined, "panel");
  for (const ref of r.entries[0].images)
    await assert.rejects(grid.image({ key: ref.key, offset: 0 }, undefined, "panel"));
  assert.equal(received.length, 0);
});
test("host chooses attachment versus workspace routing and large images travel in bounded snapshots", async () => {
  const { grid, page, agent, received } = fixture();
  agent.worktreeId = "project::/example";
  const stored = "/profile/agent-session-attachments/one/pasted.png";
  page.items = [
    message("user", { type: "image-ref", path: stored }),
    {
      body: {
        kind: "tool-call",
        name: "Read",
        state: "completed",
        input: { file_path: "/example/a.png" },
      },
    },
    {
      body: {
        kind: "tool-call",
        name: "Read",
        state: "failed",
        input: { file_path: "/example/failed.png" },
      },
    },
    {
      body: {
        kind: "tool-call",
        name: "external",
        state: "completed",
        outputImagePaths: ["/example/out.png"],
      },
    },
  ];
  page.preview = {
    isImage: true,
    isBinary: true,
    mimeType: "image/png",
    content: Buffer.concat([Buffer.from(pixel, "base64"), Buffer.alloc(810000)]).toString("base64"),
  };
  const r = await grid.read({ id }, undefined, "test");
  assert.ok(!JSON.stringify(r).includes(stored));
  assert.deepEqual(
    r.entries.map((e) => e.images?.length ?? 0),
    [1, 1, 0, 1],
  );
  const { key } = r.entries[0].images[0];
  const start = await grid.image({ key, offset: 0 }, undefined, "test");
  assert.ok(start.content.length < 1024 * 1024);
  assert.deepEqual(received[0], {
    method: "agentSessionAttachment.read",
    params: { path: stored },
  });
  await assert.rejects(
    grid.image({ key, offset: start.content.length, digest: "obsolete" }, undefined, "test"),
    { code: "conflict" },
  );
  let data = start.content;
  while (data.length < start.total) {
    const part = await grid.image(
      { key, offset: data.length, digest: start.digest },
      undefined,
      "test",
    );
    assert.equal(part.digest, start.digest);
    data += part.content;
  }
  assert.equal(data, page.preview.content);
  assert.equal(received.length, 1);
  await grid.image({ key: r.entries[1].images[0].key, offset: 0 }, undefined, "test");
  assert.deepEqual(received[1], {
    method: "files.readChatImage",
    params: { worktree: "id:project::/example", path: "/example/a.png" },
  });
});

test("stopping the mock agent refreshes the queue fence without losing unsaved stream text", async () => {
  const { liveContext } = await import("./native-chat.mjs");
  const check = liveContext(async () => ({
    ok: true,
    page: { sessionId: id, epoch: "a", items: [], fence: 9 },
  }));
  const live = {
    sessionId: id,
    epoch: "a",
    fence: 8,
    items: [{ itemId: "current", text: "newest text" }],
  };
  const target = { sessionId: id, runtimeId: "fixture" };
  const page = await check(target, live);
  assert.equal(page.fence, 9);
  assert.equal(page.items[0].text, "newest text");
  assert.equal(await check(target, { ...live, epoch: "b" }), null);
});

test("moving a queue entry rechecks both bodies and resuming requires the unchanged paused list", async () => {
  const { grid, page, actions, received, user } = fixture();
  page.working = false;
  page.queuePause = { reason: "stopped" };
  const later = { ...user, messageId: "other_id", position: 1 };
  page.queuedMessages.push(later);
  const act = await actions();
  const [first, second] = (await grid.read({ id })).queue.cards;
  assert.ok(first.pauseKey);
  const move = { anchorId: second.id, anchorFingerprint: second.fingerprint, direction: "after" };
  later.body = { ...later.body, blocks: [{ type: "text", text: "Changed" }] };
  await assert.rejects(act("move", { move }), { code: "conflict" });
  await assert.rejects(act("resume", { batchKey: first.pauseKey }), { code: "conflict" });
  assert.deepEqual(received, []);
});

test("display turns use the journal owner across pages and remain separate from cancellation keys", async () => {
  const { grid, page } = fixture();
  const turnItemId = "journal-owner";
  page.latestTurn = {
    itemId: turnItemId,
    turn: { turnId: "real-turn", state: "running", startedAt: 100 },
  };
  page.items[0].observedAt = 8000;
  page.items[0].turnScope = { kind: "thread" };
  page.items[1].turnScope = { kind: "turn", turnItemId };
  const working = await grid.read({ id });
  assert.equal(working.entries[0].timestamp, 8000);
  assert.equal(working.entries[0].turn, null);
  assert.match(working.activeTurn, /^[a-f0-9]{64}$/);
  assert.equal(working.activeTurn, working.entries[1].turn);
  assert.notEqual(working.turnKey, working.activeTurn);
  assert.doesNotMatch(JSON.stringify(working), /journal-owner|real-turn/);
  page.latestTurn.turn.state = "completed";
  page.working = false;
  const done = await grid.read({ id, ifVersion: working.version });
  assert.equal(done.activeTurn, undefined);
  assert.equal(done.entries[1].turn, working.entries[1].turn);
});

test("a failed latest turn stays red even if the journal reports completion", async () => {
  const { grid, page } = fixture();
  page.working = false;
  page.latestTurn.turn = { state: "completed", outcome: "failure" };
  const failed = await grid.read({ id });
  assert.equal(failed.state, "failed");
  page.working = true;
  assert.equal((await grid.read({ id })).state, "working");
  page.actionablePromptIds = ["pending"];
  assert.equal((await grid.read({ id })).state, "waiting");
  page.actionablePromptIds = [];
  page.working = false;
  for (const outcome of ["success", "cancellation", "superseded", undefined]) {
    page.latestTurn.turn = { state: "completed", outcome };
    const next = await grid.read({ id, ifVersion: failed.version });
    assert.equal(next.state, "done");
  }
});

test("completed turn timing belongs to its first displayed item without adding journal rows", async () => {
  const { grid, page } = fixture();
  page.working = false;
  const turnItemId = "turn1";
  page.latestTurn = null;
  page.items[1].turnScope = { kind: "turn", turnItemId };
  page.items.splice(1, 0, {
    itemId: turnItemId,
    body: {
      kind: "turn",
      state: "completed",
      outcome: "success",
      startedAt: 2000,
      completedAt: 23995,
    },
  });
  const r = await grid.read({ id });
  assert.equal(r.entries.length, 2);
  assert.deepEqual(r.entries[1].settled, { seconds: 21, outcome: "done" });
  assert.equal(r.entries[0].settled, undefined);
});

test("file actions come from structured edits and reads, not shell or integration inputs", async () => {
  const { grid, page } = fixture();
  const tool = { kind: "tool-call", state: "completed", input: { file_path: "docs/main.md" } };
  page.items = [
    { body: { ...tool, name: "Read" } },
    { body: { ...tool, name: "Edit" } },
    { body: { ...tool, name: "Edit", mcpIdentity: { server: "other" } } },
    { body: { ...tool, name: "shell" } },
    { body: { ...tool, name: "Edit", state: "failed" } },
    {
      body: {
        kind: "diff",
        path: "2 files",
        paths: ["old.txt", "new.txt"],
        patch: { head: "--- a/old.txt\n+++ /dev/null\n--- a/new.txt\n+++ b/new.txt" },
      },
    },
  ];
  const { entries } = await grid.read({ id });
  assert.equal(entries[0].file, "docs/main.md");
  assert.deepEqual(entries[1].changed, [{ path: "docs/main.md", deleted: false }]);
  for (const row of entries.slice(2, 5)) assert.ok(!row.file && !row.changed);
  assert.deepEqual(entries[5].changed, [
    { path: "old.txt", deleted: true },
    { path: "new.txt", deleted: false },
  ]);
});

test("stored text attachment cards do not expose raw upload paths or read contents on render", async () => {
  const { grid, page, received } = fixture();
  const path = "/example/agent-session-attachments/" + randomUUID() + "/demo.txt";
  page.items[0].body.blocks[0].text = "확인\n@" + path;
  const { entries } = await grid.read({ id }, undefined, "panel-one");
  assert.equal(entries[0].text, "확인");
  assert.equal(entries[0].files[0].name, "demo.txt");
  assert.ok(!JSON.stringify(entries).includes(path));
  assert.equal(received.length, 0);
  await assert.rejects(grid.preview({ key: entries[0].files[0].key }, undefined, "panel-two"));
});

test("queued uploads are scoped to the panel and revoked when the queue clears", async () => {
  const { grid, page, received } = fixture();
  const path = "/example/agent-session-attachments/" + randomUUID() + "/report.docx";
  page.queuedMessages[0].body.blocks[0].text = "검토\n@" + path;
  const panel = "queue-panel";
  const { queue } = await grid.read({ id }, undefined, panel);
  const [card] = queue.cards;
  assert.deepEqual(card.files, ["report.docx"]);
  const [key] = card.fileKeys;
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(queue).includes(path), false);
  assert.equal(received.length, 0);
  await assert.rejects(grid.preview({ key }, undefined, "another"), { code: "not_permitted" });
  page.queuedMessages = [];
  await grid.read({ id }, undefined, panel);
  await assert.rejects(grid.preview({ key }, undefined, panel), { code: "not_permitted" });
});

for (const mode of ["pending", "complete", "removed", "revised"]) {
  test(`images, attachments and details follow visible rows during paging (${mode})`, async () => {
    const { grid, page } = fixture();
    const panel = "reader";
    const row = (sequence) => ({
      itemId: "row-" + sequence,
      sequence,
      revision: 1,
      ...message("assistant", words("row " + sequence)),
    });
    const file = "@/example/agent-session-attachments/" + randomUUID() + "/notes.txt";
    const entry = {
      ...row(10),
      shortened: true,
      ...message("user", words("Short\n" + file), inline),
    };
    page.fullItem = { ...row(10), ...message("user", words("Full text")) };
    const retained = mode === "pending" || mode === "complete";
    page.items = retained ? [entry, row(11)] : [row(9), entry, row(11)];
    page.hasOlder = true;
    const first = await grid.read({ id }, undefined, panel);
    const { itemId, revision, files, images } = first.entries.find((r) => r.sequence === 10);
    const access = (caller) =>
      Promise.all(
        [
          grid.image({ key: images[0].key, offset: 0 }, undefined, caller).then((r) => r.content),
          grid.preview({ key: files[0].key }, undefined, caller).then((r) => r.text),
          grid
            .historyDetail(
              { id, scope: first.scope, itemId, revision, offset: 0 },
              undefined,
              caller,
            )
            .then((r) => JSON.parse(r.content).text),
        ].map((result) => result.catch((error) => error.code)),
      );
    const allowed = [pixel, "A", "Full text"];
    const denied = Array(3).fill("not_permitted");
    assert.deepEqual(await access(panel), allowed);
    const started = Promise.withResolvers(),
      release = Promise.withResolvers();
    page.before = async () => {
      started.resolve();
      await release.promise;
      return { ok: true, page: { ...page, direction: "before", items: [row(8)] } };
    };
    const previous = grid.older({ id, token: first.older }, undefined, panel);
    await started.promise;
    if (mode === "complete") {
      release.resolve();
      await previous;
    }
    page.items = [row(11), row(12)];
    if (mode === "removed") page.items.unshift(row(9));
    if (mode === "revised") page.items.unshift(row(9), { ...row(10), revision: 2 });
    const latest = await grid.read({ id, ifVersion: first.version }, undefined, panel);
    release.resolve();
    assert.equal((await previous).entries[0].sequence, 8);
    assert.equal(latest.entries.at(-1).sequence, 12);
    assert.deepEqual(await access("other-panel"), denied);
    assert.deepEqual(await access(panel), retained ? allowed : denied);
    if (mode === "complete") {
      await grid.read({ id, retainHistory: false, ifVersion: latest.version }, undefined, panel);
      assert.deepEqual(await access(panel), denied);
    }
    page.epoch = "epoch-b";
    await grid.read({ id }, undefined, panel);
    assert.deepEqual(await access(panel), denied);
  });
}

test("a disjoint live window retires a pending older page before it grants access", async () => {
  const { grid, page } = fixture();
  const panel = "reader";
  page.items = [{ ...page.items[0], sequence: 90, itemId: "previous" }];
  page.hasOlder = true;
  const first = await grid.read({ id }, undefined, panel);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  page.before = async () => {
    started.resolve();
    await release.promise;
    const entry = { itemId: "late", sequence: 89, ...message("assistant", inline) };
    return { ok: true, page: { ...page, direction: "before", items: [entry] } };
  };
  const pending = grid.older({ id, token: first.older }, undefined, panel);
  await started.promise;
  page.items = [{ ...page.items[0], sequence: 300, itemId: "current" }];
  await grid.read({ id, retainHistory: true }, undefined, panel);
  release.resolve();
  await assert.rejects(pending, { code: "conflict" });
});

test("an empty history page advances without listing all sessions again", async () => {
  const { grid, page, reads } = fixture();
  const panel = "older-panel";
  const item = (sequence) => ({
    itemId: "message-" + sequence,
    sequence,
    body: {
      kind: "message",
      role: "assistant",
      blocks: [{ type: "text", text: "row " + sequence }],
    },
  });
  page.items = [item(8)];
  page.hasOlder = true;
  const latest = await grid.read({ id }, undefined, panel);
  assert.ok(latest.older);
  page.direction = "before";
  page.items = [];
  page.window = { nextCursor: { epoch: page.epoch, sequence: 6 } };
  const gap = await grid.older({ id, token: latest.older }, undefined, panel);
  assert.deepEqual(gap.entries, []);
  assert.ok(gap.older && gap.older !== latest.older);
  page.items = [item(5)];
  page.hasOlder = false;
  const previous = await grid.older({ id, token: gap.older }, undefined, panel);
  assert.equal(previous.entries[0].text, "row 5");
  assert.equal(previous.older, undefined);
  assert.deepEqual(reads, { list: 1, before: 2 });
});

test("a closed chat's older cursor stays invalid when the same tab reappears", async () => {
  const { grid, agent, agents, page, reads } = fixture();
  const panel = "older-panel";
  page.items = [{ ...page.items[0], sequence: 8 }];
  page.hasOlder = true;
  const { older: token } = await grid.read({ id }, undefined, panel);
  assert.ok(token);
  agents.length = 0;
  await grid.list({ fresh: true });
  await assert.rejects(grid.older({ id, token }, undefined, panel), { code: "not_permitted" });
  agents.push(agent);
  await grid.list({ fresh: true });
  page.direction = "before";
  page.items = [];
  page.hasOlder = false;
  await assert.rejects(grid.older({ id, token }, undefined, panel), { code: "conflict" });
  assert.equal(reads.before, 0);
});

test("an unchanged conversation gets a usable older cursor after a worker restart", async () => {
  const panel = "older-panel";
  function session() {
    const { grid, page } = fixture();
    page.items = [{ ...page.items[0], sequence: 8 }];
    page.hasOlder = true;
    return { grid, page };
  }
  const first = await session().grid.read({ id }, undefined, panel);
  const { grid, page } = session();
  const fresh = await grid.read({ id, ifVersion: first.version }, undefined, panel);
  assert.ok(fresh.older && fresh.older !== first.older);
  assert.ok(fresh.historyKey && fresh.historyKey !== first.historyKey);
  assert.equal(first.scope, fresh.scope);
  assert.equal(first.draftKey, fresh.draftKey);
  assert.equal(
    (await grid.read({ id, ifVersion: fresh.version }, undefined, panel)).unchanged,
    true,
  );
  page.direction = "before";
  page.hasOlder = false;
  page.items = [{ ...page.items[0], sequence: 7, itemId: "before" }];
  const rows = await grid.older({ id, token: fresh.older }, undefined, panel);
  assert.equal(rows.entries[0].itemId, "before");
});

test("a panel page never strands a sibling on the wrong side of a shared sequence", async () => {
  const panel = "older-panel";
  for (const bySize of [false, true]) {
    const { grid, page } = fixture();
    const paired = ["a", "b"].map((itemId, sequenceIndex) => ({
      ...page.items[0],
      itemId,
      sequence: 7,
      sequenceIndex,
    }));
    const last = { ...page.items[0], itemId: "c", sequence: 8 };
    if (bySize) {
      const large = {
        kind: "message",
        role: "assistant",
        blocks: [{ type: "text", text: "x".repeat(99000) }],
      };
      page.items = [
        ...paired.map((item) => ({ ...item, body: large })),
        ...Array.from({ length: 7 }, (_, i) => ({
          ...last,
          itemId: "c" + i,
          sequence: 8 + i,
          body: large,
        })),
      ];
    } else page.items = [...paired, last];
    const latest = await grid.read({ id, limit: bySize ? 100 : 2 }, undefined, panel);
    assert.equal(latest.entries[0].sequence, 8);
    assert.ok(Buffer.byteLength(JSON.stringify(latest)) <= 850000);
    page.direction = "before";
    page.items = paired;
    page.hasOlder = false;
    const previous = await grid.older({ id, token: latest.older }, undefined, panel);
    assert.deepEqual(
      previous.entries.map((entry) => entry.itemId),
      ["a", "b"],
    );
    const oneGroup = await grid.read({ id, limit: 1 }, undefined, panel);
    assert.deepEqual(
      oneGroup.entries.map((entry) => entry.itemId),
      ["a", "b"],
    );
  }
});
