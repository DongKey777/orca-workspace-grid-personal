# Orca Workspace Grid (Personal)

Workspace Grid Personal brings up to eight Orca chats from different projects and worktrees into one window.

Pair Grid with Orca for **real-time streaming**, or skip pairing and read messages as Orca saves them.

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

You'll need macOS, Orca 1.4.310 or later, the Orca CLI, and Git. Install Personal directly from GitHub.

```sh
orca plugin install DongKey777/orca-workspace-grid-personal
```

Orca selects the latest stable tag. Check that the repository is `DongKey777/orca-workspace-grid-personal` and review the requested permissions. If you agree, run the command Orca prints with `--approve`. Run `orca plugin list` to check that `dongkey777.workspace-grid` is running. To stream replies, [pair Grid with Orca](STREAMING.md).

### Update

For installs from this repository's version tags, Grid normally checks GitHub for a published stable release every five minutes while visible. When an update is available, look for the up arrow in the Grid toolbar or **⊞ Grid ↑** in Orca's status bar. Open the arrow to compare versions. Closing the notice with **×** dismisses that version.

If your build offers **분할 및 배치 → 실시간 업데이트 알림**, you can turn on faster notices. This is off by default. It connects to Pusher while Orca is running, even with the Grid tab closed. Grid checks each release with GitHub before showing it. See [what these connections share](SECURITY.md#새-버전-확인).

Finish active work and save pending messages, answers, attachments, and files in every tab. Click **업데이트** to update. If GitHub's release and the latest stable tag disagree, wait for the release to finish. You can also use the Orca CLI directly, which follows the latest stable tag.

```sh
orca plugin update dongkey777.workspace-grid
```

If Orca requests more access, use **명령 복사** and run the copied command in a terminal. Review the new access before you run the approval command Orca prints. Creating worktrees requires the [`workspace:create` permission](SECURITY.md).

If the update loses its connection to Orca, Grid checks the installed version before allowing another attempt. Run `orca plugin list` to check the version before retrying. Updating in place keeps your layout and saved settings. Uninstalling Grid removes its data.

Orca manages updates for marketplace installs. Grid only offers its own update controls for eligible GitHub installs.

## Open Grid

Click **⊞ Grid** in the status bar or press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>G</kbd>. Choose a chat in each pane or open your recent chats. Press the shortcut again to return to your previous workspace.

If you close the editor tab inside Grid's workspace, the same shortcut reopens it. If Orca reports that it has stopped saving, copy unsaved work somewhere safe, check free disk space, and restart Orca. Check `orca plugin list` after the restart. If Grid needs approval, run `orca plugin enable dongkey777.workspace-grid` and review the command Orca prints.

### Start a project or chat

Open the session sidebar with <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>E</kbd> or click a pane title to open the picker. Both show local workspaces even before their first chat.

- Click the folder with a plus beside search to add a folder, clone a Git URL, or create a Git or folder project.
- Hover over a project and click **+** to create a worktree or folder workspace. Open **…** to start a chat in the project's main workspace.
- Click **+** beside a workspace to choose a chat agent. For a child worktree, open **…** beside the parent and choose **새 하위 워크트리**.

A new chat fills an empty pane or opens in a new tab, keeping your current draft. If you start typing or move to another pane while the session list loads, Grid leaves your focus in place. Select the new chat from the list when you're ready. Creating a chat sends no message. After creating a project or worktree, choose an agent or click **완료** to finish without a chat.

Creation runs on this Mac. Grid skips project setup scripts and leaves the current workspace open. See the [permissions](SECURITY.md) and [Korean walkthrough](docs/guide.md#프로젝트와-새-채팅-만들기).

### Arrange panes and tabs

- To open a chat in the **same pane**, click **+** next to its tabs.
- To add a **new column** at the far right, click the split rectangle with a **+** at the right end of the toolbar. Choose a chat or press Esc to leave the pane empty.
- You can also drag the far right edge of Grid to the left. Release when the blue preview shows a **+**. Drag back or press Esc before releasing to cancel. If a file is open beside Grid, that divider resizes the file pane.
- To split a particular pane, select it and open the layout menu (**분할 및 배치**) next to the new column button. Choose right (**오른쪽으로 나누기**) or down (**아래로 나누기**).

Removing a tab or a pane never deletes the chat. Press <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>Z</kbd> to put it back.

Hold <kbd>⌘</kbd> <kbd>⌥</kbd> to see shortcuts on screen. While holding both keys, press <kbd>N</kbd> for a new tab or <kbd>O</kbd> for a new pane at the far right. Press <kbd>J</kbd> to close the selected pane with all its tabs. Press <kbd>U</kbd> to balance the current layout or <kbd>Y</kbd> to put all panes in one row.

With the same modifiers, press <kbd>,</kbd> or <kbd>.</kbd> to switch tabs and <kbd>1</kbd> through <kbd>8</kbd> to jump to a pane. Press <kbd>/</kbd> to see all shortcuts, or read the [user guide](docs/guide.md#단축키).

Grid focuses the last active chat once its draft is ready and the composer is visible. If you move to another pane or start a search while it loads, Grid leaves the cursor there. Wait for the cursor before typing. Grid discards keys pressed while the input is disabled.

Click a pane's title to switch chats. The picker and the left sidebar show nested worktrees, including parents with no chats of their own. Click the count under a worktree to fold its children. Search looks inside folded branches.

The button beside search opens **정렬 기준**. Both lists follow Orca's sidebar settings until you change them in Grid. Turn on **작업 중 먼저** to see running chats across all projects at the top. Choose **수동** to drag rows within a group. **Orca 설정 따르기** clears Grid's overrides. See [sorting and grouping](docs/guide.md#세션-정렬).

Grid starts with the chat order Orca reports for each worktree. Grid remembers the order across plugin updates while Orca is running. After an Orca restart, a restored chat can move on its first new turn. Chats you pin in Grid stay at the top. **최근 채팅 열기** still picks chats by recent activity.

Drag a title to the edge of another pane to split it, or to the center to swap places. To give a chat the full width below the others, drag its title straight down to the bottom of its own pane. If the pane has several tabs, hold <kbd>⌥</kbd> as you drag. The blue preview shows where it will land. Press Esc to cancel.

Drag a tab along its header to reorder it, or drop it on another header to move it there. Drag the empty part of a header to move the pane with all its tabs.

Drag a divider to resize panes. The middle of the divider is easier to grab from either side. To widen the last pane, drag its left edge to the left. Once a neighbor reaches the minimum size, the next pane in that direction shrinks. Double-click the divider to balance just the two adjacent panes. **분할 및 배치 → 한 줄로 펼치기** puts all panes back in one row.

Grid fits the panes to the window until they reach their minimum width. If the row is still too wide, drag the bottom scrollbar or scroll sideways with two fingers on a trackpad. Widen the window to see your original proportions again.

Grid remembers the column widths for each pane count. If you switch from five panes to six and back in **분할 및 배치**, you get your five original widths back. Use **균등하게 나누기** to make the panes equal.

### Follow a chat

When Orca starts a group of subagents, Grid keeps the group at its first announcement. Expand the group and select a name to load that agent’s steps. **⌘F** also searches steps in collapsed groups for the loaded part of the chat. Scroll up for earlier messages.

Type `/` in a chat to see its commands and skills. In Codex, `$` lists just the skills. Press Tab to complete a name. Pressing Enter on a command can run it immediately. Grid asks before opening the original chat for commands that need Orca's own controls.

To switch models, click the model name next to the send button. Search for a model and press Enter to select it. The change applies to the next message in that chat. Your draft stays in the composer.

If Grid loses a send receipt, check the original chat and its queue before you try again. **기록 확인함** unlocks the draft without sending it. If a backup conflict appears, copy your new text before closing the pane. Unsubmitted answers and their attachments stay in memory only.

By default, Grid keeps encrypted copies of image previews on this Mac for up to seven days, with a limit of 100 images or 32 MiB. This lets you reopen a preview after a temporary file disappears. Without a protected key, previews stay in memory. Turn off **분할 및 배치 → 이전 이미지 미리보기 보관** to clear saved previews and stop saving new ones.

While Orca is in front and a chat is visible in Grid, Grid mutes notifications for that chat's worktree. This is on by default. It also mutes other chats, terminals, approval requests, and phone notifications from the same worktree. A worktree with a chat behind another tab keeps its notifications. Notifications come back when you hide Grid, switch apps, or leave your Mac idle for 3 minutes. Grid mutes them again within a few seconds of your return, without a click. To turn this off, use **분할 및 배치 → 보이는 워크트리 알림 끄기**.

The controls are in Korean. On first launch, choose **실시간 연결** to set up streaming or **나중에** to skip it. You can change this later under **분할 및 배치 → 실시간 응답 연결**.

To turn off streaming, disconnect in Grid and revoke the paired device in **Orca Settings → Remote Orca Servers → This computer → Manage**. Uninstalling the plugin alone leaves the device authorized.

Before uninstalling, turn off **보이는 워크트리 알림 끄기** so Grid can restore what it muted. If a worktree in Orca's sidebar still has the crossed-out bell icon (**알림 음소거됨**, or Notifications muted in English) afterwards, right-click it and choose **알림 음소거 해제** (Unmute Notifications).

[Streaming guide (Korean)](STREAMING.md) · [User guide (Korean)](docs/guide.md) · [MIT license](LICENSE)
