# Model picker for Workspace Grid Personal

Grid ships the model and agent picker from [Orca 1.4.309](https://github.com/stablyai/orca/tree/6c21a7f1b26fa222553c9dbaffd73342982b6369). The source component is [NativeChatSessionOptionPickers](https://github.com/stablyai/orca/blob/6c21a7f1b26fa222553c9dbaffd73342982b6369/src/renderer/src/components/native-chat/session/options/controls/NativeChatSessionOptionPickers.tsx). Its popover, agent tabs, search, legacy model groups, slider, and pending switch notice run inside the plugin editor.

## Verify the bundle

From the Grid repository, run the check with Node.js. It compares the adapter, generated modules and notices with the SHA-256 values in `integrity.json`.

```sh
node tools/vendor/picker/build.cjs --check
```

To compare a fresh build byte for byte, check out the linked Orca commit in a separate directory and install its locked dependencies. Pass the path to that checkout. The build reads Orca's source and dependencies locally.

```sh
node tools/vendor/picker/build.cjs ../orca-1.4.309
```

Use `--write` only when updating the picker. Review the changed notices and generated modules before publishing.

```sh
node tools/vendor/picker/build.cjs ../orca-1.4.309 --write
node tools/vendor/picker/build.cjs --check
```

## How the picker connects to Orca

- `picker.tsx` supplies each pane's live options, worktree catalogs, pending selection and composer focus callback. `styles.cjs` scopes the picker styles to its trigger and overlay.
- `host.ts` replaces dependencies on Orca's renderer store and Electron bridge. Icons load locally. The picker doesn't install or update agent CLIs, switch accounts or change permissions.
- For a change within the current agent, one callback applies the model before its dependent options. Each write uses the version returned by the preceding one.
- A different agent stays on the draft until the next send. The worker validates the destination and supported settings for the chat's workspace before forwarding the selection to Orca. [Permissions and data handling](../../../SECURITY.md) cover what can cross providers.

Orca and the libraries bundled with this component are listed in [PICKER-NOTICES.txt](../../../PICKER-NOTICES.txt).
