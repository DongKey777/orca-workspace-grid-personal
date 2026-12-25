// Orca allows 120 frame messages per sliding 10 s window. Reserve 28 for
// interactive actions, storage and the host heartbeat.
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export function createPacer(now = () => performance.now(), sleep = pause) {
  const interval = 134;
  const burst = 24;
  const admissions = new Float64Array(92).fill(-Infinity);
  let oldest = 0;
  let next = -Infinity;
  let pending = Promise.resolve();
  const acquire = async () => {
    const earliest = Math.max(next, admissions[oldest] + 10_000);
    let time = now();
    // Check the time again after sleep. A suspended tab must not flush its
    // entire backlog when macOS wakes up.
    while (time < earliest) {
      await sleep(earliest - time);
      time = now();
    }
    admissions[oldest] = time;
    oldest = (oldest + 1) % admissions.length;
    next = Math.max(next, time - (burst - 1) * interval) + interval;
  };
  // Serialize admission only. A slow session never holds up other responses.
  return () => (pending = pending.then(acquire));
}
export const requestSlot = createPacer();

/** For messages outside that pace: `burst` at once, then one per `interval` ms. */
export function limiter(burst: number, interval: number) {
  let spent = 0;
  // Returns 0 when `count` messages may go out now and leave `keep`, else how long to wait.
  return (count = 1, keep = 0) => {
    const now = performance.now();
    const next = Math.max(spent, now) + count * interval;
    const wait = Math.max(0, next + (keep - burst) * interval - now);
    if (!wait) spent = next;
    return wait;
  };
}

/**
 * For reports that can change faster than Orca takes them. What `spare` lets through goes out at
 * once. Otherwise the newest one waits for a slot, ahead of any read asked for later.
 */
export function createLatest(spare?: () => number, slot: () => Promise<void> = requestSlot) {
  let next: (() => void) | undefined;
  function run() {
    const newest = next;
    next = undefined;
    newest?.();
  }
  return {
    send(report: () => void) {
      const waiting = !!next;
      next = report;
      if (waiting) return;
      if (spare?.() === 0) run();
      else void slot().then(run);
    },
    now(report: () => void) {
      next = report;
      run();
    },
  };
}

export function errorCode(error: unknown) {
  const failure = error as { code?: string; message?: string } | undefined;
  // Orca wraps worker codes outside its panel allowlist in action_failed.
  if (failure?.code === "action_failed" && failure.message === "stale_skill") return "stale_skill";
  return failure?.code;
}

// Read-only calls only. A lost reply to a send, save or tool action does not
// mean the operation failed, so those calls must never be replayed here.
export async function readWithRetry<T>(run: () => Promise<T>, wait = pause): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const code = errorCode(error);
      const message = (error as { message?: string })?.message;
      if (message === "file_missing" || message === "image_unavailable") throw error;
      const limited = code === "rate_limited";
      if (
        attempt >= (limited ? 2 : 1) ||
        (!limited && code !== "unavailable" && code !== "action_failed" && code !== "timeout")
      )
        throw error;
      const retry = (error as { retryAfterMs?: number }).retryAfterMs;
      const hint =
        limited && typeof retry === "number" && Number.isFinite(retry)
          ? Math.max(0, Math.min(10000, retry)) + 30
          : 0;
      await wait(Math.max(hint, limited ? 450 * 2 ** attempt : 300));
    }
  }
}
