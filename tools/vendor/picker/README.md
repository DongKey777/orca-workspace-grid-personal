# Native pickers for Workspace Grid Personal

Grid bundles the following components from [Orca 1.4.311](https://github.com/stablyai/orca/tree/5ab18171c12851e0b51cde5a23745be43c55a80e) with one copy of React.

- [NativeChatPickerMenu](https://github.com/stablyai/orca/blob/5ab18171c12851e0b51cde5a23745be43c55a80e/src/renderer/src/components/native-chat/composer/pickers/NativeChatAutocompleteMenus.tsx) displays commands and skills. The build checks the source digest and keeps the slash menu and its option renderer unchanged. It omits the separate mention menu in the same file.
- [NativeChatSessionOptionPickers](https://github.com/stablyai/orca/blob/5ab18171c12851e0b51cde5a23745be43c55a80e/src/renderer/src/components/native-chat/session/options/controls/NativeChatSessionOptionPickers.tsx) provides agent tabs, model search, legacy models, the effort slider, and the pending switch notice.
- [AgentTypeIcon](https://github.com/stablyai/orca/blob/5ab18171c12851e0b51cde5a23745be43c55a80e/src/renderer/src/components/agent/icons/agent-type-icon.tsx) and [AgentStateDot](https://github.com/stablyai/orca/blob/5ab18171c12851e0b51cde5a23745be43c55a80e/src/renderer/src/components/agent/status/AgentStateDot.tsx) supply the session tree icons. Grid caches the icons locally and clones them for each row.

## Verify the bundle

From the Grid repository, run the check with Node.js. It compares the adapter, type declarations, generated modules, and notices with the SHA-256 values in `integrity.json`.

```sh
node tools/vendor/picker/build.cjs --check
node tools/vendor/commands.mjs --check
```

To compare a fresh build byte for byte, check out the linked Orca commit in a separate directory and install its locked dependencies. Pass the path to that checkout. The build reads Orca's source and dependencies locally.

```sh
node tools/vendor/picker/build.cjs ../orca-1.4.311
node tools/vendor/commands.mjs ../orca-1.4.311
```

Use `--write` only when updating the picker. Review the changed notices and generated modules before publishing.

```sh
node tools/vendor/picker/build.cjs ../orca-1.4.311 --write
node tools/vendor/commands.mjs ../orca-1.4.311 --write
node tools/vendor/picker/build.cjs --check
node tools/vendor/commands.mjs --check
```

## How the pickers connect to Orca

The worker requests session commands and worktree skills when you open the menu. `tools/vendor/commands.mjs` bundles Orca's catalog, ranking, completion, and skill reference functions for the worker and the editor. The editor filters locally. The worker checks each selected file against the destination agent's current report before it sends the message.

- Mount the command menu on an empty element above the composer. Floating UI reads the element's width and position. The composer owns the active index and keyboard input. The menu handles pointer selection, scroll, and retry.
- `picker.tsx` supplies each pane's live options, worktree catalogs, pending selection, and focus callback. `styles.cjs` scopes Orca's styles to the picker elements.
- `host.ts` replaces dependencies on Orca's renderer store and Electron bridge. Icons load locally. The picker doesn't install or update agent CLIs, switch accounts or change permissions.
- For a change within the current agent, one callback applies the model before its dependent options. Each write uses the version returned by the preceding one.
- A different agent stays on the draft until the next send. The worker validates the destination and supported settings for the chat's workspace before forwarding the selection to Orca. [Permissions and data handling](../../../SECURITY.md) cover what can cross providers.

[PICKER-NOTICES.txt](../../../PICKER-NOTICES.txt) credits Orca and the bundled libraries. Grid uses the same revision for project initials, file handling, chat history retention and visual documents. The commands build also exports Orca’s workspace row comparator and recent activity rule in `worker/native-sidebar.mjs`.
