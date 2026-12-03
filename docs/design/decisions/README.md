# 设计决策目录

每条已定的设计决策一个文件：背景、决定、理由、被替代的旧决定、对应检查规则。原则见 [设计准则](../principles.md)；本目录由原设计稿索引的「已定的设计决策」各节拆出，文字保持原意。新增决策取下一个编号。

| 编号 | 决策                                                                                  | 分组                        |
| ---- | ------------------------------------------------------------------------------------- | --------------------------- |
| 0001 | [账号登录方式](./0001-account-login-providers.md)                                     | 连接与账号                  |
| 0002 | [登录后电脑自动挂到账号](./0002-account-auto-attach-machine.md)                       | 连接与账号                  |
| 0003 | [新设备信任策略](./0003-new-device-trust.md)                                          | 连接与账号                  |
| 0004 | [数据通道：端到端加密 relay，能直连就直连](./0004-e2e-relay-data-channel.md)          | 连接与账号                  |
| 0005 | [扫码只做加速](./0005-qr-scan-accelerator.md)                                         | 连接与账号                  |
| 0006 | [官方托管为默认，可自建](./0006-hosted-default-self-hostable.md)                      | 连接与账号                  |
| 0007 | [桌面不登录也能看本机，跨设备一律走账号](./0007-desktop-local-without-login.md)       | 连接与账号                  |
| 0008 | [Agent 状态颜色语义](./0008-agent-status-colors.md)                                   | 信息结构                    |
| 0009 | [未读用标题加粗，不用彩色圆点](./0009-unread-bold-no-dot.md)                          | 信息结构                    |
| 0010 | [侧栏：Spaces 在上、Inbox 在下](./0010-sidebar-inbox-spaces.md)                       | 信息结构                    |
| 0011 | [接力：手机 Inbox 顶部「接着看」](./0011-handoff-continue-watching.md)                | 信息结构                    |
| 0012 | [隐式接管](./0012-implicit-take-control.md)                                           | 回复与接管                  |
| 0013 | [快速回复](./0013-quick-reply.md)                                                     | 回复与接管                  |
| 0014 | [左滑只放无害操作](./0014-swipe-harmless-actions-only.md)                             | 回复与接管                  |
| 0015 | [手机终端页底部输入框](./0015-mobile-terminal-input-bar.md)                           | 回复与接管                  |
| 0016 | [别的设备输入后保留本机草稿](./0016-draft-kept-after-other-input.md)                  | 回复与接管                  |
| 0017 | [品牌强调色为靛蓝](./0017-brand-accent-indigo.md)                                     | 视觉                        |
| 0018 | [各端视觉风格](./0018-platform-visual-style.md)                                       | 视觉                        |
| 0019 | [图标用内联描边 SVG，不用 emoji](./0019-icons-inline-svg-no-emoji.md)                 | 视觉                        |
| 0020 | [画板不标注动效，按 token 落地](./0020-motion-by-tokens.md)                           | 视觉                        |
| 0021 | [窗格卡片：外壳放在 ground 上，窗口不透明](./0021-pane-card-shell.md)                 | 窗格卡片（2026-11-27 定）   |
| 0022 | [窗格卡片几何](./0022-pane-card-geometry.md)                                          | 窗格卡片（2026-11-27 定）   |
| 0023 | [焦点靠表面和阴影，不靠描边；非焦点内容不降不透明度](./0023-pane-focus-by-surface.md) | 窗格卡片（2026-11-27 定）   |
| 0024 | [等你处理的卡片加琥珀描边](./0024-pane-needs-attention-ring.md)                       | 窗格卡片（2026-11-27 定）   |
| 0025 | [卡片头部](./0025-pane-card-header.md)                                                | 窗格卡片（2026-11-27 定）   |
| 0026 | [卡片主体内边距](./0026-pane-card-body.md)                                            | 窗格卡片（2026-11-27 定）   |
| 0027 | [窗格卡片新 token](./0027-pane-card-tokens.md)                                        | 窗格卡片（2026-11-27 定）   |
| 0028 | [对话视图：外壳不变](./0028-chat-shell-unchanged.md)                                  | 对话视图（2026-11-27 初稿） |
| 0029 | [对话视图：消息样式](./0029-chat-messages.md)                                         | 对话视图（2026-11-27 初稿） |
| 0030 | [对话视图：工具调用和思考折叠成一行](./0030-chat-tool-calls-and-thinking.md)          | 对话视图（2026-11-27 初稿） |
| 0031 | [对话视图：请求卡片](./0031-chat-request-card.md)                                     | 对话视图（2026-11-27 初稿） |
| 0032 | [对话视图：输入框](./0032-chat-input-box.md)                                          | 对话视图（2026-11-27 初稿） |
| 0033 | [对话视图：生成中不做逐字打字](./0033-chat-generating.md)                             | 对话视图（2026-11-27 初稿） |
| 0034 | [iOS 对话视图](./0034-chat-ios.md)                                                    | 对话视图（2026-11-27 初稿） |
| 0035 | [摘要卡：卡片太小就从 TUI 换成摘要](./0035-summary-card.md)                           | ADE 体验（2026-11-27 定）   |
| 0036 | [移动端 Inbox 每行是摘要卡](./0036-mobile-inbox-summary-cards.md)                     | ADE 体验（2026-11-27 定）   |
| 0037 | [队列模式：逐个清掉等你处理](./0037-queue-mode.md)                                    | ADE 体验（2026-11-27 定）   |
| 0038 | [变更视图：卡片主体加「变更」](./0038-changes-view.md)                                | ADE 体验（2026-11-27 定）   |
| 0039 | [设置是叠在工作台上的弹窗](./0039-settings-dialog.md)                                 | 设置（2026-11-29 定）       |
| 0040 | [终端卡片的尺寸归属与查看适配](./0040-terminal-card-viewport.md)                      | 窗格卡片（2026-11-29 定）   |
| 0041 | [工作树入口：从电脑组头打开当前仓库的检出](./0041-worktree-entrance.md)               | Spaces（2026-11-29 定）     |
| 0042 | [品牌标识是网点圆 S，黑白为主版](./0042-brand-mark-halftone-s.md)                     | 视觉（2026-12-02 定）       |
| 0043 | [Inbox 置顶与标为未读](./0043-inbox-pin-and-unread.md)                                | Inbox（2026-12-03 定）      |
| 0044 | [关闭窗格后可撤销](./0044-undo-close-pane.md)                                         | 窗格卡片（2026-12-03 定）   |
| 0045 | [插入文件：送到终端所在机器并插入路径](./0045-insert-file.md)                         | 窗格卡片（2026-12-03 定）   |
| 0046 | [前后命令提示符跳转](./0046-prompt-jump.md)                                           | 窗格卡片（2026-12-03 定）   |
| 0047 | [已中断终端与续接](./0047-interrupted-terminal-resume.md)                             | 窗格卡片（2026-12-03 定）   |
| 0048 | [桌面添加机器](./0048-add-machine.md)                                                 | Spaces（2026-12-03 定）     |
| 0049 | [Bot 模型：一种 Bot、单会话、任务与 Run 两层](./0049-bot-model.md)                    | Bots（2026-12-03 定）       |
| 0050 | [Bot 会话：正文加一种决策卡](./0050-bot-chat-and-cards.md)                            | Bots（2026-12-03 定）       |
| 0051 | [Bot 在侧栏和主页：扁平列表、两个标签](./0051-bot-home-and-sidebar.md)                | Bots（2026-12-03 定）       |
| 0052 | [新建 Bot：一屏弹窗，其余在对话里补全](./0052-bot-create.md)                          | Bots（2026-12-03 定）       |
| 0053 | [手机端 Bots：第三个标签，聊天列表](./0053-mobile-bots.md)                            | Bots（2026-12-03 定）       |
| 0054 | [云环境：用量藏在账号里，额度用完只锁继续干活](./0054-cloud-environment-quota.md)     | Bots（2026-12-03 定）       |
| 0055 | [桌面对齐 macOS 原生风格](./0055-desktop-macos-native-style.md)                       | 视觉（2026-12-03 定）       |
| 0056 | [桌面圆角收成同心档位](./0056-concentric-radius-scale.md)                             | 视觉（2026-12-03 定）       |
| 0057 | [回复按键只出现在看得到选项的地方](./0057-mobile-inbox-cards-match-desktop.md)        | ADE 体验（2026-12-03 定）   |
