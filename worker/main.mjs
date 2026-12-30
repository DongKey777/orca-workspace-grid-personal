import { createBackup } from "./backup.mjs";
import { createImageStore } from "./image-store.mjs";
import { imageRetention } from "./image-retention.mjs";
import { createGrid } from "./grid.mjs";
import { callCreation, callNative, callProfile, creationInventory, readSidebarView } from "./local.mjs";
import { createExplorer, targetsFor } from "./creation.mjs";
import { createQuiet, quietJournal } from "./quiet.mjs";
import { readWorktrees, runCLI, runLocalOrca } from "./cli.mjs";
import { createWorktreeCatalog, WORKTREE_LIMIT } from "./worktree-catalog.mjs";
import { createLive } from "./stream.mjs";
import { createUpdates } from "./update.mjs";
import { createNavigation } from "./navigation.mjs";
let live;
let navigation;
let quiet;
export async function deactivate() {
  navigation?.dispose();
  navigation = undefined;
  live?.dispose();
  live = undefined;
  // On quit Orca closes the runtime socket in the same tick, so this restore can fail.
  // The journal lets the next start finish it.
  await quiet?.dispose();
  quiet = undefined;
}

export default function activate(orca) {
  const backup = createBackup(orca);
  backup.register();
  const retention = imageRetention(orca.storage, async () => {
    grid.clearImages();
    await previews.clear();
  });
  const previews = createImageStore(backup, { enabled: retention.enabled });
  void previews.prune();
  orca.panels.handle("grid.imageCache", retention.request);
  navigation = createNavigation(orca);
  navigation.register();
  orca.panels.handle("grid.update", createUpdates(orca.storage));
  live = createLive(orca);
  const grid = createGrid(
    runCLI,
    callNative,
    live,
    runLocalOrca,
    async () => {
      const context = await orca.host.call("workspace.readContext");
      return context?.workspaceId;
    },
    orca.storage,
    async (workspaceId) => orca.host.call("workspace.open", { workspaceId }),
    previews,
    async (runtimeId, signal) => {
      const data = await creationInventory(WORKTREE_LIMIT, signal);
      if (data.runtimeId !== runtimeId) throw Object.assign(new Error("conflict"), { code: "conflict" });
      return targetsFor(data);
    },
  );
  const create = createExplorer({
    inventory: creationInventory,
    native: callCreation,
    host: orca.host,
    grid,
  });
  orca.panels.handle("grid.creation", (input, { signal, panel }) => create(input, signal, panel.id));
  const visibleMutes = createQuiet({
    storage: orca.storage,
    journal: quietJournal(),
    call: callProfile,
    worktreeFor: grid.worktreeFor,
  });
  quiet = visibleMutes;
  void visibleMutes.recover();
  const worktrees = createWorktreeCatalog(readWorktrees, readSidebarView);
  orca.panels.handle("grid.worktrees", (input, { signal }) => worktrees(input, signal));
  orca.panels.handle("grid.quiet", (input, { panel }) => visibleMutes.request(input, panel.id));
  orca.panels.handle("grid.visible", (input, { panel }) => live.show(input, panel.id));
  orca.panels.handle("grid.welcome", (input, { panel }) => live.welcome(input, panel.id));
  for (const name of [
    "list",
    "read",
    "older",
    "image",
    "preview",
    "attachmentAction",
    "draftAction",
    "fileMedia",
    "send",
    "answer",
    "slash",
    "historyDetail",
    "visual",
    "find",
    "sessionAction",
    "wait",
    "queue",
    "upload",
    "sendFiles",
    "stream",
    "options",
    "initialOptions",
    "picker",
    "catalog",
    "reveal",
    "openFile",
    "saveFile",
    "stop",
  ]) {
    orca.panels.handle("grid." + name, (input, { signal, panel }) =>
      grid[name](input, signal, panel.id),
    );
  }
}
