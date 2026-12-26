import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const commit = "5ab18171c12851e0b51cde5a23745be43c55a80e";
const manifest = "tools/vendor/commands.json";
const shared = {
  "native-chat/input/commands/native-chat-agent-profiles": ["getNativeChatAgentProfile"],
  "skills/discovery/compact-skill-discovery": ["expandCompactSkillDiscovery"],
  "native-chat/input/queued-messages/queued-message-edit-command": ["prepareQueuedMessageEditText"],
};
const copyKeys = {
  resume: "resumeCommand.description",
  resumeArgumentHint: "resumeCommand.argumentHint",
  usage: "usage.description",
  fork: "fork.commandDescription",
  side: "sideChat.description",
  btw: "sideChat.description",
  argumentHint: "sideChat.argumentHint",
  notReady: "sideChat.notReady",
  noReply: "sideChat.noReply",
  replyRunning: "sideChat.replyRunning",
};
const editor = "editor/native-commands.mjs";
const worker = "worker/native-commands.mjs";
const sidebar = "worker/native-sidebar.mjs";
const rowSort = {
  "workspace-view/workspace-row-sort": [
    "buildWorkspaceRowComparator",
    "recentActivityWithCreateGrace",
  ],
};
const manualOrder = "src/renderer/src/components/sidebar/worktree-list/drag/worktree-manual-order";
const sources = {
  [sidebar]: {
    ...rowSort,
    "workspace-view/workspace-pr-groups": ["getPRGroupKeyForState"],
    "sidebar-list/sorting/smart-attention": ["resolveAttention"],
    "agent-status/contracts/agent-status-freshness": ["isAgentStatusFresh"],
  },
  [editor]: {
    ...shared,
    [manualOrder]: ["moveWorktreeIdsWithinGroup"],
    "workspace-view/workspace-row-sort": [
      ...rowSort["workspace-view/workspace-row-sort"],
      "CREATE_GRACE_MS",
    ],
    "agent-status/contracts/agent-status-freshness": ["AGENT_STATUS_STALE_AFTER_MS"],
    "sidebar-list/sorting/text-order": ["createSidebarTextComparator", "compareCodePoints"],
    "native-chat/input/composer/native-chat-composer-autocomplete": [
      "deriveComposerAutocomplete",
      "isSkillPickerTriggered",
      "editReplacesTriggerToken",
    ],
    "native-chat/input/commands/native-chat-skill-visibility": ["nativeChatPickerCommands"],
    "native-chat/input/composer/native-chat-picker-items": ["preferredNativeChatPickerIndex"],
    "native-chat/input/composer/native-chat-picker-triggers": ["applyPickerSuggestion"],
    "agent-session/requests/agent-session-command-menu-query": [
      "startAgentSessionCommandMenuQuery",
    ],
    "agent-session/view/structured-agent-session-composer": ["isStructuredAgentSessionHostCommand"],
    "agent-session/options/permissions/agent-session-interaction-mode": [
      "parseAgentSessionInteractionCommand",
    ],
  },
  [worker]: {
    ...shared,
    "native-chat/input/commands/native-chat-orca-commands": ["withNativeChatOrcaCommands"],
    "native-chat/input/commands/native-chat-side-chat-command": ["withNativeChatSideChatCommands"],
    "native-chat/input/commands/native-chat-skill-visibility": [
      "nativeChatSessionSkills",
      "isNativeChatSkillForAgent",
    ],
    "native-chat/input/composer/native-chat-reported-skill": ["isTokenSafe", "skillDirectoryName"],
    "text/display-text-safety": ["stripUnsafeDisplayCharacters"],
    "text/surrogate-safe-text-slice": ["sliceAtCodeUnitLimit"],
    "native-chat/transcript/turns/native-chat-fork-offer": ["nativeChatForkSupport"],
    "agent-session/view/structured-agent-session-slash-menu": ["structuredSessionSlashCommands"],
    "agent-session/requests/structured-agent-session-send-mutation": ["pickedSkillsInText"],
    "rpc-contract/structured-agent-session/structured-agent-session-message-params": [
      "MAX_SKILL_REFS",
    ],
  },
};
const sha = (data) => createHash("sha256").update(data).digest("hex");
const read = (file, dir = root) => readFileSync(join(dir, file), "utf8");
const [folder, flag, ...rest] = process.argv.slice(2);
const check = !folder || folder === "--check";
if (rest.length || (flag && (check || flag !== "--write")) || (!check && folder.startsWith("--")))
  throw Error("Usage: node tools/vendor/commands.mjs [--check | path-to-orca [--write]]");
const outputs = ["tools/vendor/commands.mjs", editor, worker, sidebar];
if (!check) {
  const native = realpathSync(folder);
  const fromOrca = createRequire(join(native, "package.json"));
  const esbuild = fromOrca("esbuild");
  const ts = fromOrca("typescript-api");
  assert.equal(ts.version, "6.0.3");
  assert.equal(esbuild.version, "0.28.2");
  assert.equal(JSON.parse(read("package.json", native)).version, "1.4.311");
  const locale = "src/renderer/src/i18n/locales/ko.json";
  const ko = JSON.parse(read(locale, native)).components["native-chat"];
  const copy = Object.fromEntries(
    Object.entries(copyKeys).map(([key, path]) => {
      const text = path.split(".").reduce((obj, k) => obj[k], ko);
      assert.equal(typeof text, "string");
      return [key, text];
    }),
  );
  const inputs = new Set([locale]);
  for (const [name, modules] of Object.entries(sources)) {
    const entry = Object.entries(modules).map(
      ([path, names]) => {
        const file = path === manualOrder ? path : "src/shared/" + path;
        return "export { " + names.join(", ") + ' } from "./' + file + '";';
      },
    );
    if (name === worker) entry.push("export const commandCopy = " + JSON.stringify(copy) + ";");
    const result = await esbuild.build({
      absWorkingDir: native,
      stdin: { contents: entry.join("\n"), loader: "ts", resolveDir: native },
      tsconfigRaw: { compilerOptions: {} },
      bundle: true,
      platform: "neutral",
      format: "esm",
      target: "es2022",
      write: false,
      charset: "utf8",
      metafile: true,
      plugins: [
        {
          name: "pure-command-exports",
          setup(build) {
            build.onLoad({ filter: /\/smart-attention\.ts$/ }, ({ path }) => {
              const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
              const imports = new Set([
                "agent-status-freshness",
                "agent-completion-time",
                "agent-main-agent-verdict",
                "agent-row-decay-state",
              ]);
              const body = source.statements.filter((item) => {
                if (ts.isImportDeclaration(item))
                  return imports.has(item.moduleSpecifier.text.split("/").at(-1));
                if (ts.isFunctionDeclaration(item))
                  return ["resolveAttention", "mostRecentAttentionInHistory"].includes(item.name?.text);
                return ts.isVariableStatement(item) &&
                  item.declarationList.declarations[0]?.name.getText(source) === "IDLE";
              });
              assert.equal(body.length, imports.size + 3);
              return { contents: body.map((item) => item.getText(source)).join("\n"), loader: "ts" };
            });
            // These standalone helpers otherwise pull in schema and transcript initialization.
            for (const [file, names] of Object.entries({
              "structured-agent-session-message-params": ["MAX_SKILL_REFS"],
              "structured-agent-session-send-mutation": ["pickedSkillsInText", "textNamesSkill"],
              "native-chat-fork-offer": ["nativeChatForkSupport"],
            })) {
              build.onLoad({ filter: new RegExp("/" + file + "\\.ts$") }, ({ path }) => {
                const source = ts.createSourceFile(
                  path,
                  readFileSync(path, "utf8"),
                  ts.ScriptTarget.Latest,
                );
                const functions = source.statements.filter((s) => {
                  if (ts.isFunctionDeclaration(s)) return names.includes(s.name?.text);
                  if (ts.isVariableStatement(s))
                    return names.includes(s.declarationList.declarations[0]?.name.getText(source));
                  return false;
                });
                assert.equal(functions.length, names.length);
                return {
                  contents: functions.map((s) => s.getText(source)).join("\n"),
                  loader: "ts",
                };
              });
            }
          },
        },
      ],
    });
    assert.equal(result.outputFiles.length, 1);
    assert.deepEqual(result.warnings, []);
    const out = Object.values(result.metafile.outputs)[0];
    assert.deepEqual(out.imports, []);
    const names = Object.values(modules).flat();
    if (name === worker) names.push("commandCopy");
    assert.deepEqual(out.exports.sort(), names.sort());
    for (const input of Object.keys(result.metafile.inputs)) {
      if (input === "<stdin>") continue;
      if (input !== manualOrder + ".ts" && input !== manualOrder + "-ranks.ts")
        assert.match(input, /^src\/shared\/[a-zA-Z\d/_-]+\.ts$/);
      inputs.add(input);
    }
    const text =
      "// Orca 1.4.311 (MIT), PICKER-NOTICES.txt. Generated by tools/vendor/commands.mjs.\n" +
      result.outputFiles[0].text;
    assert.ok(!text.includes(native));
    if (flag === "--write") writeFileSync(join(root, name), text);
    assert.equal(sha(read(name)), sha(text), name);
  }
  const hashes = (files, dir) => Object.fromEntries(files.map((n) => [n, sha(read(n, dir))]));
  const data =
    JSON.stringify(
      { commit, sources: hashes([...inputs].sort(), native), output: hashes(outputs, root) },
      null,
      2,
    ) + "\n";
  if (flag === "--write") writeFileSync(join(root, manifest), data);
  assert.equal(read(manifest), data);
}
const record = JSON.parse(read(manifest));
assert.equal(record.commit, commit);
assert.deepEqual(Object.keys(record.output), outputs);
for (const name of outputs) assert.equal(sha(read(name)), record.output[name], name);
console.log(
  "Orca composer commands, skills and sidebar sorting verified",
  commit,
  Object.keys(record.sources).length,
  "sources",
);
