import { assert, test } from "orca/testing";
import { createHash } from "node:crypto";
import { createGrid } from "./grid.mjs";

const id = "test-chat";
const sessionId = "native-test";
const panel = "panel-a";
const file = "demo.html";
const itemId = "reply";
const source = "assets/테스트.png";
const html = '<img src="' + source + '"><script>window.example = true</script>';
const hash = (value) => createHash("sha256").update(value).digest("hex");
const revision = (value) => hash(value).slice(0, 32);
function image(extra = 0) {
  const bytes = Buffer.concat([
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDmUAAAAASUVORK5CYII=",
      "base64",
    ),
    Buffer.alloc(extra),
  ]);
  return {
    ok: true,
    revision: revision(bytes),
    offset: 0,
    sizeBytes: bytes.length,
    mimeType: "image/png",
    base64: bytes.toString("base64"),
  };
}

async function fixture(document = html, asset = image()) {
  const h = hash(sessionId);
  const leaf = [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
  const agent = {
    hostId: "local",
    worktreeId: "source",
    kind: "chat",
    agent: "codex",
    orcaSessionId: id,
    paneKey: "structured-agent-session-" + sessionId + ":" + leaf,
  };
  const row = {
    itemId,
    sequence: 1,
    revision: 3,
    body: {
      kind: "message",
      role: "assistant",
      blocks: [{ type: "text", text: '::orca-visual{file="demo.html"}' }],
    },
  };
  const state = {
    agent,
    document,
    asset,
    images: [],
    lists: 0,
    documents: 0,
    page: { sessionId, epoch: "epoch-a", working: false, fence: 3, items: [row] },
  };
  const grid = createGrid(
    async () => {
      state.lists++;
      return { agents: [agent], runtimeId: "runtime" };
    },
    async (owner, method, params) => {
      assert.equal(owner, "runtime");
      assert.equal(params.sessionId, sessionId);
      if (method === "agentSession.history") return { ok: true, page: state.page };
      if (method === "agentSession.readVisual") {
        state.documents++;
        assert.deepEqual(params, { sessionId, file });
        return {
          ok: true,
          html: state.document,
          revision: revision(state.document),
          sizeBytes: Buffer.byteLength(state.document),
          path: "/private/host-only/demo.html",
        };
      }
      assert.equal(method, "agentSession.readVisualImage");
      state.images.push(params);
      return typeof state.asset === "function" ? state.asset(params) : state.asset;
    },
  );
  const grant = (caller = panel) => grid.read({ id }, undefined, caller);
  const { scope } = await grant();
  const read = (fields = {}, caller = panel, signal) =>
    grid.visual({ id, scope, file, itemId, offset: 0, ...fields }, signal, caller);
  return { state, read, grant, grid, row };
}

test("scratch-scoped images are substituted once per URL, including CSS, with a composed digest", async () => {
  const sourceHtml = html + '<style>div{background:url("' + source + '")}</style>';
  const { state, read } = await fixture(sourceHtml);
  const result = await read();
  const expected = sourceHtml.replaceAll(source, "data:image/png;base64," + state.asset.base64);
  assert.deepEqual(result, {
    isolated: true,
    revision: revision(expected),
    offset: 0,
    total: expected.length,
    content: expected,
  });
  assert.deepEqual(state.images, [
    { src: source, sessionId, sharedCopy: true, maxBytes: 8 * 1024 * 1024 },
  ]);
});

test("image refusals remain isolated and cannot leak a host path or accept panel paths", async () => {
  const { state, read } = await fixture('<img src="/outside/secret.png"><script>test()</script>', {
    ok: false,
    error: "denied",
  });
  for (const invalid of [{ src: "/secret.png" }, { sharedCopy: false }, { scratchFolder: "other" }])
    await assert.rejects(read(invalid), { code: "invalid_params" });
  assert.deepEqual(state.images, []);
  const result = await read();
  assert.equal(result.isolated, true);
  assert.equal(state.images[0].sharedCopy, true);
  assert.match(result.content, /data:image\/svg\+xml/);
  assert.doesNotMatch(JSON.stringify(result), /\/outside\/|host-only/);
  assert.equal(result.revision, revision(result.content));
});

test("ordinary pages never request image paths for remote links, comments, inline data or text", async () => {
  const document =
    '<img src="data:image/png;base64,YQ=="><img src="https://example.test/a.png">' +
    '<!-- <img src="hidden.png"> --><a href="a.png">assets/file.png</a>';
  const { state, read } = await fixture(document);
  assert.deepEqual(await read(), {
    content: document,
    total: document.length,
    revision: revision(document),
    offset: 0,
  });
  assert.deepEqual(state.images, []);
});

test("composed continuations reuse exact verified bytes and avoid per-part inventories", async () => {
  const { state, read } = await fixture(html, image(720000));
  const before = state.lists;
  const first = await read();
  assert.equal(first.isolated, true);
  assert.ok(first.total > 512 * 1024);
  let content = first.content;
  while (content.length < first.total) {
    const part = await read({ offset: content.length, revision: first.revision });
    assert.equal(part.isolated, true);
    assert.equal(part.offset, content.length);
    assert.equal(part.revision, first.revision);
    assert.ok(part.content.length > 0 && part.content.length <= 120000);
    content += part.content;
  }
  assert.equal(revision(content), first.revision);
  assert.equal(state.images.length, 1);
  assert.equal(state.documents, 1);
  assert.ok(state.lists - before <= 4);
});

test("a cached composition is panel, grant, file, item and revision bound", async () => {
  const { state, read, grant, row } = await fixture(html, image(240000));
  const first = await read();
  const next = { offset: first.content.length, revision: first.revision };
  await grant("panel-b");
  await assert.rejects(read(next, "panel-b"));
  for (const fields of [
    { itemId: "other" },
    { file: "other.html" },
    { scope: "a".repeat(64) },
    { id: "other-session" },
    { revision: "f".repeat(32) },
  ])
    await assert.rejects(read({ ...next, ...fields }));
  state.page.items = [];
  await grant();
  await assert.rejects(read(next), { code: "not_permitted" });
  state.page.items = [row];
  await grant();
  await assert.rejects(read(next));
  assert.equal(state.images.length, 1);
});

test("a revoked panel stops image loading; a new epoch or owner cannot finish a transfer", async () => {
  for (const change of ["revoke", "owner", "clear"]) {
    const { state, read, grant, grid } = await fixture(html, image(120000));
    if (change === "revoke") {
      let finish;
      state.asset = new Promise((resolve) => {
        finish = resolve;
      });
      const pending = read();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(state.images.length, 1);
      state.page.items = [];
      await grant();
      finish(image());
      await assert.rejects(pending, { code: "not_permitted" });
      continue;
    }
    const first = await read();
    if (change === "owner") {
      state.agent.worktreeId = "another";
      await grid.list({ fresh: true });
    } else state.page.epoch = "new";
    await assert.rejects(read({ offset: first.content.length, revision: first.revision }));
  }
});

test("an expired transfer cannot silently reassemble different images on a continuation", async (t) => {
  const { state, read } = await fixture(html, image(120000));
  const first = await read();
  const later = Date.now() + 61000;
  t.mock.method(Date, "now", () => later);
  await assert.rejects(read({ offset: first.content.length, revision: first.revision }));
  assert.equal(state.images.length, 1);
});

test("a paced image transfer can exceed thirty seconds while its chunks keep progressing", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { state, read } = await fixture(html, image(300000));
  const first = await read();
  let offset = first.content.length;
  while (offset < first.total) {
    now += 20000;
    const next = await read({ offset, revision: first.revision });
    assert.equal(next.isolated, true);
    offset += next.content.length;
  }
  assert.equal(offset, first.total);
  assert.equal(state.images.length, 1);
});
