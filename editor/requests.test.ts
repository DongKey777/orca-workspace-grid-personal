import { assert, test } from "orca/testing";
import { createBudget, errorCode, readWithRetry } from "./requests";
import { describeError } from "./protocol";

test("six busy chats leave room for file and send actions in every 10-second window", async () => {
  let now = 0;
  const take = createBudget(
    () => now,
    async (ms) => {
      now += ms;
    },
  ).requestSlot;
  const calls: number[] = [];
  for (let i = 0; i < 720; i++) {
    if (i === 200) now += 60000;
    await take();
    calls.push(now);
  }
  assert.equal(calls.filter((at) => at === 0).length, 24);
  for (const time of calls)
    assert.ok(calls.filter((t) => t > time - 10000 && t <= time).length <= 92);
});

test("six history, model and draft reads allow an immediate switch within the host budget", async () => {
  let now = 20;
  const times: number[] = [];
  const take = createBudget(
    () => now,
    async (delay) => {
      now += delay;
    },
  ).requestSlot;
  const burst = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await take();
      times.push(now);
    }
  };
  await burst(2 + 6 * 3);
  await burst(4);
  assert.equal(times[23], 20);
  await burst(68);
  assert.ok(times[91] < 10_020);
  await burst(1);
  assert.equal(times[92], 10_020);
  for (let i = 0; i < 80; i++) {
    now += i % 9 === 1 ? 341 : 17;
    await burst((i % 7) + 1);
  }
  for (let i = 92; i < times.length; i++) assert.ok(times[i] - times[i - 92] >= 10_000);
});
test("suspended readers resume in order without dispatching their full backlog", async () => {
  let now = 20;
  const order: number[] = [];
  const admissions: number[] = [];
  let suspended = false;
  const take = createBudget(
    () => now,
    async (ms) => {
      if (!suspended) {
        now += 60_000;
        suspended = true;
      } else now += ms;
    },
  ).requestSlot;
  await Promise.all(
    Array.from({ length: 128 }, async (_, i) => {
      await take();
      order.push(i);
      admissions.push(now);
    }),
  );
  assert.deepEqual(
    order,
    Array.from({ length: 128 }, (_, i) => i),
  );
  const wake = admissions.filter((at) => at >= 60_000);
  assert.equal(wake.filter((at) => at === wake[0]).length, 24);
  assert.ok(wake[63] - wake[0] >= 40 * 134);
  assert.ok(wake[92] - wake[0] >= 10_000);
  assert.ok(now - 60_000 > 6000);
});
test("a transient read respects Orca's retry time and returns the newest data", async () => {
  const delays: number[] = [];
  let calls = 0;
  const result = await readWithRetry(
    async () => {
      if (++calls === 1) throw { code: "rate_limited", retryAfterMs: 1980 };
      if (calls === 2) throw { code: "rate_limited" };
      return "newest";
    },
    async (ms) => {
      delays.push(ms);
    },
  );
  assert.equal(result, "newest");
  assert.deepEqual(delays, [2010, 900]);
});
test("bounded recovery and permanent errors never retry indefinitely", async () => {
  for (const [code, limit] of [
    ["rate_limited", 3],
    ["unavailable", 2],
    ["timeout", 2],
    ["action_failed", 2],
    ["conflict", 1],
    ["not_permitted", 1],
    ["cancelled", 1],
  ] as const) {
    let calls = 0;
    await assert.rejects(
      readWithRetry(
        async () => {
          calls++;
          throw { code };
        },
        async () => {},
      ),
      (e) => (e as { code?: string })?.code === code,
    );
    assert.equal(calls, limit);
  }
  let missing = 0;
  await assert.rejects(
    readWithRetry(
      async () => {
        missing++;
        throw { code: "action_failed", message: "file_missing" };
      },
      async () => {},
    ),
  );
  assert.equal(missing, 1);
});
test("a rejected skill pick survives Orca's panel error envelope", () => {
  const rejected = { code: "action_failed", message: "stale_skill" };
  assert.equal(errorCode(rejected), "stale_skill");
  assert.match(describeError(rejected), /스킬.*다시 선택/);
  assert.equal(errorCode({ code: "action_failed", message: "other" }), "action_failed");
  assert.equal(errorCode({ code: "timeout", message: "stale_skill" }), "timeout");
});

test("unrelated failures do not report a CLI outage", () => {
  for (const e of [
    new Error(),
    { code: "action_failed" },
    { code: "capability_denied" },
    { code: "cancelled" },
    { code: "rate_limited" },
  ])
    assert.ok(!/CLI|연결할 수/.test(describeError(e)));
});

test("only the newest of a quick series of reports goes out, and leaving the screen does not wait", async () => {
  let wait = 0;
  const sent: string[] = [];
  const latest = createBudget().createLatest(() => wait);
  const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 2));
  };
  const report = (id: string, error?: unknown) => async () => {
    sent.push(id);
    if (error) throw error;
  };
  latest.send(report("at once"));
  assert.deepEqual(sent, ["at once"]);

  wait = 1;
  for (const id of ["a", "b", "c"]) latest.send(report(id));
  assert.deepEqual(sent, ["at once"]);
  wait = 0;
  await settle();
  assert.deepEqual(sent, ["at once", "c"]);

  wait = 1;
  latest.send(report("late"));
  latest.now(report("gone"));
  await settle();
  assert.deepEqual(sent, ["at once", "c", "gone"]);

  latest.send(report("waiting"));
  latest.flush();
  assert.equal(sent.at(-1), "waiting");

  wait = 0;
  latest.send(report("refused", { code: "rate_limited" }));
  await settle();
  assert.equal(sent.filter((id) => id === "refused").length, 3);
  latest.send(report("failed", new Error("offline")));
  await settle();
  assert.equal(sent.filter((id) => id === "failed").length, 1);
});

test("a late refusal cannot bring back an older report", async () => {
  for (const mode of ["send", "now"] as const) {
    const latest = createBudget().createLatest(() => 0);
    const sent: string[] = [];
    let refuse!: () => void;
    latest.send(() => {
      sent.push("old");
      return new Promise<void>((_, reject) => {
        refuse = () => reject({ code: "rate_limited" });
      });
    });
    latest[mode](async () => sent.push("new"));
    refuse();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve));
    assert.deepEqual(sent, ["old", "new"]);
  }
});

test("keys alone cannot stall a read or move the next save past the first opening", async () => {
  let now = 0;
  const budget = createBudget(
    () => now,
    async (ms) => {
      now += ms;
    },
  );
  const save = budget.limiter(16, 1000);
  for (let i = 0; i < 60; i++) budget.key();
  now += 2000;
  for (let i = 0; i < 60; i++) budget.key();
  await budget.requestSlot();
  assert.ok(now <= 3000);
  now = 10_000;
  assert.equal(save(), 0);
});

test("queued reads of tabs that went out of sight leave their places free", async () => {
  let now = 0;
  const budget = createBudget(
    () => now,
    async (ms) => {
      now += ms;
    },
  );
  let shown = true;
  const queued = Array.from({ length: 40 }, () => budget.requestSlot(() => shown));
  shown = false;
  await Promise.all(queued);
  for (let i = 0; i < 24; i++) await budget.requestSlot();
  assert.equal(now, 0);
});
