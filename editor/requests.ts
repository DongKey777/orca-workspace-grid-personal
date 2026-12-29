// Orca refuses a frame's messages above 120 per sliding 10 s with `rate_limited`. Every request,
// storage call and cancel counts, and so do two messages per keydown with ⌘ or ⌃ that Orca posts
// itself.
//
// Orca keeps a second count of 120, of calls without keys, per plugin over all its windows. This
// ledger cannot see it, so with two busy windows a call can be refused while there is room here.
const LIMIT = 120;
const WINDOW = 10_000;
const READS = 92;
// Occasional actions such as sending, opening files and cancelling do not queue here.
const SPARE = 12;
export const SAVE_RESERVE = 6;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// A full window rejects the next message. Recording it would push the oldest accepted
// message out early and keep a save waiting until a rejected key expired.
function windowOf(limit: number) {
  const times = new Float64Array(limit).fill(-Infinity);
  let oldest = 0;
  return {
    wait(at: number, count = 1) {
      return Math.max(0, times[(oldest + count - 1) % limit] + WINDOW - at);
    },
    add(at: number, count = 1) {
      for (let i = 0; i < count && times[oldest] + WINDOW <= at; i++) {
        times[oldest] = at;
        oldest = (oldest + 1) % limit;
      }
    },
  };
}

export function createBudget(now = () => performance.now(), sleep = pause) {
  const interval = 134;
  const burst = 24;
  const sent = windowOf(LIMIT);
  const calls = windowOf(LIMIT);
  const reads = windowOf(READS);
  let pace = -Infinity;
  let pending = Promise.resolve();
  function record(at: number, count: number) {
    sent.add(at, count);
    calls.add(at, count);
  }
  function chargeRead(time: number) {
    reads.add(time);
    pace = Math.max(pace, time - (burst - 1) * interval) + interval;
  }
  function readWait(time: number, until: number) {
    return Math.max(
      pace - time,
      reads.wait(time),
      calls.wait(time, SPARE + SAVE_RESERVE + 1),
      Math.min(sent.wait(time, SPARE + SAVE_RESERVE + 1), until - time),
    );
  }
  const acquire = async (until: number, current?: () => boolean) => {
    while (!current || current()) {
      const time = now();
      const wait = readWait(time, until);
      // Check the time again after sleep. A suspended tab must not flush its entire backlog when
      // macOS wakes up, and anything else may have spent meanwhile.
      if (wait > 0) {
        await sleep(wait);
        continue;
      }
      record(time, 1);
      chargeRead(time);
      return;
    }
  };
  /** Records calls that left without waiting. */
  const spend = (count = 1) => record(now(), count);

  /**
   * For messages that must not wait behind a read: `burst` at once, then one per `interval` ms,
   * and never into the room the budget keeps for everything else. Returns 0 when `count` more may
   * go out now and leave `keep` of both, and reserves them for the caller. Otherwise the ms to wait.
   */
  function limiter(burst: number, interval: number, spare = SPARE) {
    let spent = 0;
    return (count = 1, keep = 0) => {
      const at = now();
      const next = Math.max(spent, at) + count * interval;
      const wait = Math.max(
        next + (keep - burst) * interval - at,
        sent.wait(at, count + spare + keep),
      );
      if (wait > 0) return wait;
      spent = next;
      record(at, count);
      return 0;
    };
  }

  /**
   * For a report or save whose newest value is the only one that matters. It leaves as soon as
   * `rate` allows, never behind a read: two at once, then one per 1.2 seconds. A refusal costs
   * nothing, so the newest value goes again.
   */
  function createLatest(rate = limiter(2, 1200, LIMIT - READS)) {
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
      const ticket = generation;
      newest = undefined;
      void report().catch((error) => {
        const again = retryAfter(error);
        if (again === undefined || ticket !== generation || ++refusals > 2) return;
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

  function requestSeries() {
    const until = now() + 1000;
    return (current?: () => boolean) => (pending = pending.then(() => acquire(until, current)));
  }

  // The intent to send can wait behind an autosave on the same draft. Keep one place for each.
  // Borrow at most two places from queued reads and charge both to their normal pace.
  const draft = limiter(2, 1200, SPARE + SAVE_RESERVE);
  return {
    draftSlot(sending: boolean) {
      const at = now();
      const keep = sending ? 0 : 1;
      if (
        reads.wait(at, 1 + keep) ||
        calls.wait(at, SPARE + SAVE_RESERVE + 1 + keep) ||
        draft(1, keep)
      )
        return requestSeries()();
      chargeRead(at);
      return Promise.resolve();
    },
    requestSeries,
    requestSlot(current?: () => boolean) {
      return requestSeries()(current);
    },
    // A congested queue already combines edits while the autosave waits for admission.
    canBatchDraft: () => readWait(now(), Infinity) === 0,
    canPoll: () => !sent.wait(now(), LIMIT - READS + 1),
    key: () => sent.add(now(), 2),
    spend,
    limiter,
    createLatest,
  };
}
export const frameBudget = createBudget();
export const { requestSlot, createLatest } = frameBudget;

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

export function readMenuSetting<T>(menu: AbortSignal, read: () => Promise<T>) {
  const open = () => !menu.aborted;
  return readWithRetry(async () => {
    await requestSlot(open);
    if (!open()) throw { code: "cancelled" };
    return read();
  });
}
