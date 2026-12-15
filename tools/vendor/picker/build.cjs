const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const { resolve, basename, dirname, sep } = require("node:path");

const root = resolve(__dirname, "../../..");
const manifest = "tools/vendor/picker/integrity.json";
const sources = [
  ...["build.cjs", "host.ts", "picker.tsx", "styles.cjs"].map(
    (name) => "tools/vendor/picker/" + name,
  ),
  "editor/native-picker.d.mts",
  "editor/native-picker-style.d.mts",
];
const script = "editor/native-picker.mjs";
const style = "editor/native-picker-style.mjs";
const notices = "PICKER-NOTICES.txt";
const version = "1.4.310";
const upstream = "7c936cc5dd3f0223d0841aba906aa9f738243b04";
const read = (dir, name) => fs.readFileSync(resolve(dir, name), "utf8");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

const replacements = new Set([
  "AgentLaunchPickerMenu",
  "AgentLaunchPromptComposer",
  "AgentLaunchInstallPrompt",
  "new-tab-agent-menu-model",
  "lazy-with-retry",
  "store",
  "app-state-view",
  "use-runtime-status-view",
  "host-model-catalog-snapshots",
  "structured-agent-session-owner",
  "runtime-environment-catalog-index",
  "use-harness-switcher-entries",
  "native-chat-cli-update",
  "NativeChatModelCliUpdatePrompt",
  "agent-launch-picker-acquisition",
  "native-chat-composer-draft-store",
  "native-chat-launch-draft-source",
  "native-chat-composer-draft-memory",
  "native-chat-session-option-surface-call",
  "native-chat-view-memory",
  "i18n",
  "agent-catalog",
  "WslHostMark",
  "agent-session-failure-words-text",
]);
function adapter(native, fromOrca) {
  return {
    name: "grid-picker-host",
    setup(build) {
      build.onLoad({ filter: /\/NativeChatAutocompleteMenus\.tsx$/ }, ({ path }) => {
        const source = fs.readFileSync(path, "utf8");
        assert.equal(
          sha(source),
          "f38bee47c5a82686d56d043f5ab94798610373ce505e5ef18ac8de5d1a0fb97a",
        );
        const parts = source.split("\nexport const NativeChatMentionMenu = memo(");
        assert.equal(parts.length, 2, "Review the boundary between the slash and mention menus");
        return { loader: "tsx", contents: parts[0] };
      });
      build.onLoad({ filter: /\/NativeChatHarnessSwitcherPopover\.tsx$/ }, ({ path }) => {
        const source = fs.readFileSync(path, "utf8");
        const before = `lastSwitch.current = harnessSwitch.switchTo(agent).then((saved) => {
      if (saved) {
        writes.forEach(([row, next]) => onSetOption(row, next))
      }
      return saved
    })`;
        assert.equal(source.split(before).length, 2, "Native picker write contract changed");
        const after =
          "lastSwitch.current = harnessSwitch.switchTo(agent, Object.fromEntries(writes.map(([row, value]) => [row.id, String(value)])))";
        return { loader: "tsx", contents: source.replace(before, after) };
      });
      build.onLoad({ filter: /\/AgentIcon\.tsx$/ }, ({ path }) => {
        const source = fs.readFileSync(path, "utf8");
        const start = source.indexOf("  if (catalogEntry?.faviconDomain)");
        const end = source.indexOf("  return (\n    <AgentLetterIcon", start);
        if (start < 0 || end < 0) throw Error("AgentIcon changed, inspect remote icon fallback");
        return { loader: "tsx", contents: source.slice(0, start) + source.slice(end) };
      });
      build.onResolve({ filter: /.*/ }, ({ path, importer }) => {
        if (importer.startsWith(__dirname + sep) && /^react(?:-dom)?(?:\/|$)/.test(path))
          return { path: fromOrca.resolve(path) };
        if (path.endsWith("/agent-session-record"))
          return {
            path: resolve(
              native,
              "src/shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch.ts",
            ),
          };
        if (replacements.has(basename(path)) || path === "@/store/index")
          return { path: resolve(__dirname, "host.ts") };
      });
    },
  };
}

function licenses(native, files) {
  const orcaLicense = read(native, "LICENSE").trim();
  const packages = new Set(
    ["tailwindcss", "tw-animate-css"].map((name) => resolve(native, "node_modules", name)),
  );
  for (const file of files) {
    if (file === resolve(native, "resources/openclaude-logo.png?url")) continue;
    if (file.startsWith(resolve(native, "src") + sep) || file.startsWith(__dirname + sep)) continue;
    const dir = file.replaceAll("\\", "/").match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    assert.ok(dir, "Unexpected picker input " + file);
    packages.add(dir);
  }
  const groups = new Map();
  for (const dir of packages) {
    const pkg = JSON.parse(read(dir, "package.json"));
    const license = fs.readdirSync(dir).find((name) => /^license(?:\.(md|txt))?$/i.test(name));
    let text;
    if (license) {
      text = read(dir, license);
    } else {
      // This distribution declares MIT and its author but ships no LICENSE file.
      assert.equal(pkg.name, "react-remove-scroll-bar");
      assert.equal(pkg.license, "MIT");
      const author = pkg.author.split(" <")[0];
      const terms = orcaLicense.slice(orcaLicense.indexOf("Permission is hereby granted"));
      assert.ok(terms.startsWith("Permission is hereby granted"));
      text = "MIT License\n\nCopyright (c) " + author + "\n\n" + terms;
    }
    text = text.replaceAll("\r\n", "\n").trim();
    if (!groups.has(text)) groups.set(text, new Set());
    groups.get(text).add(pkg.name + "@" + pkg.version);
  }
  const blocks = [...groups]
    .map(([text, names]) => [...names].sort().join("\n") + "\n\n" + text)
    .sort();
  blocks.unshift(
    `Orca 1.4.309\nhttps://github.com/stablyai/orca/tree/6c21a7f1b26fa222553c9dbaffd73342982b6369\nFile handling and visual documents\n\nOrca ${version}\nhttps://github.com/stablyai/orca/tree/${upstream}\nModel picker, command and skill menu, and agent icons\n\n${orcaLicense}`,
  );
  return blocks.join("\n\n" + "-".repeat(70) + "\n\n") + "\n";
}

async function bundle(native) {
  const fromOrca = createRequire(resolve(native, "package.json"));
  const esbuild = fromOrca("esbuild");
  assert.equal(esbuild.version, "0.28.2");
  const pkg = JSON.parse(read(native, "package.json"));
  assert.equal(pkg.name, "orca");
  assert.equal(pkg.version, version);
  const renderer = resolve(native, "src/renderer/src");
  const korean = JSON.parse(read(renderer, "i18n/locales/ko.json"));
  const copy = read(native, "src/shared/agent-session/failures/agent-session-failure-copy.ts");
  const enFail = copy.match(/agentCommandNotRunnable:\s*(".*?"),/)[1];
  const messages = {};
  function keep(value, key = "") {
    if (typeof value === "string") {
      if (
        /^(agentPicker\.|auto\.components\.AgentStateDot\.|components\.native-chat\.(composer|harnessSwitch|slashCommandDescriptions)\.|components\.native-chat\.failureWords\.agentCommandNotRunnable|common\.cancel|auto\.components\.tab\.bar\.QuickLaunchButton\.)/.test(
          key,
        )
      )
        messages[key] = value;
      return;
    }
    if (value && typeof value === "object")
      for (const [k, v] of Object.entries(value)) keep(v, key ? key + "." + k : k);
  }
  keep(korean);
  const nodePaths = [resolve(native, "node_modules")];
  if (!fs.existsSync(resolve(native, "node_modules/@floating-ui/dom/package.json")))
    nodePaths.push(resolve(fromOrca.resolve("@floating-ui/react-dom/package.json"), "../../.."));
  const result = await esbuild.build({
    absWorkingDir: native,
    tsconfigRaw: { compilerOptions: {} },
    entryPoints: [resolve(__dirname, "picker.tsx")],
    outfile: "picker.js",
    write: false,
    bundle: true,
    jsx: "automatic",
    nodePaths,
    alias: {
      "@": renderer,
      "@shared": resolve(native, "src/shared"),
      "@resources": resolve(native, "resources"),
    },
    platform: "browser",
    format: "esm",
    target: "chrome140",
    minify: true,
    legalComments: "inline",
    metafile: true,
    charset: "utf8",
    define: {
      KOREAN: JSON.stringify(messages),
      FAILURE: enFail,
      "process.env.NODE_ENV": '"production"',
      "window.api": "undefined",
      "import.meta.env.DEV": "false",
      "import.meta.hot": "undefined",
    },
    loader: { ".png": "dataurl", ".svg": "dataurl" },
    plugins: [adapter(native, fromOrca)],
    logLimit: 12,
  });
  assert.deepEqual(result.warnings, []);
  assert.equal(result.outputFiles.length, 1);
  const output = result.metafile.outputs["picker.js"];
  assert.deepEqual(output.imports, []);
  const js = result.outputFiles[0].text;
  if (
    /window\.api|\bfetch\(|XMLHttpRequest|WebSocket|localStorage|google\.com\/s2\/favicons|\beval\(|\bnew Function\(/.test(
      js,
    )
  )
    throw Error("Unexpected host or network dependency");
  const files = Object.keys(output.inputs)
    .filter((file) => file !== "<define:KOREAN>")
    .map((file) => resolve(native, file));
  const components = files.filter(
    (file) => file.startsWith(renderer + sep) && /\.tsx?$/.test(file),
  );
  assert.ok(components.some((file) => basename(file) === "NativeChatHarnessSwitcherPopover.tsx"));
  assert.ok(components.some((file) => basename(file) === "NativeChatAutocompleteMenus.tsx"));
  assert.ok(components.some((file) => basename(file) === "agent-type-icon.tsx"));
  assert.ok(components.some((file) => basename(file) === "AgentStateDot.tsx"));
  assert.equal(files.filter((file) => basename(file) === "react.production.js").length, 1);
  const css = await require("./styles.cjs")(renderer, components, fromOrca);
  if (/url\(|@import/i.test(css)) throw Error("Unexpected picker style resource");
  const resultFiles = {
    [script]: js,
    [style]: "export default " + JSON.stringify(css) + ";\n",
    [notices]: licenses(native, files),
  };
  for (const [name, contents] of Object.entries(resultFiles)) {
    assert.ok(Buffer.byteLength(contents) < 1024 * 1024, name + " exceeds plugin size limit");
    assert.ok(!contents.includes(root) && !contents.includes(native), "Local path in " + name);
  }
  return resultFiles;
}

function local(name) {
  const file = resolve(root, name);
  assert.ok(fs.realpathSync(file) === file && fs.lstatSync(file).isFile(), "Unsafe path " + name);
  return fs.readFileSync(file);
}

function write(name, content) {
  const file = resolve(root, name);
  assert.equal(fs.realpathSync(dirname(file)), dirname(file));
  const temp = file + "." + randomUUID();
  fs.writeFileSync(temp, content, { flag: "wx" });
  try {
    fs.renameSync(temp, file);
  } catch (error) {
    fs.unlinkSync(temp);
    throw error;
  }
}

function hashes(files) {
  return Object.fromEntries(files.map((name) => [name, sha(local(name))]));
}

async function main() {
  const [arg, flag, ...rest] = process.argv.slice(2);
  const check = arg === "--check";
  if (
    !arg ||
    rest.length ||
    (flag && (check || flag !== "--write")) ||
    (!check && arg.startsWith("--"))
  )
    throw Error("Usage: node tools/vendor/picker/build.cjs --check | path-to-orca [--write]");
  const inputs = hashes(sources);
  const rebuilt = check ? null : await bundle(fs.realpathSync(arg));
  if (rebuilt) {
    assert.deepEqual(hashes(sources), inputs, "Picker changed while building");
    for (const [name, content] of Object.entries(rebuilt)) {
      if (flag === "--write") write(name, content);
      assert.ok(local(name).equals(Buffer.from(content)), "Rebuilt picker differs from " + name);
    }
  }
  const actual = { ...inputs, ...hashes([script, style, notices]) };
  if (flag === "--write") write(manifest, JSON.stringify(actual, null, 2) + "\n");
  assert.deepEqual(
    actual,
    JSON.parse(local(manifest)),
    "Picker inputs or outputs changed. Rebuild the picker.",
  );
  console.log(check ? "Picker SHA-256 OK" : "Picker rebuild OK", actual[script]);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
