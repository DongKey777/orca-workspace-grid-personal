import { failure } from "./grid.mjs";

const key = "grid.preview.retention.v1";

export function imageRetention(storage, discard) {
  let preference;
  let pending = Promise.resolve();

  async function enabled() {
    if (preference !== undefined) return preference;
    const value = await storage.get(key);
    return (preference ??= value !== false);
  }

  async function request(input, { panel, signal }) {
    if (panel?.surface !== "editor" || panel.contributionId !== "workspace-grid" || !panel.id)
      throw failure("not_permitted");
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some((name) => name !== "enabled" || typeof input.enabled !== "boolean")
    )
      throw failure("invalid_params");
    const result = pending.then(async () => {
      if (signal?.aborted) throw failure("cancelled");
      if (Object.hasOwn(input, "enabled")) {
        await storage.set(key, input.enabled);
        preference = input.enabled;
        if (!preference) await discard();
      }
      return { enabled: await enabled() };
    });
    pending = result.catch(() => {});
    return result;
  }

  return { enabled, request };
}
