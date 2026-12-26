# Orca Workspace Grid (Personal)

I use this build of [Orca Workspace Grid](https://github.com/DongKey777/orca-workspace-grid) for **real-time streaming**. I can follow replies as they're written in up to eight chats across different projects and worktrees.

Streaming is optional. You can skip pairing and read messages as Orca saves them. The [community edition](https://orca.dev/plugins/dongkey777/orca-workspace-grid) uses saved history and requires no pairing.

## A 27-second tour

Watch two replies stream in, add a third chat, then drag its tab to split a pane. The demo uses sample conversations.

https://github.com/user-attachments/assets/e2b3bcbf-146f-4efb-8cb0-1fc94d990c31

[Download the video (MP4, 1.6 MB)](https://github.com/DongKey777/orca-workspace-grid-personal/releases/download/v0.18.24/orca-workspace-grid-personal.mp4)

<details>
<summary>View a screenshot</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/grid-dark.png">
  <img src="docs/grid.png" alt="Three Orca chats about search results, duplicate orders, and a quickstart guide. Each has a different draft reply.">
</picture>

</details>

## Before you connect

Pairing gives the registered device **full control of Orca**. The stream connects to Orca on this Mac. Keep pairing links private. Automatic pairing uses macOS Accessibility to open Orca's sharing settings.

Grid runs a Node.js worker with your macOS account's permissions. This build also uses private Orca APIs to send messages, edit the queue, save files, and mute notifications for the worktrees you're viewing. See the [permissions and data handling notes](SECURITY.md) before installing.

## Install

You'll need macOS, Orca 1.4.310 or later, and the Orca CLI. This version has been tested with Orca 1.4.310 and 1.4.311. [Download the Personal ZIP](https://github.com/DongKey777/orca-workspace-grid-personal/archive/refs/heads/main.zip), extract it into a new folder, and run these commands from the folder containing `orca-plugin.json`.

```sh
orca plugin inspect .
orca plugin install .
```

Review the requested permissions and run the approval command Orca prints. Both editions use the same Grid shortcut. Save your drafts and disable the other edition before switching.

## Open Grid

Click **⊞ Grid** in the status bar or press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>G</kbd>. Choose a chat in each pane or open your recent chats. Press the shortcut again to return to your previous workspace.

Click **+** next to a title to open another chat as a tab in the same pane. The split button adds a pane to the right, or below if you Shift-click it. In narrow panes, open **분할 및 배치** to split or zoom. If the panes no longer fit, scroll sideways to reach them.

Removing a tab or a pane never deletes the chat. Press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>Z</kbd> to put it back.

Hold <kbd>⌘</kbd> <kbd>⌥</kbd> to see the keys on screen, for example <kbd>N</kbd> for a new tab, <kbd>,</kbd> and <kbd>.</kbd> to switch tabs, and <kbd>1</kbd> to <kbd>8</kbd> to go to a pane. The [user guide](docs/guide.md#단축키) lists them all.

Click a pane's title to switch chats. The picker and the left sidebar show nested worktrees, including parents with no chats of their own. Click the count under a worktree to fold its children. Search looks inside folded branches.

The button beside search opens **정렬 기준**. Both lists follow Orca's sidebar settings until you change them in Grid. Turn on **작업 중 먼저** to see running chats across all projects at the top. Choose **수동** to drag rows within a group. **Orca 설정 따르기** clears Grid's overrides. See [sorting and grouping](docs/guide.md#세션-정렬).

Grid starts with the chat order Orca reports for each worktree. Grid remembers the order across plugin updates while Orca is running. After an Orca restart, a restored chat can move on its first new turn. Chats you pin in Grid stay at the top. **최근 채팅 열기** still picks chats by recent activity.

Drag a title to the edge of another pane to split it, or to the center to swap places. To give a chat the full width below the others, drag its title straight down to the bottom of its own pane. If the pane has several tabs, hold <kbd>⌥</kbd> as you drag. The blue preview shows where it will land. Press Esc to cancel.

Drag a tab along its header to reorder it, or drop it on another header to move it there. Drag the empty part of a header to move the pane with all its tabs.

Drag a divider to grow a pane. Once its neighbor reaches the minimum size, the next pane in that direction shrinks. This works across a row and down a column. Double-click to balance just the two adjacent panes. **분할 및 배치 → 한 줄로 펼치기** puts all chats back in one row.

Grid remembers the column widths for each pane count. If you switch from five panes to six and back in **분할 및 배치**, you get your five original widths back. Use **균등하게 나누기** to make the panes equal.

Type `/` in a chat to see its commands and skills. In Codex, `$` lists just the skills. Press Tab to complete a name. Pressing Enter on a command can run it immediately. Grid asks before opening the original chat for commands that need Orca's own controls.

To switch models, click the model name next to the send button. Search for a model and press Enter to select it. The change applies to the next message in that chat. Your draft stays in the composer.

By default, Grid keeps encrypted copies of image previews on this Mac for up to seven days, with a limit of 100 images or 32 MiB. This lets you reopen a preview after a temporary file disappears. Without a protected key, previews stay in memory. Turn off **분할 및 배치 → 이전 이미지 미리보기 보관** to clear saved previews and stop saving new ones.

While Orca is in front and a chat is visible in Grid, Grid mutes notifications for that chat's worktree. This is on by default. It also mutes other chats, terminals, approval requests, and phone notifications from the same worktree. A worktree with a chat behind another tab keeps its notifications. Notifications come back when you hide Grid, switch apps, or leave your Mac idle for 3 minutes. Grid mutes them again within a few seconds of your return, without a click. To turn this off, use **분할 및 배치 → 보이는 워크트리 알림 끄기**.

The controls are in Korean. On first launch, choose **실시간 연결** to set up streaming or **나중에** to skip it. You can change this later under **분할 및 배치 → 실시간 응답 연결**.

To turn off streaming, disconnect in Grid and revoke the paired device in **Orca Settings → Remote Orca Servers → This computer → Manage**. Uninstalling the plugin alone leaves the device authorized.

Before uninstalling, turn off **보이는 워크트리 알림 끄기** so Grid can restore what it muted. If a worktree in Orca's sidebar still has the crossed-out bell icon (**알림 음소거됨**, or Notifications muted in English) afterwards, right-click it and choose **알림 음소거 해제** (Unmute Notifications).

[Streaming guide (Korean)](STREAMING.md) · [User guide (Korean)](docs/guide.md) · [MIT license](LICENSE)
