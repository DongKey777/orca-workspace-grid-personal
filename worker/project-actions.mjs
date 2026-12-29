import { execFile } from "node:child_process";
import { lstat, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function check(signal) {
  if (signal?.aborted) fail("cancelled");
}

const allowedErrors = new Set([
  "cancelled",
  "unavailable",
  "timeout",
  "not_permitted",
  "rate_limited",
]);
async function call(native, runtime, method, params, signal) {
  check(signal);
  try {
    const result = await native(runtime, method, params, signal);
    check(signal);
    return result;
  } catch (error) {
    check(signal);
    fail(allowedErrors.has(error?.code) ? error.code : "action_failed");
  }
}

const text = (s) =>
  typeof s === "string" && s.length && s === s.trim() && !/[\x00-\x1f\x7f]/.test(s);
function directory(value) {
  if (
    !text(value) ||
    value.length > 4096 ||
    value.includes("\\") ||
    /(^|\/)\.\.?(\/|$)/.test(value)
  )
    fail("invalid_path");
  if (value === "~" || value.startsWith("~/")) return join(homedir(), value.slice(1));
  if (!isAbsolute(value)) fail("invalid_path");
  return resolve(value);
}

async function entry(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== "ENOENT") fail("invalid_path");
  }
}

async function parentKey(path) {
  try {
    const folder = await stat(path, { bigint: true });
    if (!folder.isDirectory()) fail("invalid_path");
    return folder.dev + ":" + folder.ino;
  } catch (error) {
    // The host may create a missing default parent along with the project.
    if (error.code === "ENOENT") return path.normalize();
    fail("invalid_path");
  }
}

function checkRemote(url) {
  if (!text(url) || url.length > 4096 || /[\s\\?#]/.test(url)) fail("invalid_url");
  const match =
    /^(?:(?:https:\/\/|ssh:\/\/(?:git@)?)([^/:@]+)(?::(\d+))?\/|git@([^/:@]+):)(.+)$/.exec(url);
  if (!match) fail("invalid_url");
  const [, host, port, sshHost, path] = match;
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(host ?? sshHost) || (port && (+port < 1 || +port > 65535)))
    fail("invalid_url");
  for (const segment of path.replace(/\/$/, "").split("/")) {
    let part;
    try {
      part = decodeURIComponent(segment);
    } catch {
      fail("invalid_url");
    }
    if (!text(part) || part === "." || part === ".." || part.startsWith("-") || /[\\/]/.test(part))
      fail("invalid_url");
  }
}

export async function projectDefaults(native, runtimeId, signal) {
  const [defaults, git] = await Promise.all([
    call(native, runtimeId, "repo.defaultCreateParent", {}, signal),
    call(native, runtimeId, "repo.gitAvailable", {}, signal),
  ]);
  if (typeof git?.available !== "boolean" || !defaults?.parentPath) fail("unavailable");
  return { parentPath: directory(defaults.parentPath), git: git.available };
}

const fields = new Map([
  ["existing", ["mode", "path"]],
  ["new", ["mode", "parentPath", "name", "kind"]],
  ["clone", ["mode", "parentPath", "name", "url"]],
]);

async function planProject(native, runtimeId, input, signal) {
  const keys = fields.get(input?.mode);
  if (
    !keys ||
    Array.isArray(input) ||
    Object.keys(input).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(input, key))
  )
    fail("invalid_params");
  if (input.mode === "existing") {
    const path = await realpath(directory(input.path)).catch(() => fail("invalid_path"));
    if (!(await entry(path))?.isDirectory()) fail("invalid_path");
    const marker = await entry(join(path, ".git"));
    if (marker && !marker.isDirectory() && !marker.isFile()) fail("invalid_path");
    const kind = marker ? "git" : "folder";
    return { path, kind, method: "repo.add", params: { path, kind } };
  }

  const { name } = input;
  if (
    !text(name) ||
    Buffer.byteLength(name) > 255 ||
    /[\\/]/.test(name) ||
    [".", "..", ".git"].includes(name.toLowerCase())
  )
    fail("invalid_params");
  const parentPath = directory(input.parentPath);
  const path = join(parentPath, name);
  if (input.mode === "new") {
    const { kind } = input;
    if (kind !== "git" && kind !== "folder") fail("invalid_params");
    return { path, kind, method: "repo.create", params: { parentPath, name, kind } };
  }
  checkRemote(input.url);
  if (await entry(path)) fail("already_exists");
  const checkedParent = await parentKey(parentPath);
  const params = { url: input.url, destination: parentPath, folderName: name };
  const { target } = (await call(native, runtimeId, "repo.checkCloneTarget", params, signal)) ?? {};
  if (target?.status === "taken" || target?.existingDirectory) fail("already_exists");
  if (target?.status !== "free" || target.folderName !== name) fail("conflict");
  return { path, kind: "git", method: "repo.clone", params, checkedParent };
}

const errors = new Map([
  ["gitIdentityMissing", "git_identity"],
  ["gitInitFailed", "git_init"],
  ["initialCommitFailed", "git_init"],
  ["targetNotEmpty", "already_exists"],
  ["targetNotFolder", "already_exists"],
  ["prepareDirectoryFailed", "invalid_path"],
]);

export async function createProject(native, runtimeId, input, signal, pending) {
  check(signal);
  const { path, kind, method, params, checkedParent } = await planProject(native, runtimeId, input, signal);
  const parent = await parentKey(dirname(path));
  if (checkedParent !== undefined && checkedParent !== parent) fail("conflict");
  const destination = JSON.stringify([runtimeId, parent, basename(path).normalize()]);
  if (pending?.has(destination)) fail("conflict");
  pending?.add(destination);
  let result;
  try {
    if (method !== "repo.add" && (await entry(path))) fail("already_exists");
    result = await call(native, runtimeId, method, params, signal);
  } finally {
    pending?.delete(destination);
  }
  if (result?.error || !result?.repo) fail(errors.get(result?.errorCode) ?? "action_failed");
  const repo = result.repo;
  if (
    !text(repo.id) ||
    !text(repo.displayName) ||
    repo.kind !== kind ||
    (repo.executionHostId ?? "local") !== "local" ||
    (repo.hostId ?? "local") !== "local" ||
    !text(repo.path) ||
    !isAbsolute(repo.path)
  )
    fail("conflict");
  if (repo.path.normalize() !== path.normalize()) {
    const actual = await realpath(path).catch(() => fail("conflict"));
    if (repo.path.normalize() !== actual.normalize()) fail("conflict");
  }
  return { id: repo.id, path: repo.path, kind, displayName: repo.displayName };
}

const choose =
  'try\nreturn POSIX path of (choose folder with prompt "프로젝트 폴더 선택")\non error number -128\nreturn ""\nend try';
export async function chooseProjectFolder(signal) {
  check(signal);
  if (process.platform !== "darwin") fail("unavailable");
  const { stdout } = await promisify(execFile)("/usr/bin/osascript", ["-e", choose], {
    signal,
    cwd: "/",
    shell: false,
    timeout: 120000,
    maxBuffer: 16384,
    env: { HOME: homedir(), LANG: "en_US.UTF-8", PATH: "/usr/bin:/bin" },
  }).catch((error) => {
    check(signal);
    fail(error.killed ? "timeout" : "unavailable");
  });
  check(signal);
  const path = stdout.replace(/\r?\n$/, "");
  return path ? directory(path) : null;
}
