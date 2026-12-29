import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { failure } from "./grid.mjs";
import { editorUnavailable, readLocalInventory } from "./local.mjs";
import { WORKTREE_LIMIT } from "./worktree-catalog.mjs";

function installedCli(home) {
  if (process.platform !== "darwin") throw failure("unavailable");
  for (const apps of ["/Applications", join(home, "Applications")]) {
    const file = join(apps, "Orca.app/Contents/Resources/bin/orca");
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {
      /* Try the user installation. */
    }
  }
  throw failure("unavailable");
}

// These codes, like a missing reply, leave open whether Orca is still installing.
const unansweredUpdate = ["runtime_timeout", "runtime_unavailable", "invalid_runtime_response"];

function updateError(error, code) {
  if (code === "approval_required") return code;
  return !code || unansweredUpdate.includes(code) ? cliError(error, code) : "update_failed";
}

function cliError(error, code) {
  if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "too_large";
  if (error?.killed || code === "runtime_timeout") return "timeout";
  if (["runtime_unavailable", "agent_unavailable", "incompatible_runtime"].includes(code))
    return "unavailable";
  if (
    [
      "agent_terminal_unsupported",
      "agent_unknown",
      "runtime_access_denied",
      "unauthorized",
    ].includes(code)
  )
    return "not_permitted";
  if (code === "rate_limited") return "rate_limited";
  return "action_failed";
}

// Do not forward routing overrides, credentials or the editor's PATH. Both read and
// send must reach the same profile as the worker, never a machine-wide fallback.
export function runCLI(args, signal) {
  const command = ["agent", ...args];
  if (args.length === 1 && args[0] === "list") return inventory(command, signal);
  return execute(command, signal);
}

export function readWorktrees(signal) {
  return inventory(["worktree", "ps", "--limit", String(WORKTREE_LIMIT)], signal, {
    limit: WORKTREE_LIMIT,
  });
}

export function runLocalOrca(args, signal) {
  if (
    args.length === 4 &&
    args[0] === "worktree" &&
    args[1] === "show" &&
    args[2] === "--worktree" &&
    typeof args[3] === "string" &&
    /^id:[^\x00-\x1f\x7f]+$/.test(args[3])
  )
    return inventory([...args], signal, { worktree: args[3] });
  return execute(args, signal);
}

async function inventory(command, signal, options) {
  try {
    const result = await readLocalInventory(options, signal);
    if (signal?.aborted) throw failure("cancelled");
    return result;
  } catch (error) {
    if (signal?.aborted) throw failure("cancelled");
    if (error.code !== "unavailable") throw error;
    return execute(command, signal);
  }
}

function execute(args, signal) {
  if (signal?.aborted) return Promise.reject(failure("cancelled"));
  const home = homedir();
  const profile = process.env.ORCA_USER_DATA_PATH;
  if (!profile || !isAbsolute(profile) || !isAbsolute(home)) throw failure("unavailable");
  const file = installedCli(home);
  const updating = args[0] === "plugin" && args[1] === "update";
  const options = {
    cwd: home,
    shell: false,
    maxBuffer: 12 * 1024 * 1024,
    timeout: updating ? 610000 : 12000,
    signal,
    env: {
      HOME: home,
      USER: process.env.USER,
      LANG: "en_US.UTF-8",
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      ORCA_USER_DATA_PATH: profile,
      ORCA_BACKGROUND_LAUNCH: "1",
    },
  };
  return new Promise((resolve, reject) => {
    // execFile errors include the command line and stderr. Pass only normalized codes.
    execFile(file, [...args, "--json"], options, (error, stdout) => {
      if (signal?.aborted) return reject(failure("cancelled"));
      let response;
      try {
        response = JSON.parse(stdout);
      } catch {
        /* No valid CLI envelope. */
      }
      const pendingTurn =
        args[0] === "agent" &&
        args[1] === "wait" &&
        error?.code === 2 &&
        response?.result?.status === "timed_out";
      if ((error && !pendingTurn) || response?.ok !== true || !response.result) {
        const code = response?.error?.code;
        if (
          args[0] === "plugin" && args[1] === "open" &&
          response?.ok === false && editorUnavailable(response.error)
        )
          return reject(failure("editor_unavailable"));
        reject(failure((updating ? updateError : cliError)(error, code)));
      } else {
        resolve(
          args[0] === "agent" && args[1] === "list"
            ? { ...response.result, runtimeId: response._meta?.runtimeId }
            : response.result,
        );
      }
    });
  });
}
