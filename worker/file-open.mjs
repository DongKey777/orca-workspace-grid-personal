import { chatScope } from "./native-chat.mjs";
import { withCurrentTarget } from "./session-scope.mjs";
import {
  containsPrivateKey,
  privatePaths,
  readSideFile,
  readVerifiedBytes,
  sameFile,
} from "./side-file.mjs";
import { classifyLinkedFile } from "./file-policy.mjs";
import { readGitHead } from "./git-head.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { realpath, lstat, readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Orca only forwards its standard error codes. Keep path-free details in the message.
function refuse(code, message = code) {
  throw Object.assign(new Error(message), { code });
}
function check(signal) {
  if (signal?.aborted) refuse("cancelled");
}
const unsafe = /[\\\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const positive = (n) => Number.isSafeInteger(n) && n > 0;
export const maxArtifactBytes = 256 * 1024;

export function parseFileLink(href, home = homedir(), allowParent = false) {
  if (
    typeof href !== "string" ||
    !href ||
    href.length > 8192 ||
    href !== href.trim() ||
    unsafe.test(href)
  )
    refuse("invalid_params");

  // Do not let URL normalization erase a '..' before we can reject it.
  const raw = href.replace(/^(?:file:\/\/|sandbox:)\/(?!\/)/i, "/");
  const mark = /(?:#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C[1-9]\d*)?)?|:(\d+)(?::(\d+))?)$/i.exec(raw);
  const encoded = mark ? raw.slice(0, mark.index) : raw;
  if (/[?#]|%2f/i.test(encoded)) refuse("invalid_params");
  let path;
  try {
    path = decodeURIComponent(encoded);
  } catch {
    refuse("invalid_params");
  }
  if (
    !path.trim() ||
    unsafe.test(path) ||
    path.includes(":") ||
    path.includes("//") ||
    path.endsWith("/") ||
    (path.startsWith("~") && !path.startsWith("~/"))
  )
    refuse("invalid_params");
  if (
    path.split("/").includes("..") &&
    !(
      allowParent &&
      encoded.startsWith("../") &&
      !path
        .replace(/^(?:\.\.\/)+/, "")
        .split("/")
        .includes("..")
    )
  )
    refuse("not_permitted", "file_outside");
  if (path.startsWith("~/")) path = join(home, path.slice(2));
  if (!mark) return { path };
  const line = Number(mark[1] ?? mark[4]);
  const column = Number(mark[2] ?? mark[5] ?? 1);
  const end = Number(mark[3] ?? line);
  if (!positive(line) || !positive(column) || !positive(end) || end < line)
    refuse("invalid_params");
  // Orca accepts one position. A range opens at its first line.
  return { path, line, ...(mark[2] || mark[5] ? { column } : {}) };
}

function selectorFor(worktree, id) {
  if (
    worktree?.id !== id ||
    typeof worktree.path !== "string" ||
    !isAbsolute(worktree.path) ||
    unsafe.test(worktree.path) ||
    (worktree.hostId != null && worktree.hostId !== "local") ||
    (worktree.identity && worktree.identity.executionHostId !== "local") ||
    worktree.runtimeOwnerEnvironmentId
  )
    refuse("not_permitted");
  if (id.startsWith("folder:")) return "id:" + id;
  // Folder projects may have several independent workspaces in one directory.
  const at = id.indexOf("::");
  const root = id.slice(at + 2).replace(/::workspace:[0-9a-f-]{36}$/, "");
  if (
    at < 1 ||
    !isAbsolute(root) ||
    resolve(root).normalize() !== resolve(worktree.path).normalize()
  )
    refuse("conflict");
  const { identity } = worktree;
  if (!identity) return "id:" + id;
  if (typeof identity.key !== "string" || !/^wt2:local:[A-Za-z0-9%_.~-]+$/.test(identity.key))
    refuse("not_permitted");
  return "identity:" + identity.key;
}

function inside(root, path) {
  const child = relative(root, path);
  return child !== ".." && !child.startsWith("../") && !isAbsolute(child);
}

const crossWorkspaceEditorTypes = new Set([
  ".txt",
  ".md",
  ".mdx",
  ".markdown",
  ".rst",
  ".log",
  ".pdf",
  ".csv",
  ".tsv",
  ".json",
  ".jsonc",
  ".jsonl",
  ".xml",
  ".toml",
  ".yaml",
  ".yml",
  ".diff",
  ".patch",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".ts",
  ".tsx",
  ".java",
  ".kt",
  ".swift",
  ".go",
  ".rs",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
]);
const bundle =
  /\.(?:app|command|bundle|workflow|action|appex|plugin|scptd|xpc|framework|prefpane|pkg|kext|service|terminal|tool)\//i;

function fileError(error) {
  if (["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) refuse("action_failed", "file_missing");
  refuse("action_failed", "file_unavailable");
}

async function checkFileIdentity(path, before) {
  const changed = () => refuse("conflict");
  if (
    (await realpath(path).catch(changed)) !== path ||
    !sameFile(before, await lstat(path, { bigint: true }).catch(changed))
  )
    changed();
}

async function localFile(root, path) {
  const physical = await realpath(root).catch(fileError);
  const candidate = resolve(root, path);
  const names = [candidate];
  let before;
  for (;;) {
    const current = names.at(-1);
    if ((!inside(root, current) && !inside(physical, current)) || unsafe.test(current))
      refuse("not_permitted", "file_outside");
    before = await lstat(current, { bigint: true }).catch(fileError);
    if (!before.isSymbolicLink()) break;
    if (names.length > 32) refuse("not_permitted", "file_outside");
    names.push(resolve(dirname(current), await readlink(current).catch(fileError)));
  }
  const file = await realpath(candidate).catch(fileError);
  if (names.length > 1 && (await realpath(names.at(-1)).catch(fileError)) !== file)
    refuse("not_permitted", "file_outside");
  if (!inside(physical, file) || /\/agent-session-attachments\//i.test(file))
    refuse("not_permitted", "file_outside");
  // Use the resolved relative name, so the CLI never follows a link supplied in chat.
  const name = relative(physical, file);
  if (name.includes(":")) refuse("invalid_params");
  if (names.at(-1) !== file) names.push(file);
  return {
    name, file, names, root: physical, before,
    direct: candidate.normalize() === file.normalize(),
  };
}

const execute = promisify(execFile);
const association = `ObjC.import('AppKit');
function run(argv){
 const file=$.NSURL.fileURLWithPath(argv[0]);
 const app=$.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(file);
 return ObjC.unwrap(app.path) || "";
}`;

export function defaultAppLocationArgs(app, path, { line, column }) {
  if (
    !isAbsolute(app) ||
    unsafe.test(app) ||
    !positive(line) ||
    !["Cursor.app", "Visual Studio Code.app", "Visual Studio Code - Insiders.app"].includes(
      basename(app),
    )
  )
    return;
  return [
    "-n",
    "-g",
    "-a",
    app,
    "--args",
    "--goto",
    path + ":" + line + (positive(column) ? ":" + column : ""),
  ];
}

async function launchMacFile(args, signal, location, verify) {
  if (process.platform !== "darwin") refuse("unavailable");
  const options = {
    cwd: "/",
    env: { PATH: "/usr/bin:/bin", LANG: "en_US.UTF-8" },
    shell: false,
    timeout: 12000,
    maxBuffer: 65536,
    signal,
  };
  if (location) {
    const app = await execute(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", association, args[0]],
      { ...options, timeout: 2500 },
    ).then(
      (result) => result.stdout.trim(),
      () => "",
    );
    const at = defaultAppLocationArgs(app, args[0], location);
    if (at) {
      await verify();
      try {
        await execute("/usr/bin/open", at, options);
        return;
      } catch (error) {
        if (error.killed || signal?.aborted) throw error;
      }
    }
    await verify();
  }
  await execute("/usr/bin/open", args, options);
}

// Internal only. The caller must first authorize this canonical path against
// the selected workspace or a stored attachment already granted to its panel.
export async function fileSystemAction(
  path,
  destination,
  signal,
  launch = launchMacFile,
  { attachment = false, names = [path], check: verifyGrant, authorized, line, column } = {},
) {
  if (
    typeof path !== "string" ||
    !isAbsolute(path) ||
    unsafe.test(path) ||
    !["info", "system", "finder"].includes(destination)
  )
    refuse("invalid_params");
  check(signal);
  if ((await realpath(path).catch(fileError)) !== path) refuse("not_permitted", "file_outside");
  if (await privatePaths(names, attachment).catch(fileError))
    refuse("not_permitted", "file_unsupported");
  const info = await lstat(path, { bigint: true }).catch(fileError);
  if (!info.isFile()) refuse("action_failed", "file_missing");
  if (info.nlink !== 1n) refuse("not_permitted", "file_unsupported");
  const head = await readVerifiedBytes(path, info, signal, 4096).catch((error) => {
    check(signal);
    fileError(error);
  });
  check(signal);
  if (containsPrivateKey(head.toString("latin1"))) refuse("not_permitted", "file_unsupported");
  const action = classifyLinkedFile({
    names,
    isFile: true,
    isDirectory: false,
    mode: Number(info.mode),
    head,
  });
  const reveal = action !== "open" || names.some((name) => bundle.test(name));
  if (authorized) await authorized();
  verifyGrant?.();
  if (destination === "info") {
    const html = !reveal && /\.html?$/i.test(path);
    return { path, system: true, html, ...(reveal ? { reveal: true } : {}) };
  }
  const showInFinder = destination === "finder" || reveal;
  try {
    const location = !showInFinder && line ? { line, ...(column ? { column } : {}) } : undefined;
    await launch(showInFinder ? ["-R", path] : [path], signal, location, async () => {
      if (authorized) await authorized();
      await checkFileIdentity(path, info);
      check(signal);
      verifyGrant?.();
    });
  } catch (error) {
    check(signal);
    if (["conflict", "not_permitted"].includes(error?.code)) refuse(error.code);
    // Child process errors contain local paths and stderr.
    refuse("action_failed", showInFinder ? "file_unavailable" : "file_open_failed");
  }
  return { opened: true };
}

// A changed document can belong to a different registered workspace. A
// containing workspace only determines routing; it never grants access itself.
async function changedOwner(path, cli, signal) {
  const list = await cli(["worktree", "list"], signal);
  const owners = (list?.worktrees ?? []).filter(
    (tree) =>
      typeof tree?.id === "string" &&
      tree.id &&
      !unsafe.test(tree.id) &&
      typeof tree.path === "string" &&
      isAbsolute(tree.path) &&
      !unsafe.test(tree.path) &&
      tree.hostId === "local" &&
      !tree.isArchived &&
      !tree.runtimeOwnerEnvironmentId &&
      inside(tree.path, path),
  );
  owners.sort(
    (a, b) =>
      b.path.length - a.path.length || a.id.length - b.id.length || a.id.localeCompare(b.id),
  );
  const owner = owners[0];
  if (!owner) refuse("not_permitted", "file_unregistered");
  check(signal);
  const { worktree } = await cli(["worktree", "show", "--worktree", "id:" + owner.id], signal);
  const selector = selectorFor(worktree, owner.id);
  if (worktree.isArchived || resolve(worktree.path).normalize() !== resolve(owner.path).normalize())
    refuse("conflict");
  const result = await localFile(worktree.path, path);
  return externalFile(result, selector, owner.id);
}

async function externalFile(result, selector, worktreeId, artifact) {
  if (!result.direct) refuse("not_permitted", "file_outside");
  const stat = await lstat(result.file).catch(fileError);
  if (!stat.isFile() || stat.nlink !== 1) refuse("not_permitted", "file_unsupported");
  const readOnlyChange =
    !!(stat.mode & 0o111) ||
    bundle.test(result.file) ||
    !crossWorkspaceEditorTypes.has(extname(result.file).toLowerCase()) ||
    !!(artifact && (artifact.readOnly || artifact.binary || stat.size > maxArtifactBytes));
  return { ...result, selector, worktreeId, external: true, readOnlyChange, artifact };
}

function equivalent(a, b) {
  return typeof a === "string" && typeof b === "string" && a.normalize() === b.normalize();
}

async function citedOwner(path, origin, target, native, cli, signal) {
  const absolute = resolve(origin.path, path);
  if (await privatePaths([absolute])) refuse("not_permitted", "file_unsupported");
  const owner = await native(
    target.runtimeId,
    "files.resolveTerminalPath",
    {
      worktree: "id:" + target.worktreeId,
      pathText: absolute,
      crossWorkspace: true,
    },
    signal,
  );
  check(signal);
  if (owner?.exists === false) refuse("action_failed", "file_missing");
  const approved = owner?.openTarget;
  if (
    !owner?.exists ||
    owner.isDirectory !== false ||
    !approved ||
    approved.provider !== "local" ||
    !equivalent(approved.absolutePath, owner.absolutePath) ||
    !isAbsolute(owner.absolutePath) ||
    unsafe.test(owner.absolutePath)
  )
    refuse("not_permitted", "file_outside");
  const canonical = await realpath(absolute).catch(fileError);
  if (
    !equivalent(canonical, owner.absolutePath) ||
    !equivalent(
      resolve(await realpath(dirname(absolute)).catch(fileError), basename(absolute)),
      canonical,
    ) ||
    (await privatePaths([canonical]))
  )
    refuse("not_permitted", "file_outside");
  if (approved.kind === "worktree-file") {
    const id = owner.worktree;
    if (
      typeof id !== "string" ||
      !id ||
      unsafe.test(id) ||
      typeof owner.relativePath !== "string" ||
      !owner.relativePath ||
      !equivalent(approved.relativePath, owner.relativePath) ||
      isAbsolute(owner.relativePath) ||
      owner.relativePath.split("/").includes("..")
    )
      refuse("conflict");
    const { worktree } = await cli(["worktree", "show", "--worktree", "id:" + id], signal);
    const selector = selectorFor(worktree, id);
    if (
      worktree.hostId !== "local" ||
      worktree.isArchived ||
      !equivalent(resolve(worktree.path, owner.relativePath), absolute)
    )
      refuse("conflict");
    const file = await localFile(worktree.path, absolute);
    if (!equivalent(file.file, canonical)) refuse("conflict");
    check(signal);
    return externalFile(file, selector, id);
  }
  if (
    approved.kind !== "absolute-file" ||
    owner.worktree !== target.worktreeId ||
    typeof approved.grantId !== "string" ||
    !approved.grantId ||
    owner.relativePath !== null
  )
    refuse("not_permitted", "file_outside");
  const file = await localFile(dirname(canonical), canonical);
  return externalFile(file, selectorFor(origin, origin.id), origin.id, approved);
}

async function checkFileScope(target, scope, native, signal) {
  const { runtimeId, sessionId } = target;
  const history = await native(
    runtimeId,
    "agentSession.history",
    { sessionId, direction: "tail", limit: 1 },
    signal,
  );
  check(signal);
  const page = history?.page;
  if (
    !history?.ok ||
    page?.sessionId !== sessionId ||
    typeof page.epoch !== "string" ||
    !page.epoch ||
    chatScope(target, page.epoch) !== scope
  )
    refuse("conflict");
}

export async function resolveChatFile(
  input,
  signal,
  targetFor,
  native,
  cli,
  caller,
  changes,
  imageGrant,
) {
  const { id, scope, href } = input;
  if (input.fromChange !== undefined && input.fromChange !== true) refuse("invalid_params");
  check(signal);
  if (typeof scope !== "string" || !/^[a-f0-9]{64}$/.test(scope)) refuse("invalid_params");
  const cited = input.fromMessage !== undefined;
  if (
    cited &&
    (input.fromChange ||
      typeof input.fromMessage !== "string" ||
      !input.fromMessage ||
      input.fromMessage.length > 512)
  )
    refuse("invalid_params");
  const { path, line, column } = parseFileLink(href, undefined, cited);
  const target = await targetFor(id, signal, true);
  const worktreeId = target?.worktreeId;
  if (!native || !cli || typeof worktreeId !== "string" || !worktreeId || unsafe.test(worktreeId))
    refuse("not_permitted");
  await checkFileScope(target, scope, native, signal);
  const shown = await cli(["worktree", "show", "--worktree", "id:" + worktreeId], signal);
  const selector = selectorFor(shown?.worktree, worktreeId);
  check(signal);
  let local, verifyLink;
  try {
    local = await localFile(shown.worktree.path, path);
  } catch (error) {
    const candidate = resolve(shown.worktree.path, path);
    if (error.message !== "file_outside" || !caller || inside(shown.worktree.path, candidate))
      throw error;
    const lookup = () => citedOwner(path, shown.worktree, target, native, cli, signal);
    const confirm = () => cited
      ? changes?.messages?.verify(caller, input, target, signal)
      : changes?.verify(caller, input, target, signal);
    let owner;
    if (imageGrant || (cited && (await confirm()))) {
      imageGrant?.();
      check(signal);
      owner = await lookup();
      imageGrant?.();
    } else if (
      input.fromChange &&
      isAbsolute(path) &&
      path === href &&
      resolve(path) === path &&
      (await confirm())
    ) {
      check(signal);
      try {
        owner = await changedOwner(path, cli, signal);
      } catch (missing) {
        if (missing.message !== "file_unregistered" || input.destination === "editor")
          throw missing;
        owner = await lookup();
      }
    } else throw error;
    check(signal);
    if (!imageGrant) verifyLink = confirm;
    local = owner;
  }
  // A different workspace may own the file, but the originating chat owns the grant.
  const { before, ...resolved } = local;
  async function authorized(dispatch = () => {}) {
    check(signal);
    if (verifyLink && !(await verifyLink())) {
      check(signal);
      refuse("not_permitted", "file_outside");
    }
    await checkFileScope(target, scope, native, signal);
    await checkFileIdentity(resolved.file, before);
    check(signal);
    return withCurrentTarget(target, signal, dispatch);
  }
  return withCurrentTarget(target, signal, () => ({
    selector,
    worktreeId,
    ...resolved,
    runtimeId: target.runtimeId,
    line,
    column,
    chat: target,
    authorized,
  }));
}

export async function readChatSide(input, signal, targetFor, native, cli, caller, changes) {
  const resolved = await resolveChatFile(input, signal, targetFor, native, cli, caller, changes);
  const { file, name, direct, selector, runtimeId, line, column, root, chat, authorized } = resolved;
  const { readOnlyChange, artifact } = resolved;
  if (unsafe.test(file)) refuse("invalid_params");
  const target = {
    path: file,
    relative: name,
    ...(line ? { line } : {}),
    ...(column ? { column } : {}),
  };
  const grant = !readOnlyChange &&
    direct &&
    typeof caller === "string" &&
    caller && [
      caller,
      input.id,
      input.scope,
      input.href,
      input.fromMessage,
      input.fromChange,
      selector,
      runtimeId,
      chat.ownerToken,
    ];
  // Absolute artifacts have a separate host grant and no workspace-relative address.
  const readChunk = artifact
    ? undefined
    : (offset, length) => native(
        runtimeId, "files.readChunk", { worktree: selector, relativePath: name, offset, length }, signal,
      );
  const snapshot = await readSideFile(target, signal, grant, { readChunk }).catch((error) => {
    check(signal);
    fileError(error);
  });
  check(signal);
  return withCurrentTarget(chat, signal, () => ({
    ...snapshot,
    selector,
    runtimeId,
    root,
    direct,
    readOnlyChange,
    artifact,
    ownerToken: chat.ownerToken,
    authorized,
  }));
}

export async function openFileBrowser(file, source, gridWorkspace, cli, signal) {
  if (!source || typeof source !== "string" || !gridWorkspace || !cli)
    refuse("not_permitted", "file_unsupported");
  if (source !== (await gridWorkspace())) refuse("conflict");
  check(signal);
  // The chat owns the file, but its browser tab belongs beside the visible Grid.
  const workspace = source.startsWith("identity:") ? source : "id:" + source;
  const result = await cli(
    [
      "tab",
      "create",
      "--worktree",
      workspace,
      "--url=" + pathToFileURL(file).href,
      "--split",
      "right",
    ],
    signal,
  );
  if (typeof result?.browserPageId !== "string" || !result.browserPageId.trim())
    refuse("action_failed", "file_unavailable");
  return { opened: true };
}

export async function openChatFile(
  input,
  signal,
  targetFor,
  native,
  cli,
  { gridWorkspace, launch = launchMacFile, caller, changes } = {},
) {
  const { destination = "editor" } = input;
  if (destination === "side" || destination === "head") {
    const { preview, root, direct, readOnlyChange, authorized } = await readChatSide(
      input,
      signal,
      targetFor,
      native,
      cli,
      caller,
      changes,
    );
    if (destination === "side") return authorized(() => preview);
    if (readOnlyChange || !direct || preview.kind !== "text") return { head: "unavailable" };
    const result = await readGitHead(root, preview.path, signal);
    return authorized(() => result);
  }
  if (!["editor", "system", "finder", "browser", "info"].includes(destination))
    refuse("invalid_params");
  const source = destination === "browser" ? await gridWorkspace?.() : undefined;
  const {
    name,
    file,
    names,
    selector,
    line,
    column,
    worktreeId,
    external,
    readOnlyChange,
    artifact,
    authorized,
  } = await resolveChatFile(input, signal, targetFor, native, cli, caller, changes);
  if (destination !== "browser" && destination !== "editor")
    return fileSystemAction(file, destination, signal, launch, { names, line, column, authorized });
  if ((readOnlyChange || artifact) && !(artifact && destination === "browser"))
    refuse("not_permitted", "file_unsupported");
  if (external && destination === "editor") {
    const { preview } = await readSideFile({ path: file, relative: name }, signal).catch(fileError);
    if (preview.kind === "unsupported" && !preview.pdf) refuse("not_permitted", "file_unsupported");
    check(signal);
  }
  const { html, reveal } = await fileSystemAction(file, "info", signal, launch, { names });
  const run = (args) => authorized(() => cli(args, signal));
  if (destination === "browser") {
    let pdf = false;
    if (!html && !reveal && /\.pdf$/i.test(file)) {
      const snapshot = await readSideFile({ path: file, relative: name }, signal).catch(fileError);
      pdf = snapshot.preview.pdf === true;
    }
    if (!html && !pdf) refuse("not_permitted", "file_unsupported");
    return openFileBrowser(file, source, gridWorkspace, run, signal);
  }
  // --path=value keeps even a filename starting with "--" in a single argument.
  const args = ["file", "open", "--worktree", selector, "--path=" + name, "--focus"];
  if (line) args.push("--line", String(line));
  if (column) args.push("--column", String(column));
  const result = await run(args);
  if (result?.opened !== true || result.worktree !== worktreeId || result.relativePath !== name)
    refuse("action_failed", "file_unavailable");
  return { opened: true };
}
