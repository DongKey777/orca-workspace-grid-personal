import { assert, test } from "orca/testing";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createGrid } from "./grid.mjs";
import {
  defaultAppLocationArgs,
  fileSystemAction,
  openChatFile,
  parseFileLink,
} from "./file-open.mjs";
import { readSideFile } from "./side-file.mjs";

const id = "visible_chat";
const sessionId = "native_chat";
const h = createHash("sha256").update(sessionId).digest("hex");
const leaf = [
  h.slice(0, 8),
  h.slice(8, 12),
  "4" + h.slice(13, 16),
  "a" + h.slice(17, 20),
  h.slice(20, 32),
].join("-");

async function workspaceChunk(root, selector, args) {
  assert.equal(args.worktree, selector);
  const data = await readFile(join(root, args.relativePath));
  const part = data.subarray(args.offset, args.offset + args.length);
  return { contentBase64: part.toString("base64"), bytesRead: part.length, eof: args.offset + part.length >= data.length };
}

async function fixture(run, mode = "git") {
  const base = await realpath(await mkdtemp(join(tmpdir(), "grid-files-")));
  try {
    const root = join(base, "project");
    await mkdir(root);
    await writeFile(join(root, "a b.md"), "sample");
    const worktreeId =
      mode === "folder"
        ? "folder:group-folder"
        : "repo::" + root + (mode === "instance" ? "::workspace:" + randomUUID() : "");
    const row = {
      kind: "chat",
      paneKey: "structured-agent-session-" + sessionId + ":" + leaf,
      hostId: "local",
      orcaSessionId: id,
      worktreeId,
    };
    const agents = [row];
    const page = { sessionId, epoch: "a", items: [], fence: 1 };
    const worktree = { id: worktreeId, path: root, hostId: "local" };
    if (mode === "git") worktree.identity = { key: "wt2:local:checkout", executionHostId: "local" };
    const calls = [];
    const result = { opened: true, worktree: worktreeId, browserPageId: "page-a" };
    const native = async (owner, method, args) => {
      assert.equal(owner, "runtime");
      if (method === "files.readChunk") {
        const selector = worktree.identity ? "identity:" + worktree.identity.key : "id:" + worktree.id;
        const chunk = await workspaceChunk(root, selector, args);
        return result.onReadChunk ? result.onReadChunk(chunk, args) : chunk;
      }
      if (method === "files.writeIfUnchanged") {
        calls.push(["write", args]);
        return result.write(args);
      }
      assert.equal(method, "agentSession.history");
      assert.equal(args.sessionId, sessionId);
      await result.onHistory?.();
      return { ok: true, page };
    };
    const cli = async (args) => {
      calls.push(args);
      if (args[0] === "worktree") {
        assert.deepEqual(args, ["worktree", "show", "--worktree", "id:" + worktreeId]);
        return { worktree };
      }
      if (args[0] === "tab") return { browserPageId: result.browserPageId };
      assert.deepEqual(args.slice(0, 2), ["file", "open"]);
      return { relativePath: args[4].slice(7), ...result };
    };
    const grid = createGrid(
      async (args) => {
        assert.deepEqual(args, ["list"]);
        return { agents, runtimeId: "runtime" };
      },
      native,
      undefined,
      cli,
      () => result.gridWorkspace?.(),
    );
    const { scope } = await grid.read({ id });
    const open = (href, fields, signal) => grid.openFile({ id, scope, href, ...fields }, signal);
    const action = (
      destination,
      href,
      signal,
      launch = async (args) => calls.push(["launch", ...args]),
    ) =>
      openChatFile(
        { id, scope, href, destination },
        signal,
        async (requestId, current, fresh) => {
          assert.equal(requestId, id);
          assert.equal(current, signal);
          assert.equal(fresh, true);
          return { runtimeId: "runtime", sessionId, worktreeId: row.worktreeId };
        },
        native,
        cli,
        { gridWorkspace: async () => result.workspaces?.shift() ?? "folder:Grid", launch },
      );
    await run({ root, base, open, action, calls, agents, page, worktree, result, grid, scope });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

test("file links retain Korean, spaces, fragments and one-based positions", () => {
  assert.deepEqual(parseFileLink("~/문서/a%20b.ts:12:5", "/home"), {
    path: "/home/문서/a b.ts",
    line: 12,
    column: 5,
  });
  assert.deepEqual(parseFileLink("file:///src/%ED%95%9C%23.ts#L12C4"), {
    path: "/src/한#.ts",
    line: 12,
    column: 4,
  });
  assert.deepEqual(parseFileLink("sandbox:/src/한%20글.ts#L12C4"), {
    path: "/src/한 글.ts",
    line: 12,
    column: 4,
  });
  assert.deepEqual(parseFileLink("README.md#L12-L15"), { path: "README.md", line: 12 });
  assert.deepEqual(parseFileLink("src/a.ts:3"), { path: "src/a.ts", line: 3 });
});

test("file locations are carried only to macOS default editors supporting --goto", () =>
  fixture(async ({ action, root }) => {
    const path = join(root, "a b.md");
    const invocations = [];
    const launch = async (args, _signal, location) => invocations.push([args, location]);
    await action("system", "a b.md#L9C3-L12C5", undefined, launch);
    await action("finder", "a b.md#L9C3", undefined, launch);
    assert.deepEqual(invocations, [
      [[path], { line: 9, column: 3 }],
      [["-R", path], undefined],
    ]);
    for (const app of [
      "Cursor.app",
      "Visual Studio Code.app",
      "Visual Studio Code - Insiders.app",
    ]) {
      const name = "/Applications/" + app;
      assert.deepEqual(defaultAppLocationArgs(name, path, { line: 9, column: 3 }), [
        "-n",
        "-g",
        "-a",
        name,
        "--args",
        "--goto",
        path + ":9:3",
      ]);
      assert.equal(defaultAppLocationArgs(name, path, { line: 9 }).at(-1), path + ":9");
    }
    for (const app of [
      "/Applications/Word.app",
      "/Applications/Orca.app",
      "relative/Cursor.app",
      "/Applications/Other Cursor.app",
      "",
    ])
      assert.equal(defaultAppLocationArgs(app, path, { line: 9 }), undefined);
  }));

test("open in the clicked chat's worktree, with focus and a single path argument", () =>
  fixture(async ({ root, open, calls, page }) => {
    page.fence++; // Queue changes do not make links in the current conversation stale.
    const url = pathToFileURL(join(root, "a b.md")).href;
    assert.deepEqual(await open(url + "#L12C4"), { opened: true });
    assert.deepEqual(calls[1], [
      "file",
      "open",
      "--worktree",
      "identity:wt2:local:checkout",
      "--path=a b.md",
      "--focus",
      "--line",
      "12",
      "--column",
      "4",
    ]);
    await open("./a b.md:4");
    assert.deepEqual(calls[3].slice(4), ["--path=a b.md", "--focus", "--line", "4"]);
    await open(join(root, "a b.md") + "#L12-L15");
    assert.deepEqual(calls[5].slice(4), ["--path=a b.md", "--focus", "--line", "12"]);
    await writeFile(join(root, "--environment=other"), "");
    await open("--environment=other");
    assert.deepEqual(calls[7].slice(4), ["--path=--environment=other", "--focus"]);
  }));

test("folder groups and folder project instances retain the exact selector", async () => {
  for (const mode of ["folder", "instance"]) {
    await fixture(async ({ root, calls, open, worktree }) => {
      await symlink("a b.md", join(root, "shortcut"));
      await open("shortcut");
      assert.deepEqual(calls[1], [
        "file",
        "open",
        "--worktree",
        "id:" + worktree.id,
        "--path=a b.md",
        "--focus",
      ]);
    }, mode);
  }
});

test("reject malformed inputs, ambiguous protocols and traversal before resolving the workspace", () =>
  fixture(async ({ open, calls }) => {
    for (const href of [
      undefined,
      42,
      {},
      "",
      "a\n.md",
      "%00a",
      "a%5Cb",
      "x".repeat(8200),
      "https://example.org",
      "file://elsewhere/doc",
      "sandbox://elsewhere/doc",
      "sandbox:///tmp/doc",
      "sandbox:relative.md",
      "sandbox:/%2Felsewhere/doc",
      "sandbox:/tmp/%5Cdoc",
      "sandbox:/tmp/file.md?query",
      "sandbox:/tmp/file.md#L0",
      "sandbox:/D:/work/report.png",
      "file:page",
      "//other/doc",
      "data:text/html,test",
      "javascript:alert(1)",
      "http%3A//other",
      "a.md?x=1",
      "a%zz",
      "a.md#L0",
      "a.md#L2-L1",
      "a.md#L3C0",
      "a.md:1:0",
      "a.md:9007199254740992",
      "a.md:3#L4",
      "a.md#unknown",
    ])
      await assert.rejects(open(href), /invalid_params/);
    for (const href of ["../a", "src/%2e./a", "file:///tmp/%2E%2E/a", "sandbox:/tmp/%2E%2E/a"])
      await assert.rejects(open(href), /file_outside/);
    await assert.rejects(open("a b.md", { worktree: "active" }), /invalid_params/);
    await assert.rejects(open("a b.md", { scope: null }), /invalid_params/);
    await assert.rejects(open("a b.md", {}, AbortSignal.abort()), /cancelled/);
    assert.equal(calls.length, 0);
  }));

test("outside paths, symlink escapes and non-files never request a tab", () =>
  fixture(async ({ open, root, base, calls }) => {
    const other = join(base, "project-sibling");
    await mkdir(other);
    await writeFile(join(other, "a b.md"), "");
    await symlink(other, join(root, "outside"));
    await symlink(join(other, "a b.md"), join(root, "link"));
    const uploads = join(root, "agent-session-attachments");
    await mkdir(uploads);
    await writeFile(join(uploads, "file.txt"), "");
    await symlink(join(uploads, "file.txt"), join(root, "indirect"));
    await assert.rejects(open("indirect"), /file_outside/);
    await mkdir(join(root, "directory"));
    for (const href of [join(other, "a b.md"), "outside/a b.md", "link"])
      await assert.rejects(open(href), /file_outside/);
    for (const href of ["directory", "missing", "a b.md/name"])
      await assert.rejects(open(href), /file_missing/);
    assert.ok(calls.every((args) => args[0] === "worktree"));
  }));

test("fresh local session, epoch, workspace identity and host are required", () =>
  fixture(async ({ agents, page, worktree, calls, open }) => {
    const row = agents[0];
    page.epoch = "changed";
    await assert.rejects(open("a b.md"), /conflict/);
    page.epoch = "a";
    agents.push({ ...row, worktreeId: "folder:different" });
    await assert.rejects(open("a b.md"), /not_permitted/);
    agents.pop();
    row.hostId = "ssh:test";
    await assert.rejects(open("a b.md"), /not_permitted/);
    row.hostId = "local";
    row.worktreeId = "folder:different";
    await assert.rejects(open("a b.md"), /conflict/);
    row.worktreeId = worktree.id;
    assert.equal(calls.length, 0);
    worktree.hostId = "ssh:test";
    await assert.rejects(open("a b.md"), /not_permitted/);
    worktree.hostId = "local";
    worktree.path += "-different";
    await assert.rejects(open("a b.md"), /conflict/);
    assert.ok(calls.every((args) => args[0] === "worktree"));
  }));

test("a declined or mismatched open never reports success or retries", () =>
  fixture(async ({ calls, open, result }) => {
    result.opened = false;
    await assert.rejects(open("a b.md"), /file_unavailable/);
    result.opened = true;
    result.worktree = "other";
    await assert.rejects(open("a b.md"), /file_unavailable/);
    assert.equal(calls.filter((args) => args[0] === "file").length, 2);
  }));

test("information, default app and Finder use the canonical file without line suffixes", () =>
  fixture(async ({ root, open, action, calls }) => {
    const path = join(root, "a b.md");
    await symlink(path, join(root, "alias.txt"));
    assert.deepEqual(await open("alias.txt:3:2", { destination: "info" }), {
      path,
      system: true,
      html: false,
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(await action("system", "alias.txt#L1"), { opened: true });
    assert.deepEqual(calls.at(-1), ["launch", path]);
    assert.deepEqual(await action("finder", "a%20b.md"), { opened: true });
    assert.deepEqual(calls.at(-1), ["launch", "-R", path]);
    assert.equal(calls.filter((args) => args[0] === "worktree").length, 3);
    await assert.rejects(action("external", "a b.md"), /invalid_params/);
    await assert.rejects(action("browser", "a b.md"), /file_unsupported/);
  }));

test("a Korean DOCX link opens in the default app and Finder with a canonical path", () =>
  fixture(async ({ root, action, calls }) => {
    const path = join(root, "자료 (최종) #2.DOCX");
    await writeFile(path, "PK\x03\x04\0");
    const file = await realpath(path);
    const href = pathToFileURL(path).href;
    assert.deepEqual(await action("system", href), { opened: true });
    assert.deepEqual(calls.at(-1), ["launch", file]);
    assert.deepEqual(await action("info", href), { path: file, system: true, html: false });
    assert.deepEqual(await action("finder", href), { opened: true });
    assert.deepEqual(calls.at(-1), ["launch", "-R", file]);
  }));

test("unknown, media, Office, and extensionless files use the default app", () =>
  fixture(async ({ root, action, calls }) => {
    for (const name of [
      "의견.hwpx",
      "report.xlsx",
      "deck.pptx",
      "draft.odt",
      "notes.rtf",
      "track.flac",
      "media.mp4",
      "design.psd",
      "photo.heic",
      "large.bin",
      "typed.xxx",
      "unknown",
    ]) {
      const path = join(root, name);
      await writeFile(path, Buffer.alloc(name === "large.bin" ? 600000 : 8));
      const file = await realpath(path);
      assert.deepEqual(await action("info", name), { path: file, system: true, html: false });
      await action("system", name);
      assert.deepEqual(calls.at(-1), ["launch", file]);
    }
  }));

test("binary files never receive a side-edit revision, even with a text-shaped header", () =>
  fixture(async ({ root, grid, scope }) => {
    for (const href of ["문서.docx", "a.mp4", "a.bin", "a.jpg", "file.bin2"]) {
      const path = join(root, href);
      await writeFile(path, href.endsWith(".bin2") ? "PK\x03\x04\0" : "sample");
      const preview = await grid.openFile(
        { id, scope, href, destination: "side" },
        undefined,
        "panel",
      );
      assert.deepEqual(preview, {
        path: await realpath(path),
        relative: href,
        kind: "unsupported",
        reason: "binary",
      });
    }
  }));

test("OS actions reject private paths, private content, aliases through secrets and hardlinks", () =>
  fixture(async ({ root, action, calls }) => {
    await writeFile(join(root, "auth.json"), "{}");
    await writeFile(join(root, "private.key"), "secret");
    await writeFile(join(root, "credentials.xlsx"), "private");
    await link(join(root, "a b.md"), join(root, "hard.docx"));
    await writeFile(join(root, "hidden.rtf"), "-----BEGIN " + "OPENSSH PRIVATE KEY-----");
    await symlink("auth.json", join(root, "alias.docx"));
    for (const name of [
      "auth.json",
      "private.key",
      "alias.docx",
      "credentials.xlsx",
      "hard.docx",
      "hidden.rtf",
    ]) {
      for (const destination of ["system", "info", "finder"])
        await assert.rejects(action(destination, name), { code: "not_permitted" });
    }
    await assert.rejects(action("system", "missing.docx"), /file_missing/);
    assert.ok(calls.every(([command]) => command === "worktree"));
  }));

test("native script, bundle, shortcut and archive results reveal in Finder without executing", () =>
  fixture(async ({ root, action, calls }) => {
    await mkdir(join(root, "example.APP"));
    await mkdir(join(root, "example.command"));
    for (const name of [
      "run.command",
      "run.sh",
      "run.py",
      "run.scpt",
      "run.js",
      "run.mts",
      "run.ts",
      "payload.webloc",
      "unsafe.url",
      "archive.zip",
      "extension.vsix",
      "installer.dmg",
      "example.APP/readme.txt",
      "example.command/page.html",
    ]) {
      const path = join(root, name);
      await writeFile(path, "");
      assert.deepEqual(await action("info", name), {
        path,
        system: true,
        html: false,
        reveal: true,
      });
      assert.deepEqual(await action("system", name), { opened: true });
      assert.deepEqual(calls.at(-1), ["launch", "-R", path]);
    }
  }));

test("safe aliases open only the canonical file and every risky alias hop forces Finder", () =>
  fixture(async ({ root, action, calls }) => {
    const path = join(root, "paper.docx");
    await writeFile(path, "PK\x03\x04\0");
    await symlink("paper.docx", join(root, "clean.docx"));
    await symlink("clean.docx", join(root, "run.command"));
    await symlink("run.command", join(root, "outer.txt"));
    await action("system", "clean.docx");
    assert.deepEqual(calls.at(-1), ["launch", path]);
    for (const alias of ["run.command", "outer.txt"]) {
      assert.equal((await action("info", alias)).reveal, true);
      await action("system", alias);
      assert.deepEqual(calls.at(-1), ["launch", "-R", path]);
    }
    await writeFile(join(root, "run.sh"), "exit");
    await symlink("run.sh", join(root, "safe.txt"));
    await action("system", "safe.txt");
    assert.deepEqual(calls.at(-1), ["launch", "-R", join(root, "run.sh")]);
  }));

test("typed documents with execute bits still open, but scripts and binaries only reveal", () =>
  fixture(async ({ root, action, calls }) => {
    const name = "example.docx";
    const path = join(root, name);
    await writeFile(path, "PK\x03\x04\0", { mode: 0o700 });
    await action("system", name);
    assert.deepEqual(calls.at(-1), ["launch", path]);
    for (const bytes of [
      "#!/bin/sh",
      "MZ",
      Buffer.from([127, 69, 76, 70]),
      Buffer.from([207, 250, 237, 254]),
    ]) {
      await writeFile(path, bytes);
      await action("system", name);
      assert.deepEqual(calls.at(-1), ["launch", "-R", path]);
    }
    const bare = join(root, "run");
    await writeFile(bare, "test", { mode: 0o700 });
    await action("system", "run");
    assert.deepEqual(calls.at(-1), ["launch", "-R", bare]);
  }));

test("an info result cannot authorize a later action after a file or chat changes", () =>
  fixture(async ({ root, base, page, calls, action }) => {
    const name = "a b.md";
    await action("info", name);
    page.epoch = "next";
    await assert.rejects(action("system", name), /conflict/);
    page.epoch = "a";
    const outside = join(base, "outside.html");
    await writeFile(outside, "");
    await unlink(join(root, name));
    await symlink(outside, join(root, name));
    for (const destination of ["finder", "browser", "system", "info", "side"])
      await assert.rejects(action(destination, name), /file_outside/);
    assert.ok(calls.every(([command]) => command === "worktree"));
  }));

test("HTML splits right in the visible Grid and never activates the source project", () =>
  fixture(async ({ root, calls, worktree, action, result }) => {
    const path = join(root, "page #1%.HTM");
    await writeFile(path, "<title>test</title>");
    const url = pathToFileURL(path).href;
    assert.deepEqual(await action("info", url), { path, system: true, html: true });
    assert.deepEqual(await action("browser", url, new AbortController().signal), { opened: true });
    assert.deepEqual(calls.at(-1), [
      "tab",
      "create",
      "--worktree",
      "id:folder:Grid",
      "--url=" + url,
      "--split",
      "right",
    ]);
    result.workspaces = ["folder:Grid", "folder:changed"];
    await assert.rejects(action("browser", url), /conflict/);
    assert.equal(calls.filter(([command]) => command === "tab").length, 1);
    result.browserPageId = "";
    await assert.rejects(action("browser", url), /file_unavailable/);
    assert.equal(calls.filter(([command]) => command === "workspace").length, 0);
    assert.equal(calls.filter(([command]) => command === "file").length, 0);
  }, "folder"));

test("a replaced chat cannot open a browser tab after an asynchronous workspace check", () =>
  fixture(async ({ root, agents, grid, result, open, calls }) => {
    await writeFile(join(root, "page.html"), "<title>test</title>");
    let checks = 0;
    result.gridWorkspace = async () => {
      if (++checks === 2) {
        const owner = agents.pop();
        await grid.list({ fresh: true });
        agents.push(owner);
        await grid.list({ fresh: true });
      }
      return "folder:grid";
    };
    await assert.rejects(open("page.html", { destination: "browser" }), { code: "conflict" });
    assert.equal(calls.some(([action]) => action === "tab"), false);
  }));

test("a replaced file cannot open a browser tab after an asynchronous workspace check", () =>
  fixture(async ({ root, result, open, calls }) => {
    const path = join(root, "page.html");
    const next = join(root, "next.html");
    await writeFile(path, "<title>test</title>");
    await writeFile(next, "<title>replacement</title>");
    let checks = 0;
    result.gridWorkspace = async () => {
      if (++checks === 2) await rename(next, path);
      return "folder:grid";
    };
    await assert.rejects(open("page.html", { destination: "browser" }), { code: "conflict" });
    assert.equal(calls.some(([action]) => action === "tab"), false);
  }));

test("attachment actions require a canonical path and never expose launch errors", () =>
  fixture(async ({ root, calls }) => {
    const path = join(root, "a b.md");
    const launch = async (args) => calls.push(args);
    const run = (name, destination, signal) => fileSystemAction(name, destination, signal, launch);
    await symlink(path, join(root, "alias"));
    await assert.rejects(run(join(root, "alias"), "system"), /file_outside/);
    await assert.rejects(run("a b.md", "finder"), /invalid_params/);
    await assert.rejects(run(path, "browser"), /invalid_params/);
    await assert.rejects(run(path, "system", AbortSignal.abort()), /cancelled/);
    await assert.rejects(run(root, "finder"), /file_missing/);
    assert.deepEqual(await run(path, "info"), { path, system: true, html: false });
    assert.equal(calls.length, 0);
    await run(path, "system");
    await run(path, "finder");
    assert.deepEqual(calls, [[path], ["-R", path]]);
    const fail = async () => {
      throw Error("private stderr " + path);
    };
    await assert.rejects(fileSystemAction(path, "system", undefined, fail), {
      code: "action_failed",
      message: "file_open_failed",
    });
    await assert.rejects(fileSystemAction(path, "finder", undefined, fail), {
      code: "action_failed",
      message: "file_unavailable",
    });
  }));

test("authorized upload previews keep the basename and never issue an edit grant", () =>
  fixture(async ({ root }) => {
    const folder = join(root, "agent-session-attachments", "example");
    await mkdir(folder, { recursive: true });
    const name = "메모.txt";
    const path = join(folder, name);
    await writeFile(path, "data");
    const target = { path: await realpath(path), relative: path };
    const options = { attachment: true };
    assert.equal((await readSideFile(target)).preview.reason, "private");
    const snapshot = await readSideFile(target, undefined, ["panel"], options);
    assert.deepEqual(snapshot.preview, { path: name, relative: name, kind: "text", text: "data" });
    assert.equal(snapshot.disk, undefined);
    await link(path, join(folder, "hard.txt"));
    assert.equal(
      (await readSideFile(target, undefined, undefined, options)).preview.reason,
      "private",
    );
    const auth = { path: join(folder, "auth.json") };
    await writeFile(auth.path, "{}");
    const result = await readSideFile(auth, undefined, undefined, options);
    assert.equal(result.preview.reason, "private");
    assert.equal(result.preview.path, "auth.json");
  }));

test("side previews return UTF-8 text, relative path and position without opening a tab", () =>
  fixture(async ({ root, open, calls }) => {
    const path = join(root, "문서 (예시).md");
    await writeFile(path, "\uFEFF# 제목\r\n\r\n안녕하세요.\r\n");
    assert.deepEqual(await open(pathToFileURL(path).href + "#L3C2", { destination: "side" }), {
      path,
      relative: "문서 (예시).md",
      kind: "text",
      text: "# 제목\r\n\r\n안녕하세요.\r\n",
      line: 3,
      column: 2,
    });
    await symlink(path, join(root, "alias.txt"));
    assert.equal((await open("alias.txt", { destination: "side" })).path, path);
    await writeFile(path, "");
    assert.deepEqual(await open("문서 (예시).md", { destination: "side" }), {
      path,
      relative: "문서 (예시).md",
      kind: "text",
      text: "",
    });
    assert.ok(calls.every(([command]) => command === "worktree"));
  }, "instance"));

test("Orca 1.4.310 and 1.4.311 chunks preserve split Korean text, BOM and CRLF", () =>
  fixture(async ({ root, open, result }) => {
    const path = join(root, "two-parts.md");
    const boundary = 192 * 1024;
    const text = "x".repeat(boundary - 4) + "한글\r\n";
    const original = "\uFEFF" + text;
    await writeFile(path, original);
    for (const metadata of [{}, { size: Buffer.byteLength(original), ctime: 10, mtime: 11 }]) {
      const offsets = [];
      result.onReadChunk = (chunk, args) => {
        offsets.push(args.offset);
        return { ...chunk, ...metadata };
      };
      assert.equal((await open("two-parts.md", { destination: "side" })).text, text);
      assert.deepEqual(offsets, [0, boundary]);
    }
  }));

test("a preview stops when a workspace file changes during a chunked read", () =>
  fixture(async ({ root, open, result }) => {
    const path = join(root, "changes.txt");
    const size = 220000;
    await writeFile(path, "a".repeat(size));
    result.onReadChunk = async (chunk, { offset }) => {
      if (offset === 0) await writeFile(path, "b".repeat(size));
      return chunk;
    };
    await assert.rejects(open("changes.txt", { destination: "side" }), /file_unavailable/);
    result.onReadChunk = (chunk, { offset }) => ({ ...chunk, size, mtime: offset, ctime: 42 });
    await assert.rejects(open("changes.txt", { destination: "side" }), /file_unavailable/);
  }));

test("side preview identifies raster bytes, rejects binary and bounds decoded dimensions", () =>
  fixture(async ({ root, action, calls }) => {
    const content =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    const png = Buffer.from(content, "base64");
    const path = join(root, "sample.png");
    await writeFile(path, png);
    assert.deepEqual(await action("side", "sample.png"), {
      path,
      relative: "sample.png",
      kind: "image",
      mime: "image/png",
      content,
    });
    png.writeUInt32BE(45000, 16);
    await writeFile(path, png);
    assert.equal((await action("side", "sample.png")).reason, "large");
    for (const bytes of [Buffer.from([0, 1, 2]), Buffer.from([0xff]), Buffer.from("%PDF-1.4")]) {
      await writeFile(path, bytes);
      assert.deepEqual(await action("side", "sample.png"), {
        path,
        relative: "sample.png",
        kind: "unsupported",
        reason: "binary",
      });
    }
    assert.ok(calls.every(([command]) => command === "worktree"));
  }));

test("side preview limits both disk bytes and escaped JSON without partial contents", () =>
  fixture(async ({ root, open }) => {
    const path = join(root, "size.txt");
    for (const text of ["x".repeat(512 * 1024 + 1), '"'.repeat(430000)]) {
      await writeFile(path, text);
      assert.deepEqual(await open("size.txt", { destination: "side" }), {
        path,
        relative: "size.txt",
        kind: "unsupported",
        reason: "large",
      });
    }
    await writeFile(path, "x".repeat(512 * 1024));
    const preview = await open("size.txt", { destination: "side" });
    assert.equal(preview.text.length, 512 * 1024);
    assert.ok(Buffer.byteLength(JSON.stringify(preview)) < 850000);
  }));

test("side preview excludes credentials, private stores, redirected aliases and hard links", () =>
  fixture(async ({ root, action, calls }) => {
    for (const path of [
      ".env.local",
      ".npmrc",
      "server.PEM",
      "auth.json",
      "credentials.json",
      ".ssh/id_rsa",
      ".codex/config.toml",
      ".codex-backup/account.txt",
      ".claude.json",
      ".mcp.json",
      ".envrc",
      "Library/Application Support/orca/important.txt",
    ]) {
      const file = join(root, path);
      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, "sensitive");
      const item = await action("side", path);
      assert.equal(item.reason, "private");
      assert.doesNotMatch(JSON.stringify(item), /sensitive/);
    }
    await symlink(".env.local", join(root, "alias.txt"));
    await link(join(root, ".env.local"), join(root, "link.txt"));
    await writeFile(join(root, "hidden.txt"), "-----BEGIN " + "OPENSSH PRIVATE KEY-----");
    for (const path of ["alias.txt", "link.txt", "hidden.txt"])
      assert.equal((await action("side", path)).reason, "private");
    assert.ok(calls.every(([command]) => command === "worktree"));
  }));

test("side preview rejects stale sessions, unsupported inputs and directories before reading", () =>
  fixture(async ({ action, page, calls }) => {
    await assert.rejects(action("side", "a b.md", AbortSignal.abort()), /cancelled/);
    await assert.rejects(action("side", "https://example.org"), /invalid_params/);
    page.epoch = "changed";
    await assert.rejects(action("side", "a b.md"), /conflict/);
    assert.equal(calls.length, 0);
    page.epoch = "a";
    await assert.rejects(action("side", "."), /file_missing/);
    await assert.rejects(action("side", "missing.txt"), /file_missing/);
  }));

function editFixture(run, mode) {
  return fixture(async ({ root, grid, scope, calls, page, result, agents }) => {
    const href = "a%20b.md#L2";
    const path = join(root, "a b.md");
    const read = (url = href, panel = "panel-one") =>
      grid.openFile({ id, scope, href: url, destination: "side" }, undefined, panel);
    const chunk = (revision, text, options = {}, panel = "panel-one", signal) => {
      const bytes = Buffer.from(text);
      return grid.saveFile(
        {
          id,
          scope,
          href,
          revision,
          nonce: randomUUID(),
          offset: 0,
          size: bytes.length,
          content: bytes.toString("base64"),
          ...options,
        },
        signal,
        panel,
      );
    };
    result.write = async ({ content }) => {
      await writeFile(path, content);
      return { ok: true };
    };
    const writes = () => calls.filter(([name]) => name === "write").map(([, args]) => args);
    await run({ read, chunk, path, root, writes, page, result, agents, grid });
  }, mode);
}

test("edits use Orca's disk precondition, preserve BOM and CRLF and refresh the exact revision", () =>
  editFixture(async ({ path, read, chunk, writes }) => {
    await writeFile(path, "\uFEFF# 제목\r\n\r\n📝\r\n");
    const first = await read();
    assert.equal(first.text, "# 제목\r\n\r\n📝\r\n");
    assert.match(first.revision, /^[a-f0-9]{64}$/);
    assert.equal(first.contentHash, createHash("sha256").update("# 제목\n\n📝\n").digest("hex"));
    assert.equal(first.disk, undefined);
    const saved = await chunk(first.revision, "새\n내용\n");
    assert.equal(saved.received, Buffer.byteLength("새\n내용\n"));
    assert.notEqual(saved.revision, first.revision);
    assert.equal(saved.revision, (await read()).revision);
    assert.equal(saved.contentHash, createHash("sha256").update("새\n내용\n").digest("hex"));
    assert.deepEqual(writes(), [
      {
        worktree: "identity:wt2:local:checkout",
        relativePath: "a b.md",
        content: "\uFEFF새\r\n내용\r\n",
        expectedExecutionHostId: "local",
        diskPrecondition: { expectedSignature: "9830e39f-9363ec49-d", requireLosslessUtf8: true },
      },
    ]);
    await assert.rejects(chunk(first.revision, "stale"), { code: "conflict" });
    const cleared = await chunk(saved.revision, "");
    assert.equal(cleared.received, 0);
    assert.equal(writes()[1].diskPrecondition.expectedSignature, "11ba6f99-d78b0f57-8");
    assert.equal(await readFile(path, "utf8"), "\uFEFF");
    assert.equal((await read()).text, "");
  }));

test("chunks are panel-bound, ordered and decoded once across UTF-8 boundaries", () =>
  editFixture(async ({ read, chunk, writes, path }) => {
    const { revision } = await read();
    const bytes = Buffer.from("a".repeat(36 * 1024 - 1) + "한글");
    const first = bytes.subarray(0, 36 * 1024),
      last = bytes.subarray(first.length);
    const key = { nonce: randomUUID(), size: bytes.length };
    const end = { ...key, offset: first.length };
    assert.deepEqual(await chunk(revision, first, key), { received: first.length });
    await assert.rejects(chunk(revision, last, end, "panel-two"), { code: "conflict" });
    await assert.rejects(chunk(revision, last, { ...end, offset: 2 }), { code: "conflict" });
    await assert.rejects(chunk(revision, last, { ...end, href: "other.md" }), { code: "conflict" });
    await assert.rejects(chunk(revision, first, key), { code: "conflict" });
    assert.equal(writes().length, 0);
    const final = await chunk(revision, last, end);
    assert.equal(final.received, bytes.length);
    assert.equal(writes()[0].worktree, "id:folder:group-folder");
    assert.deepEqual(await readFile(path), bytes);
    await assert.rejects(chunk(revision, last, end), { code: "conflict" });
    assert.equal(writes().length, 1);
  }, "folder"));

test("text revisions never authorize another URL, pane, session epoch or replacement inode", () =>
  editFixture(async ({ read, chunk, writes, path, page, agents }) => {
    const { revision } = await read();
    assert.notEqual((await read("a%20b.md")).revision, revision);
    await assert.rejects(chunk(revision, "new", {}, "panel-two"), { code: "conflict" });
    await assert.rejects(chunk(revision, "new", { href: "a%20b.md" }), { code: "conflict" });
    await assert.rejects(chunk(revision, "new", { href: "../outside.md" }), {
      code: "not_permitted",
    });
    page.epoch = "new";
    await assert.rejects(chunk(revision, "new"), { code: "conflict" });
    page.epoch = "a";
    agents[0].hostId = "ssh:example";
    await assert.rejects(chunk(revision, "new"), { code: "not_permitted" });
    agents[0].hostId = "local";
    await writeFile(path, "changed");
    await assert.rejects(chunk(revision, "new"), { code: "conflict" });
    await unlink(path);
    await assert.rejects(chunk(revision, "new"), { code: "conflict" });
    await writeFile(path, "sample");
    await assert.rejects(chunk(revision, "new"), { code: "conflict" });
    assert.equal(writes().length, 0);
  }));

test("saturated partial edits still allow complete saves without reusing a pending nonce", () =>
  editFixture(async ({ read, chunk, writes, path }) => {
    const { revision } = await read();
    const pending = Array.from({ length: 16 }, () => ({ nonce: randomUUID(), size: 2 }));
    for (const key of pending)
      assert.deepEqual(await chunk(revision, "a", key), { received: 1 });
    await assert.rejects(chunk(revision, "a", { size: 2 }), { code: "rate_limited" });
    await assert.rejects(chunk(revision, "z", { nonce: pending[0].nonce }), { code: "conflict" });
    const saved = await chunk(revision, "변경");
    assert.equal(saved.received, 6);
    await assert.rejects(chunk(revision, "b", { ...pending[0], offset: 1 }), { code: "conflict" });
    assert.equal(writes().length, 1);
    assert.equal(await readFile(path, "utf8"), "변경");
  }));

test("eight panels can interleave edits with the same nonce and split UTF-8 at the chunk boundary", () =>
  editFixture(async ({ root, read, chunk, result, writes }) => {
    const nonce = randomUUID();
    const boundary = 36 * 1024;
    const files = await Promise.all(Array.from({ length: 8 }, async (_, i) => {
      const href = `draft-${i}.md`;
      const panel = `panel-${i}`;
      const path = join(root, href);
      await writeFile(path, "\uFEFF원본\r\n");
      const { revision } = await read(href, panel);
      const text = "x".repeat(boundary - 1) + (i % 2 ? "가" : "📝") + i + "\n";
      const bytes = Buffer.from(text);
      const send = (offset) => chunk(
        revision,
        bytes.subarray(offset, offset + boundary),
        { nonce, href, offset, size: bytes.length },
        panel,
      );
      return { send, path, text, size: bytes.length };
    }));
    result.write = async ({ relativePath, content }) => {
      await writeFile(join(root, relativePath), content);
      return { ok: true };
    };
    await Promise.all(files.map(({ send }) => send(0)));
    assert.equal(writes().length, 0);
    await Promise.all(files.reverse().map(async ({ send, path, text, size }) => {
      const saved = await send(boundary);
      assert.equal(saved.received, size);
      assert.equal(await readFile(path, "utf8"), "\uFEFF" + text.replace("\n", "\r\n"));
    }));
    assert.equal(writes().length, 8);
  }));

test("a visible tab reopened with the same path and epoch cannot use the old edit grant", () =>
  editFixture(async ({ read, chunk, writes, agents, grid }) => {
    const before = await read();
    const owner = agents.pop();
    await grid.list({ fresh: true });
    agents.push(owner);
    await grid.list({ fresh: true });
    await assert.rejects(chunk(before.revision, "old owner"), { code: "conflict" });
    assert.equal(writes().length, 0);
    const current = await read();
    await chunk(current.revision, "new owner");
    assert.equal(writes().length, 1);
  }));

test("a chat replaced while reading a file cannot receive its preview or write the old edit", async () => {
  for (const saving of [false, true])
    await editFixture(async ({ read, chunk, writes, path, result, agents, grid }) => {
      const { revision } = await read();
      result.onReadChunk = async (part) => {
        const owner = agents.pop();
        await grid.list({ fresh: true });
        agents.push(owner);
        await grid.list({ fresh: true });
        return part;
      };
      await assert.rejects(saving ? chunk(revision, "stale") : read(), { code: "conflict" });
      assert.equal(writes().length, 0);
      assert.equal(await readFile(path, "utf8"), "sample");
    });
});

test("clearing the conversation during a file read stops a queued write before disk mutation", () =>
  editFixture(async ({ read, chunk, writes, result, page, path }) => {
    const { revision } = await read();
    result.onReadChunk = (part) => {
      page.epoch = "replacement";
      return part;
    };
    await assert.rejects(chunk(revision, "stale"), { code: "conflict" });
    assert.equal(writes().length, 0);
    assert.equal(await readFile(path, "utf8"), "sample");
  }));

test("a file preview in flight cannot reveal the previous conversation after /clear", () =>
  editFixture(async ({ read, result, page }) => {
    result.onReadChunk = (part) => {
      page.epoch = "replacement";
      return part;
    };
    await assert.rejects(read(), { code: "conflict" });
  }));

test("a replaced inode with identical text fails even during the final conversation check", () =>
  editFixture(async ({ read, chunk, root, path, result, writes }) => {
    const { revision } = await read();
    const next = join(root, "replacement.md");
    await writeFile(next, "sample");
    result.onReadChunk = (part) => {
      result.onHistory = async () => {
        result.onHistory = undefined;
        await rename(next, path);
      };
      return part;
    };
    await assert.rejects(chunk(revision, "wrong file"), { code: "conflict" });
    assert.equal(writes().length, 0);
    assert.equal(await readFile(path, "utf8"), "sample");
  }));

test("a host write finishing after tab replacement does not issue a new owner's edit grant", () =>
  editFixture(async ({ read, result, chunk, path, agents, grid, writes }) => {
    const { revision } = await read();
    result.write = async ({ content }) => {
      await writeFile(path, content);
      const owner = agents.pop();
      await grid.list({ fresh: true });
      agents.push(owner);
      await grid.list({ fresh: true });
      return { ok: true };
    };
    await assert.rejects(chunk(revision, "saved"), { code: "conflict" });
    assert.equal(writes().length, 1);
    assert.equal(await readFile(path, "utf8"), "saved");
  }));

test("mixed line endings, private files, symlinks and read-only files receive no edit grant", () =>
  editFixture(async ({ read, chunk, writes, path, root }) => {
    const { revision } = await read();
    for (const [name, data] of [
      [".env", "private"],
      ["one.md", "a\rb"],
      ["two.md", "a\r\nb\n"],
      ["binary.bin", "\0"],
      ["readonly.txt", "x"],
    ]) {
      await writeFile(join(root, name), data, { mode: name === "readonly.txt" ? 0o400 : 0o600 });
      assert.equal((await read(name)).revision, undefined);
      await assert.rejects(chunk(revision, "new", { href: name }), { code: "not_permitted" });
    }
    await symlink(path, join(root, "alias.md"));
    assert.equal((await read("alias.md")).revision, undefined);
    await assert.rejects(chunk(revision, "new", { href: "alias.md" }), { code: "not_permitted" });
    await link(path, join(root, "hard.md"));
    await assert.rejects(chunk(revision, "new"), { code: "not_permitted" });
    assert.equal(writes().length, 0);
  }));

test("malformed or cancelled saves and invalid UTF-8 cannot truncate original text", () =>
  editFixture(async ({ read, chunk, writes, path }) => {
    const { revision } = await read();
    for (const extra of [
      { content: "?" },
      { content: "" },
      { size: 1 },
      { revision: undefined },
      { href: 42 },
      { nonce: "abc" },
      { worktree: "active" },
    ])
      await assert.rejects(chunk(revision, "new", extra), { code: "invalid_params" });
    await assert.rejects(chunk(revision, "new", { size: 512 * 1024 + 1 }), { code: "too_large" });
    await assert.rejects(chunk(revision, "a".repeat(36 * 1024 + 1)), { code: "invalid_params" });
    await assert.rejects(chunk(revision, Buffer.from([255])), { code: "invalid_params" });
    await assert.rejects(chunk(revision, "\0"), { code: "not_permitted" });
    await assert.rejects(chunk(revision, "\ufeffnew"), { code: "invalid_params" });
    await assert.rejects(chunk(revision, "new\r\n"), { code: "invalid_params" });
    await assert.rejects(chunk(revision, "new", {}, undefined, AbortSignal.abort()), {
      code: "cancelled",
    });
    assert.equal(writes().length, 0);
    assert.equal(await readFile(path, "utf8"), "sample");
  }));

test("concurrent save and host disk conflict never fall back to an unconditional write", () =>
  editFixture(async ({ read, chunk, writes, path, result }) => {
    const { revision } = await read();
    let release, entered;
    const started = new Promise((resolve) => {
      entered = resolve;
    });
    result.write = () =>
      new Promise((resolve) => {
        release = resolve;
        entered();
      });
    const first = chunk(revision, "A");
    await started;
    await assert.rejects(chunk(revision, "B"), { code: "conflict" });
    release({ ok: false, diskConflict: "changed" });
    await assert.rejects(first, { code: "conflict" });
    result.write = async () => ({ ok: false });
    await assert.rejects(chunk(revision, "C"), { code: "action_failed" });
    result.write = async () => ({ ok: true });
    await assert.rejects(chunk(revision, "D"), { code: "conflict" });
    assert.equal(writes().length, 3);
    assert.equal(await readFile(path, "utf8"), "sample");
  }));

function localGit(root, ...args) {
  execFileSync(
    "/usr/bin/git",
    [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      ...args,
    ],
    {
      cwd: root,
      env: {
        PATH: "/usr/bin:/bin",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_ALLOW_PROTOCOL: "",
      },
      stdio: "pipe",
    },
  );
}

test("read Git HEAD for the selected workspace file, not index or current disk contents", () =>
  fixture(async ({ root, action, calls }) => {
    const get = () => action("head", "a b.md#L12");
    assert.deepEqual(await get(), { head: "unavailable" });
    localGit(root, "init", "-q", "-b", "main");
    assert.deepEqual(await get(), { head: "untracked", text: "" });
    const filename = join(root, "a b.md");
    await writeFile(filename, "\uFEFF# Original\r\n");
    localGit(root, "add", "--", "a b.md");
    localGit(root, "commit", "-qm", "Initial");
    await writeFile(filename, "Staged");
    localGit(root, "add", "--", "a b.md");
    await writeFile(filename, "Working copy");
    assert.deepEqual(await get(), { head: "tracked", text: "# Original\n" });
    localGit(root, "commit", "-qm", "Next");
    assert.deepEqual(await get(), { head: "tracked", text: "Staged" });
    assert.equal(await readFile(filename, "utf8"), "Working copy");
    const next = "other.txt";
    await writeFile(join(root, next), "new");
    assert.deepEqual(await action("head", next), { head: "untracked", text: "" });
    assert.ok(calls.every(([method]) => method === "worktree"));
  }));

test("Git preview handles literal paths in nested projects, refuses symlinks, private files and stale sessions", () =>
  fixture(async ({ root, action, page, base }) => {
    const sub = join(root, "nested");
    await mkdir(sub);
    localGit(sub, "init", "-q", "-b", "main");
    const name = "--다음 [문서]*.md";
    await writeFile(join(sub, name), "한글");
    await writeFile(join(sub, ".env.local"), "private");
    await writeFile(join(sub, "bytes"), Buffer.from([0, 1]));
    await writeFile(join(sub, "large"), Buffer.alloc(512 * 1024 + 1, 0x41));
    await writeFile(join(sub, "private.txt"), "-----BEGIN " + "PRIVATE KEY-----");
    localGit(sub, "add", "-f", "--", ".");
    localGit(sub, "commit", "-qm", "Initial");
    assert.deepEqual(await action("head", "nested/" + name), { head: "tracked", text: "한글" });
    for (const path of ["bytes", "private.txt", "large", ".env.local"]) {
      await writeFile(join(sub, path), "now text");
      assert.deepEqual(await action("head", "nested/" + path), { head: "unavailable" });
    }
    await symlink(join(sub, name), join(root, "alias"));
    assert.deepEqual(await action("head", "alias"), { head: "unavailable" });
    await assert.rejects(action("head", join(base, "other")), /file_outside/);
    page.epoch = "new";
    await assert.rejects(action("head", "nested/" + name), /conflict/);
  }, "folder"));

test("an explicit PDF open stays next to Grid and checks the PDF signature", () =>
  fixture(async ({ root, action, calls }) => {
    const path = join(root, "document.pdf");
    await writeFile(path, "<h1>not a PDF</h1>");
    await assert.rejects(action("browser", "document.pdf"), /file_unsupported/);
    await writeFile(path, "%PDF-1.7\n");
    assert.equal((await action("side", "document.pdf")).pdf, true);
    await action("browser", "document.pdf");
    assert.deepEqual(calls.at(-1), [
      "tab",
      "create",
      "--worktree",
      "id:folder:Grid",
      "--url=" + pathToFileURL(path).href,
      "--split",
      "right",
    ]);
  }));

test("Git comparisons respect the workspace root and accept only linked checkout metadata", () =>
  fixture(async ({ base, root, action }) => {
    const repository = join(base, "repo");
    await mkdir(repository);
    localGit(repository, "init", "-q", "-b", "main");
    await writeFile(join(repository, "a b.md"), "separate");
    localGit(repository, "add", "--", "a b.md");
    localGit(repository, "commit", "-qm", "Initial");
    await writeFile(join(root, ".git"), "gitdir: " + join(repository, ".git") + "\n");
    assert.deepEqual(await action("head", "a b.md"), { head: "unavailable" });
    await unlink(join(root, ".git"));
    await symlink(join(repository, ".git"), join(root, ".git"));
    assert.deepEqual(await action("head", "a b.md"), { head: "unavailable" });
    await unlink(join(root, ".git"));
    localGit(repository, "worktree", "add", "--detach", "-q", join(root, "linked"), "HEAD");
    assert.deepEqual(await action("head", "linked/a b.md"), { head: "tracked", text: "separate" });
    localGit(base, "init", "-q", "-b", "main");
    assert.deepEqual(await action("head", "a b.md"), { head: "unavailable" });
  }));

function outsideChange(run) {
  return fixture(async ({ base, root, page, worktree, agents }) => {
    const folder = join(base, "다른 프로젝트 (자료)");
    await mkdir(folder);
    const doc = join(folder, "설계 사례.md");
    const html = join(folder, "학습 예제.html");
    await writeFile(doc, "원본");
    await writeFile(html, "<h1>fixture</h1>");
    const owner = { id: "owner::" + folder, hostId: "local", path: folder };
    const duplicate = { ...owner, id: owner.id + "::workspace:" + randomUUID() };
    const ancestor = { ...owner, id: "base::" + base, path: base };
    const env = { trees: [ancestor, duplicate, owner], owner };
    const records = new Map();
    const change = (path, body = {}) => {
      const n = records.size + 1;
      const item = {
        itemId: "file-diff-" + n,
        sequence: n,
        revision: 1,
        body: { kind: "diff", path, patch: { head: "+sample" }, ...body },
      };
      page.items.push(item);
      records.set(item.itemId, item);
      return item;
    };
    const markdown = change(doc);
    change(html);
    const writes = [],
      opens = [];
    const native = async (_, method, args) => {
      if (method === "agentSession.history") return { ok: true, page };
      if (method === "agentSession.item") return { item: records.get(args.itemId) };
      if (method === "files.readChunk") return workspaceChunk(folder, "id:" + owner.id, args);
      assert.equal(method, "files.writeIfUnchanged");
      assert.equal(args.worktree, "id:" + owner.id);
      assert.equal(args.relativePath, "설계 사례.md");
      writes.push(args);
      await writeFile(doc, args.content);
      return { ok: true };
    };
    const cli = async (args) => {
      if (args[0] === "worktree") {
        if (args[1] === "list") return { worktrees: env.trees };
        if (args[3] === "id:" + worktree.id) return { worktree };
        assert.equal(args[3], "id:" + owner.id);
        return { worktree: env.owner };
      }
      opens.push(args);
      if (args[0] === "tab") return { browserPageId: "qa" };
      return { opened: true, worktree: owner.id, relativePath: args[4].slice(7) };
    };
    const grid = createGrid(
      async () => ({ runtimeId: "runtime", agents }),
      native,
      undefined,
      cli,
      async () => "folder:grid",
    );
    const panel = "file-panel";
    const read = () => grid.read({ id }, undefined, panel);
    const { scope } = await read();
    const open = (href, destination = "side", extra = {}, caller = panel) =>
      grid.openFile(
        { id, scope, href, destination, fromChange: true, ...extra },
        undefined,
        caller,
      );
    const save = (revision, caller = panel) => {
      const bytes = Buffer.from("새 내용");
      return grid.saveFile(
        {
          id,
          scope,
          href: doc,
          fromChange: true,
          revision,
          nonce: randomUUID(),
          offset: 0,
          size: bytes.length,
          content: bytes.toString("base64"),
        },
        undefined,
        caller,
      );
    };
    await run({
      env,
      root,
      folder,
      doc,
      html,
      markdown,
      owner,
      open,
      save,
      opens,
      writes,
      page,
      change,
      read,
    });
  });
}

test("a confirmed edit chooses the closest local workspace, preserves the Grid and saves there", () =>
  outsideChange(async ({ doc, html, open, save, owner, opens, writes, page, read }) => {
    const data = await open(doc);
    assert.equal(data.text, "원본");
    assert.ok(data.revision);
    assert.equal(data.relative, "설계 사례.md");
    assert.equal((await open(doc, "info")).path, doc);
    await open(html, "browser");
    assert.deepEqual(opens[0], [
      "tab",
      "create",
      "--worktree",
      "id:folder:grid",
      "--url=" + pathToFileURL(html).href,
      "--split",
      "right",
    ]);
    await open(doc, "editor");
    assert.equal(opens[1][3], "id:" + owner.id);
    page.items = [];
    await read();
    await assert.rejects(save(data.revision, "unrelated"), /file_outside/);
    await save(data.revision);
    assert.equal(await readFile(doc, "utf8"), "새 내용");
    await assert.rejects(save(data.revision), /conflict/);
    assert.equal(writes.length, 1);
  }));

test("a confirmed DOCX change in another local workspace offers a system action", () =>
  outsideChange(async ({ folder, open, opens, read, change }) => {
    const file = join(folder, "기획 문서.docx");
    await writeFile(file, "PK\x03\x04\0");
    change(file);
    await read();
    assert.deepEqual(await open(file, "info"), {
      path: await realpath(file),
      system: true,
      html: false,
    });
    await assert.rejects(open(file, "info", { fromChange: undefined }), /file_outside/);
    await assert.rejects(open(file, "info", {}, "another-panel"), /file_outside/);
    await assert.rejects(open(file, "editor"), /file_unsupported/);
    await assert.rejects(open(file, "browser"), /file_unsupported/);
    await writeFile(file, Buffer.alloc(512 * 1024 + 1));
    assert.equal((await open(file, "info")).system, true);
    for (const name of ["unknown.ext", "track.mp3", "script.sh", "src.zip"]) {
      const item = join(folder, name);
      await writeFile(item, "sample");
      change(item);
      await read();
      const info = await open(item, "info");
      assert.equal(info.system, true);
      assert.equal(!!info.reveal, /\.(sh|zip)$/.test(name));
      const preview = await open(item);
      assert.equal(preview.revision, undefined);
      if (name === "unknown.ext") {
        assert.equal(preview.text, "sample");
        assert.deepEqual(await open(item, "head"), { head: "unavailable" });
      }
      await assert.rejects(open(item, "editor"), /file_unsupported/);
    }
    assert.deepEqual(opens, []);
  }));

test("an external path requires this panel's native diff, the correct epoch and a direct click", () =>
  outsideChange(async ({ folder, doc, open, opens, page, read, change, markdown }) => {
    const nearby = join(folder, "nearby.md");
    await writeFile(nearby, "not requested");
    change(nearby, {
      kind: "tool-call",
      name: "Read",
      state: "completed",
      input: { path: nearby },
    });
    await read();
    await assert.rejects(open(nearby), /file_outside/);
    await assert.rejects(open(doc, "side", { fromChange: undefined }), /file_outside/);
    await assert.rejects(open(doc, "side", {}, "not-the-panel"), /file_outside/);
    await assert.rejects(open(doc + "#L1"), /file_outside/);
    await assert.rejects(open(pathToFileURL(doc).href), /file_outside/);
    markdown.revision++;
    await assert.rejects(open(doc), /file_outside/);
    await read();
    markdown.body.path = nearby;
    await assert.rejects(open(doc), /file_outside/);
    markdown.body.path = doc;
    markdown.agentId = "child";
    await assert.rejects(open(doc), /file_outside/);
    delete markdown.agentId;
    page.epoch = "rotated";
    await assert.rejects(open(doc, "editor"), /conflict/);
    assert.equal(opens.length, 0);
  }));

test("deleted, private, executable and redirected documents never open outside the original workspace", () =>
  outsideChange(async ({ folder, open, opens, change, read, html }) => {
    const secret = join(folder, "credentials.json");
    const removed = join(folder, "gone.md");
    const linked = join(folder, "link.html");
    const hard = join(folder, "hard.md");
    const script = join(folder, "exec.html");
    await writeFile(secret, "private");
    await writeFile(removed, "deleted");
    await writeFile(script, "executable", { mode: 0o700 });
    await symlink(html, linked);
    await link(removed, hard);
    for (const path of [secret, linked, hard, script]) change(path);
    change(removed, { patch: { head: "deleted file mode 100644" } });
    await read();
    await assert.rejects(open(removed), /file_outside/);
    await assert.rejects(open(secret, "info"), /file_unsupported/);
    assert.equal((await open(secret)).reason, "private");
    await assert.rejects(open(linked, "browser"), /file_outside/);
    await assert.rejects(open(hard, "editor"), /file_unsupported/);
    await assert.rejects(open(script, "browser"), /file_unsupported/);
    assert.equal(opens.length, 0);
  }));

test("an unregistered, archived, remote or changed owner cannot route a cross-workspace open", () =>
  outsideChange(async ({ doc, open, env, owner, opens }) => {
    for (const trees of [
      [],
      [{ ...owner, hostId: "remote" }],
      [{ ...owner, isArchived: true }],
      [{ ...owner, runtimeOwnerEnvironmentId: "other" }],
    ]) {
      env.trees = trees;
      await assert.rejects(open(doc, "editor"), /file_unregistered/);
    }
    env.trees = [owner];
    env.owner = { ...owner, id: "changed" };
    await assert.rejects(open(doc, "editor"), /not_permitted/);
    env.owner = { ...owner, hostId: "remote" };
    await assert.rejects(open(doc, "editor"), /not_permitted/);
    assert.equal(opens.length, 0);
  }));
async function outsideLinks(run) {
  return fixture(async ({ base, root, agents, page, worktree }) => {
    const remote = join(base, "문서 (모의 면접)");
    await mkdir(remote);
    const owner = { path: remote, id: "project::" + remote, hostId: "local" };
    const doc = join(remote, "자료 (최종).md"),
      html = join(remote, "자료 (최종).html"),
      pdf = join(remote, "자료 (최종).pdf");
    const outside = join(base, "외부 파일.md");
    const neighbor = join(remote, "neighbor.md");
    await writeFile(join(root, "자료 (최종).md"), "다른 워크트리의 같은 이름");
    await writeFile(doc, "# First");
    await writeFile(html, "<h1>Two</h1>" + " ".repeat(2800000));
    await writeFile(pdf, "%PDF-1.7\n");
    await writeFile(outside, "# Other");
    await writeFile(neighbor, "untouched");
    const item = {
      itemId: "message-with-citations",
      revision: 2,
      sequence: 1,
      body: {
        kind: "message",
        role: "assistant",
        blocks: [
          {
            type: "text",
            text: [
              "[문서](" + doc + ")",
              "[자료](" + html + ")",
              "[휴대용](" + pathToFileURL(pdf).href + ")",
              "[별도](" + outside + ")",
              "[같은 문서](../문서 (모의 면접)/자료 (최종).md)",
            ].join("\n\n"),
          },
        ],
      },
    };
    page.items.push(item);
    const calls = [],
      writes = [],
      tabs = [];
    const env = { owner, source: worktree, readonly: false };
    const native = async (_, method, args) => {
      calls.push(method);
      if (method === "files.readChunk") {
        const part = await workspaceChunk(remote, "id:" + owner.id, args);
        env.onChunk?.();
        return part;
      }
      if (method === "agentSession.history") return { ok: true, page };
      if (method === "agentSession.item")
        return { item: args.itemId === item.itemId ? item : undefined };
      if (method === "files.resolveTerminalPath") {
        assert.equal(args.worktree, "id:" + worktree.id);
        assert.equal(args.crossWorkspace, true);
        const p = args.pathText,
          grant = p === outside;
        if (env.resolution) return env.resolution;
        const absolutePath = p,
          relativePath = grant ? null : p.slice(remote.length + 1);
        return {
          exists: true,
          isDirectory: false,
          absolutePath,
          relativePath,
          worktree: grant ? worktree.id : owner.id,
          openTarget: {
            absolutePath,
            provider: "local",
            ...(grant
              ? {
                  kind: "absolute-file",
                  grantId: "host-only",
                  readOnly: env.readonly,
                  byteLength: 7,
                }
              : { kind: "worktree-file", relativePath }),
          },
        };
      }
      if (method === "files.writeIfUnchanged") {
        assert.equal(args.worktree, "id:" + owner.id);
        assert.equal(args.relativePath, "자료 (최종).md");
        await writeFile(doc, args.content);
      } else if (method === "files.writeTerminalArtifact") {
        assert.equal(args.worktree, "identity:wt2:local:checkout");
        assert.equal(args.absolutePath, outside);
        assert.equal(args.grantId, "host-only");
        await writeFile(outside, args.content);
      } else throw Error("Unexpected method " + method);
      writes.push(method);
      return { ok: true };
    };
    const cli = async (args) => {
      if (args[0] === "worktree")
        return { worktree: args[3] === "id:" + worktree.id ? worktree : env.owner };
      if (args[0] === "tab") {
        tabs.push(args);
        return { browserPageId: "file-demo" };
      }
      throw Error("Unexpected action");
    };
    const grid = createGrid(
      async () => ({ agents, runtimeId: "runtime" }),
      native,
      undefined,
      cli,
      async () => "folder:grid",
    );
    const panel = "chat-panel";
    const { scope } = await grid.read({ id }, undefined, panel);
    const source = (href) => ({ id, scope, href, fromMessage: item.itemId });
    const open = (href, destination = "side", extra = {}, caller = panel) =>
      grid.openFile({ ...source(href), destination, ...extra }, undefined, caller);
    const save = async (href, revision) => {
      const data = Buffer.from("# Saved");
      return grid.saveFile(
        {
          ...source(href),
          revision,
          nonce: randomUUID(),
          size: data.length,
          offset: 0,
          content: data.toString("base64"),
        },
        undefined,
        panel,
      );
    };
    await run({
      root,
      owner,
      doc,
      html,
      pdf,
      outside,
      neighbor,
      env,
      item,
      grid,
      source,
      open,
      save,
      calls,
      tabs,
      writes,
      panel,
      page,
    });
  });
}

test("a sandbox link outside the workspace still requires the exact current message", () =>
  outsideLinks(async ({ open, neighbor, calls, item, grid, panel }) => {
    const href = "sandbox:" + encodeURI(neighbor);
    item.revision++;
    item.body.blocks[0].text = "[메모](" + href + ")";
    await grid.read({ id }, undefined, panel);
    await assert.rejects(open(href, "side", { fromMessage: undefined }), /file_outside/);
    await assert.rejects(open(href, "side", {}, "another-panel"), /file_outside/);
    assert.equal(calls.includes("files.resolveTerminalPath"), false);
    assert.equal((await open("file://" + encodeURI(neighbor))).text, "untouched");
    item.revision++;
    item.body.blocks[0].text = "Removed";
    await assert.rejects(open(href), /file_outside/);
  }));

test("Markdown, large HTML and PDF in a chat resolve through Orca to their own workspace", () =>
  outsideLinks(async ({ open, doc, html, pdf, grid, panel, source, save, tabs, writes }) => {
    assert.equal((await open(doc, "info")).path.normalize(), doc);
    const file = await open(doc);
    assert.equal(file.text, "# First");
    assert.ok(file.revision);
    await save(doc, file.revision);
    assert.deepEqual(writes, ["files.writeIfUnchanged"]);
    assert.equal(await readFile(doc, "utf8"), "# Saved");
    await assert.rejects(save(doc, file.revision), { code: "conflict" });
    assert.equal((await open("../문서 (모의 면접)/자료 (최종).md")).text, "# Saved");
    assert.equal((await open(html, "browser")).opened, true);
    assert.deepEqual(tabs[0], [
      "tab",
      "create",
      "--worktree",
      "id:folder:grid",
      "--url=" + pathToFileURL(await realpath(html)).href,
      "--split",
      "right",
    ]);
    const uri = pathToFileURL(pdf).href;
    assert.equal((await open(uri)).pdf, true);
    assert.equal(
      Buffer.from(
        (await grid.fileMedia({ source: source(uri) }, undefined, panel)).content,
        "base64",
      ).toString(),
      "%PDF-1.7\n",
    );
  }));

test("a draft under .git opens for editing and launches like any other document", async () => {
  const draft = ".git/local-drafts/PR 초안.md";
  const write = async (root) => {
    const path = join(root, draft);
    await mkdir(join(root, ".git/local-drafts"), { recursive: true });
    await writeFile(path, "# 초안");
    return path;
  };
  await fixture(async ({ root, action, calls, grid, scope }) => {
    const path = await write(root);
    const side = (href) =>
      grid.openFile({ id, scope, href, destination: "side" }, undefined, "panel");
    const file = await side(draft);
    assert.equal(file.text, "# 초안");
    assert.ok(file.revision);
    await action("system", draft);
    assert.deepEqual(calls.at(-1), ["launch", path]);
    await writeFile(join(root, ".git-credentials"), "private");
    assert.equal((await side(".git-credentials")).reason, "private");
  });
  await outsideLinks(async ({ open, owner, item, grid, panel }) => {
    const path = await write(owner.path);
    item.revision++;
    item.body.blocks[0].text = "[초안](" + path + ")";
    await grid.read({ id }, undefined, panel);
    const file = await open(path);
    assert.equal(file.text, "# 초안");
    assert.ok(file.revision);
    assert.equal((await open(path, "info")).system, true);
  });
});

test("a file outside all projects uses the host grant only inside the worker", () =>
  outsideLinks(async ({ open, outside, save, writes, env }) => {
    const file = await open(outside);
    assert.equal(file.text, "# Other");
    assert.equal(JSON.stringify(file).includes("host-only"), false);
    await save(outside, file.revision);
    assert.deepEqual(writes, ["files.writeTerminalArtifact"]);
    assert.equal(await readFile(outside, "utf8"), "# Saved");
    env.readonly = true;
    assert.equal((await open(outside)).revision, undefined);
    await assert.rejects(save(outside, file.revision), { code: "not_permitted" });
  }));

test("a removed citation cannot authorize an external save after file inspection", () =>
  outsideLinks(async ({ open, doc, item, env, save, writes }) => {
    const { revision } = await open(doc);
    env.onChunk = () => {
      item.revision++;
      item.body.blocks[0].text = "Link removed";
    };
    await assert.rejects(save(doc, revision), /file_outside/);
    assert.deepEqual(writes, []);
    assert.equal(await readFile(doc, "utf8"), "# First");
  }));

test("a terminal artifact edit that exceeds 256 KiB after restoring BOM and CRLF never writes", () =>
  outsideLinks(async ({ open, grid, panel, outside, source, writes }) => {
    const original = "\uFEFFa\r\n";
    await writeFile(outside, original);
    const { revision } = await open(outside);
    const bytes = Buffer.from("a".repeat(256 * 1024 - 4) + "\n");
    const nonce = randomUUID();
    const send = async () => {
      for (let offset = 0; offset < bytes.length; offset += 36 * 1024) {
        const part = bytes.subarray(offset, offset + 36 * 1024);
        await grid.saveFile({
          ...source(outside),
          revision,
          nonce,
          offset,
          size: bytes.length,
          content: part.toString("base64"),
        }, undefined, panel);
      }
    };
    await assert.rejects(send(), { code: "too_large" });
    assert.deepEqual(writes, []);
    assert.equal(await readFile(outside, "utf8"), original);
  }));

test("only a cited path from the same panel, current chat and local host may cross the workspace", () =>
  outsideLinks(async ({ open, source, doc, neighbor, item, env, owner, calls }) => {
    for (const fields of [
      { fromMessage: undefined },
      { fromMessage: "other" },
      { fromChange: true },
    ])
      await assert.rejects(open(doc, "info", fields));
    await assert.rejects(open(neighbor, "info"));
    await assert.rejects(open(doc, "info", {}, "foreign-panel"));
    assert.equal(calls.includes("files.resolveTerminalPath"), false);
    env.owner = { ...owner, hostId: "remote" };
    await assert.rejects(open(doc));
    env.owner = { ...owner, isArchived: true };
    await assert.rejects(open(doc));
    env.owner = owner;
    env.resolution = {
      exists: true,
      isDirectory: false,
      worktree: owner.id,
      relativePath: "neighbor.md",
      absolutePath: neighbor,
      openTarget: {
        provider: "local",
        kind: "worktree-file",
        relativePath: "neighbor.md",
        absolutePath: neighbor,
      },
    };
    await assert.rejects(open(doc));
    delete env.resolution;
    item.revision++;
    item.body.blocks[0].text = "Removed";
    await assert.rejects(open(doc));
  }));
