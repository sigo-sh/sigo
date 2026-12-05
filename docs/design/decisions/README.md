# Design decisions directory

One file per settled design decision: background, decision, rationale, superseded old decisions, and corresponding check rules. For principles, see [Design principles](../principles.md). This directory was split out from the "settled design decisions" sections of the original design board index, and the wording keeps the original meaning. New decisions take the next number.

| No.  | Decision                                                                                                                                       | Group                               |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 0001 | [Account login methods](./0001-account-login-providers.md)                                                                                     | Connection and account              |
| 0002 | [Computers attach to the account automatically after login](./0002-account-auto-attach-machine.md)                                             | Connection and account              |
| 0003 | [New-device trust policy](./0003-new-device-trust.md)                                                                                          | Connection and account              |
| 0004 | [Data channel: end-to-end encrypted relay, direct when reachable](./0004-e2e-relay-data-channel.md)                                            | Connection and account              |
| 0005 | [QR scan is only an accelerator](./0005-qr-scan-accelerator.md)                                                                                | Connection and account              |
| 0006 | [Official hosting by default, self-hostable](./0006-hosted-default-self-hostable.md)                                                           | Connection and account              |
| 0007 | [Desktop can view the local computer without login; cross-device always goes through the account](./0007-desktop-local-without-login.md)       | Connection and account              |
| 0008 | [Agent status color semantics](./0008-agent-status-colors.md)                                                                                  | Information structure               |
| 0009 | [Unread is shown by bold title, not a colored dot](./0009-unread-bold-no-dot.md)                                                               | Information structure               |
| 0010 | [Sidebar: Spaces on top, Inbox below](./0010-sidebar-inbox-spaces.md)                                                                          | Information structure               |
| 0011 | [Handoff: pick up the recent computer terminal at the top of the phone Inbox](./0011-handoff-continue-watching.md)                             | Information structure               |
| 0012 | [Implicit take-control](./0012-implicit-take-control.md)                                                                                       | Reply and take-control              |
| 0013 | [Quick reply](./0013-quick-reply.md)                                                                                                           | Reply and take-control              |
| 0014 | [Swipe only for harmless actions](./0014-swipe-harmless-actions-only.md)                                                                       | Reply and take-control              |
| 0015 | [Input bar at the bottom of the mobile terminal page](./0015-mobile-terminal-input-bar.md)                                                     | Reply and take-control              |
| 0016 | [Keep the local draft after input from another device](./0016-draft-kept-after-other-input.md)                                                 | Reply and take-control              |
| 0017 | [Brand accent color is indigo](./0017-brand-accent-indigo.md)                                                                                  | Visual                              |
| 0018 | [Visual style per platform](./0018-platform-visual-style.md)                                                                                   | Visual                              |
| 0019 | [Icons are inline stroke SVG, not emoji](./0019-icons-inline-svg-no-emoji.md)                                                                  | Visual                              |
| 0020 | [Boards do not annotate motion; implemented by tokens](./0020-motion-by-tokens.md)                                                             | Visual                              |
| 0021 | [Pane card: the shell sits on the ground, the window is opaque](./0021-pane-card-shell.md)                                                     | Pane card (decided 2026-11-27)      |
| 0022 | [Pane card geometry](./0022-pane-card-geometry.md)                                                                                             | Pane card (decided 2026-11-27)      |
| 0023 | [Focus is shown by surface and shadow, not outline; unfocused content does not lower opacity](./0023-pane-focus-by-surface.md)                 | Pane card (decided 2026-11-27)      |
| 0024 | [Amber outline on cards in Needs you state](./0024-pane-needs-attention-ring.md)                                                               | Pane card (decided 2026-11-27)      |
| 0025 | [Card header](./0025-pane-card-header.md)                                                                                                      | Pane card (decided 2026-11-27)      |
| 0026 | [Card body padding](./0026-pane-card-body.md)                                                                                                  | Pane card (decided 2026-11-27)      |
| 0027 | [New pane card tokens](./0027-pane-card-tokens.md)                                                                                             | Pane card (decided 2026-11-27)      |
| 0028 | [Chat view: shell unchanged](./0028-chat-shell-unchanged.md)                                                                                   | Chat view (draft 2026-11-27)        |
| 0029 | [Chat view: message style](./0029-chat-messages.md)                                                                                            | Chat view (draft 2026-11-27)        |
| 0030 | [Chat view: tool calls and thinking collapse to one line](./0030-chat-tool-calls-and-thinking.md)                                              | Chat view (draft 2026-11-27)        |
| 0031 | [Chat view: request card](./0031-chat-request-card.md)                                                                                         | Chat view (draft 2026-11-27)        |
| 0032 | [Chat view: input box](./0032-chat-input-box.md)                                                                                               | Chat view (draft 2026-11-27)        |
| 0033 | [Chat view: no character-by-character typing while generating](./0033-chat-generating.md)                                                      | Chat view (draft 2026-11-27)        |
| 0034 | [iOS chat view](./0034-chat-ios.md)                                                                                                            | Chat view (draft 2026-11-27)        |
| 0035 | [Summary card: when a card is too small, swap the TUI for a summary](./0035-summary-card.md)                                                   | ADE experience (decided 2026-11-27) |
| 0036 | [Each row in the mobile Inbox is a summary card](./0036-mobile-inbox-summary-cards.md)                                                         | ADE experience (decided 2026-11-27) |
| 0037 | [Queue mode: clear Needs you items one by one](./0037-queue-mode.md)                                                                           | ADE experience (decided 2026-11-27) |
| 0038 | [Changes view: add "Changes" to the card body](./0038-changes-view.md)                                                                         | ADE experience (decided 2026-11-27) |
| 0039 | [Settings is a dialog stacked over the workbench](./0039-settings-dialog.md)                                                                   | Settings (decided 2026-11-29)       |
| 0040 | [Size ownership and viewing adaptation for terminal cards](./0040-terminal-card-viewport.md)                                                   | Pane card (decided 2026-11-29)      |
| 0041 | [Worktree entrance: open the current repo's checkouts from the computer group header](./0041-worktree-entrance.md)                             | Spaces (decided 2026-11-29)         |
| 0042 | [The brand mark is a halftone-dot circle S, black-and-white primary version](./0042-brand-mark-halftone-s.md)                                  | Visual (decided 2026-12-02)         |
| 0043 | [Inbox pinning and marking as unread](./0043-inbox-pin-and-unread.md)                                                                          | Inbox (decided 2026-12-03)          |
| 0044 | [Undo after closing a pane](./0044-undo-close-pane.md)                                                                                         | Pane card (decided 2026-12-03)      |
| 0045 | [Insert file: send to the terminal's computer and insert the path](./0045-insert-file.md)                                                      | Pane card (decided 2026-12-03)      |
| 0046 | [Jump between previous and next command prompts](./0046-prompt-jump.md)                                                                        | Pane card (decided 2026-12-03)      |
| 0047 | [Interrupted terminals and resume](./0047-interrupted-terminal-resume.md)                                                                      | Pane card (decided 2026-12-03)      |
| 0048 | [Add a remote machine from the desktop](./0048-add-machine.md)                                                                                 | Spaces (decided 2026-12-03)         |
| 0049 | [Bot model: one kind of Bot, a single session, and two layers of task and Run](./0049-bot-model.md)                                            | Bots (decided 2026-12-03)           |
| 0050 | [Bot chat: body text plus one kind of decision card](./0050-bot-chat-and-cards.md)                                                             | Bots (decided 2026-12-03)           |
| 0051 | [Bots in the sidebar and home page: flat list, two tabs](./0051-bot-home-and-sidebar.md)                                                       | Bots (decided 2026-12-03)           |
| 0052 | [Create a Bot: single-screen dialog, the rest completed in conversation](./0052-bot-create.md)                                                 | Bots (decided 2026-12-03)           |
| 0053 | [Mobile Bots: third tab, chat list](./0053-mobile-bots.md)                                                                                     | Bots (decided 2026-12-03)           |
| 0054 | [Cloud environments: usage kept in the account; when quota runs out, only continued work is locked](./0054-cloud-environment-quota.md)         | Bots (decided 2026-12-03)           |
| 0055 | [Desktop aligned with the native macOS style](./0055-desktop-macos-native-style.md)                                                            | Visual (decided 2026-12-03)         |
| 0056 | [Desktop corner radii consolidated into concentric tiers](./0056-concentric-radius-scale.md)                                                   | Visual (decided 2026-12-03)         |
| 0057 | [Reply keys appear only where the options are visible](./0057-mobile-inbox-cards-match-desktop.md)                                             | ADE experience (decided 2026-12-03) |
| 0058 | [Desktop sidebar is a flat full-height rail, not a floating card](./0058-sidebar-flat-rail.md)                                                 | Visual (decided 2026-12-04)         |
| 0059 | [Selection and focus are flat; no shadow on focused panes or segment thumbs](./0059-flat-selection-no-shadow.md)                               | Visual (decided 2026-12-04)         |
| 0060 | [Phone Inbox: hybrid rows, Needs you first; terminal view types straight into the terminal](./0060-mobile-inbox-density-and-terminal-input.md) | Mobile (decided 2026-12-04)         |
| 0061 | [Mobile: Space detail with a live pane map, Look settings with pinch, no demo mode](./0061-mobile-space-detail-look-no-demo.md)                | Mobile (decided 2026-12-04)         |
| 0062 | [Inbox and pane headers lead with bare Agent brand icons and trail Sigo status glyphs](./0062-inbox-agent-icon-and-trailing-status.md)         | Inbox (decided 2026-12-04)          |
| 0063 | [Remove permanent workbench bottom status bar](./0063-remove-workbench-status-bar.md)                                                          | Visual (decided 2026-12-05)         |
