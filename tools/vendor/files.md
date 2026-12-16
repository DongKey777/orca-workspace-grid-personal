# File actions in Workspace Grid Personal

Grid uses the [Orca 1.4.311 sources](https://github.com/stablyai/orca/tree/5ab18171c12851e0b51cde5a23745be43c55a80e) for chat path detection, clipboard labels, preview kinds, raster limits, and the decision to open a file or reveal it in Finder. The MIT license is in the Orca section of [PICKER-NOTICES.txt](../../PICKER-NOTICES.txt). See the list of source files and digests in [file-policy.json](file-policy.json).

Grid treats a chat link such as `sandbox:/tmp/guide.md#L2` as `file:///tmp/guide.md#L2`. It rejects host names, extra leading slashes, and parent segments in sandbox links. Rendering the link never checks the filesystem.

The isolated editor can’t call the desktop shell directly. It passes a click to the worker, which checks the current chat, workspace or attachment grant and inspects the resolved file. An unsent attachment has no local path in the frame. Opening it outside the frame creates a copy in the Mac’s Orca attachment store. Sending uses the original selection.

[PDF.js](../../PDF-NOTICES.txt) runs on local bytes. The viewer uses the same PDF.js version as Orca, including its text layer and search controller. The worker and the font, CMap and decoder assets are bundled for offline use.

## Rebuild

Install the pinned Orca checkout’s locked dependencies in a separate directory. Pass that directory to the four commands below. Omit `--write` to compare a fresh build with the checked-in files. Use `--check` in place of the directory and flag for an offline checksum check.

```sh
node tools/vendor/file-policy.mjs ../orca-1.4.311 --write
node tools/vendor/pdf.mjs ../orca-1.4.311 --write
node tools/vendor/editor.mjs ../orca-1.4.311 --write
node tools/vendor/worker.mjs ../orca-1.4.311 --write
```

Edit the TypeScript sources under `editor/` and the worker modules under `worker/`. The editor entry imports the compiled `runtime.mjs` so Orca can check all the host calls within its 64-file scan limit. The worker entry is also generated.

## Run the browser tests

Use Node.js 24 and Chrome on macOS. Set `CHROME_PATH` if Chrome is outside the Applications folder.

```sh
npm ci --prefix tools/browser --ignore-scripts
export NODE_PATH="$PWD/tools/browser/node_modules"
node tools/file-actions.test.cjs
node tools/file-preview.test.cjs
node tools/composer-input.test.cjs
node tools/ui-smoke.cjs
```

The tests run headless with synthetic chats and temporary files. The file action test serves the packaged editor modules inside Orca’s isolated frame policy. It records requests at the macOS launch boundary. It never opens a desktop app or sends a chat message.
