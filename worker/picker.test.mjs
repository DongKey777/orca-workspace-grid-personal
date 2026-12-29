import { assert, test } from "orca/testing";
import { createHash, randomUUID } from "node:crypto";
import { createGrid } from "./grid.mjs";

const id = "visible_chat";
const sessionId = "native_chat";
const worktreeId = "repo::/private/worktree";
const panel = "editor_1";
const switchCapability = "agent-session.switch-provider.v2";
const extra = { value: "extra", label: "Extra", description: "Deliberate" };
const choice = { agent: "claude", options: { model: "opus", effort: "extra", fastMode: "true" } };

function pane(session) {
  const h = createHash("sha256").update(session).digest("hex");
  return (
    "structured-agent-session-" +
    session +
    ":" +
    [
      h.slice(0, 8),
      h.slice(8, 12),
      "4" + h.slice(13, 16),
      "a" + h.slice(17, 20),
      h.slice(20, 32),
    ].join("-")
  );
}

function fixture() {
  const row = {
    kind: "chat",
    orcaSessionId: id,
    hostId: "local",
    worktreeId,
    paneKey: pane(sessionId),
    agent: "codex",
  };
  const inventory = { agents: [row], runtimeId: "runtime-a" };
  const page = {
    sessionId,
    epoch: "epoch-a",
    fence: 2,
    items: [],
    working: true,
    queuedMessages: [],
    actionablePromptIds: [],
  };
  const host = {
    capabilities: [
      switchCapability,
      "agent-session.model-catalog.relist.v1",
      "agent-session.model-catalog.model-efforts.v1",
    ],
    installed: ["pi", "claude", "aider", "cursor", "codex", "opencode", "other"],
    disabled: ["pi"],
    unsupported: ["cursor", "aider"],
    catalog: {
      origin: "probe",
      fetchedAt: 123,
      fastModeSupport: { supported: true },
      models: [
        {
          id: "opus",
          label: "Opus",
          isDefault: true,
          efforts: [{ value: "low", label: "Low" }],
          chatEfforts: [extra],
          supportsFastMode: true,
          defaultFastMode: false,
          defaultEffort: "low",
          declaredDefaultEffort: null,
          resolvedModel: "opus-1",
          description: "Strong",
        },
        {
          id: "provider/next",
          label: "Next",
          isDefault: false,
          efforts: [],
          serviceTiers: [{ value: "priority", label: "Fast" }],
          levelVariants: true,
        },
      ],
    },
  };
  const calls = [];
  const sends = [];
  const cli = [];
  const uploadId = "a0000000-b000-4000-8888-888888888881";
  const grid = createGrid(
    async (args) => {
      if (args[0] === "list") return inventory;
      cli.push(args);
      throw Error("unexpected CLI request");
    },
    async (runtimeId, method, params) => {
      calls.push({ runtimeId, method, params });
      await host.onCall?.(method);
      switch (method) {
        case "agentSession.history":
          return { ok: true, page };
        case "status.get":
          if (host.offline) throw Error("offline");
          return { runtimeId, capabilities: host.capabilities };
        case "preflight.installedAgents":
          if (host.noDiscovery) throw Error("unavailable");
          return {
            agents: host.installed,
            settings: { disabledTuiAgents: host.disabled, defaultTuiAgent: "opencode" },
          };
        case "agentSession.createSupport":
          return {
            supported: !host.unsupported.includes(params.agent),
            seedOptions: {
              model: "opus",
              effort: "low",
              fastMode: "false",
              permissionMode: "full-access",
              accountHome: "/private/home",
            },
          };
        case "agentSession.options":
          return {
            current: {
              model: "present",
              effort: "medium",
              fastMode: false,
              permissionMode: "auto",
            },
          };
        case "agentSession.modelCatalog":
          return host.catalog;
        case "agentSessionAttachment.uploadStart":
          return { uploadId };
        case "agentSessionAttachment.uploadCommit":
          return {
            path: "/tmp/agent-session-attachments/" + uploadId + "/test.png",
            name: "test.png",
            byteLength: 0,
          };
        case "agentSession.send":
          sends.push(params);
          if (host.timeout) throw Error("timeout");
          return {
            ok: true,
            value: {
              clientMessageId: "sent",
              ...(params.delivery
                ? { queued: { state: "waiting" } }
                : { submission: { dispatchState: "accepted" } }),
            },
          };
        default:
          throw Error("unexpected RPC: " + method);
      }
    },
  );
  const agents = () => grid.picker({ id, action: "agents" });
  const models = (agent, input) => grid.picker({ id, action: "models", agent, ...input });
  const read = () => grid.read({ id }, undefined, panel);
  const send = async (targetSelection = choice, fields = {}) => {
    const input = {
      id,
      key: fields.key ?? (await read()).queue.key,
      text: "hello",
      nonce: randomUUID(),
      attachments: [],
      fromAgent: "codex",
      targetSelection,
      steer: true,
      ...fields,
    };
    return grid.sendFiles(input, undefined, panel);
  };
  const requests = (method) => calls.filter((c) => c.method === method).map((c) => c.params);
  return { grid, row, inventory, host, page, agents, models, read, send, sends, cli, requests };
}

test("picker lists enabled chat agents for the owning local workspace on demand", async () => {
  const { grid, agents, requests, host } = fixture();
  await grid.list();
  assert.deepEqual(requests("preflight.installedAgents"), []);
  assert.deepEqual(await agents(), {
    activeAgent: "codex",
    canSwitch: true,
    agents: [
      { agent: "opencode", label: "OpenCode" },
      { agent: "claude", label: "Claude" },
      { agent: "codex", label: "Codex" },
    ],
  });
  assert.deepEqual(requests("preflight.installedAgents"), [
    { worktreeId, worktreeHostId: "local" },
  ]);
  assert.ok(requests("agentSession.createSupport").every((r) => r.worktree === "id:" + worktreeId));
  assert.deepEqual(requests("agentSession.modelCatalog"), []);
  host.noDiscovery = true;
  assert.deepEqual((await agents()).agents, [{ agent: "codex", label: "Codex" }]);
  assert.deepEqual(requests("status.get"), [{}]);
});

test("model reads keep native display facts, session ownership and documented launch options", async () => {
  const { models, agents, host, requests } = fixture();
  await agents();
  const catalog = structuredClone(host.catalog);
  Object.assign(host.catalog, { accountId: "private", transcriptPath: "/private/file" });
  Object.assign(host.catalog.models[0], { source: "/private/path", permissionMode: "auto" });
  host.catalog.models.push({ id: "/private/path", label: "private", efforts: [] });
  const current = await models("codex");
  assert.deepEqual(current.structured, {
    model: "present",
    options: { effort: "medium", fastMode: "false" },
  });
  const alternate = await models("opencode", { relist: true, selectedModel: "provider/next" });
  assert.deepEqual(alternate, {
    activeAgent: "codex",
    agent: "opencode",
    catalog,
    structured: { model: "opus", options: { effort: "low", fastMode: "false" } },
  });
  assert.deepEqual(requests("agentSession.modelCatalog"), [
    { agent: "codex", sessionId },
    {
      agent: "opencode",
      worktree: "id:" + worktreeId,
      relist: true,
      selectedModel: "provider/next",
    },
  ]);
  assert.equal(requests("preflight.installedAgents").length, 1);
  host.catalog = {
    origin: "unknown",
    listingInProgress: true,
    unavailable: { reason: "notSignedIn", account: "managed" },
  };
  assert.deepEqual((await models("codex")).catalog, {
    origin: "unknown",
    listingInProgress: true,
    unavailable: { reason: "notSignedIn" },
  });
});

test("older or unavailable runtimes retain the active picker and reject unsupported pins", async () => {
  const { host, agents, models, requests, send, inventory } = fixture();
  host.capabilities = ["agent-session.switch-provider.v1"];
  assert.deepEqual(await agents(), {
    activeAgent: "codex",
    canSwitch: false,
    agents: [{ agent: "codex", label: "Codex" }],
  });
  await models("codex", { relist: true, selectedModel: "opus" });
  assert.deepEqual(requests("agentSession.modelCatalog"), [{ agent: "codex", sessionId }]);
  await assert.rejects(models("claude"), { code: "not_permitted" });
  await assert.rejects(send({ agent: "codex" }), { code: "not_permitted" });
  await assert.rejects(send(), { code: "not_permitted" });
  assert.deepEqual(requests("preflight.installedAgents"), []);
  inventory.runtimeId = "runtime-b";
  host.offline = true;
  assert.equal((await agents()).canSwitch, false);
  assert.equal(requests("status.get").length, 2);
});

test("a picker cannot choose another runtime or query unverified agents, foreign or retired chats", async () => {
  const { grid, agents, models, requests, host, inventory, row } = fixture();
  for (const fields of [
    { worktree: "elsewhere" },
    { sessionId },
    { runtimeId: "new" },
    { selectedModel: "/tmp/file" },
    { relist: false },
    { waitForListing: true },
  ])
    await assert.rejects(models("codex", fields), { code: "invalid_params" });
  await assert.rejects(grid.picker({ id, action: "agents", agent: "codex" }), {
    code: "invalid_params",
  });
  await agents();
  for (const agent of ["pi", "other", "cursor", "aider", "gemini"])
    await assert.rejects(models(agent), { code: "not_permitted" });
  assert.deepEqual(requests("agentSession.modelCatalog"), []);
  host.onCall = (method) => {
    if (method === "agentSession.modelCatalog") row.paneKey = pane("another_chat");
  };
  await assert.rejects(models("codex"), { code: "conflict" });
  row.hostId = "remote";
  await assert.rejects(agents(), { code: "not_permitted" });
  inventory.agents = [];
  await assert.rejects(agents(), { code: "not_permitted" });
});

test("a pick for another agent queues during a turn while the active pin still steers directly", async () => {
  const { page, send, sends, requests } = fixture();
  assert.equal((await send()).delivery, "admitted_queued");
  assert.deepEqual(sends[0].targetSelection, choice);
  assert.equal("fromAgent" in sends[0], false);
  assert.equal(sends[0].delivery, "queue-if-active");
  assert.equal(sends[0].envelope.expectedRuntimeFence, 2);
  // Independently computed with Orca 1.4.309's structuredAgentSessionPayloadFingerprint.
  assert.equal(
    sends[0].envelope.payloadFingerprint,
    "df0293e0716da50bf920deca65dca5b628fca007a0d8796ebdb53f9c85e3d697",
  );
  page.queuedMessages = [
    {
      messageId: "pick",
      position: 0,
      state: "waiting",
      targetAgent: "claude",
      body: sends[0].body,
    },
  ];
  assert.equal((await send({ agent: "codex" })).delivery, "admitted_submitted");
  assert.equal("delivery" in sends[1], false);
  assert.deepEqual(sends[1].targetSelection, { agent: "codex" });
  assert.equal(
    sends[1].envelope.payloadFingerprint,
    "5840e570db7b1bb60dc95a1f1fd7489cd8fd6f435decd4a5e70f8d674c288309",
  );
  assert.equal(requests("preflight.installedAgents").length, 1);
  assert.equal(requests("agentSession.modelCatalog").length, 1);
  assert.equal(requests("status.get").length, 1);
});

test("an attachment and its tier stay bound to the same send and nonce", async () => {
  const { grid, send, sends } = fixture();
  const upload = (input) => grid.upload({ id, ...input }, undefined, panel);
  const { token } = await upload({ action: "start", size: 0, name: "test.png" });
  await upload({ action: "commit", token });
  const target = { agent: "claude", options: { model: "provider/next", serviceTier: "priority" } };
  const fields = { nonce: randomUUID(), attachments: [token], text: "" };
  const first = await send(target, fields);
  assert.deepEqual(await send(target, fields), first);
  assert.deepEqual(
    await send(
      { agent: "claude", options: { serviceTier: "priority", model: "provider/next" } },
      { ...fields, nonce: fields.nonce.toUpperCase() },
    ),
    first,
  );
  await assert.rejects(send(choice, fields), { code: "conflict" });
  await assert.rejects(send(target, { ...fields, fromAgent: "pi" }), { code: "conflict" });
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].targetSelection, target);
  assert.equal(sends[0].body.blocks[1].type, "image-ref");
  await send({ agent: "claude", options: { model: "provider/next", serviceTier: "default" } });
  await send({ agent: "claude" });
  assert.equal(sends.length, 3);
});

test("foreign settings, permission changes and malformed or unsupported choices never dispatch", async () => {
  const { send, sends, cli, grid, read } = fixture();
  for (const selection of [
    null,
    {},
    { agent: "claude", permissionMode: "full-access" },
    { agent: "codex", options: { model: "opus" } },
    { agent: "pi" },
    { agent: "cursor" },
    { agent: "other" },
    { agent: "gemini" },
    ...[
      {},
      [],
      null,
      { model: "stale" },
      { model: "opus", effort: "stale" },
      { permissionMode: "own" },
      { accountHome: "other" },
      { key: "model" },
      { model: "opus", fastMode: true },
      { model: "opus", fastMode: "yes" },
      { model: "opus", serviceTier: "priority" },
      { model: "provider/next", fastMode: "false" },
      { model: "provider/next", serviceTier: "wrong" },
      { model: "provider/next", serviceTier: "priority", fastMode: "true" },
    ].map((options) => ({ agent: "claude", options })),
  ])
    await assert.rejects(send(selection), (e) =>
      ["invalid_params", "not_permitted"].includes(e.code),
    );
  const input = {
    id,
    key: (await read()).queue.key,
    text: "hello",
    nonce: randomUUID(),
    attachments: [],
  };
  for (const incomplete of [{ fromAgent: "codex" }, { targetSelection: choice }])
    await assert.rejects(grid.sendFiles({ ...input, ...incomplete }, undefined, panel), {
      code: "invalid_params",
    });
  assert.deepEqual(sends, []);
  assert.deepEqual(cli, []);
});

test("send rechecks the workspace, chat, listing, effort, speed and runtime fence", async () => {
  const { agents, send, host, sends, page, row, read, inventory, grid } = fixture();
  await agents();
  host.disabled = ["claude"];
  await assert.rejects(send(), { code: "not_permitted" });
  host.disabled = [];
  host.unsupported = ["claude"];
  await assert.rejects(send(), { code: "not_permitted" });
  host.unsupported = [];
  const original = host.catalog;
  for (const change of [
    { origin: "unknown" },
    { origin: "seed" },
    { listingInProgress: true },
    { waitExpired: true },
    { unavailable: { reason: "cliMissing" } },
    { models: [] },
    { models: [original.models[0], { ...original.models[0], supportsFastMode: false }] },
    { models: [{ ...original.models[0], effortsKnown: false }] },
    { fastModeSupport: { supported: false } },
  ]) {
    host.catalog = { ...original, ...change };
    await assert.rejects(send(), { code: "not_permitted" });
  }
  host.catalog = original;
  const key = (await read()).queue.key;
  page.fence++;
  await assert.rejects(send(choice, { key }), { code: "conflict" });
  const current = (await read()).queue.key;
  row.agent = "claude";
  await assert.rejects(send(), { code: "conflict" });
  row.agent = "codex";
  await assert.rejects(send(choice, { key: current }), { code: "conflict" });
  host.onCall = (method) => {
    if (method === "agentSession.modelCatalog") row.paneKey = pane("replacement");
  };
  await assert.rejects(send(), { code: "conflict" });
  row.paneKey = pane(sessionId);
  await grid.list({ fresh: true });
  const restored = (await read()).queue.key;
  assert.notEqual(restored, current);
  host.onCall = (method) => {
    if (method === "agentSession.modelCatalog") inventory.agents = [];
  };
  await assert.rejects(send(choice, { key: restored }), { code: "not_permitted" });
  assert.deepEqual(sends, []);
});

test("an uncertain native pick is never retried or redirected through the CLI", async () => {
  const { host, send, sends, cli } = fixture();
  host.timeout = true;
  const nonce = randomUUID();
  await assert.rejects(send(choice, { nonce }), /timeout/);
  await assert.rejects(send(choice, { nonce }), /timeout/);
  assert.equal(sends.length, 1);
  assert.deepEqual(cli, []);
});

test("only eligible waiting cards disclose their target agent", async () => {
  const { page, read } = fixture();
  const body = { kind: "message", role: "user", blocks: [{ type: "text", text: "hello" }] };
  page.queuedMessages = [
    {},
    { paused: true },
    { state: "returned" },
    { targetAgent: "/private/path" },
    { targetAgent: "codex" },
  ].map((change, position) => ({
    body,
    position,
    messageId: String(position),
    state: "waiting",
    targetAgent: "claude",
    ...change,
  }));
  const { cards } = (await read()).queue;
  assert.deepEqual(
    cards.map((card) => card.targetAgent),
    ["claude", undefined, undefined, undefined, "codex"],
  );
  assert.equal(cards[0].sendable, undefined);
  assert.equal(cards[4].sendable, true);
});

test("a disappearing chat cannot regain an in-flight pick by returning under the same tab ID", async () => {
  const { agents, models, grid, host, row, inventory, send, sends } = fixture();
  await agents();
  host.onCall = async (method) => {
    if (method !== "agentSession.modelCatalog") return;
    inventory.agents = [];
    await grid.list({ fresh: true });
    inventory.agents = [row];
  };
  await assert.rejects(send(), { code: "conflict" });
  await assert.rejects(models("claude"), { code: "not_permitted" });
  assert.deepEqual(sends, []);
});

test("conflicting provider or host owners cannot authorize a local pick", async () => {
  for (const other of [{ agent: "claude" }, { hostId: "remote" }]) {
    const { agents, row, inventory, requests } = fixture();
    inventory.agents.push({ ...row, ...other, updatedAt: 2 });
    await assert.rejects(agents(), { code: "not_permitted" });
    assert.deepEqual(requests("status.get"), []);
  }
});

test("an implicit model must be the single verified default for a level or speed", async () => {
  const { send, sends, host } = fixture();
  const target = { agent: "claude", options: { effort: "extra" } };
  await send(target);
  assert.deepEqual(sends[0].targetSelection, target);
  host.catalog.models[0].isDefault = false;
  await assert.rejects(send(target), { code: "not_permitted" });
  host.catalog.models.forEach((row) => {
    row.isDefault = true;
  });
  await assert.rejects(send(target), { code: "not_permitted" });
  assert.equal(sends.length, 1);
});

test("a cancelled read and a response over the panel budget cannot leak catalog rows", async () => {
  const { host, models, grid } = fixture();
  const abort = new AbortController();
  host.onCall = (method) => {
    if (method === "agentSession.modelCatalog") abort.abort();
  };
  await assert.rejects(grid.picker({ id, action: "models", agent: "codex" }, abort.signal), {
    code: "cancelled",
  });
  host.catalog.models = Array.from({ length: 300 }, (_, i) => ({
    id: "m" + i,
    label: "Model",
    efforts: [],
    description: "가".repeat(1000),
  }));
  await assert.rejects(models("codex"), { code: "too_large" });
});
