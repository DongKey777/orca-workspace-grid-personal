import { execFile } from "node:child_process";
import { unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { directory, readRecord, replaceRecord } from "./backup.mjs";
import { createWorkspaceMutes } from "./workspace-mutes.mjs";
import { MAX_PANES } from "./limits.mjs";

// Absent means on. Only turning it off is stored.
const enabledKey = "grid.quiet.enabled.v1";
const FRAME = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SESSION = /^[A-Za-z0-9_-]{8,128}$/;
const SCOPE = /^[a-f0-9]{64}$/;
// Editors renew every 3 s while a chat is visible.
const LEASE_MS = 10_000;
const MAX_FRAMES = 24;
const RETRY_MS = [2000, 5000, 15_000, 30_000, 60_000];
// While Grid holds a mute, a heartbeat re-reads Orca this often to notice changes made elsewhere.
const RECHECK_MS = 6000;
// How stale Orca's window focus may be when an unfocused Grid shows chats.
const POLL_MS = 1500;
// Orca's DESKTOP_AWAY_SECONDS: after this long without input, nobody is at the Mac.
const AWAY_S = 180;
// While nobody is at the Mac, heartbeats read presence again at most this often.
const PRESENCE_MS = 2500;
const realTimers = {
  set(run, ms) {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    return timer;
  },
  clear: (timer) => clearTimeout(timer),
};

function fail(code) {
  return Object.assign(new Error(code), { code });
}

function fields(input, keys) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(input, key))
  )
    throw fail("invalid_params");
}

function parse(input) {
  const action = input?.action;
  if (action === "status") fields(input, ["action"]);
  else if (action === "set") {
    fields(input, ["action", "enabled"]);
    if (typeof input.enabled !== "boolean") throw fail("invalid_params");
  } else if (action === "report") {
    fields(input, ["action", "frame", "seq", "focused", "chats"]);
    const { frame, seq, focused, chats } = input;
    if (
      typeof focused !== "boolean" ||
      typeof frame !== "string" ||
      !FRAME.test(frame) ||
      !Number.isSafeInteger(seq) ||
      seq < 1 ||
      !Array.isArray(chats) ||
      chats.length > MAX_PANES
    )
      throw fail("invalid_params");
    for (const chat of chats) {
      fields(chat, ["id", "scope"]);
      if (
        typeof chat.id !== "string" ||
        !SESSION.test(chat.id) ||
        typeof chat.scope !== "string" ||
        !SCOPE.test(chat.scope)
      )
        throw fail("invalid_params");
    }
  } else throw fail("invalid_params");
  return input;
}

function mutedIn(result) {
  const map = result?.ui?.notificationsMutedByWorktree;
  if (!map || typeof map !== "object" || Array.isArray(map)) throw fail("unavailable");
  return new Set(Object.keys(map).filter((id) => map[id] === true));
}

const keyOf = (worktrees) => [...worktrees].sort().join("\n");

// Hashes of the worktrees Grid muted, in a file only this worker writes. Orca can refuse plugin
// storage once it revokes the plugin, and a restore must still be able to clear its record.
export function quietJournal({
  profile = process.env.ORCA_USER_DATA_PATH,
  root = dirname(dirname(fileURLToPath(import.meta.url))),
} = {}) {
  let file;
  const path = async () => (file ??= join(await directory(profile, root, "grid-quiet-v1"), "owned.json"));
  return {
    async load() {
      const bytes = await readRecord(await path());
      return bytes ? JSON.parse(bytes.toString("utf8")) : [];
    },
    async save(hashes) {
      const target = await path();
      if (hashes.length) return replaceRecord(target, Buffer.from(JSON.stringify(hashes)));
      await unlink(target).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
    },
  };
}

// Seconds since the last keyboard or pointer input anywhere on the Mac. Reads no input itself.
export function systemIdle() {
  return new Promise((resolve) => {
    execFile(
      "/usr/sbin/ioreg",
      ["-c", "IOHIDSystem", "-d", "4", "-r", "-k", "HIDIdleTime"],
      { timeout: 2000, maxBuffer: 1 << 20 },
      (error, stdout) => {
        const match = !error && /"HIDIdleTime" = (\d+)/.exec(stdout);
        resolve(match ? Number(match[1]) / 1e9 : undefined);
      },
    );
  });
}

function anyFocused(result) {
  const windows = result?.windows;
  return Array.isArray(windows) && windows.some((window) => window?.focused === true);
}

export function createQuiet({
  storage,
  journal,
  call,
  worktreeFor,
  idle = systemIdle,
  // Monotonic, so a wall-clock jump cannot stretch a lease.
  clock = () => performance.now(),
  timers = realTimers,
}) {
  const mutes = createWorkspaceMutes({
    read: async () => mutedIn(await call("ui.get", {})),
    write: async (worktreeId, muted) =>
      mutedIn(await call("ui.setWorkspaceNotificationMuted", { worktreeId, muted })),
    load: () => journal.load(),
    save: (hashes) => journal.save(hashes),
  });
  // caller + frame -> what that editor last saw. Empty views stay until their lease ends so a
  // delayed older report from the same editor cannot bring a hidden chat back.
  const frames = new Map();
  let enabled;
  let loading;
  let goal;
  let issue;
  let version = 0;
  let running;
  let expiry;
  let retry;
  let failures = 0;
  let disposed = false;
  let settled = -Infinity;
  let windowFocused = false;
  let polled = -Infinity;
  let polling;
  let poller;
  let switching = Promise.resolve();
  let idleSeconds;
  let idleAt = -Infinity;
  let presenceFailed = false;
  let reading;
  let presenceTimer;

  function loadPreference() {
    loading ??= storage.get(enabledKey).then(
      (value) => {
        enabled ??= value !== false;
      },
      () => {
        loading = undefined;
      },
    );
    return loading;
  }

  const present = () => idleSeconds !== undefined && idleSeconds < AWAY_S;

  function desired() {
    const wanted = new Set();
    if (!enabled || disposed || !present()) return wanted;
    const now = clock();
    for (const frame of frames.values())
      if (frame.until > now && (frame.focused || windowFocused))
        for (const id of frame.worktrees) wanted.add(id);
    return wanted;
  }

  function wantsChats() {
    if (!enabled || disposed) return false;
    const now = clock();
    for (const frame of frames.values()) if (frame.worktrees.size && frame.until > now) return true;
    return false;
  }

  // Input only lowers idle time, so a reading of someone present holds until it could reach AWAY_S.
  function presenceStale() {
    const since = clock() - idleAt;
    return present() ? idleSeconds + since / 1000 >= AWAY_S : since >= PRESENCE_MS;
  }

  function readPresence() {
    reading ??= Promise.resolve()
      .then(() => idle())
      .then(
        (value) => (Number.isFinite(value) && value >= 0 ? value : undefined),
        () => undefined,
      )
      .then((value) => {
        idleSeconds = value;
        idleAt = clock();
        presenceFailed = value === undefined;
        reading = undefined;
        watchPresence();
      });
    return reading;
  }

  // Release on time when nobody is at the Mac, even if no editor reports in between.
  function watchPresence() {
    timers.clear(presenceTimer);
    presenceTimer = undefined;
    if (!present() || !wantsChats()) return;
    presenceTimer = timers.set(
      () => {
        presenceTimer = undefined;
        if (!wantsChats()) return;
        void readPresence().then(() => {
          if (keyOf(desired()) !== goal) void sync();
        });
      },
      Math.max(0, (AWAY_S - idleSeconds) * 1000 - (clock() - idleAt)) + 1,
    );
  }

  // A Grid that does not hold keyboard focus still counts while an Orca window has focus.
  function needsWindow() {
    if (!enabled || disposed || !present()) return false;
    const now = clock();
    for (const frame of frames.values())
      if (!frame.focused && frame.worktrees.size && frame.until > now) return true;
    return false;
  }

  function pollWindow() {
    polling ??= call("window.list", {})
      .then(anyFocused, () => false)
      .then((focused) => {
        windowFocused = focused;
        polled = clock();
        polling = undefined;
        watchWindow();
      });
    return polling;
  }

  // Only while Orca has focus does leaving need a quick answer. While away, reports ask again.
  function watchWindow() {
    timers.clear(poller);
    poller = undefined;
    if (!windowFocused || !needsWindow()) return;
    poller = timers.set(() => {
      poller = undefined;
      if (!needsWindow()) return;
      void pollWindow().then(() => {
        if (keyOf(desired()) !== goal) void sync();
      });
    }, POLL_MS);
  }

  function arm() {
    timers.clear(expiry);
    expiry = undefined;
    let next = Infinity;
    for (const frame of frames.values()) if (frame.worktrees.size) next = Math.min(next, frame.until);
    if (next === Infinity) return;
    expiry = timers.set(
      () => {
        expiry = undefined;
        prune();
        if (keyOf(desired()) !== goal) void sync();
      },
      Math.max(0, next - clock()) + 1,
    );
  }

  function prune() {
    const now = clock();
    for (const [key, frame] of frames) if (frame.until <= now) frames.delete(key);
    arm();
  }

  // One change at a time. A newer view makes the running pass stop between Orca calls.
  function sync() {
    version++;
    timers.clear(retry);
    retry = undefined;
    running ??= (async () => {
      try {
        for (;;) {
          const current = version;
          const wanted = desired();
          goal = keyOf(wanted);
          const result = await mutes.apply(wanted, () => current === version);
          if (current !== version) continue;
          issue = result.issue;
          break;
        }
        settled = clock();
        if (!issue) failures = 0;
        else if (!disposed)
          retry = timers.set(
            () => {
              retry = undefined;
              void sync();
            },
            RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)],
          );
      } finally {
        running = undefined;
      }
    })();
    return running;
  }

  function status() {
    if (enabled === undefined) return { enabled: false, issue: "unavailable" };
    const problem = issue ?? (presenceFailed && wantsChats() ? "unavailable" : undefined);
    return problem ? { enabled, issue: problem } : { enabled };
  }

  function report({ frame, seq, focused, chats }, caller) {
    const key = caller + "\n" + frame;
    const prior = frames.get(key);
    if (prior && seq <= prior.seq) return;
    const worktrees = new Set();
    for (const { id, scope } of chats) {
      const worktreeId = worktreeFor(id, scope);
      if (worktreeId) worktrees.add(worktreeId);
    }
    frames.delete(key);
    frames.set(key, { seq, focused, worktrees, until: clock() + LEASE_MS });
    if (frames.size > MAX_FRAMES) frames.delete(frames.keys().next().value);
    prune();
  }

  // One switch change at a time, so the last click wins in memory and in storage.
  function set(on) {
    const next = switching.then(() => change(on));
    switching = next.catch(() => {});
    return next;
  }

  async function change(on) {
    await loadPreference();
    if (on) {
      await storage.delete(enabledKey);
      enabled = true;
      return status();
    }
    enabled = false;
    frames.clear();
    arm();
    await sync();
    try {
      await storage.set(enabledKey, false);
    } catch {
      return { enabled: false, issue: issue ?? "unavailable" };
    }
    return status();
  }

  async function request(input, caller) {
    if (disposed) throw fail("cancelled");
    if (typeof caller !== "string" || !caller) throw fail("invalid_params");
    const { action, ...rest } = parse(input);
    if (action === "set") return set(rest.enabled);
    // Record the view before any await so reports keep their arrival order.
    if (action === "report") report(rest, caller);
    await loadPreference();
    if (action === "report" && wantsChats()) {
      if (presenceStale()) await readPresence();
      else if (!presenceTimer) watchPresence();
    }
    if (action === "report" && needsWindow() && clock() - polled >= POLL_MS) await pollWindow();
    if (action === "report" && keyOf(desired()) !== goal) await sync();
    // Re-read while holding a mute or while a change failed; a running pass already re-reads.
    else if (action === "report" && !running && (goal || issue) && clock() - settled >= RECHECK_MS)
      await sync();
    else if (running) await running;
    if (disposed) throw fail("cancelled");
    return status();
  }

  return {
    request,
    async recover() {
      await sync();
    },
    async dispose() {
      disposed = true;
      frames.clear();
      timers.clear(expiry);
      timers.clear(poller);
      timers.clear(presenceTimer);
      await sync();
      timers.clear(retry);
    },
  };
}
