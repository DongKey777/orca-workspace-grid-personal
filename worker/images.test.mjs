import { test } from "node:test";
import assert from "node:assert/strict";
import { imageService } from "./images.mjs";

const first =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1XcAAAAASUVORK5CYII=";
const target = { runtimeId: "host", worktreeId: "work", sessionId: "native" };
const id = "chat",
  panel = "panel";
const preview = (content) => ({ mimeType: "image/png", isImage: true, isBinary: true, content });
function fixture(store, where = target, chat = id) {
  const calls = [];
  const host = { response: preview(first), target: where };
  const api = imageService(
    async (_, method, params) => {
      assert.equal(method, "files.readChatImage");
      calls.push(params.path);
      if (!host.response)
        throw Object.assign(new Error("sensitive path"), { code: "action_failed" });
      return typeof host.response === "function" ? host.response() : host.response;
    },
    async () => (typeof host.target === "function" ? host.target() : host.target),
    store,
  );
  function row(
    itemId,
    path = "/work/tmp/image.png",
    revision = 1,
    epoch = "epoch",
    url,
    transient,
  ) {
    const bind = api.bind(where, chat, epoch, transient);
    return { itemId, images: [bind({ path, url }, { itemId, revision })] };
  }
  function grant(entries, earlier = false, scope = "epoch", queue = []) {
    api.grant(panel, { id: chat, scope, entries, queue: { cards: queue } }, earlier);
  }
  function read(row, offset = 0, digest, caller = panel, options = {}) {
    const { signal, fresh } = options;
    return api.read({ key: row.images[0].key, offset, digest, fresh }, signal, caller);
  }
  return { row, grant, read, host, calls, api };
}

function archive() {
  const data = new Map();
  return {
    data,
    get: async (key) => data.get(key),
    put: async (key, value) => data.set(key, value),
    remove: async (key) => data.delete(key),
  };
}

test("a restarted runtime restores only the granted local history revision", async () => {
  const store = archive();
  const prior = fixture(store);
  const original = prior.row("pasted");
  prior.grant([original]);
  const image = await prior.read(original);
  assert.equal(store.data.size, 1);
  const [[key, saved]] = store.data;
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.deepEqual(saved, { type: image.type, content: image.content });

  const current = fixture(store, { ...target, runtimeId: "restart" });
  const restored = current.row("pasted");
  current.host.response = null;
  await assert.rejects(current.read(restored), { code: "not_permitted" });
  current.grant([restored]);
  await assert.rejects(current.read(original), { code: "not_permitted" });
  assert.equal((await current.read(restored)).content, first);
  assert.deepEqual(current.calls, []);
  for (const changed of [
    current.row("other"),
    current.row("pasted", "/elsewhere/image.png"),
    current.row("pasted", undefined, 2),
    current.row("pasted", undefined, 1, "new-epoch"),
  ]) {
    current.grant([changed]);
    await assert.rejects(current.read(changed), { message: "image_unavailable" });
  }
  for (const session of [
    fixture(store, target, "other-chat"),
    fixture(store, { ...target, sessionId: "other-session" }),
    fixture(store, { ...target, worktreeId: "other-worktree" }),
    fixture(store, { ...target, hostId: "remote" }),
  ]) {
    const row = session.row("pasted");
    session.host.response = null;
    session.grant([row]);
    await assert.rejects(session.read(row));
  }
});

test("queued, embedded and incomplete references never touch persistent storage", async () => {
  const store = archive();
  const reads = [];
  store.get = async (key) => reads.push(key);
  const { row, grant, read } = fixture(store);
  const queue = row("queued", undefined, 1, "epoch", undefined, true);
  const items = [
    row("embedded", undefined, 1, "epoch", "data:image/png;base64," + first),
    row("missing-epoch", undefined, 1, ""),
    row("missing-revision", undefined, null),
    row(undefined),
  ];
  grant(items, false, "epoch", [{ imageRefs: queue.images }]);
  for (const item of [...items, queue]) assert.equal((await read(item)).content, first);
  assert.deepEqual(reads, []);
  assert.equal(store.data.size, 0);
});

test("a JPEG labeled PNG by Orca opens on first read, retry and restart", async () => {
  const jpeg =
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z";
  const store = archive();
  const { row, grant, read, host, calls } = fixture(store);
  const item = row("view");
  grant([item]);
  host.response = preview(jpeg);
  const image = await read(item);
  assert.equal(image.type, "image/jpeg");
  assert.equal(image.content, jpeg);
  assert.deepEqual(await read(item, 0, undefined, panel, { fresh: true }), image);
  assert.equal(calls.length, 2);

  const next = fixture(store);
  const restored = next.row("view");
  next.grant([restored]);
  next.host.response = null;
  const cached = await next.read(restored);
  assert.equal(cached.type, "image/jpeg");
  assert.equal(cached.content, jpeg);
});

test("only supported host rasters can override a mismatched image label", async () => {
  const { row, grant, read, host } = fixture();
  const item = row("view");
  const inline = row("inline", null, 1, "epoch", "data:image/jpeg;base64," + first);
  grant([item, inline]);
  await assert.rejects(read(inline), { code: "unavailable" });
  host.response = { ...preview(first), mimeType: "image/svg+xml" };
  await assert.rejects(read(item), { code: "unavailable" });
  host.response = preview(Buffer.from("ffd8ff", "hex").toString("base64"));
  await assert.rejects(read(item));
  const oversized = Buffer.from(first, "base64");
  oversized.writeUInt32BE(32769, 16);
  host.response = { ...preview(oversized.toString("base64")), mimeType: "image/jpeg" };
  await assert.rejects(read(item), { code: "too_large" });
});

test("manual retry replaces a failed decode in both memory and the next runtime", async () => {
  const store = archive();
  const { row, grant, read, host, calls } = fixture(store);
  const item = row("retry");
  grant([item]);
  const truncated = Buffer.from(first, "base64").subarray(0, 24).toString("base64");
  host.response = preview(truncated);
  assert.equal((await read(item)).content, truncated);
  host.response = preview(first);
  const retry = () => read(item, 0, undefined, panel, { fresh: true });
  for (const image of await Promise.all([retry(), retry()])) assert.equal(image.content, first);
  host.response = null;
  assert.equal((await read(item)).content, first);
  assert.equal(calls.length, 2);
  const next = fixture(store);
  const reopened = next.row("retry");
  next.grant([reopened]);
  next.host.response = null;
  assert.equal((await next.read(reopened)).content, first);
  await assert.rejects(read(item, 0, undefined, panel, { fresh: "yes" }), {
    code: "invalid_params",
  });
});

test("a hidden tile can finish caching a shared read but cannot receive its contents", async () => {
  const store = archive();
  const { row, grant, read, host, calls } = fixture(store);
  const item = row("closing");
  grant([item]);
  const controller = new AbortController();
  host.response = () => {
    controller.abort();
    return preview(first);
  };
  await assert.rejects(read(item, 0, undefined, panel, controller), { code: "cancelled" });
  host.response = null;
  assert.equal((await read(item)).content, first);
  assert.equal(calls.length, 1);
  assert.equal(store.data.size, 1);
});

test("a pending host response cannot repopulate an opted-out cache", async () => {
  const store = archive();
  const { api, row, grant, read, host } = fixture(store);
  const item = row("pending");
  grant([item]);
  host.response = () => {
    api.clear();
    return preview(first);
  };
  await assert.rejects(read(item), { code: "cancelled" });
  host.response = null;
  await assert.rejects(read(item), { message: "image_unavailable" });
  assert.equal(store.data.size, 0);
});

test("one pane leaving a shared read does not revoke the other pane's delivery", async () => {
  const { api, row, grant, read, host, calls } = fixture(archive());
  const item = row("sharing");
  grant([item]);
  api.grant("remaining", { id, scope: "epoch", entries: [item] });
  const pending = Promise.withResolvers();
  host.response = pending.promise;
  const closed = read(item);
  const visible = read(item, 0, undefined, "remaining");
  await new Promise(setImmediate);
  grant([]);
  pending.resolve(preview(first));
  await assert.rejects(closed, { code: "cancelled" });
  assert.equal((await visible).content, first);
  assert.equal(calls.length, 1);
});

test("clearing recent previews preserves an active transfer, never a new head", async () => {
  const { api, row, grant, read, host } = fixture();
  const item = row("large");
  grant([item]);
  const big = Buffer.concat([Buffer.from(first, "base64"), Buffer.alloc(450000)]).toString(
    "base64",
  );
  host.response = preview(big);
  const head = await read(item);
  host.response = null;
  api.clear();
  await assert.rejects(read(item), { message: "image_unavailable" });
  await assert.rejects(read(item, head.content.length, head.digest, panel, { fresh: true }), {
    code: "invalid_params",
  });
  const tail = await read(item, head.content.length, head.digest);
  assert.ok(head.content + tail.content === big);
  await assert.rejects(read(item), { message: "image_unavailable" });
});

test("a revoked grant or changed target blocks a pending restore and its file action", async () => {
  const store = archive();
  const { row, grant, read, host, api } = fixture(store);
  const item = row("stale");
  grant([item]);
  const key = item.images[0].key;
  const file = api.file(key, panel);
  store.get = async () => {
    grant([]);
    return { type: "image/png", content: first };
  };
  await assert.rejects(read(item), { code: "cancelled" });
  assert.throws(file.check, { code: "not_permitted" });
  await assert.rejects(read(item, 0, undefined, panel, { fresh: true }), {
    code: "not_permitted",
    message: "image_reference_expired",
  });
  grant([item]);
  store.get = async () => {
    host.target = { ...target, runtimeId: "replaced" };
    return { type: "image/png", content: first };
  };
  await assert.rejects(read(item), { code: "conflict" });
  store.get = async () => undefined;
  host.target = { ...target, generation: 2 };
  await assert.rejects(read(item), { code: "conflict" });
});

test("malformed cached bytes fall back to the source and backend errors hide paths", async () => {
  const store = archive();
  const invalid = [
    { type: "image/png", content: "bm90IGFuIGltYWdl" },
    { type: "image/svg+xml", content: first },
    { type: "image/jpeg", content: first },
    { type: "image/png", content: first, digest: "0".repeat(64) },
  ];
  const { row, grant, read, host, calls } = fixture(store);
  for (const [i, bytes] of invalid.entries()) {
    store.get = async () => bytes;
    const item = row("invalid-" + i);
    grant([item]);
    assert.equal((await read(item)).content, first);
  }
  assert.equal(calls.length, invalid.length);
  const broken = async () => {
    throw new Error("/private/image.png");
  };
  store.get = store.put = store.remove = broken;
  const item = row("store-failed");
  grant([item]);
  assert.equal((await read(item)).content, first);
  host.response = broken;
  await assert.rejects(read(item, 0, undefined, panel, { fresh: true }), {
    code: "action_failed",
    message: "image_unavailable",
  });
  host.target = () => {
    throw Object.assign(Error("/private/worktree"), { code: "not_permitted" });
  };
  await assert.rejects(read(item), { code: "not_permitted", message: "not_permitted" });
});

test("the same viewed image survives local cleanup, without crossing panel, item or epoch", async () => {
  const { row, grant, read, host, calls } = fixture();
  const original = row("view");
  grant([original]);
  assert.equal((await read(original)).content, first);
  host.response = null;
  const next = row("view");
  grant([next]);
  assert.equal((await read(next)).content, first);
  assert.equal(calls.length, 1);
  await assert.rejects(read(next, 0, undefined, "other"), { code: "not_permitted" });
  const replacement = row("new");
  const edited = row("view", undefined, 2);
  grant([replacement, edited]);
  for (const item of [replacement, edited])
    await assert.rejects(read(item), { code: "action_failed", message: "image_unavailable" });
  const reset = row("view", undefined, 1, "next");
  grant([reset], false, "next");
  await assert.rejects(read(next), { code: "not_permitted" });
  await assert.rejects(read(reset), { code: "action_failed" });
});

test("native embedded raster data takes precedence over an expired path, never a web URL", async () => {
  const { row, grant, read, host, calls } = fixture();
  host.response = null;
  const cached = row("cached", undefined, 1, "epoch", "data:image/png;base64," + first);
  const ordinary = row("plain", undefined, 1, "epoch", "https://invalid.example/picture");
  grant([cached, ordinary]);
  assert.equal((await read(cached)).content, first);
  assert.equal(calls.length, 0);
  await assert.rejects(read(ordinary), { message: "image_unavailable" });
  assert.deepEqual(calls, ["/work/tmp/image.png"]);
});

test("sliding an expanded history preserves the still-visible prefix only", async () => {
  const { row, grant, read } = fixture();
  const [one, two, three, four, five, six] = [1, 2, 3, 4, 5, 6].map((i) => row("item" + i));
  grant([three, four]);
  grant([one, two], true);
  grant([four, five]);
  for (const item of [one, two, three, four, five]) assert.equal((await read(item)).content, first);
  grant([six]);
  await assert.rejects(read(three), { code: "not_permitted" });
  await assert.rejects(read(one), { code: "not_permitted" });
  grant([one], true, "old-epoch");
  await assert.rejects(read(one), { code: "not_permitted" });
  grant([five, six]);
  grant([six]);
  await assert.rejects(read(five), { code: "not_permitted" });
});

test("six simultaneous large images keep complete digest-bound transfers while the cache churns", async () => {
  const { row, grant, read, host, calls } = fixture();
  const rows = Array.from({ length: 6 }, (_, i) => row("image" + i));
  const big = Buffer.concat([Buffer.from(first, "base64"), Buffer.alloc(4250000)]).toString(
    "base64",
  );
  host.response = preview(big);
  grant(rows);
  const heads = await Promise.all(rows.map((item) => read(item)));
  host.response = null;
  for (const [i, head] of heads.entries()) {
    let content = head.content;
    while (content.length < head.total)
      content += (await read(rows[i], content.length, head.digest)).content;
    assert.equal(content.length, big.length);
    assert.ok(content === big);
  }
  assert.equal(calls.length, 6);
  await assert.rejects(read(rows[0]), { code: "action_failed" });
});

test("recent images evict the oldest entries and stale access never releases cached bytes", async () => {
  const { row, grant, read, host, calls } = fixture();
  const rows = Array.from({ length: 101 }, (_, i) => row("image" + i));
  grant(rows);
  for (const r of rows) await read(r);
  assert.equal(calls.length, 101);
  host.response = null;
  await assert.rejects(read(rows[0]), { message: "image_unavailable" });
  assert.equal((await read(rows[1])).content, first);
  host.target = { ...target, worktreeId: "other" };
  await assert.rejects(read(rows[1]), { code: "conflict" });
});

test("images from deep history stay readable while the live tail advances", async () => {
  const { row, grant, read } = fixture();
  const textPage = (start) =>
    Array.from({ length: 50 }, (_, i) => ({ itemId: "row-" + (start + i) }));
  grant(textPage(4200));
  for (let start = 4150; start > 0; start -= 50) grant(textPage(start), true);
  const oldest = row("oldest");
  grant([oldest], true);
  assert.equal((await read(oldest)).content, first);
  grant(textPage(4201));
  assert.equal((await read(oldest)).content, first);
  grant(textPage(9000));
  await assert.rejects(read(oldest), { code: "not_permitted" });
});
