import { createHash } from "node:crypto";

export function chatScope({ runtimeId, sessionId, worktreeId }, epoch) {
  return createHash("sha256")
    .update(JSON.stringify([runtimeId, sessionId, epoch, worktreeId]))
    .digest("hex");
}

// A continuously listed owner can outlive many reads, but a visible tab can
// be reused without advancing the native epoch or fence.
export function actionKey({ runtimeId, sessionId, ownerToken }, { epoch, fence }) {
  const fields = [runtimeId, sessionId, epoch, fence];
  if (ownerToken) fields.push(ownerToken);
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

export function withCurrentTarget(target, signal, dispatch) {
  return target.whenCurrent ? target.whenCurrent(signal, dispatch) : dispatch();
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
