# SIGO-236 Close and end states

Applies to the Desktop and Web workbenches. It reuses DeskShell, DeskPalette, the existing menus, confirmation dialogs, and toast components. No existing board has these states and no reference image exists; deviations between the implementation and the board are recorded in the manifest.

- Close pane: the menu and command palette read 「关闭窗格（保留运行）」 (Close pane (keep running)). The pane is removed from the shared layout immediately; the terminal keeps running.
- Close tab: the menu and command palette read 「关闭标签（保留运行）」 (Close tab (keep running)). The whole tab is removed; the terminal keeps running. There is no default shortcut.
- End terminal: the menu and command palette open a confirmation dialog titled 「结束终端？」 (End terminal?), with the text 「终端将停止运行，其他查看者也将断开连接。」 (The terminal will stop running, and other viewers will be disconnected.). The buttons are 「取消」 (Cancel) and the destructive 「结束终端」 (End terminal). Cancel or Escape changes neither the layout nor the process.
- No target, layout not editable, or save in progress: the action cannot run and the panel explains why; shortcuts are passed through. Repeat submission is blocked while the end confirmation is open.
- Layout save failed or result unknown: show the error and prompt the user to check the layout and terminal state; do not replay the operation. If the layout was saved but clearing the shared tab or ending the terminal failed, state that the layout has been updated and the terminal state must be checked; do not retry automatically.
- Layout version conflict when confirming an end: show the latest layout and prompt the user to reselect the terminal and confirm the end again. If the terminal still appears in the shared layout after the layout is saved, state that the terminal was not ended. If the result cannot be verified, prompt the user to check the terminal state.
- Browser window and tab shortcuts on Web are handled by the host; app actions arrive from the menu or palette. On desktop, the side effect of closing a pane does not respond to key auto-repeat.
