import { assert, test } from "orca/testing";
import { createHash } from "node:crypto";
import { chmod, link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPreviews } from "./attachment-preview.mjs";
import { formatFile } from "./file-refs.mjs";

const dir = "/Orca Data/agent-session-attachments/2af2b111-1a90-47d1-8623-75040d70c478/";
const name = "메모 \"1\" 'a'.txt";
const path = dir + name;
const id = "visible_chat";
const caller = "panel-a";
const target = { runtimeId: "runtime-a", sessionId: "session-a", worktreeId: "tree-a" };
const scope = (epoch) =>
  createHash("sha256")
    .update(JSON.stringify([target.runtimeId, target.sessionId, epoch, target.worktreeId]))
    .digest("hex");
function chunk(text) {
  const data = Buffer.from(text);
  return {
    contentBase64: data.toString("base64"),
    size: data.length,
    bytesRead: data.length,
    eof: true,
  };
}

function fixture(launch, browser) {
  const state = { target, epoch: "a", reads: [], chunk: chunk("hello 한글\n<pre>") };
  const service = createPreviews(
    async (runtimeId, method, params) => {
      assert.equal(runtimeId, target.runtimeId);
      if (method === "agentSession.history")
        return { ok: true, page: { sessionId: target.sessionId, epoch: state.epoch } };
      assert.equal(method, "agentSessionAttachment.readTextChunk");
      state.reads.push(params);
      return state.chunk;
    },
    async (slot) => {
      assert.equal(slot, id);
      return state.target;
    },
    launch,
    browser,
  );
  const bind = service.bind(target, id, state.epoch);
  const entry = { role: "user", ...bind("문서\n " + formatFile(path), 1) };
  const page = { id, scope: scope(state.epoch), entries: [entry] };
  const { key } = entry.files[0];
  const read = (panel = caller) => service.read({ key }, undefined, panel);
  return { service, state, bind, entry, page, key, read };
}

test("only the granted panel can preview a canonical user upload, never a supplied path", async () => {
  const { service, state, bind, entry, page, key, read } = fixture();
  assert.deepEqual(entry, { role: "user", text: "문서", files: [{ name, key }] });
  assert.ok(/^[a-f0-9]{64}$/.test(key));
  assert.equal(bind(formatFile(path)).files[0].key, key);
  await assert.rejects(read(), { code: "not_permitted" });
  service.grant(caller, { ...page, entries: [{ ...entry, role: "assistant" }] });
  await assert.rejects(read(), { code: "not_permitted" });
  service.grant(caller, page);
  await assert.rejects(read("panel-b"), { code: "not_permitted" });
  await assert.rejects(service.read({ key, path }, undefined, caller), { code: "invalid_params" });
  await assert.rejects(service.read({ key: path }, undefined, caller), { code: "not_permitted" });
  assert.deepEqual(state.reads, []);
  assert.deepEqual(await read(), { text: "hello 한글\n<pre>" });
  assert.deepEqual(state.reads, [{ path, offset: 0, length: 256 * 1024 }]);
});

test("opening a draft copy needs this session, a committed upload and its panel, and never sends", async () => {
  const previous = process.env.ORCA_USER_DATA_PATH;
  const profile = await realpath(await mkdtemp(join(tmpdir(), "grid-draft-open-")));
  const folder = join(profile, "agent-session-attachments", "2af2b111-1a90-47d1-8623-75040d70c478");
  const launches = [];
  const { service, state, page } = fixture(async (args) => launches.push(args));
  try {
    process.env.ORCA_USER_DATA_PATH = profile;
    await mkdir(folder, { recursive: true });
    const path = join(folder, "draft.docx");
    await writeFile(path, "PK\x03\x04\0");
    const input = { id, scope: page.scope, token: "draft-token", destination: "system" };
    const resolve = (slot, owner, panel, tokens) => {
      if (slot !== id || owner !== target || panel !== caller || tokens[0] !== input.token)
        throw Error("not_permitted");
      return [{ path }];
    };
    const run = (fields = {}, panel = caller) =>
      service.draftAction({ ...input, ...fields }, undefined, panel, resolve);
    await assert.rejects(run({ path }), { code: "invalid_params" });
    await assert.rejects(run({ destination: "side" }), { code: "invalid_params" });
    await assert.rejects(run({ token: "other" }), /not_permitted/);
    await assert.rejects(run({}, "other"), /not_permitted/);
    state.epoch = "new";
    await assert.rejects(run(), { code: "conflict" });
    state.epoch = "a";
    assert.equal(launches.length, 0);
    assert.deepEqual(await run(), { opened: true });
    await run({ destination: "finder" });
    assert.deepEqual(launches, [[path], ["-R", path]]);
    assert.deepEqual(state.reads, []);
  } finally {
    if (previous === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = previous;
    await rm(profile, { recursive: true, force: true });
  }
});

test("a new target or history epoch invalidates previews, including earlier pages", async () => {
  const { service, state, page, read } = fixture();
  service.grant(caller, { ...page, entries: [] });
  service.grant(caller, page, true);
  service.grant(caller, { ...page, entries: [] });
  await read();
  for (const field of Object.keys(target)) {
    state.target = { ...target, [field]: "other" };
    await assert.rejects(read(), { code: "conflict" });
  }
  state.target = target;
  state.epoch = "b";
  await assert.rejects(read(), { code: "conflict" });
  service.grant(caller, { ...page, scope: scope("b") });
  service.grant(caller, page, true);
  await assert.rejects(read(), { code: "not_permitted" });
  assert.equal(state.reads.length, 1);
});

test("uploaded documents get a scoped key without permission to read text", async () => {
  const { service, state, bind, page } = fixture();
  for (const name of [
    "한글 문서.docx",
    "자료.PDF",
    "사진.png",
    "영상.mov",
    "압축.zip",
    "발표.pptx",
  ]) {
    const entry = { role: "user", ...bind(formatFile(dir + name)) };
    const [{ key }] = entry.files;
    assert.match(key, /^[a-f0-9]{64}$/);
    service.grant(caller, { ...page, entries: [entry] });
    await assert.rejects(service.read({ key }, undefined, caller), { code: "not_permitted" });
    assert.deepEqual(state.reads, []);
  }
});

test("uploaded office files and PDFs open only under the current panel, profile and session", async () => {
  const previous = process.env.ORCA_USER_DATA_PATH;
  const profile = await realpath(await mkdtemp(join(tmpdir(), "grid-attachments-")));
  const folder = join(profile, "agent-session-attachments", "2af2b111-1a90-47d1-8623-75040d70c478");
  const launches = [];
  const { service, state, bind, page } = fixture(async (args) => launches.push(args));
  try {
    process.env.ORCA_USER_DATA_PATH = profile;
    await mkdir(folder, { recursive: true });
    for (const name of ["문서 \"1\" 'a'.docx", "과거 자료.PDF"]) {
      const path = join(folder, name);
      await writeFile(path, name.endsWith(".PDF") ? "%PDF-1.7" : "PK\x03\x04\0");
      const file = await realpath(path);
      const entry = { role: "user", ...bind(formatFile(path)) };
      const [{ key }] = entry.files;
      const action = (destination, panel = caller) =>
        service.action({ key, destination }, undefined, panel);
      service.grant(caller, { ...page, entries: [] });
      await assert.rejects(action("system"), { code: "not_permitted" });
      service.grant(caller, { ...page, entries: [entry] }, true);
      await assert.rejects(action("system", "other"), { code: "not_permitted" });
      assert.deepEqual(await action("info"), { path: file, system: true, html: false });
      const side = await action("side");
      assert.equal(side.kind, "unsupported");
      assert.equal(side.reason, "binary");
      assert.equal(side.path.normalize(), name);
      assert.equal(JSON.stringify(side).includes(profile), false);
      assert.equal(side.revision, undefined);
      await action("system");
      await action("finder");
      assert.deepEqual(launches.splice(0), [[file], ["-R", file]]);
      state.epoch = "changed";
      await assert.rejects(action("system"), { code: "conflict" });
      state.epoch = "a";
      await chmod(path, 0o700);
      await action("system");
      assert.deepEqual(launches.splice(0), [[file]]);
      await chmod(path, 0o600);
      await link(path, path + ".hard");
      await assert.rejects(action("system"), { code: "not_permitted" });
      const alias = path + ".docx";
      await symlink(path, alias);
      const linkEntry = { role: "user", ...bind(formatFile(alias)) };
      service.grant(caller, { ...page, entries: [linkEntry] });
      await assert.rejects(
        service.action({ key: linkEntry.files[0].key, destination: "system" }, undefined, caller),
        { code: "not_permitted" },
      );
      assert.deepEqual(launches, []);
    }
    assert.deepEqual(state.reads, []);
  } finally {
    if (previous === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = previous;
    await rm(profile, { recursive: true, force: true });
  }
});

test("stored pages open only through the visible Grid browser and never trust the name alone", async () => {
  const previous = process.env.ORCA_USER_DATA_PATH;
  const profile = await realpath(await mkdtemp(join(tmpdir(), "grid-pages-")));
  const folder = join(profile, "agent-session-attachments", "2af2b111-1a90-47d1-8623-75040d70c478");
  const tabs = [];
  const { service, bind, page } = fixture(undefined, {
    gridWorkspace: async () => "grid",
    cli: async (args) => {
      tabs.push(args);
      return { browserPageId: "tab" };
    },
  });
  try {
    process.env.ORCA_USER_DATA_PATH = profile;
    await mkdir(folder, { recursive: true });
    for (const name of ["page (draft).html", "page.htm", "page.txt"]) {
      const path = join(folder, name);
      await writeFile(path, "<title>hi</title>");
      const entry = { role: "user", ...bind(formatFile(path)) };
      const [{ key }] = entry.files;
      service.grant(caller, { ...page, entries: [entry] });
      const open = () => service.action({ key, destination: "browser" }, undefined, caller);
      if (name.endsWith(".txt")) {
        await assert.rejects(open(), { code: "not_permitted" });
      } else {
        await open();
        const [verb, action, flag, owner, url, split, side] = tabs.pop();
        assert.deepEqual(
          [verb, action, flag, owner, split, side],
          ["tab", "create", "--worktree", "id:grid", "--split", "right"],
        );
        assert.equal(decodeURI(url), "--url=file://" + path);
      }
    }
    assert.equal(tabs.length, 0);
  } finally {
    if (previous === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = previous;
    await rm(profile, { recursive: true, force: true });
  }
});

test("new file types have actions but sensitive names and invalid text stay out of the panel", async () => {
  const { service, state, bind, page, read } = fixture();
  for (const file of ["photo.png", "archive.zip", "paper.docm", "NEWDATA", "unknown.xyz"])
    assert.match(bind(formatFile(dir + file)).files[0].key, /^[a-f0-9]{64}$/);
  for (const file of ["private.key", "id_rsa", ".env.local", "auth.json"])
    assert.deepEqual(bind(formatFile(dir + file)).files, [{ name: file, key: "" }]);
  for (const value of ["@/tmp/test.txt", "see " + formatFile(path), formatFile(dir + "../x.txt")])
    assert.deepEqual(bind(value), { text: value, files: [] });
  service.grant(caller, page);
  for (const data of [chunk("a\0b"), chunk([255]), { ...chunk("a"), eof: false }, {}]) {
    state.chunk = data;
    await assert.rejects(read(), { code: "not_permitted" });
  }
  state.chunk = { size: 256 * 1024 + 1 };
  await assert.rejects(read(), { code: "too_large" });
  state.chunk = chunk("");
  assert.deepEqual(await read(), { text: "" });
});

test("revoking a grant during a pending read discards the result", async () => {
  const { service, state, page, read } = fixture();
  service.grant(caller, page);
  let finish;
  state.chunk = new Promise((resolve) => (finish = resolve));
  const pending = read();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.reads.length, 1);
  service.grant(caller, { ...page, entries: [] });
  finish(chunk("revoked"));
  await assert.rejects(pending, { code: "not_permitted" });
});

test("file menus require the granted attachment, panel and profile, never an input path", async () => {
  const { service, state, key, page } = fixture();
  service.grant(caller, page);
  await assert.rejects(service.action({ key, destination: "info" }, undefined, "another"), {
    code: "not_permitted",
  });
  await assert.rejects(
    service.action({ key, destination: "info", path: "other.txt" }, undefined, caller),
    { code: "invalid_params" },
  );
  await assert.rejects(service.action({ key, destination: "editor" }, undefined, caller), {
    code: "invalid_params",
  });
  await assert.rejects(service.action({ key, destination: "info" }, undefined, caller), {
    code: "not_permitted",
  });
  assert.deepEqual(state.reads, []);
});
