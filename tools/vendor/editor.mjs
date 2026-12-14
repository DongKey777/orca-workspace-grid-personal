import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const output = "editor/runtime.mjs";
const read = (name) => {
  const path = join(root, name);
  assert.equal(realpathSync(path), path);
  return readFileSync(path);
};
const sources = readdirSync(join(root, "editor"))
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
  .map((name) => "editor/" + name)
  .sort();
const digest = () =>
  sha(
    JSON.stringify(["tools/vendor/editor.mjs", ...sources].map((file) => [file, sha(read(file))])),
  );
const inputs = digest();
function stamp(payload) {
  return Buffer.from(
    [
      "// Generated from editor/main.ts by tools/vendor/editor.mjs.",
      "// Sources SHA-256 " + inputs,
      "// Payload SHA-256 " + sha(payload),
      "",
    ].join("\n"),
  );
}

const [folder, flag, ...rest] = process.argv.slice(2);
const check = !folder || folder === "--check";
if (rest.length || (flag && (check || flag !== "--write")) || (!check && folder.startsWith("--")))
  throw Error("Usage: node tools/vendor/editor.mjs [--check | path-to-orca [--write]]");
if (!check) {
  const esbuild = createRequire(join(realpathSync(folder), "package.json"))("esbuild");
  assert.equal(esbuild.version, "0.28.2");
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: ["editor/main.ts"],
    outfile: output,
    platform: "browser",
    format: "esm",
    bundle: true,
    charset: "utf8",
    target: "es2022",
    tsconfigRaw: { compilerOptions: {} },
    external: ["*.mjs"],
    write: false,
    metafile: true,
  });
  assert.deepEqual(result.warnings, []);
  assert.equal(result.outputFiles.length, 1);
  assert.ok(Object.keys(result.metafile.inputs).every((name) => sources.includes(name)));
  for (const entry of result.metafile.outputs[output].imports) {
    assert.match(entry.path, /^\.\/[\w-]+\.mjs$/);
    assert.notEqual(entry.path, "./runtime.mjs");
    read("editor/" + entry.path.slice(2));
  }
  const payload = result.outputFiles[0].contents;
  const expected = Buffer.concat([stamp(payload), payload]);
  assert.equal(digest(), inputs);
  assert.ok(!expected.includes(root));
  if (flag === "--write") writeFileSync(join(root, output), expected);
  assert.ok(read(output).equals(expected), "Editor rebuild differs");
}
const actual = read(output);
const size = stamp(Buffer.alloc(0)).length;
assert.ok(
  actual.length > size && actual.subarray(0, size).equals(stamp(actual.subarray(size))),
  "Editor changed, rebuild from source",
);
console.log("Editor verified", sources.length, "sources", sha(actual));
