import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const commit = "5ab18171c12851e0b51cde5a23745be43c55a80e";
const manifest = "tools/vendor/file-policy.json";
const worker = "worker/file-policy.mjs";
const editor = "editor/native-file-links.mjs";
const visual = "editor/native-visual.mjs";
const visuals = "shared/native-chat/visuals/native-chat-visual-";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (name, folder = root) => {
  const path = join(folder, name);
  assert.equal(realpathSync(path), path);
  return readFileSync(path);
};

const appVersion = "shared/app-lifecycle/identity/app-version";
const outputs = {
  "worker/native-version.mjs": [
    ["isSameGitRepository", "shared/plugins/catalog/plugin-git-repository-identity"],
    ["compareAppVersions", appVersion],
    ["isValidAppVersion", appVersion],
    ["isPrereleaseAppVersion", appVersion],
  ],
  [worker]: [
    ["detectImageFileSignature", "shared/file-content/image-file-signature"],
    ["trimRetainedItems", "shared/agent-session/view/structured-agent-session-item-retention"],
    ["parseNativeChatVisualDirectiveLine", visuals + "directive"],
    ["isPendingNativeChatVisualDirectiveTail", visuals + "directive"],
    ["isNativeChatVisualFileName", visuals + "directive"],
    ["findNativeChatVisualImageRefs", visuals + "images"],
    ["readNativeChatVisualImages", visuals + "image-loading"],
    ["composeNativeChatVisualPage", visuals + "image-loading"],
    ["linkNativeChatFilePaths", "shared/native-chat/file-access/native-chat-file-link-tree"],
    ["routeNativeChatHref", "shared/native-chat/file-access/native-chat-href-routing"],
    ["classifyLinkedFile", "main/ipc/shell/launchable-file-type"],
    ["hasBinaryFileExtension", "shared/file-preview/binary-file-extensions"],
    ["filePreviewForPath", "shared/file-preview/file-preview-kind"],
    [
      "nativeChatAttachmentPreviewKind",
      "shared/native-chat/attachments/native-chat-attachment-preview-kind",
    ],
  ],
  [editor]: [
    ["detectImageFileSignature", "shared/file-content/image-file-signature"],
    ["sanitizeAgentSessionAttachmentName", "shared/agent-session/agent-session-attachments"],
    ["assertRasterImagePreviewWithinLimits", "shared/file-preview/raster-image-preview-limits"],
    ["RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES", "shared/file-preview/raster-image-preview-limits"],
    ["textOnlyLabelsCopiedFiles", "shared/native-chat/input/composer/native-chat-clipboard-event"],
    ["linkNativeChatFilePaths", "shared/native-chat/file-access/native-chat-file-link-tree"],
    ["routeNativeChatHref", "shared/native-chat/file-access/native-chat-href-routing"],
    [
      "nativeChatAttachmentPreviewKind",
      "shared/native-chat/attachments/native-chat-attachment-preview-kind",
    ],
    ["filePreviewForPath", "shared/file-preview/file-preview-kind"],
    ["playableBrowserMediaMimeType", "shared/file-preview/media-mime-types"],
  ],
  [visual]: [
    ["createNativeChatVisualHeightGovernor", visuals + "height-governor"],
    ...[
      "buildNativeChatVisualDocument",
      "newNativeChatVisualChannel",
      "readNativeChatVisualFrameMessage",
      "nativeChatVisualThemeMessage",
      "NATIVE_CHAT_VISUAL_THEME_TOKENS",
      "nativeChatVisualPingMessage",
      "readNativeChatVisualPong",
      "NATIVE_CHAT_VISUAL_PONG_TIMEOUT_MS",
    ].map((name) => [name, visuals + "shell"]),
  ],
};

const [arg, flag, ...rest] = process.argv.slice(2);
const check = !arg || arg === "--check";
if (rest.length || (flag && (check || flag !== "--write")) || (!check && arg.startsWith("--")))
  throw Error("Usage: node tools/vendor/file-policy.mjs [--check | path-to-orca [--write]]");
const notices = read("PICKER-NOTICES.txt").toString();
assert.ok(notices.startsWith("Orca 1.4.311\nhttps://github.com/stablyai/orca/tree/" + commit));
if (!check) {
  const folder = realpathSync(arg);
  const esbuild = createRequire(join(folder, "package.json"))("esbuild");
  assert.equal(esbuild.version, "0.28.2");
  assert.ok(notices.includes(read("LICENSE", folder).toString().trim()));
  const sources = new Set();
  for (const [name, exports] of Object.entries(outputs)) {
    const result = await esbuild.build({
      absWorkingDir: folder,
      stdin: {
        contents: exports
          .map(([binding, path]) => "export { " + binding + ' } from "./src/' + path + '";')
          .join("\n"),
        loader: "ts",
        resolveDir: folder,
      },
      tsconfigRaw: { compilerOptions: {} },
      platform: name === worker ? "node" : "browser",
      bundle: true,
      format: "esm",
      target: "es2022",
      charset: "utf8",
      write: false,
      metafile: true,
    });
    assert.equal(result.outputFiles.length, 1);
    assert.deepEqual(result.warnings, []);
    const out = Object.values(result.metafile.outputs)[0];
    assert.deepEqual(
      out.imports.map(({ path }) => path),
      name === worker ? ["node:path"] : [],
    );
    assert.deepEqual(out.exports.sort(), exports.map(([binding]) => binding).sort());
    for (const input of Object.keys(result.metafile.inputs)) {
      if (input === "<stdin>") continue;
      assert.match(input, /^src\/(?:shared|main\/ipc\/shell)\/[a-zA-Z\d/_-]+\.ts$/);
      sources.add(input);
    }
    const code =
      "// Orca 1.4.311, MIT. See PICKER-NOTICES.txt. Generated by tools/vendor/file-policy.mjs.\n" +
      result.outputFiles[0].text;
    assert.ok(!code.includes(folder));
    if (flag === "--write") writeFileSync(join(root, name), code);
    assert.equal(sha(read(name)), sha(code), name);
  }
  const hashes = (names, dir) =>
    Object.fromEntries(names.map((file) => [file, sha(read(file, dir))]));
  const contents =
    JSON.stringify(
      {
        commit,
        sources: hashes([...sources].sort(), folder),
        output: hashes(["tools/vendor/file-policy.mjs", ...Object.keys(outputs)], root),
      },
      null,
      2,
    ) + "\n";
  if (flag === "--write") writeFileSync(join(root, manifest), contents);
  assert.equal(read(manifest).toString(), contents);
}
const data = JSON.parse(read(manifest));
assert.equal(data.commit, commit);
assert.deepEqual(Object.keys(data.output), ["tools/vendor/file-policy.mjs", ...Object.keys(outputs)]);
for (const [name, digest] of Object.entries(data.output))
  assert.equal(sha(read(name)), digest, name);
console.log(
  "Orca version helpers, file links, open policy and chat visuals verified",
  commit,
  Object.keys(data.sources).length,
  "sources",
);
