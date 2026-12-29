"use strict";

const assert = require("node:assert/strict");
const { createHash, randomBytes } = require("node:crypto");
const { existsSync } = require("node:fs");
const { mkdtemp, readFile, realpath, readdir, rm, unlink, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

async function run() {
  const { createGrid } = await import("../worker/grid.mjs");
  const { createBackup } = await import("../worker/backup.mjs");
  const { createImageStore } = await import("../worker/image-store.mjs");
  const { imageRetention } = await import("../worker/image-retention.mjs");
  const bundle = await build({
    entryPoints: [join(__dirname, "../editor", process.env.GRID_SOURCE ? "main.ts" : "entry.ts")],
    platform: "browser",
    format: "esm",
    bundle: true,
    write: false,
  });
  const executablePath = [
    process.env.CHROME_PATH,
    chromium.executablePath(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((p) => p && existsSync(p));
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: [
      "--use-mock-keychain",
      "--password-store=basic",
      "--disable-background-networking",
      "--disable-extensions",
      "--no-first-run",
    ],
  });
  const profile = await realpath(await mkdtemp(join(tmpdir(), "grid-photo-test-")));
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
    const errors = [];
    await context.route("**/*", (route) => {
      errors.push("unexpected network access");
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));

    const id = "example-chat-0";
    const path = join(profile, "c11.png");
    const cache = join(profile, "plugins-data", "test.workspace-grid", "grid-images-v1");
    const root = join(profile, "plugins", "test.workspace-grid", "a".repeat(64));
    const pixel = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 32;
        canvas.height = 24;
        canvas.getContext("2d").fillRect(0, 0, 16, 12);
        return canvas.toDataURL().split(",")[1];
      }),
      "base64",
    );
    const code = randomBytes(32).toString("hex");
    const prefs = new Map();
    const storage = {
      get: async (k) => prefs.get(k) ?? null,
      set: async (k, v) => prefs.set(k, v),
    };
    const host = {
      storage,
      grantedCapabilities: ["secrets:own"],
      host: { call: async () => ({ status: "os-keyring" }) },
      secrets: { get: async () => code },
    };
    const hash = createHash("sha256").update(id).digest("hex");
    const leaf = [
      hash.slice(0, 8),
      hash.slice(8, 12),
      "4" + hash.slice(13, 16),
      "a" + hash.slice(17, 20),
      hash.slice(20, 32),
    ].join("-");
    const agent = {
      kind: "chat",
      agent: "codex",
      hostId: "local",
      orcaSessionId: id,
      worktreeId: "example",
      paneKey: "structured-agent-session-" + id + ":" + leaf,
    };
    const image = { type: "image-ref", path };
    const transcript = {
      sessionId: id,
      fence: 1,
      epoch: "epoch-a",
      working: false,
      queuedMessages: [],
      actionablePromptIds: [],
      items: [
        {
          itemId: "view",
          revision: 1,
          body: {
            kind: "message",
            role: "assistant",
            blocks: [{ type: "text", text: "Viewed image" }, image],
          },
        },
      ],
    };
    let reads = 0;
    let worker;
    const native = async (_, method, args) => {
      if (method === "agentSession.history") return { ok: true, page: transcript };
      assert.equal(method, "files.readChatImage");
      assert.equal(args.path, path);
      reads++;
      const content = (await readFile(path)).toString("base64");
      return { isImage: true, isBinary: true, mimeType: "image/png", content };
    };
    function start(runtimeId) {
      const backup = createBackup(host, { root, profile });
      const retention = imageRetention(storage, async () => {
        grid.clearImages();
        await store.clear();
      });
      const store = createImageStore(backup, { root, profile, enabled: retention.enabled });
      const grid = createGrid(
        async ([cmd]) => {
          assert.equal(cmd, "list");
          return { runtimeId, agents: [agent] };
        },
        native,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        store,
      );
      const panel = { id: "grid", surface: "editor", contributionId: "workspace-grid" };
      worker = (method, args) => {
        if (method === "grid.imageCache") return retention.request(args, { panel });
        if (method === "grid.list") return grid.list(args);
        return grid[method === "grid.read" ? "read" : "image"](args, undefined, panel.id);
      };
    }
    await page.exposeFunction("previewService", async (method, args) => {
      try {
        return { result: await worker(method, args) };
      } catch (e) {
        return { error: { code: e.code, message: e.message } };
      }
    });
    async function open() {
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      await page.evaluate(mockOrca, {
        saved: {
          seen: true,
          "grid.layout.v2.default": JSON.stringify({ version: 2, slots: [id], splits: {} }),
        },
        backups: {},
      });
      await page.evaluate(() => {
        const original = orca.plugin.request;
        orca.plugin.request = async (m, args, options) => {
          if (!["grid.list", "grid.read", "grid.image", "grid.imageCache"].includes(m))
            return original(m, args, options);
          const response = await window.previewService(m, args);
          if (response.error) throw response.error;
          return response.result;
        };
      });
      await page.addScriptTag({ type: "module", content: bundle.outputFiles[0].text });
    }
    const retry = page.locator(".image-tile .image-retry");
    const tile = page.locator(".image-tile img");
    const shown = async () => {
      await tile.waitFor();
      assert.equal(await tile.evaluate((img) => img.naturalWidth), 32);
    };
    await writeFile(path, pixel.subarray(0, 24));
    start("runtime-one");
    await open();
    await retry.waitFor();
    await writeFile(path, pixel);
    await retry.click();
    await shown();
    assert.equal(reads, 2);
    await tile.click();
    await page.locator(".image-viewer[open]").waitFor();
    await page.keyboard.press("Escape");
    console.log(
      "PASS decode failed, explicit retry fetched the repaired file and opened the viewer",
    );
    await unlink(path);
    start("runtime-two");
    await open();
    await shown();
    assert.equal(reads, 2);
    assert.equal((await readdir(cache)).length, 1);
    console.log(
      "PASS a new panel and worker restored the exact viewed image after the source disappeared",
    );
    await page.locator(".layout-trigger").click();
    const toggle = page.getByRole("switch", { name: "이전 이미지 미리보기 보관" });
    await toggle.click();
    await page.locator(".preview-switch[aria-checked=false]").waitFor();
    assert.deepEqual(await readdir(cache), []);
    await page.keyboard.press("Escape");
    start("runtime-three");
    await open();
    await retry.waitFor();
    assert.equal(reads, 3);
    await writeFile(path, pixel);
    start("runtime-four");
    await retry.click();
    await shown();
    assert.equal((await readdir(cache)).length, 0);
    assert.equal(await page.evaluate(() => testGrid.sends.length), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS opt-out erased history previews, stale panel keys renewed on manual retry, no sends",
    );

    transcript.items = [
      {
        itemId: "read",
        revision: 2,
        body: { kind: "tool-call", name: "Read", state: "completed", input: { file_path: path } },
      },
    ];
    const jpeg = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 24;
      return canvas.toDataURL("image/jpeg").split(",")[1];
    });
    await unlink(path);
    start("runtime-five");
    await open();
    await retry.waitFor();
    await writeFile(path, Buffer.from(jpeg, "base64"));
    await retry.click();
    await shown();
    assert.equal(await tile.evaluate((img) => img.src), "data:image/jpeg;base64," + jpeg);
    await tile.click();
    await page.locator(".image-viewer[open]").waitFor();
    await page.keyboard.press("Escape");
    start("runtime-six");
    await open();
    await shown();
    assert.deepEqual(errors, []);
    console.log("PASS a JPEG named .png opens from a Read tool on retry and on first load");
  } finally {
    await browser.close();
    await rm(profile, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
