# Orca Workspace Grid (Personal)

I use this build of [Orca Workspace Grid](https://github.com/DongKey777/orca-workspace-grid) for **real-time streaming**. I can follow replies as they're written in up to six chats across different projects and worktrees.

Streaming is optional. You can skip pairing and read messages as Orca saves them. The [community edition](https://orca.dev/plugins/dongkey777/orca-workspace-grid) uses saved history and requires no pairing.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/grid-dark.png">
  <img src="docs/grid.png" alt="Three Orca chats about search results, duplicate orders, and a quickstart guide. Each has a different draft reply.">
</picture>

## Before you connect

Pairing gives the registered device **full control of Orca**. The stream connects to Orca on this Mac. Keep pairing links private. Automatic pairing uses macOS Accessibility to open Orca's sharing settings.

Grid runs a Node.js worker with your macOS account's permissions. This build also uses private Orca APIs to send messages, edit the queue, and save files. See the [permissions and data handling notes](SECURITY.md) before installing.

## Install

You'll need macOS, Orca 1.4.305 or later, and the Orca CLI. [Download the Personal ZIP](https://github.com/DongKey777/orca-workspace-grid-personal/archive/refs/heads/main.zip), extract it into a new folder, and run these commands from the folder containing `orca-plugin.json`.

```sh
orca plugin inspect .
orca plugin install .
```

Review the requested permissions and run the approval command Orca prints. Both editions use the same Grid shortcut. Save your drafts and disable the other edition before switching.

## Open Grid

Click **⊞ Grid** in the status bar or press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>G</kbd>. Choose a chat in each pane or open your recent chats. Press the shortcut again to return to your previous workspace.

To switch models, click the model name next to the send button. Search for a model and press Enter to select it. The change applies to the next message in that chat. Your draft stays in the composer.

The controls are in Korean. On first launch, choose **실시간 연결** to set up streaming or **나중에** to skip it. You can change this later under **분할 및 배치 → 실시간 응답 연결**.

To turn off streaming, disconnect in Grid and revoke the paired device in **Orca Settings → Remote Orca Servers → This computer → Manage**. Uninstalling the plugin alone leaves the device authorized.

[Streaming guide (Korean)](STREAMING.md) · [User guide (Korean)](docs/guide.md) · [MIT license](LICENSE)
