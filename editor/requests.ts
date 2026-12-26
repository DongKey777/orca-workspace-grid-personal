// Orca refuses a frame's messages above 120 per sliding 10 s with `rate_limited`. Every request,
// storage call and cancel counts, and so do two messages per keydown with ⌘ or ⌃ that Orca posts
// itself.
//
// One ledger per frame records what comes often: all that waits in `requestSlot` (chat and list
// reads, uploads, backups), layout reads and saves, reports and those keys. It does not record what
// a person starts now and then (send, stop, options, files, menus) nor cancels. LIMIT - READS and
// SPARE leave room for that.
//
// Orca keeps a second count of 120, of calls without keys, per plugin over all its windows. This
// ledger cannot see it, so with two busy windows a call can be refused while there is room here.
// Reads, saves and reports then go again when Orca says.
const LIMIT = 120;
const WINDOW = 10_000;
// How many of them may go through `requestSlot`.
const READS = 92;
// What a save or a report leaves free, at least enough for the next chord.
const SPARE = 8;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createBudget(now = () => performance.now(), sleep = pause) {
  const interval = 134;
  const burst = 24;
  // When the last LIMIT messages went out. Orca refuses anything above that, so older ones never
  // decide anything.
  const sent = new Float64Array(LIMIT).fill(-Infinity);
  // Those of `requestSlot` among them, so that keys and reports cannot take a read's place.
  const reads = new Float64Array(READS).fill(-Infinity);
  let oldest = 0;
  let read = 0;
  let pace = -Infinity;
  let pending = Promise.resolve();
  function record(at: number, count: number) {
    for (let i = 0; i < count; i++) {
      sent[oldest] = at;
      oldest = (oldest + 1) % LIMIT;
    }
  }
  /** Ms until `count` more messages fit below `cap`, 0 when they fit now. */
  function until(count: number, cap: number, at: number) {
    const rank = Math.min(LIMIT, Math.max(1, cap - count + 1));
    return Math.max(0, sent[(oldest - rank + LIMIT) % LIMIT] + WINDOW - at);
  }
  const acquire = async () => {
    for (;;) {
      const time = now();
      // Keys are not a read's doing and a refused read costs nothing, so a read keeps its own pace
      // and lets `readWithRetry` answer Orca when the keyboard has filled the window.
      const wait = Math.max(pace - time, reads[read] + WINDOW - time);
      // Check the time again after sleep. A suspended tab must not flush its entire backlog when
      // macOS wakes up, and anything else may have spent meanwhile.
      if (wait > 0) {
        await sleep(wait);
        continue;
      }
      record(time, 1);
      reads[read] = time;
      read = (read + 1) % READS;
      pace = Math.max(pace, time - (burst - 1) * interval) + interval;
      return;
    }
  };
  /** Records messages that left without waiting, the keys Orca posts included. */
  const spend = (count = 1) => record(now(), count);

  /**
   * For messages that must not wait behind a read: `burst` at once, then one per `interval` ms,
   * and never into the room the budget keeps for everything else. Returns 0 when `count` more may
   * go out now and leave `keep` of both, and reserves them for the caller. Otherwise the ms to wait.
   */
  function limiter(burst: number, interval: number) {
    let spent = 0;
    return (count = 1, keep = 0) => {
      const at = now();
      const next = Math.max(spent, at) + count * interval;
      const wait = Math.max(
        next + (keep - burst) * interval - at,
        until(count, LIMIT - SPARE - keep, at),
      );
      if (wait > 0) return wait;
      spent = next;
      record(at, count);
      return 0;
    };
  }

  /**
   * For a report or save whose newest value is the only one that matters. It leaves as soon as
   * `rate` allows, never behind a read: a few at once, then about twice a second. A refusal costs
   * nothing, so the newest value goes again.
   */
  function createLatest(rate = limiter(4, 500)) {
    let newest: (() => Promise<unknown>) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;
    let refusals = 0;
    function flush() {
      const report = newest;
      if (!report) return;
      clearTimeout(timer);
      timer = undefined;
      newest = undefined;
      spend();
      void report().catch(() => {});
    }
    function run() {
      timer = undefined;
      if (!newest) return;
      const wait = rate();
      if (wait) {
        timer = setTimeout(run, wait);
        return;
      }
      const report = newest;
      const sent = generation;
      newest = undefined;
      void report().catch((error) => {
        const again = retryAfter(error);
        if (again === undefined || sent !== generation || ++refusals > 2) return;
        newest = report;
        timer = setTimeout(run, again);
      });
    }
    return {
      send(report: () => Promise<unknown>) {
        generation++;
        newest = report;
        refusals = 0;
        if (timer === undefined) run();
      },
      /** Sends what waits at once, for when the frame goes away. */
      flush,
      /** Replaces what waits and sends it at once. */
      now(report: () => Promise<unknown>) {
        generation++;
        newest = report;
        flush();
      },
    };
  }

  return {
    // Serialize admission only. A slow session never holds up other responses.
    requestSlot: () => (pending = pending.then(acquire)),
    spend,
    limiter,
    createLatest,
  };
}
export const frameBudget = createBudget();
export const { requestSlot, spend, createLatest } = frameBudget;

export function errorCode(error: unknown) {
  const failure = error as { code?: string; message?: string } | undefined;
  // Orca wraps worker codes outside its panel allowlist in action_failed.
  if (failure?.code === "action_failed" && failure.message === "stale_skill") return "stale_skill";
  return failure?.code;
}

/** How long Orca asks a refused message to wait, or nothing when it failed for another reason. */
export function retryAfter(error: unknown) {
  if (errorCode(error) !== "rate_limited") return;
  const hint = (error as { retryAfterMs?: number }).retryAfterMs;
  return typeof hint === "number" && Number.isFinite(hint)
    ? Math.max(0, Math.min(10000, hint)) + 30
    : 0;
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
      const again = retryAfter(error);
      const limited = again !== undefined;
      if (
        attempt >= (limited ? 2 : 1) ||
        (!limited && code !== "unavailable" && code !== "action_failed" && code !== "timeout")
      )
        throw error;
      await wait(Math.max(again ?? 0, limited ? 450 * 2 ** attempt : 300));
    }
  }
}
