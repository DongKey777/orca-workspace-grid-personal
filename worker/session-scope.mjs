import { createHash } from "node:crypto";

export function chatScope({ runtimeId, sessionId, worktreeId }, epoch) {
  return createHash("sha256")
    .update(JSON.stringify([runtimeId, sessionId, epoch, worktreeId]))
    .digest("hex");
}

export async function tail(call, target, limit, signal) {
  const { runtimeId, sessionId } = target;
  const result = await call(
    runtimeId,
    "agentSession.history",
    { sessionId, direction: "tail", limit },
    signal,
  );
  if (!result?.ok || result.page?.sessionId !== sessionId || !Array.isArray(result.page.items))
    throw Object.assign(new Error("conflict"), { code: "conflict" });
  return result.page;
}
