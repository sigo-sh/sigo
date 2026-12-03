# Sigo 设计稿（第一版）

Desktop、Web、iOS、iPad、Android 五端的界面设计稿，导出自 Claude Design 画布。画板源码是 `.dc.html`，依赖画布运行时（`support.js`），直接用浏览器打开不会渲染；在仓库里作为可读的界面规格使用。要看渲染效果，打开原画布或使用画布导出的图片。每张画板的结构化规格和状态截图在 [`export/`](./export/README.md)。

- 原画布：<https://claude.ai/artifact/6s9XUTmvkKJuTuhHq6Vora>（仅所有者可见）
- 画板布局与标题：[`canvas.json`](./canvas.json)
- 每张画板顶部 `<style>` 里的 `.t-dark` / `.t-light` 是该画板用到的颜色 token；`data-props` 里的 `theme` 等是可切换的状态。

## 导航

- 流程：出画板、改画板按 [`design-board`](../../.agents/skills/design-board/SKILL.md)，改 token 和组件按 [`design-system`](../../.agents/skills/design-system/SKILL.md)，交付界面前按 [`design-review`](../../.agents/skills/design-review/SKILL.md) 对照。
- [设计准则](./principles.md)：只写原则。
- [设计决策目录](./decisions/README.md)：每条已定决策一个文件（连接与账号、信息结构、回复与接管、视觉、窗格卡片、对话视图），含背景、决定、理由、被替代的旧决定、对应检查规则。
- [基础规范](./Foundations.dc.html)：颜色、字阶、圆角、层级、间距，对应 `packages/design-tokens`。
- [画板索引](#画板索引)：每张画板的每组状态在各平台落到哪个组件、实现到哪一步。
- [共享组件与画板约定](#共享组件与画板约定)：token 样式表、共享组件和各批画板的结构约定。
- 组件规格：共享组件和组件库组件旁边的 `<component>.spec.md`（结构、变体、状态、Props 对应、token、可访问语义、禁止），模板与检查项见 [组件规格模板](../design-system/component-spec-template.md)。
- [实现与画板的偏差](#实现与画板的偏差)：每条带票号。
- [画板导出物](./export/README.md)：每张画板的 `<Board>.spec.md`（结构、文案、状态表、组件和 token，`pnpm design:generate` 生成）和每组状态的 PNG（在画布里截，`pnpm design:shots` 登记），以及截图前置条件和步骤。

画板索引和偏差两节由 [`manifest.json`](./manifest.json) 生成：改映射、实现状态或偏差时只改 manifest，再运行 `pnpm design:generate`；`pnpm design:check`（进 `pnpm check`）校验每张画板每组状态都有记录、落点组件导出真实存在、偏差带 SIGO 票号、生成内容与 manifest 一致、导出物与画板源码哈希一致、画板不新增字面色值。manifest 的 schema 与检查项在 [`tooling/design`](../../tooling/design/src/manifest.ts)。

## 画板索引

<!-- design:boards:start -->
<!-- 生成产物，勿手改：改 docs/design/manifest.json 后运行 pnpm design:generate -->

状态列是画板 `data-props` 里除 `theme` 以外的可切换属性；`a / b` 表示这条记录对几个取值都成立。

覆盖率：51 张画板、104 条记录，已实现 41、部分 40、未开始 23。

### 基础规范

| 画板                              | 状态 | 平台    | 落点                                                                                                                                                       | 实现   |
| --------------------------------- | ---- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| [基础规范](./Foundations.dc.html) | —    | Desktop | [COLOR_TOKENS](../../packages/design-tokens/src/index.ts)，fixture `e2e:tooling/tests/terminal-appearance.spec.ts#四档配色：终端底和前景等于 token 调色板` | 部分   |
|                                   | —    | Web     | [COLOR_TOKENS](../../packages/design-tokens/src/index.ts)，fixture `e2e:tooling/tests/terminal-appearance.spec.ts#四档配色：终端底和前景等于 token 调色板` | 部分   |
|                                   | —    | iOS     | [COLOR_TOKENS](../../packages/design-tokens/src/index.ts)，fixture `manual:verify-mobile`                                                                  | 已实现 |
|                                   | —    | Android | [COLOR_TOKENS](../../packages/design-tokens/src/index.ts)，fixture `manual:verify-mobile`                                                                  | 已实现 |

### 共享组件

| 画板                                                         | 状态                                                                                                | 平台    | 落点                                                                                                                                                                                                                                                                                                                                  | 实现            |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| [组件 · ChatThread 桌面对话](./ChatThread.dc.html)           | requestMode=keys / options                                                                          | Desktop | [ChatThread](../../apps/web/src/ui/chat-thread.tsx)，fixture `gallery:chat-thread`                                                                                                                                                                                                                                                    | 已实现          |
|                                                              | requestMode=keys / options                                                                          | Web     | [ChatThread](../../apps/web/src/ui/chat-thread.tsx)，fixture `gallery:chat-thread`                                                                                                                                                                                                                                                    | 已实现          |
| [组件 · DeskShell 桌面外壳](./DeskShell.dc.html)             | focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop         | Desktop | [DeskShell](../../apps/web/src/features/workbench/desk-shell.tsx)，fixture `e2e:tooling/tests/desktop.spec.ts#桌面离线发现 core，操作布局和终端，关窗后找回同一程序 @desktop`                                                                                                                                                         | 部分 · 偏差 9   |
|                                                              | claudeView=chat，platform=desktop                                                                   | Desktop | —                                                                                                                                                                                                                                                                                                                                     | 未开始          |
|                                                              | focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web             | Web     | [DeskShell](../../apps/web/src/features/workbench/desk-shell.tsx)，fixture `e2e:tooling/tests/workbench-routes.spec.ts#本机工作台地址是 /computers/<本机环境 id>，刷新回到同一个空间；前进后退不断连接、保留侧栏折叠； Inbox 定位窗格，⌘K 打开独立终端页；终端地址刷新、换浏览器、设置返回都回到同一个终端，失效地址可返回`           | 部分 · 偏差 9   |
|                                                              | claudeView=chat，platform=web                                                                       | Web     | —                                                                                                                                                                                                                                                                                                                                     | 未开始          |
|                                                              | claudeView=changes，platform=desktop                                                                | Desktop | —                                                                                                                                                                                                                                                                                                                                     | 未开始          |
|                                                              | claudeView=changes，platform=web                                                                    | Web     | —                                                                                                                                                                                                                                                                                                                                     | 未开始          |
| [组件 · PaneCard 窗格卡片](./PaneCard.dc.html)               | status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false | Desktop | [PaneCard](../../apps/web/src/ui/pane-card.tsx)，fixture `gallery:pane-card`                                                                                                                                                                                                                                                          | 部分 · 偏差 5   |
|                                                              | view=chat，chatAvailable=true，requestMode=keys / options                                           | Desktop | [PaneCard](../../apps/web/src/ui/pane-card.tsx)，fixture `gallery:pane-card-chat`                                                                                                                                                                                                                                                     | 已实现          |
|                                                              | status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false | Web     | [PaneCard](../../apps/web/src/ui/pane-card.tsx)，fixture `gallery:pane-card`                                                                                                                                                                                                                                                          | 部分 · 偏差 5   |
|                                                              | view=chat，chatAvailable=true，requestMode=keys / options                                           | Web     | [PaneCard](../../apps/web/src/ui/pane-card.tsx)，fixture `gallery:pane-card-chat`                                                                                                                                                                                                                                                     | 已实现          |
|                                                              | status=attention / active / idle / exited，focused=true / false，view=summary                       | Desktop | —                                                                                                                                                                                                                                                                                                                                     | 未开始          |
|                                                              | status=attention / active / idle / exited，focused=true / false，view=summary                       | Web     | —                                                                                                                                                                                                                                                                                                                                     | 未开始          |
|                                                              | view=changes                                                                                        | Desktop | —                                                                                                                                                                                                                                                                                                                                     | 未开始          |
|                                                              | view=changes                                                                                        | Web     | —                                                                                                                                                                                                                                                                                                                                     | 未开始          |
| [组件 · RequestCard 请求卡片](./RequestCard.dc.html)         | platform=desk，requestMode=keys / options                                                           | Desktop | [RequestCard](../../apps/web/src/ui/request-card.tsx)，fixture `gallery:request-card`                                                                                                                                                                                                                                                 | 已实现          |
|                                                              | platform=ios，requestMode=keys / options                                                            | iOS     | [RequestCard](../../apps/mobile/src/ui/patterns/request-card/RequestCard.tsx)，fixture `mobile-gallery:RequestCard`                                                                                                                                                                                                                   | 已实现          |
| [组件 · DeskSettingsNav 设置导航](./DeskSettingsNav.dc.html) | page=general / appearance / account，platform=desktop                                               | Desktop | [DeskSettingsNav](../../apps/web/src/features/settings/settings-dialog.tsx)，fixture `e2e:tooling/tests/desktop-appearance.spec.ts#外观页切到紧凑后侧栏行变矮，选浅色后去掉 dark，重开仍保留 @desktop`                                                                                                                                | 已实现 · 偏差 3 |
|                                                              | page=appearance / account，platform=web                                                             | Web     | [DeskSettingsNav](../../apps/web/src/features/settings/settings-dialog.tsx)，fixture `e2e:tooling/tests/workbench-routes.spec.ts#本机工作台地址是 /computers/<本机环境 id>，刷新回到同一个空间；前进后退不断连接、保留侧栏折叠； Inbox 定位窗格，⌘K 打开独立终端页；终端地址刷新、换浏览器、设置返回都回到同一个终端，失效地址可返回` | 已实现 · 偏差 3 |
| [组件 · 终端视口](./TerminalViewport.dc.html)                | state=latest / history / fit / original / fullscreen                                                | Desktop | [TerminalObserver](../../apps/web/src/features/workbench/terminal-observer.tsx)，fixture `manual:verify-web`                                                                                                                                                                                                                          | 部分 · 偏差 8   |
|                                                              | state=latest / history / fit / original / fullscreen                                                | Web     | [TerminalObserver](../../apps/web/src/features/workbench/terminal-observer.tsx)，fixture `manual:verify-web`                                                                                                                                                                                                                          | 部分 · 偏差 8   |

### Desktop / Web

| 画板                                                           | 状态                                                                                                                                               | 平台    | 落点                                                                                                                                                                                                                                                                                                                                       | 实现            |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| [Desktop · 工作台 · 卡片（深色）](./MainCards.dc.html)         | focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options                                                                          | Desktop | [Workspace](../../apps/web/src/features/workbench/workspace-layout.tsx)，fixture `e2e:tooling/tests/pane-chrome.spec.ts#本机页面：窗格标题栏显示状态、agent 名、core 行列，输入即接管，等你回复条与 Inbox 一致`                                                                                                                            | 部分 · 偏差 4   |
|                                                                | focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options                                                                          | Web     | [Workspace](../../apps/web/src/features/workbench/workspace-layout.tsx)，fixture `e2e:tooling/tests/pane-chrome.spec.ts#本机页面：窗格标题栏显示状态、agent 名、core 行列，输入即接管，等你回复条与 Inbox 一致`                                                                                                                            | 部分 · 偏差 4   |
|                                                                | claudeView=chat                                                                                                                                    | Desktop | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
|                                                                | claudeView=chat                                                                                                                                    | Web     | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
| [Desktop · 工作台 · 卡片（浅色）](./MainCardsLight.dc.html)    | —                                                                                                                                                  | Desktop | [Workspace](../../apps/web/src/features/workbench/workspace-layout.tsx)，fixture `e2e:tooling/tests/desktop-appearance.spec.ts#外观页切到紧凑后侧栏行变矮，选浅色后去掉 dark，重开仍保留 @desktop`                                                                                                                                         | 部分 · 偏差 3   |
|                                                                | —                                                                                                                                                  | Web     | [Workspace](../../apps/web/src/features/workbench/workspace-layout.tsx)，fixture `e2e:tooling/tests/workbench-routes.spec.ts#本机工作台地址是 /computers/<本机环境 id>，刷新回到同一个空间；前进后退不断连接、保留侧栏折叠； Inbox 定位窗格，⌘K 打开独立终端页；终端地址刷新、换浏览器、设置返回都回到同一个终端，失效地址可返回`          | 部分 · 偏差 3   |
| [Desktop · 工作台 · 对话视图](./MainChat.dc.html)              | requestMode=keys / options                                                                                                                         | Desktop | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
|                                                                | requestMode=keys / options                                                                                                                         | Web     | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
| [Desktop · 工作台 · 摘要卡](./MainOverview.dc.html)            | mode=auto / overview                                                                                                                               | Desktop | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
|                                                                | mode=auto / overview                                                                                                                               | Web     | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
| [Desktop · 逐个处理](./DeskQueue.dc.html)                      | step=chat / terminal / done，requestMode=keys / options                                                                                            | Desktop | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
|                                                                | step=chat / terminal / done，requestMode=keys / options                                                                                            | Web     | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
| [Desktop · 工作台 · 变更视图](./MainChanges.dc.html)           | —                                                                                                                                                  | Desktop | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
|                                                                | —                                                                                                                                                  | Web     | —                                                                                                                                                                                                                                                                                                                                          | 未开始          |
| [Web · 登录](./WebPair.dc.html)                                | —                                                                                                                                                  | Web     | [LoginPage](../../apps/web/src/features/account/sign-in-page.tsx)，fixture `e2e:tooling/tests/accounts.spec.ts#Web 用 GitHub 登录后看到空的「我的电脑」，刷新仍保持登录，退出后会话失效`                                                                                                                                                   | 已实现          |
| [Web · 我的电脑](./WebEnvironments.dc.html)                    | —                                                                                                                                                  | Web     | [MyComputersPage](../../apps/web/src/features/computers/my-computers-page.tsx)，fixture `e2e:tooling/tests/accounts.spec.ts#Web 用 GitHub 登录后看到空的「我的电脑」，刷新仍保持登录，退出后会话失效`                                                                                                                                      | 已实现          |
| [Desktop · 首次启动](./DeskCoreMissing.dc.html)                | —                                                                                                                                                  | Desktop | [DesktopWelcome](../../apps/web/src/features/desktop/desktop-welcome.tsx)，fixture `e2e:tooling/tests/desktop-core-lost.spec.ts#桌面首次启动显示引导，走完后再启动直接进工作台 @desktop`                                                                                                                                                   | 已实现 · 偏差 4 |
| [Desktop · 添加手机](./DeskAddPhone.dc.html)                   | state=waiting / connected                                                                                                                          | Desktop | [AddPhoneDialog](../../apps/web/src/features/devices/desktop-add-phone.tsx)，fixture `e2e:tooling/tests/desktop-add-phone.spec.ts#桌面「添加手机」：扫码一步登录并信任（开着需批准也免核对码），对话框显示已连接，同一张码不能再用 @desktop`                                                                                               | 已实现          |
| [Desktop · 账号与设备](./DeskDevices.dc.html)                  | platform=desktop，requireApproval=true                                                                                                             | Desktop | [DesktopDevices](../../apps/web/src/features/devices/desktop-devices.tsx)，fixture `e2e:tooling/tests/desktop-devices.spec.ts#桌面「账号与设备」：账号与我的电脑、新设备已连接、批准与核对码、撤销、开关只写本地、退出登录 @desktop`                                                                                                       | 已实现 · 偏差 1 |
|                                                                | platform=desktop，requireApproval=false                                                                                                            | Desktop | [DesktopDevices](../../apps/web/src/features/devices/desktop-devices.tsx)，fixture `e2e:tooling/tests/desktop-devices.spec.ts#桌面「账号与设备」：账号与我的电脑、新设备已连接、批准与核对码、撤销、开关只写本地、退出登录 @desktop`                                                                                                       | 已实现 · 偏差 1 |
|                                                                | platform=web，requireApproval=true                                                                                                                 | Web     | [DesktopDevices](../../apps/web/src/features/devices/desktop-devices.tsx)，fixture `e2e:tooling/tests/new-device.spec.ts#「是我」收起提示；设备列表显示名称、类型、添加方式和最近活跃`                                                                                                                                                     | 已实现          |
|                                                                | platform=web，requireApproval=false                                                                                                                | Web     | [DesktopDevices](../../apps/web/src/features/devices/desktop-devices.tsx)，fixture `e2e:tooling/tests/new-device.spec.ts#「是我」收起提示；设备列表显示名称、类型、添加方式和最近活跃`                                                                                                                                                     | 已实现          |
| [Desktop · ⌘K 命令面板](./DeskPalette.dc.html)                 | —                                                                                                                                                  | Desktop | [CommandPalette](../../apps/web/src/features/workbench/command-palette.tsx)，fixture `e2e:tooling/tests/command-palette.spec.ts#桌面：用平台组合键打开命令面板并将焦点还给终端 @desktop`                                                                                                                                                   | 已实现 · 偏差 5 |
|                                                                | —                                                                                                                                                  | Web     | [CommandPalette](../../apps/web/src/features/workbench/command-palette.tsx)，fixture `e2e:tooling/tests/command-palette.spec.ts#浏览器：从工具栏打开命令面板，搜索终端、Space 并执行动作`                                                                                                                                                  | 已实现 · 偏差 4 |
| [Desktop · 新建终端](./DeskNewTerminal.dc.html)                | —                                                                                                                                                  | Desktop | [NewTerminalDialog](../../apps/web/src/features/workbench/new-terminal.tsx)，fixture `e2e:tooling/tests/new-worktree.spec.ts#本机页面：新建终端时新建 worktree，终端开在新工作树里，侧栏不新增磁盘工作树行，钩子不执行；同名分支被拒`                                                                                                      | 已实现 · 偏差 1 |
|                                                                | —                                                                                                                                                  | Web     | [NewTerminalDialog](../../apps/web/src/features/workbench/new-terminal.tsx)，fixture `e2e:tooling/tests/new-worktree.spec.ts#本机页面：新建终端时新建 worktree，终端开在新工作树里，侧栏不新增磁盘工作树行，钩子不执行；同名分支被拒`                                                                                                      | 已实现 · 偏差 1 |
| [Desktop · 外观设置](./DeskAppearance.dc.html)                 | platform=desktop                                                                                                                                   | Desktop | [DesktopAppearance](../../apps/web/src/features/settings/desktop-appearance.tsx)，fixture `e2e:tooling/tests/desktop-appearance.spec.ts#外观页切到紧凑后侧栏行变矮，选浅色后去掉 dark，重开仍保留 @desktop`                                                                                                                                | 已实现 · 偏差 7 |
|                                                                | platform=web                                                                                                                                       | Web     | [DesktopAppearance](../../apps/web/src/features/settings/desktop-appearance.tsx)，fixture `e2e:tooling/tests/workbench-routes.spec.ts#本机工作台地址是 /computers/<本机环境 id>，刷新回到同一个空间；前进后退不断连接、保留侧栏折叠； Inbox 定位窗格，⌘K 打开独立终端页；终端地址刷新、换浏览器、设置返回都回到同一个终端，失效地址可返回` | 已实现 · 偏差 7 |
| [Desktop · 窗格异常](./DeskStatePanes.dc.html)                 | platform=desktop                                                                                                                                   | Desktop | [PaneExitBar](../../apps/web/src/features/workbench/pane-chrome.tsx)，fixture `e2e:tooling/tests/pane-states.spec.ts#本机页面：程序以代码 1 退出后窗格写出代码，「重新运行」拉起新进程`                                                                                                                                                    | 部分 · 偏差 4   |
|                                                                | platform=web                                                                                                                                       | Web     | [PaneLostBar](../../apps/web/src/features/workbench/pane-chrome.tsx)，fixture `e2e:tooling/tests/pane-states.spec.ts#本机页面：程序以代码 1 退出后窗格写出代码，「重新运行」拉起新进程`                                                                                                                                                    | 部分 · 偏差 5   |
|                                                                | —                                                                                                                                                  | iOS     | [TerminalOtherInput](../../apps/mobile/src/terminal-other-input.tsx)，fixture `manual:verify-mobile`                                                                                                                                                                                                                                       | 部分 · 偏差 1   |
| [Desktop · 连不上 core](./DeskStateCoreLost.dc.html)           | —                                                                                                                                                  | Desktop | [DesktopCoreLost](../../apps/web/src/features/desktop/desktop-core-lost.tsx)，fixture `e2e:tooling/tests/desktop-core-lost.spec.ts#桌面本机 core 断开：横幅盖在调暗的最后一帧上，倒计时重连，恢复后横幅消失 @desktop`                                                                                                                      | 已实现 · 偏差 4 |
| [Web · 终端键盘入口与退出](./TerminalKeyboardAccess.dc.html)   | platform=web，state=uncalibrated / testing / notReceived / received / ready / input / output / menu                                                | Web     | [TerminalObserver](../../apps/web/src/features/workbench/terminal-observer.tsx)，fixture `manual:verify-web`                                                                                                                                                                                                                               | 部分 · 偏差 4   |
|                                                                | platform=desktop，state=ready / input / output / menu                                                                                              | Desktop | [TerminalObserver](../../apps/web/src/features/workbench/terminal-observer.tsx)，fixture `manual:verify-desktop`                                                                                                                                                                                                                           | 部分 · 偏差 3   |
| [Web · 终端搜索](./TerminalSearch.dc.html)                     | state=empty / loading / matches / caseSensitive / noMatch / error / unavailable / truncated / returned                                             | Web     | [TerminalSearchBar](../../apps/web/src/features/workbench/terminal-search-bar.tsx)，fixture `e2e:tooling/tests/terminal-search.spec.ts#浏览器在当前终端搜索、循环并恢复输入焦点`                                                                                                                                                           | 部分 · 偏差 2   |
|                                                                | state=matches                                                                                                                                      | Desktop | [TerminalSearchBar](../../apps/web/src/features/workbench/terminal-search-bar.tsx)，fixture `e2e:tooling/tests/terminal-search.spec.ts#桌面原生搜索快捷键只打开一次且恢复终端焦点 @desktop`                                                                                                                                                | 部分 · 偏差 1   |
|                                                                | state=empty / loading / caseSensitive / noMatch / error / unavailable / truncated / returned                                                       | Desktop | [TerminalSearchBar](../../apps/web/src/features/workbench/terminal-search-bar.tsx)，fixture `manual:verify-desktop`                                                                                                                                                                                                                        | 部分 · 偏差 1   |
|                                                                | state=largeResults / pageLoading / pageError                                                                                                       | Web     | [TerminalSearchBar](../../apps/web/src/features/workbench/terminal-search-bar.tsx)，fixture `e2e:tooling/tests/terminal-search.spec.ts#本地 VT：1004 个匹配一次给全，首尾循环并把当前项滚进视口（本地历史）`                                                                                                                               | 部分 · 偏差 1   |
|                                                                | state=waitingForScreen / refreshed                                                                                                                 | Web     | [TerminalSearchBar](../../apps/web/src/features/workbench/terminal-search-bar.tsx)，fixture `e2e:tooling/tests/terminal-search.spec.ts#本地 VT：持续输出保持当前项，同步输出期间等画面跟上，清屏后按新画面重搜`                                                                                                                            | 部分 · 偏差 1   |
|                                                                | state=refreshError                                                                                                                                 | Web     | [TerminalSearchBar](../../apps/web/src/features/workbench/terminal-search-bar.tsx)，fixture `manual:verify-web`                                                                                                                                                                                                                            | 部分 · 偏差 1   |
|                                                                | state=largeResults                                                                                                                                 | Desktop | [TerminalSearchBar](../../apps/web/src/features/workbench/terminal-search-bar.tsx)，fixture `e2e:tooling/tests/terminal-search.spec.ts#桌面原生搜索快捷键只打开一次且恢复终端焦点 @desktop`                                                                                                                                                | 部分 · 偏差 1   |
|                                                                | state=pageLoading / pageError / waitingForScreen / refreshed / refreshError                                                                        | Desktop | [TerminalSearchBar](../../apps/web/src/features/workbench/terminal-search-bar.tsx)，fixture `manual:verify-desktop`                                                                                                                                                                                                                        | 部分 · 偏差 1   |
| [Desktop · 快捷键编辑器](./DeskKeyboardSettings.dc.html)       | platform=desktop，state=list / recording / position / conflict / terminalConflict / protected / unavailable / disabled / terminal / layoutConflict | Desktop | [KeyboardSettings](../../apps/web/src/features/settings/keyboard-settings.tsx)，fixture `manual:verify-desktop`                                                                                                                                                                                                                            | 部分 · 偏差 4   |
|                                                                | platform=web，state=list / recording / position / conflict / protected / unavailable / disabled / terminal / layoutConflict                        | Web     | [KeyboardSettings](../../apps/web/src/features/settings/keyboard-settings.tsx)，fixture `manual:verify-web`                                                                                                                                                                                                                                | 部分 · 偏差 2   |
| [Desktop · 终端 Option 设置](./TerminalOptionSettings.dc.html) | state=native / leftAlt / rightAlt / bothAlt / limited / limitedWithSavedSide                                                                       | Desktop | [OptionSettings](../../apps/web/src/features/settings/option-settings.tsx)，fixture `manual:verify-desktop`                                                                                                                                                                                                                                | 部分            |
|                                                                | state=native / leftAlt / rightAlt / bothAlt / limited / limitedWithSavedSide                                                                       | Web     | [OptionSettings](../../apps/web/src/features/settings/option-settings.tsx)，fixture `manual:verify-web`                                                                                                                                                                                                                                    | 部分            |

### iOS

| 画板                                                | 状态                                            | 平台    | 落点                                                                                                            | 实现            |
| --------------------------------------------------- | ----------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- | --------------- |
| [iOS · Inbox](./IOSInbox.dc.html)                   | handoff=true / false                            | iOS     | [InboxScreen](../../apps/mobile/src/inbox/inbox-screen.tsx)，fixture `manual:verify-mobile`                     | 部分 · 偏差 3   |
| [iOS · 快速回复](./IOSQuickReply.dc.html)           | —                                               | iOS     | [QuickReply](../../apps/mobile/src/inbox/quick-reply.tsx)，fixture `manual:verify-mobile`                       | 已实现          |
| [iOS · 锁屏通知与实时活动](./IOSLockScreen.dc.html) | —                                               | iOS     | [useLiveActivitySync](../../apps/mobile/src/live-activity.ts)，fixture `manual:verify-mobile`                   | 已实现 · 偏差 1 |
| [iOS · 终端](./IOSTerminal.dc.html)                 | mode=observe / control                          | iOS     | [TerminalObserver](../../apps/mobile/src/terminal-observer.tsx)，fixture `manual:verify-mobile`                 | 部分 · 偏差 7   |
| [iOS · 对话视图](./IOSChat.dc.html)                 | requestMode=keys / options                      | iOS     | [ChatThread](../../apps/mobile/src/ui/patterns/chat-thread/ChatThread.tsx)，fixture `mobile-gallery:ChatThread` | 部分 · 偏差 2   |
| [iOS · 逐个处理](./IOSQueue.dc.html)                | step=request / done，requestMode=keys / options | iOS     | —                                                                                                               | 未开始          |
| [iOS · 变更视图](./IOSChanges.dc.html)              | screen=files / file                             | iOS     | —                                                                                                               | 未开始          |
| [iOS · 窗格地图](./IOSPaneMap.dc.html)              | —                                               | iOS     | —                                                                                                               | 未开始          |
| [iOS · 长文本编辑](./IOSCompose.dc.html)            | —                                               | iOS     | —                                                                                                               | 未开始          |
| [iOS · Spaces](./IOSSpaces.dc.html)                 | —                                               | iOS     | [SpaceList](../../apps/mobile/src/account/space-list.tsx)，fixture `manual:verify-mobile`                       | 部分 · 偏差 5   |
| [iOS · 跳转搜索](./IOSSearch.dc.html)               | —                                               | iOS     | —                                                                                                               | 未开始          |
|                                                     | —                                               | iPad    | [SidebarSearchResults](../../apps/mobile/src/split/sidebar-search-results.tsx)，fixture `manual:verify-mobile`  | 部分            |
| [iOS · 设置](./IOSSettings.dc.html)                 | —                                               | iOS     | [SettingsScreen](../../apps/mobile/src/settings/settings-screen.tsx)，fixture `manual:verify-mobile`            | 已实现 · 偏差 6 |
|                                                     | —                                               | Android | [SettingsScreen](../../apps/mobile/src/settings/settings-screen.tsx)，fixture `manual:verify-mobile`            | 已实现 · 偏差 6 |
| [iOS · 扫码登录](./IOSPair.dc.html)                 | —                                               | iOS     | [PairScreen](../../apps/mobile/src/account/pair-screen.tsx)，fixture `manual:verify-mobile`                     | 已实现          |

### iOS 状态

| 画板                                                 | 状态 | 平台 | 落点                                                                                                             | 实现          |
| ---------------------------------------------------- | ---- | ---- | ---------------------------------------------------------------------------------------------------------------- | ------------- |
| [状态 · 欢迎与登录](./IOSStateEmpty.dc.html)         | —    | iOS  | [WelcomeScreen](../../apps/mobile/src/account/welcome-screen.tsx)，fixture `manual:verify-mobile`                | 部分 · 偏差 2 |
| [状态 · 还没有电脑](./IOSStateNoMachine.dc.html)     | —    | iOS  | [ComputersScreen](../../apps/mobile/src/account/account-screens.tsx)，fixture `manual:verify-mobile`             | 部分 · 偏差 1 |
| [状态 · 等待批准](./IOSStateApproval.dc.html)        | —    | iOS  | [WaitingForApproval](../../apps/mobile/src/account/approval-views.tsx)，fixture `manual:verify-mobile`           | 已实现        |
| [状态 · 断线重连](./IOSStateReconnect.dc.html)       | —    | iOS  | [TerminalConnectionBanner](../../apps/mobile/src/terminal-connection-banner.tsx)，fixture `manual:verify-mobile` | 部分 · 偏差 1 |
| [状态 · 控制权被接走](./IOSStateLostControl.dc.html) | —    | iOS  | [TerminalOtherInput](../../apps/mobile/src/terminal-other-input.tsx)，fixture `manual:verify-mobile`             | 已实现        |
| [状态 · 过期提醒](./IOSStateStale.dc.html)           | —    | iOS  | [StaleRequestPanel](../../apps/mobile/src/inbox/stale-request.tsx)，fixture `manual:verify-mobile`               | 已实现        |
| [状态 · 机器离线](./IOSStateOffline.dc.html)         | —    | iOS  | [InboxScreen](../../apps/mobile/src/inbox/inbox-screen.tsx)，fixture `manual:verify-mobile`                      | 部分 · 偏差 1 |

### iPad / Android

| 画板                                      | 状态 | 平台    | 落点                                                                                        | 实现          |
| ----------------------------------------- | ---- | ------- | ------------------------------------------------------------------------------------------- | ------------- |
| [iPad · 双栏](./IPadSplit.dc.html)        | —    | iPad    | [SplitShell](../../apps/mobile/src/split/split-shell.tsx)，fixture `manual:verify-mobile`   | 部分 · 偏差 8 |
| [Android · Inbox](./AndroidInbox.dc.html) | —    | Android | [InboxScreen](../../apps/mobile/src/inbox/inbox-screen.tsx)，fixture `manual:verify-mobile` | 部分 · 偏差 3 |

### 品牌

| 画板                                                | 状态 | 平台    | 落点                                                                             | 实现   |
| --------------------------------------------------- | ---- | ------- | -------------------------------------------------------------------------------- | ------ |
| [品牌 · Sigo 标识（定稿）](./BrandHalftone.dc.html) | —    | Desktop | [SigoTray](../../apps/desktop/src/tray.ts)，fixture `manual:verify-desktop`      | 已实现 |
|                                                     | —    | Web     | [markSvg](../../packages/brand/src/svg.ts)，fixture `manual:verify-web`          | 已实现 |
|                                                     | —    | iOS     | [mainMarkDots](../../packages/brand/src/mark.ts)，fixture `manual:verify-mobile` | 已实现 |
|                                                     | —    | Android | [mainMarkDots](../../packages/brand/src/mark.ts)，fixture `manual:verify-mobile` | 已实现 |
| [品牌 · 标识星云彩色版](./BrandColor.dc.html)       | —    | Desktop | [nebulaColor](../../packages/brand/src/mark.ts)，fixture `manual:verify-desktop` | 已实现 |
|                                                     | —    | Web     | [nebulaColor](../../packages/brand/src/mark.ts)，fixture `manual:verify-web`     | 已实现 |
|                                                     | —    | iOS     | [nebulaColor](../../packages/brand/src/mark.ts)，fixture `manual:verify-mobile`  | 已实现 |
|                                                     | —    | Android | [nebulaColor](../../packages/brand/src/mark.ts)，fixture `manual:verify-mobile`  | 已实现 |

<!-- design:boards:end -->

## 共享组件与画板约定

颜色只写在三个 token 样式表里：[sigo-desk.css](./sigo-desk.css)（`.sd-dark` / `.sd-light`，取 web 档）、[sigo-ios.css](./sigo-ios.css)（`.si-dark` / `.si-light`，取 ios 档）和 [sigo-android.css](./sigo-android.css)（`.sa-dark` / `.sa-light`，取 android 档）。三份都是 `pnpm tokens:generate` 从 `packages/design-tokens` 生成的产物，勿手改；改值改 token 源，`pnpm tokens:check` 拦手改和漂移。变量名与代码 `theme.css` 相同（SIGO-132 起按用途命名：`surface-*`、`fg-*`、`line-*`、`fill-*` 与 `status-*`、`accent`、`danger`、`tile-1`…`tile-4`，规则见 `packages/design-tokens/src/semantic.ts`；阴影是 `elevation-lift`、`elevation-rest`、`elevation-modal`），画板不再用 `fg2`、`attention`、`pane-rest` 这类旧名。画布里它们是上传的资源，画板在 `<head>` 里通过 `/_blob/…` 引用。新画板或改过的画板不再在自己的 `<style>` 里写色值，能用组件就 `<dc-import>` 组件。重新生成后要重新上传资源，并替换各画板里的 `/_blob/` 地址。上次上传的哈希和地址记在 [canvas-stylesheets.json](./canvas-stylesheets.json)，生成样式表与它不一致时 `pnpm design:check` 报 pending。

- [DeskShell](./DeskShell.dc.html)（桌面外壳）：侧栏（Inbox / Spaces）、标签栏、底栏和窗格网格；窗格从数据生成，焦点和视图切换的状态都在这里
- [PaneCard](./PaneCard.dc.html)（窗格卡片）：表面、阴影、琥珀描边、头部、`终端 | 对话` 切换；终端内容用 `[文字, 色调]` 片段描述
- [ChatThread](./ChatThread.dc.html)（桌面对话视图主体）：消息、工具调用行、请求卡片、输入框
- [RequestCard](./RequestCard.dc.html)（请求卡片）：`platform=desk` 或 `ios`；按键模式和选项模式
- [DeskSettingsNav](./DeskSettingsNav.dc.html)（设置弹窗左栏的分区导航）：`page`（general / appearance / account）选中当前页，`platform=web` 隐藏「通用」

PaneCard 的异常态属性，默认都关：`note`（标题栏右侧次要色，如「iPhone 刚输入过」）、`ptySize`（PTY 列×行）、`notice`（被别的设备输入后的提示条，`{ title, missed, body }`，`missed` 是没送达的按键）、`fitCols`（按对方列数排版，两侧留边）、`exit`（进程已退出条，带「重新运行」「关闭窗格」）、`offline`（电脑失联条带「重试」，主体调暗去色、不接受指针）；`status` 新增 `exited`（红叉）。DeskShell 新增 `panes`（窗格数据，字段同 PaneCard，另有 `id`、`span`；不传就是工作台的三张卡片）、`platform`（`web` 不画窗口按钮）、`viewer`（标签栏右侧「正在查看」胶囊，空串隐藏）、`offlineMachine` 和 `offlineFor`（侧栏里失联的电脑和失联时长，底栏计数跟着变）。

目前已经用上组件的画板：MainCards、MainCardsLight、MainChat、DeskStatePanes、DeskPalette、DeskNewTerminal、DeskAddPhone、DeskStateCoreLost（DeskShell → PaneCard → ChatThread → RequestCard），DeskAppearance、DeskDevices（DeskSettingsNav），IOSChat（RequestCard）。DeskCoreMissing、WebPair、WebEnvironments 不用组件，但只用 sigo-desk.css 的变量。IOSTerminal 已改用 sigo-ios.css。其余画板还是各自写色值，改到哪张就迁移哪张。

浮层画板（DeskPalette、DeskNewTerminal）：底下是默认的 DeskShell 工作台（`aria-hidden`、不接受指针，外层 `isolation: isolate`，免得焦点卡片的 `z-index` 盖到浮层上），上面一层 `fill-scrim`，浮层用 `surface-card` 表面、圆角 12、`elevation-modal` 阴影加一圈 `line-hair`。行高 36（row），控件 26 / 34（control sm / default），菜单行圆角 6（与面板同心），主按钮用靛蓝填充。`fill-scrim` 和 `elevation-modal` 来自 sigo-desk.css，那圈 `line-hair` 在画板里写成 `var(--elevation-modal), 0 0 0 1px var(--line-hair)`（代码的 `elevation-modal` 不含外圈）。没有抽 DeskDialog 组件：画布的 `<dc-import>` 不能传子内容（没有插槽），外框和内容拆不开，只抽背景加遮罩省不了几行。

设置画板（DeskAppearance、DeskDevices）：设置是叠在工作台上的弹窗（[决策 0039](./decisions/0039-settings-dialog.md)）。底下是 DeskShell 加 `fill-scrim`，弹窗 960 × 680、圆角 12、`elevation-modal`、底色 `surface-ground`；左栏 208 放标题「设置」和 DeskSettingsNav，右栏顶部是分区名加关闭按钮，内容区最大宽 720。每个分组是一张卡片（`surface-card`、圆角 10、`elevation-rest`、内边距 16），组标题放在卡片上方（12 / 500 / `fg-muted`），组内行用 `line-hair` 分隔，行最小高 44（row-comfy），控件 26（control sm）。选项卡片（主题、配色）选中时用 2px 靛蓝环；主题缩略图和配色卡画的是那个主题或配色本身，色值写在 `renderVals()` 里，不随当前主题变。画板加了 `platform` 属性（desktop / web）。「新设备已连接」提示条用中性 `fill-segment`，「请求访问」是等你处理，用 `status-attention-dim`。「添加手机」「批准」用靛蓝填充。没有抽 DeskSettings 外壳或 SettingsGroup：`<dc-import>` 没有插槽，外壳只能拿到导航，分组卡片的内容也传不进去，所以只抽了导航，分组卡片的样式在两张画板的 `renderVals()` 里各写一份。外观页这次顺带：字号说明改成「没在这台设备输入时只缩放本机画面」（原文的「只读查看」已随隐式接管取消），字体下拉加了置灰的「Berkeley Mono · 未安装」，配色卡预览字号 10 改 11（最小字号）。

DeskShell 为 DeskStateCoreLost 新增两个属性，默认都关：`dimMain`（标签栏和窗格区调暗 45%、去色、不接受指针，侧栏和底栏不变）和 `workNotice`（浮在工作区上方的提示卡片，`{ title, detail, countdown, note, primary, secondary, hint, link }`，`hint` 是 `[文字, 'code']` 片段）。提示卡片用 `surface-card`、圆角 10、`elevation-lift` 阴影：它和窗格同属工作区、侧栏照常可用，不是阻断式对话框，所以不用 `elevation-modal` 和遮罩；警告图标用 `danger`，不用琥珀（琥珀只表示等你处理）。

其余画板（2026-11-27 最后一批）：

- DeskAddPhone 保持原来的形态：从工作台弹出的对话框，底下是 DeskShell 加 `fill-scrim`，对话框用 `surface-card`、圆角 12、`elevation-modal`（和 DeskPalette 一样，Foundations「对话框 = surface-card + 圆角 surface 12 + elevation-modal，背后加 fill-scrim」），没有改成设置壳里的页面。二维码保持白底深色码点，深浅主题都不变（扫码可靠性），色值写在 `renderVals()`；「已连接」状态用 `surface-card-dim` 底和 `status-done` 图标，不再用绿色淡底。
- DeskCoreMissing、WebPair：`surface-ground` 上居中一张卡片（`surface-card`、圆角 12、`elevation-rest`），登录按钮高 40（control lg）、圆角 6，GitHub 按钮用靛蓝填充，Google 按钮描边。Google 图标保留品牌色。
- WebEnvironments：顶栏去掉分隔线，直接落在 `surface-ground` 上；电脑列表放在一张分组卡片里，每台电脑一行，行间 `line-hair` 分隔。选一张分组卡片而不是每台一张：几台电脑是同一类对象、列对齐（状态、等你处理、打开），和设置页的分组卡片规则一致，每台一张会让离线和等待批准的行看起来和在线电脑同样重。「N 个等你处理」胶囊用 `status-attention-dim`。
- 没有抽 CenterCard 组件：`<dc-import>` 没有插槽，居中卡片的内容传不进去，三张画板共有的只是卡片外框的一行样式。

## 实现与画板的偏差

<!-- design:deviations:start -->
<!-- 生成产物，勿手改：改 docs/design/manifest.json 后运行 pnpm design:generate -->

偏差只记在 manifest 一处，每条带票号；同一条偏差适用于多个平台或状态时合并成一行。

### 组件 · DeskShell 桌面外壳（DeskShell）

- DeskShell 只承载整窗网格、侧栏收起和 dimMain；focus、panes、viewer、offlineMachine/offlineFor、grid 由数据和 context 给出，platform 取自 WorkbenchContext，workNotice 走 Workspace 的 notices 插槽。理由：数据驱动，不做展示 props（SIGO-141 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）
- 侧栏 Space 行不再显示「N 个 worktree」，当前 Space 也不再展开磁盘上的 worktree 子行；改为按检出归组，关联工作树的 Space 缩进在该仓库第一个主检出 Space 下。理由：侧栏只列真实、可打开的 Space；工作树由工作树入口打开或新建（ADR-0022）（SIGO-198 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）
- 侧栏电脑组头增加工作树入口：弹窗列出当前 Space 实际仓库的检出，已有 Space 的直接进入不动终端，没有 Space 的以该检出目录新建 Space；也可以从当前检出新建工作树后直接进入。理由：侧栏不再画磁盘工作树子行（ADR-0022）；入口沿用现有按钮、弹窗、Badge 和 Alert 组件，画板未预先画出该入口（ADR-0023、设计决策 0041）（SIGO-199 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）
- 侧栏 Space 行标出所属 hc machine 目标名；目标断线时在电脑组下列出机器和连接状态，在线但还没有 Space 的机器有组内入口和新建按钮；主区显示连接中断条。理由：hc machine 是经本机 core 接续的另一台机器，需要让用户分清目标断线和 Space 被删除、并在恢复后补读最新布局（SIGO-200）（SIGO-200 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）
- 桌面展开与收起侧栏按钮提示当前侧栏组合（macOS ⌘B、Windows/Linux Ctrl+Shift+B），布局无法确认时显示原因。原生视图菜单按当前显隐状态命名，Web 侧栏按钮只显示动作名。理由：父票平台默认和布局语义，沿用 DeskShell 的侧栏按钮、位置与 token（SIGO-230 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）
- 桌面终端菜单提供一步新建 Space 及其当前有效平台键；明确拒绝和结果未知时分别显示提示。理由：画板未覆盖原生菜单和一步创建失败状态，沿用现有动作及提示组件（SIGO-235 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop）
- 关闭窗格和标签保留运行、结束确认、无目标及失败反馈状态见 docs/design/SIGO-236-close-states.md。理由：现有画板未覆盖关闭与结束流程，参考状态 PNG 缺失（SIGO-236 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）
- 标签、窗格、Inbox 导航提示及无目标状态见 docs/design/SIGO-237-navigation-states.md。理由：现有画板缺少导航动作、目标可用状态与对应参考 PNG（SIGO-237 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）
- 窗格放大、布局草稿、取消、冲突和标签重命名见 docs/design/SIGO-238-layout-states.md。理由：画板缺少局部布局模式和焦点状态，参考 PNG 缺失（SIGO-238 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=desktop、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）
- 一步新建 Space 遇到明确拒绝或结果未知时分别显示提示，结果未知时提示先检查侧栏。理由：画板未覆盖一步创建的失败与结果未知状态，沿用现有提示组件（SIGO-235 · Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options，platform=web）

### 组件 · PaneCard 窗格卡片（PaneCard）

- 终端窗格菜单的「字号」子菜单支持增大、减小和跟随外观，显示当前有效键位及别名；字号为 10 或 20 时禁用对应边界动作，单选区标出当前覆盖或外观默认。。理由：SIGO-240 沿用窗格卡片菜单与 10–20 字号范围。画板只展示菜单入口，未绘出子菜单与字号边界状态。（SIGO-240 · Desktop status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false、Web status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false）
- PaneCard 的 status、focused、title、meta 与画板同名；ptySize、note 放在 actions 插槽，notice 是节点（TakeoverBanner），footer 是节点（等你回复条 / 退出条 / 失联条三选一，exit 不单列），offline 是布尔值；status 多一个 done。对应关系见 apps/web/src/ui/pane-card.spec.md。理由：这几块带计时、重试、重新运行等行为，归 workbench 功能层；组件库只管卡片外观（SIGO-140 · Desktop status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false、Web status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false）
- 头部没有常驻的拆分 / 放大 / 关闭图标按钮，改由窗格菜单（⋯ 与右键菜单）给出。理由：沿用现有窗格菜单，本票只换外观和组件接口，不改交互（SIGO-140 · Desktop status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false、Web status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false）
- 终端主体的内边距沿用终端画布现有留白，没有按字符格取 14 / 16；fitCols 的斜纹留边未实现；键盘切窗格时没有一次性的 :focus-visible 焦点环。终端主体的默认底色已跟卡片表面（焦点时整卡变亮）。理由：主体内边距和画布排版会改 PTY 尺寸计算，本票不动终端尺寸；焦点环要另做短暂显示的逻辑（SIGO-140 · Desktop status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false、Web status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false）
- 头部对齐 Herdr App 只留一行，不换行：状态图标、标题、副标题、控制提示、窗格菜单。`终端 | 对话` 分段切换收进窗格菜单（「视图」单选，「对话」不可用时置灰并在选项后写原因）；PTY `列×行` 不再显示，只留给读屏。。理由：窄窗格里头部换行吃掉终端行数（7 列窗格只剩 23 行）；大佬 2026-12-02 决定不背历史负担，与 Herdr App 对齐。（SIGO-297 · Desktop status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false、Web status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false）

### 组件 · DeskSettingsNav 设置导航（DeskSettingsNav）

- 画板导航有「通知」占位，代码没有该页。理由：该页还没有设计和实现，占位只在画板里（SIGO-143 · Desktop page=general / appearance / account，platform=desktop、Web page=appearance / account，platform=web）
- 快捷键是实际可深链分区，含搜索、绑定及别名、作用域和禁用状态。导航提供回到命令面板的按钮。理由：既有导航状态只提供占位，浅深主题实测参考 SIGO-231 证据（SIGO-231 · Desktop page=general / appearance / account，platform=desktop、Web page=appearance / account，platform=web）
- 快捷键页在动作列表上方有「选中即复制」开关和本机设置保存失败提示。。理由：沿用 DeskAppearance 设置分组样式。既有导航画板未包含剪贴板设置状态。（SIGO-233 · Desktop page=general / appearance / account，platform=desktop、Web page=appearance / account，platform=web）

### Desktop · 工作台 · 卡片（深色）（MainCards）

- 侧栏 Space 行不再显示「N 个 worktree」，当前 Space 也不再展开磁盘上的 worktree 子行；改为按检出归组，关联工作树的 Space 缩进在该仓库第一个主检出 Space 下。理由：侧栏只列真实、可打开的 Space；工作树由工作树入口打开或新建（ADR-0022）（SIGO-198 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options）
- 侧栏电脑组头增加工作树入口：弹窗列出当前 Space 实际仓库的检出，已有 Space 的直接进入不动终端，没有 Space 的以该检出目录新建 Space；也可以从当前检出新建工作树后直接进入。理由：侧栏不再画磁盘工作树子行（ADR-0022）；入口沿用现有按钮、弹窗、Badge 和 Alert 组件，画板未预先画出该入口（ADR-0023、设计决策 0041）（SIGO-199 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options）
- 侧栏 Space 行标出所属 hc machine 目标名；目标断线时在电脑组下列出机器和连接状态，在线但还没有 Space 的机器有组内入口和新建按钮；主区显示连接中断条。理由：hc machine 是经本机 core 接续的另一台机器，需要让用户分清目标断线和 Space 被删除、并在恢复后补读最新布局（SIGO-200）（SIGO-200 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options）
- 切换工作台场景时，窗口右下角显示「正在打开…」。失败时在同一位置显示原因和「重试」按钮。。理由：目标整组窗格准备期间保留来源画面，独立状态区让用户知道选择已经生效，也能在失败后重试（ADR-0025）。（SIGO-247 · Desktop focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options、Web focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options）

### Desktop · 工作台 · 卡片（浅色）（MainCardsLight）

- 侧栏 Space 行不再显示「N 个 worktree」，当前 Space 也不再展开磁盘上的 worktree 子行；改为按检出归组，关联工作树的 Space 缩进在该仓库第一个主检出 Space 下。理由：侧栏只列真实、可打开的 Space；工作树由工作树入口打开或新建（ADR-0022）（SIGO-198 · Desktop、Web）
- 侧栏电脑组头增加工作树入口：弹窗列出当前 Space 实际仓库的检出，已有 Space 的直接进入不动终端，没有 Space 的以该检出目录新建 Space；也可以从当前检出新建工作树后直接进入。理由：侧栏不再画磁盘工作树子行（ADR-0022）；入口沿用现有按钮、弹窗、Badge 和 Alert 组件，画板未预先画出该入口（ADR-0023、设计决策 0041）（SIGO-199 · Desktop、Web）
- 侧栏 Space 行标出所属 hc machine 目标名；目标断线时在电脑组下列出机器和连接状态，在线但还没有 Space 的机器有组内入口和新建按钮；主区显示连接中断条。理由：hc machine 是经本机 core 接续的另一台机器，需要让用户分清目标断线和 Space 被删除、并在恢复后补读最新布局（SIGO-200）（SIGO-200 · Desktop、Web）

### Desktop · 首次启动（DeskCoreMissing）

- 首次启动页只在第一次打开时出现，走完后（「暂不登录」或登录后「进入工作台」）不再出现。理由：之后改 core 去设置页「通用」（SIGO-108 · Desktop）
- 没找到 core 时第 1 步写「还没找到本机 herdr-core」和「重新查找」，可以先进工作台。理由：不让缺 core 挡住账号与设置入口（SIGO-108 · Desktop）
- 登录按钮沿用设置页的横排样式，不是画板的整宽竖排；页脚「服务器 · 官方」只在登录后显示，没有「更改」。理由：桌面的账号服务由 SIGO_SERVICE_ORIGIN 决定，界面不能切换（SIGO-108 · Desktop）
- 本机浏览器也显示这页；第 2 步没有 GitHub / Google 按钮，是一个「登录」按钮去登录页，登录后在这一步把这台电脑挂到账号（设备码，同「账号与设备」）。理由：完成标记在环境状态目录，桌面与本机浏览器共用；浏览器登录走所选服务的登录页与 OAuth 跳转，挂账号是本机 Companion 的设备码流程（SIGO-165 · Desktop）

### Desktop · 账号与设备（DeskDevices）

- 设备框里多一块「已撤销或拒绝」列表与「解除撤销」按钮（画板没有），本机浏览器「账号与设备」也用这一节。理由：本机主人要能在页面里完成 sigo devices restore；撤销后设备记录已删除，只显示标识前 12 位与撤销日期（SIGO-166 · Desktop platform=desktop，requireApproval=true、Desktop platform=desktop，requireApproval=false）

### Desktop · ⌘K 命令面板（DeskPalette）

- 桌面命令面板提示 ⇧⌘P 或 Ctrl+Shift+P，移除旧 ⌘K。理由：父票平台默认表调整了命令面板组合（SIGO-230 · Desktop）
- 加入快捷键分区入口、动作条件与不可用原因、有效绑定及别名。侧栏收起时标签栏保留面板入口。理由：现有画板没有对应内容状态，浅深主题实测参考 SIGO-231 证据（SIGO-231 · Desktop、Web）
- 关闭窗格和标签保留运行、结束确认、无目标及失败反馈状态见 docs/design/SIGO-236-close-states.md。理由：现有画板未覆盖关闭与结束流程，参考状态 PNG 缺失（SIGO-236 · Desktop、Web）
- 标签、窗格、Inbox 导航提示及无目标状态见 docs/design/SIGO-237-navigation-states.md。理由：现有画板缺少导航动作、目标可用状态与对应参考 PNG（SIGO-237 · Desktop、Web）
- 窗格放大、布局草稿、取消、冲突和标签重命名见 docs/design/SIGO-238-layout-states.md。理由：画板缺少局部布局模式和焦点状态，参考 PNG 缺失（SIGO-238 · Desktop、Web）

### Desktop · 新建终端（DeskNewTerminal）

- 新建标签快捷键打开弹窗，创建失败时在弹窗显示原因并保留输入。工具栏和快捷键直接拆分，在源终端目录开登录 shell，成功后焦点移到新窗格。理由：画板只描述默认状态，未画出快捷键入口和失败状态（SIGO-235 · Desktop）
- 工具栏和终端输入中的快捷键直接拆分，在源终端目录开登录 shell，成功后焦点移到新窗格。用弹窗自选命令与工作树时，创建失败会在弹窗显示原因并保留输入。理由：画板只描述默认状态，未画出快捷键入口和失败状态（SIGO-235 · Web）

### Desktop · 外观设置（DeskAppearance）

- 字号范围 10–20px（画板上限 18），默认 14px；本机未持有输入时只缩放本地画面，不改电脑上的 PTY 尺寸。理由：本机持有输入时才按新字宽重算行列并发尺寸，避免旁观的设备改动别人的排版（SIGO-94 · Desktop platform=desktop、Web platform=web）
- 字体是否安装靠量字宽判断（该字体加三种通用回退分别量，和纯回退比），没装的选项置灰并写「未安装」。理由：document.fonts.check 对没有 @font-face 的本机字体名总是返回 true（SIGO-94 · Desktop platform=desktop、Web platform=web）
- 纸张配色的底用终端浅色底 #FCFCFD（画板卡片 #FBFBFC），配色卡预览字号用 caption 字阶（画板 10px）。理由：沿用三端已有的终端浅色底，让「跟随主题」和 terminal-* token 同值；Web 壳不写 px 值（SIGO-94 · Desktop platform=desktop、Web platform=web）
- 默认配色是「跟随主题」（画板示例选中的是 Sigo）。理由：保持此前终端随主题变化的行为（SIGO-94 · Desktop platform=desktop、Web platform=web）
- 本机持有输入时改配色不重建终端，输入权转到别处或重新打开时换色；字体、字号即时生效。理由：重建终端会丢输入权（SIGO-94 · Desktop platform=desktop、Web platform=web）
- 桌面从侧栏底栏齿轮或 ⌘, 打开设置弹窗，有「通用」「外观」「账号与设备」；Web 是同一个弹窗，只显示「外观」和「账号与设备」，从齿轮或 ⌘K 打开。理由：core 选择只属于桌面；⌘, 由浏览器保留（SIGO-94 · Desktop platform=desktop、Web platform=web）
- 布局窗格的「Font size」下拉可单独设字号（10–20），默认「跟随外观」。理由：画板没有画单窗格字号，外观页的终端字号作为默认值（SIGO-94 · Desktop platform=desktop、Web platform=web）

### Desktop · 窗格异常（DeskStatePanes）

- 实现仍是平铺窗格；画板已改成窗格卡片（DeskShell → PaneCard），提示条、退出条、失联条用中性 seg-bg 底，按对方尺寸时本机两侧用 hover 斜纹留边。理由：画板 2026-11-27 卡片化晚于实现；靛蓝只留给交互控件，琥珀只表示等你处理，出错只在状态图标和终端输出里用 destructive（SIGO-110 · Desktop platform=desktop、Web platform=web）
- 没有接管按钮、只读标签、⌘⇧T、「接回来」和「接管前确认」；标题栏在别的设备刚输入过的 10 秒内用次要色写「<设备名> 刚输入过」。理由：隐式接管：输入即接管（SIGO-116 · Desktop platform=desktop、Web platform=web）
- 提示条只在本窗格持有输入时被别的设备输入后出现，第二行固定写「画面现在按对方的尺寸排版，在这里继续输入就切回本机尺寸。」，有没送达的可见短输入时前面加「你最后按的 y 没有送达。」；本机再输入或停留 10 秒后收起。理由：不判断对方是不是手机，只描述尺寸变化和丢失的输入（SIGO-116 · Desktop platform=desktop、Web platform=web）
- 进程已退出：标题栏状态图标换成红色叉，不显示控制提示；底部写「进程已退出 · 代码 N · N 分钟前」（被信号结束时不写代码），给「重新运行」和「关闭窗格」；打开时就已退出的终端只显示一行说明和退出条。理由：重新运行沿用原命令、目录、名字和标签起新终端并替换布局里的旧终端；看着退出时保留最后一帧，事先退出的没有画面可留（SIGO-110 · Desktop platform=desktop、Web platform=web）
- 电脑失联只在 Web 出现：画面调暗去色（40%）、不接受指针，底部写「<电脑名> 失联 N 分钟 · 这是失联前的画面，agent 照常在跑」和「重试」；单个终端页同样适用。理由：桌面只连本机 core，断开走 DeskStateCoreLost 横幅；画板 platform=desktop 时失联卡片照常在线、侧栏没有失联电脑（SIGO-110 · Web platform=web）
- 手机顶部只在别的设备刚输入过的 10 秒内显示「<设备名> 刚输入过 · 按对方尺寸」，不常驻；被别的设备输入后的提示条 10 秒或本机再发送后收起，草稿始终留在输入框。理由：隐式接管：手机与桌面同一套提示规则（SIGO-116 · iOS）

### Desktop · 连不上 core（DeskStateCoreLost）

- 横幅压在窗格区顶部，下面的标签栏和窗格调暗去色（45%）、不接受指针；侧栏和底栏不调暗（画板侧栏 50% 并写「重连中」）。理由：保留账号与设置入口（SIGO-108 · Desktop）
- 倒计时单独一行：「已重试 N 次，下次 N 秒后」，第一次重试前写「N 秒后重连」，正在重读时写「正在重连…」。理由：指数退避 1 → 2 → 4 → 8 → 16 → 30 秒封顶，让用户知道什么时候再试（SIGO-108 · Desktop）
- 来源是本机扫描且 socket 文件已不在时，写「本机没有找到 herdr-core」和启动命令，不写 socket 路径。理由：这种情况是 core 正常停止，给出能做的下一步（SIGO-108 · Desktop）
- 「查看连接日志」打开应用内对话框，列出这次启动以来连上、连不上和改选 core 的记录。理由：只在内存里，不落盘（SIGO-108 · Desktop）

### iOS · Inbox（IOSInbox）

- 摘要卡、卡内 1–3 / ⏎ / esc 与回复前核对已落地；仍无真实 Space / worktree 映射（说明行用 cwd 目录名 + 电脑名），core 没有非 blocked 状态的最后摘要字段，进行中 / 已完成卡不显示摘要；helper 仍是卡下缩进行；画板状态 PNG 仍待截。理由：SIGO-204 完成摘要卡与卡内回复；core 没有终端到 Space 的映射，按 cwd 目录名诚实降级，不推断 agent 状态或最后摘要；模拟器截图作为本票证据，未登记为画板 PNG。（SIGO-204 · iOS handoff=true / false）
- 卡内回复遇到 401 / 撤权时报「未发送：访问已失效」并给「回到 Spaces」，不再提示「可能已送达」。理由：SIGO-202 A4 让卡内回复区分「确定没发送」和「结果未知」：访问被拒与断线保帧的撤权分支使用同一判断，避免用户为没送出的按键去终端核对重复。（SIGO-202 · iOS handoff=true / false）
- 首页底部标签已使用系统原生材质、选中态和动效，旧画板仍画出自定义底栏。理由：已合入的原生标签栏按最新设计决策 0018 执行，旧底栏画法等画板同步。（SIGO-217 · iOS handoff=true / false）

### iOS · 锁屏通知与实时活动（IOSLockScreen）

- manifest 的 target 指向 useLiveActivitySync，它只负责实时活动的推送 token 与登记同步；画板视觉由 apps/mobile/plugins/live-activity/SigoLiveActivityWidget.swift#SigoLiveActivityWidget 渲染。理由：保留同步 hook 作为数据入口，视觉入口单列，避免把同步 hook 当作画板实现；本票只做基准核对。（SIGO-203 · iOS）

### iOS · 终端（IOSTerminal）

- 页头已还原为手机与 iPad 共用的结构：返回 Inbox、真实终端标题、工作目录 · 电脑副标题和「更多」菜单；地址、core、复制链接、读取屏幕文字、滚动历史移入菜单，别的设备刚输入提示移到页头。仍缺窗格指示 / 标签内切换和「终端 | 对话」视图切换。理由：SIGO-205 在 sigo.tsx 与 split/terminal-detail-header.tsx 重排页头，terminal-observer.tsx 只保留终端主体与菜单；窗格指示与「终端 | 对话」切换分别在后续批次（布局投影已随 SIGO-201 合入），本期不放无功能入口。副标题只用真实 cwd 目录名，不把目录冒充 Space。（SIGO-205 · iOS mode=observe / control）
- 输入栏已换成胶囊 ChatComposer：发送、显示 / 收起终端按键、三页按键栏（每页 6 键，含方向控制与独立回车、修饰锁、退格按住重复）已落地；方向键跟随 DECCKM、带修饰功能键跟随 kitty 键盘协议，按键栏 84 高以给分页 44pt 命中区；附件与独立听写不提供，胶囊沿用 surface-float 实色而不是画板玻璃，占位不写「⏎ 发送」（回车只换行，避免输入法候选确认误发），iPad 仍无按键栏。理由：SIGO-206 按决策 0015 和 ADR-0016 实现输入即接管；附件 / 粘贴截图需要新的上传通道，听写交给系统键盘（保留 SIGO-142 取舍）；按键只走现有 data 通道，断线、后台和失败后丢弃队列，不缓存重放。DECCKM / kitty 模式由 PTY 输出镜像到 JS，原生 surface 仍按自己的解析绘制。（SIGO-206 · iOS mode=observe / control）
- 键面用组件库 KeyCap 的 fill-key 实色底，画板是透明键面。理由：SIGO-206 复用组件库 KeyCap 与 fill-key / fill-key-active 槽，不在终端页另写透明键面；与 TerminalKeyBar.spec.md 的偏差一致。（SIGO-206 · iOS mode=observe / control）
- 按键栏分页行 44 高并多一个右箭头，按键栏整体 84 高；画板分页只是一排圆点。理由：SIGO-206 把分页做成整行 44pt 的真实按钮，保证触控命中区；与 TerminalKeyBar.spec.md 的偏差一致。（SIGO-206 · iOS mode=observe / control）
- 横屏且软键盘展开时页头只保留「更多」菜单，终端标题、副标题与返回 Inbox 收起；先收起键盘即可恢复完整页头。理由：SIGO-205 修复横屏 + 键盘下工具不可达时选择只保留「更多」，让读取屏幕文字、历史和复制仍可达；画板没有横屏键盘态。SIGO-209 在 390×844 iPhone 14 模拟器横屏实测确认「更多」可见可点，PTY 尺寸随旋转变化。（SIGO-205 · iOS mode=observe / control）
- 观察宽终端时，右上角迷你视口随横向滚动和尺寸变化更新，列数直接显示在提示旁；底色沿用统一的 surface-float 实色。理由：SIGO-220 读取真实终端列数与原生滚动位置。提示使用实色底提升深浅主题里的可读性；没有横向溢出时隐藏。画板状态 PNG 仍待截。（SIGO-220 · iOS mode=observe / control）
- 输入栏左侧提供系统粘贴，图片直接向终端插入路径，文本进入草稿。iOS 使用 UIPasteControl，Android 用粘贴键读取系统剪贴板。observe / control 两态的深浅参考 PNG 仍缺。理由：ADR-0027 要求用户触发原生粘贴，并由用户自行提交已插入的路径。本票仅实现粘贴。系统控件外观由平台决定，缺参考截图的四行保留对照缺口。（SIGO-270 · iOS mode=observe / control）

### iOS · 对话视图（IOSChat）

- ChatThread 只覆盖分段控件以下的对话主体；页头（返回、标题、窗格圆点、窗格地图、更多）归屏幕壳，还没有接进 iOS 终端页。理由：本票只做展示组件，屏幕接线随对话视图数据层（ADR-0012）一起做（SIGO-142 · iOS requestMode=keys / options）
- 输入框沿用 ChatComposer：没有画板里的「听写」键，胶囊是 surface-float 实色而不是玻璃，空草稿时发送键置灰（画板常亮 accent）。理由：系统键盘自带听写，RN 不能从按钮唤起；chat-composer 是 mobile 共用输入栏，不为单屏改材质（SIGO-142 · iOS requestMode=keys / options）

### iOS · Spaces（IOSSpaces）

- 手机 Spaces 先列已授权电脑，进入一台电脑后再列该电脑各 core 与 hc machine 目标上的真实 Space；不是画板的单页多电脑列表。理由：手机仍按「我的电脑」分组接入，批准与离线状态归属单台电脑（SIGO-201）（SIGO-201 · iOS）
- 行内窗格小地图只画中性格子，不按 agent 状态着色；点开 Space 后在详情页列出标签和窗格终端。理由：手机这次只做浏览和接续，列表不订阅每台电脑的 Inbox 状态（SIGO-201）（SIGO-201 · iOS）
- Spaces 列表多了 `hc machine` 目标的连接状态行：目标断线、需要重新登录或布局暂时读不到时，在 Space 列表上方写机器名和状态。理由：机器目标经本机 core 接续，断线要和 Space 被关闭分开显示，恢复后自动补读（SIGO-200/SIGO-201，画板未画出机器状态）（SIGO-200 · iOS）
- 在线但还没有 Space 的机器目标多一行「在线 · 还没有 Space」；布局读取失败的目标不显示这一行，避免和状态行重复。理由：机器目标需要有可见入口，且不能让同一台机器同时显示「布局暂时读不到」和「还没有 Space」（SIGO-200 review）（SIGO-200 · iOS）
- Spaces 列表末尾多出「未在 Space 中的终端」分组，列出目录里仍在运行但没有被任何 Space 窗格引用的终端。理由：手机要能接续 `hc run` 起的临时终端；画板只画了 Space 列表（SIGO-201 review）（SIGO-201 · iOS）

### iOS · 设置（IOSSettings）

- 账号行副标题写邮箱和「官方服务器 / 自定义服务器 host」，不写「GitHub 登录」。理由：会话里没有登录方式（SIGO-93 · iOS、Android）
- 电脑行连接方式只写「中继 · 端到端加密」，没有「局域网直连」，分组注释去掉「同一网络时自动直连」；终端数取这台电脑 Inbox 投影里的终端数。理由：直连等线 A 阶段 6（SIGO-93 · iOS、Android）
- 「等你处理」不是开关，这一行显示系统当前的授权与预览设置，点开进入系统设置里 Sigo 的通知页。理由：锁屏是否显示问题摘要交给系统（ADR-0007）（SIGO-93 · iOS、Android）
- 「按键栏」只显示当前按键数，不可点；「听写」行不做。理由：自定义页没有画板；听写交给系统键盘（SIGO-93 · iOS、Android）
- 行首图标底色用中性 fill2 加前景色图标，不用画板的橙 / 绿 / 紫 / 红 / 蓝块；开关用组件库 Toggle（开态 primary 色）。理由：没有对应语义 token，蓝也只表示「进行中」（SIGO-93 · iOS、Android）
- Inbox 右上角只有齿轮，没有「新建终端」；Android 顶栏用齿轮，不用画板的头像圆圈。理由：新建终端不在本路线（见 new-capabilities-roadmap）；设计决策 0019「设置用标准齿轮」（SIGO-93 · iOS、Android）

### 状态 · 欢迎与登录（IOSStateEmpty）

- 示例摘要卡上方多一行「示例 · 登录后这里会显示你的 agent」，整张卡对读屏隐藏；画板是纯装饰卡，没有这行说明。理由：SIGO-208 明确标注示例用途，避免把演示条目当成账号真实数据；读屏只念说明、不念假条目。（SIGO-208 · iOS）
- 「先看演示」不提供入口；画板底部的「服务器 · 官方」由现有服务切换组件承担，多出切换按钮。理由：本批不做可交互演示，不放没有行为的入口；自建服务切换必须保持可用（SIGO-48）。（SIGO-208 · iOS）

### 状态 · 还没有电脑（IOSStateNoMachine）

- 空态缺「把下载链接发到电脑」分享按钮。理由：依赖可对外使用的 Sigo 电脑下载页与分发链路；本批保留命令行登录和短码确认入口，下载分享待能力就绪。（SIGO-217 · iOS）

### 状态 · 断线重连（IOSStateReconnect）

- 断线保留原生终端最后一帧并调暗，横幅显示真实最后更新时刻和「重连」；草稿保留并标「未发送」、发送禁用；首次连接失败没有旧画面时显示诚实空态；终端失效和撤权用独立文案，不冒充普通重连。草稿在断线时仍可编辑（只是不能发送），横幅沿用终端页 attention-dim 卡片，没有逐像素复刻画板状态卡。理由：SIGO-207 按 IOSStateReconnect 落地保帧与可见草稿；画板状态 PNG 仍 pending，未做画板 PNG 的像素级对照，模拟器截图只作本票验收证据；草稿可编辑沿用 ChatComposer 的 ready=false 语义，避免断线时锁死用户的未发送内容。（SIGO-207 · iOS）

### 状态 · 机器离线（IOSStateOffline）

- 离线条目沿用 Inbox 共用卡片与系统原生底栏；首次打开离线终端时没有可读快照。理由：已知状态按电脑归组，底栏遵循设计决策 0018。首次离线快照留待后续，本批沿用 SIGO-207 已打开终端断线保帧。（SIGO-221 · iOS）

### iPad · 双栏（IPadSplit）

- 按窗口宽度切换，断点 960pt（侧栏最小 320 + 80 列 × 8pt 单元格），窄于断点退回 Inbox / Spaces 底部标签。理由：依据写在 SIGO-95 票评论（SIGO-95 · iPad）
- 「跳转到终端或 Space」里 Space 仍只命中电脑，不索引各电脑的 Space 行；终端只搜各电脑 Inbox 里已上报的终端和降级列出的 live 终端，不逐台列全部终端。理由：手机先按电脑浏览真实 Space，搜索不在本票索引全部电脑的布局（SIGO-201）（SIGO-201 · iPad）
- Spaces 内容先列电脑，进入电脑后才显示 Space · worktree 列表；Spaces 可收起，Inbox 段不单独收起。理由：沿用 SIGO-201 的电脑及 Space 导航和账号接入路径。（SIGO-201 · iPad）
- 右栏页头左对齐显示真实终端标题和「工作目录 · 电脑」，没有「Space · worktree · 电脑」和窗格标签；副标题在缺 cwd 时回落「终端地址 · core」；别处输入提示、回复框沿用手机终端页。理由：手机终端页只拿到 cwd 目录名与电脑名，Space 和窗格投影在左栏 Spaces 详情里选（SIGO-201 已合入）（SIGO-95 · iPad）
- 右栏页头右侧新增「更多」菜单，收纳地址、core、复制链接、读取屏幕文字和滚动历史；画板 iPad 页头没有这个菜单。理由：SIGO-205 把终端工具从主体收进可发现入口，iPad 路径沿用同一套菜单，不因跨端回退丢工具；以后画板补齐再对齐（SIGO-205 · iPad）
- 没有 esc ctrl tab ↑ ↓ ⏎ 按键栏：终端视图直接收键，硬件键盘（含 ctrl / alt）和软键盘都编码成终端字节经接管通道发出；⌘ 快捷键（⌘J、⌘K 等）未做。理由：按键即接管；⌘ 快捷键要自写原生模块（SIGO-95 · iPad）
- 宽屏快速回复铺在右栏，卡片限宽 640pt 居中，底部用「关闭快速回复」按钮代替点空白处关闭。理由：宽屏的快速回复不是半屏弹层，改用显式关闭（SIGO-95 · iPad）
- 侧栏摘要卡采用左右 8pt、圆角 14pt，画板源码仍使用左右 12pt、圆角 16pt。理由：SIGO-222 采用本批确认的 8pt / 14pt 尺寸；选中与未选中共用尺寸，保留回复动作和读屏顺序。（SIGO-222 · iPad）

### Android · Inbox（AndroidInbox）

- 摘要卡、卡内 1–3 / ⏎ / esc 与回复前核对已落地；仍无真实 Space / worktree 映射（说明行用 cwd 目录名 + 电脑名），core 没有非 blocked 状态的最后摘要字段，进行中 / 已完成卡不显示摘要；helper 仍是卡下缩进行；画板状态 PNG 仍待截。理由：SIGO-204 完成摘要卡与卡内回复；core 没有终端到 Space 的映射，按 cwd 目录名诚实降级，不推断 agent 状态或最后摘要；模拟器截图作为本票证据，未登记为画板 PNG。（SIGO-204 · Android）
- 卡内回复遇到 401 / 撤权时报「未发送：访问已失效」并给「回到 Spaces」，不再提示「可能已送达」。理由：SIGO-202 A4 让卡内回复区分「确定没发送」和「结果未知」：访问被拒与断线保帧的撤权分支使用同一判断，避免用户为没送出的按键去终端核对重复。（SIGO-202 · Android）
- 首页底部标签已使用系统原生材质、选中态和动效，旧画板仍画出自定义底栏。理由：已合入的原生标签栏按最新设计决策 0018 执行，旧底栏画法等画板同步。（SIGO-217 · Android）

### 组件 · 终端视口（TerminalViewport）

- 主屏可通过工作台的翻页和顶底动作回看历史，翻页保留一行，已有「回到最新」随阅读位置显示。动作到达边界、处于备用屏或模式未同步时，功能键继续走原有输入路径。。理由：SIGO-240 沿用统一滚动区域、历史身份及 Host 模式。画板未呈现键盘触发和边界放行，各状态参考 PNG 缺失。（SIGO-240 · Desktop state=latest / history / fit / original / fullscreen、Web state=latest / history / fit / original / fullscreen）
- 终端模式尚未同步时，视口暂停本地历史回看，并在显示操作旁说明原因。。理由：回看取决于 Host 报告的活动屏模式。画板尚未包含模式同步中的状态。（SIGO-232 · Desktop state=latest / history / fit / original / fullscreen、Web state=latest / history / fit / original / fullscreen）
- 终端反馈区显示显式复制或粘贴失败、模式待同步和粘贴结果未知。。理由：画板未包含剪贴板反馈状态。失败后保留用户的输入位置并给出可行操作。（SIGO-233 · Desktop state=latest / history / fit / original / fullscreen、Web state=latest / history / fit / original / fullscreen）
- 本机终端的图片粘贴在既有终端反馈区提示图片上传失败，或路径未写入、送达结果未知。。理由：画板未包含图片粘贴的反馈状态，各状态参考 PNG 缺失。沿用终端反馈区的文案与读屏语义。（SIGO-267 · Desktop state=latest / history / fit / original / fullscreen、Web state=latest / history / fit / original / fullscreen）
- 经中继的环境和机器目标沿用终端反馈区，并提示目标不可用或目标机路径无法粘贴。。理由：画板未包含跨机器图片粘贴的反馈状态，沿用既有反馈位置和读屏语义。（SIGO-269 · Desktop state=latest / history / fit / original / fullscreen、Web state=latest / history / fit / original / fullscreen）
- 放大窗格和恢复拆分的状态见 docs/design/SIGO-238-layout-states.md。理由：现有全屏状态未覆盖保留工作台外壳的本地放大，参考 PNG 缺失（SIGO-238 · Desktop state=latest / history / fit / original / fullscreen、Web state=latest / history / fit / original / fullscreen）
- 默认显示设定字号。完整画面的比例保持到下次显式适配，适配后并列显示「完整画面」和「原字号」。。理由：设计决策 0040 已更新，原画板只展示切换按钮。（SIGO-272 · Desktop state=latest / history / fit / original / fullscreen、Web state=latest / history / fit / original / fullscreen）
- 本地 VT 滚到历史顶端时，窗格顶部居中显示一行只读提示「已是 core 保留的最早输出」，离开顶端即收起，没有补拉入口。。理由：herdr-core 只保留约 2630 行，挂载时本地已重放更多，没有更早输出可取（ADR-0028）；画板没有这个状态，先用 surface-card 与 label 文字样式做提示，待补画板。（SIGO-301 · Desktop state=latest / history / fit / original / fullscreen、Web state=latest / history / fit / original / fullscreen）

### Web · 终端键盘入口与退出（TerminalKeyboardAccess）

- 不设底部终端工具栏，窗格菜单与其它窗格一致留在卡片标题栏；进入说明改为「按 Shift+Tab 可回到窗格标题栏」，输出区按 Shift+Enter 仍直接聚焦窗格菜单。输入时额外提供「返回输出区」按钮。输出区保留既有「终端画面」名称，输入框和读屏输出列表各自命名。单个终端页沿用既有无窗格菜单结构。。理由：底部单独一行只放菜单，位置随窗格状态在标题栏与底部间跳动；菜单统一放标题栏，键盘入口由 Shift+Enter 与 Shift+Tab 覆盖，并支持指针退出。（SIGO-229 · Web platform=web，state=uncalibrated / testing / notReceived / received / ready / input / output / menu、Desktop platform=desktop，state=ready / input / output / menu）
- 试按收到组合后可立即「试按另一个组合」，界面显示当前候选；保存失败提示站点存储错误。。理由：宿主可能在事件送达时同时触发操作，允许原位重试并清空已收到状态。（SIGO-229 · Web platform=web，state=uncalibrated / testing / notReceived / received / ready / input / output / menu）
- Web 输出区可用 Shift+Enter 聚焦窗格菜单。Safari 提示 Tab 导航范围取决于浏览器设置。。理由：画板按默认 Tab 次序描述工具栏。WebKit 默认导航可能跳过按钮，输出区提供显式入口并保留浏览器的自然 Tab 次序。（SIGO-228 · Web platform=web，state=uncalibrated / testing / notReceived / received / ready / input / output / menu）
- 不再有终端下方的键盘说明条和「进入终端输入 / 返回输出区 / 校准退出键」按钮；未校准也能点一下终端直接输入。退出键校准入口移到快捷键设置（Web 与桌面同一入口），校准后输入时按它回到输出区。。理由：说明条在窄窗格里折成多行挤掉终端高度；大佬 2026-12-02 决定与 Herdr App 对齐，点一下就输入。（SIGO-297 · Web platform=web，state=uncalibrated / testing / notReceived / received / ready / input / output / menu、Desktop platform=desktop，state=ready / input / output / menu）
- 桌面提示展示当前有效退出组合，校准后可以显示 Ctrl+Shift+F12 或 Ctrl+Shift+F9。。理由：画板展示默认 Shift+Escape，界面在设置确认保存后用同一提示位置展示本机组合。（SIGO-228 · Desktop platform=desktop，state=ready / input / output / menu）

### Web · 终端搜索（TerminalSearch）

- 搜索栏浮在当前终端右上，导航与关闭用具名图标按钮。。理由：浮层固定终端网格测量区域，打开搜索时保持 PTY 尺寸。图标按钮保留可访问名称。（SIGO-239 · Web state=empty / loading / matches / caseSensitive / noMatch / error / unavailable / truncated / returned、Desktop state=matches）
- 本地 VT 一次给全匹配（上限 1 万），不出现 truncated 分页态，画板没有这一块。。理由：本地搜索在 worker 的 libghostty-vt 上跑，结果小而快不需要分页。（SIGO-287 · Web state=empty / loading / matches / caseSensitive / noMatch / error / unavailable / truncated / returned）
- 桌面对应状态的实现截图与画板参考 PNG 待补。理由：现有桌面截图只验证匹配状态，快捷键旅程另验证取消后焦点返回。（SIGO-228 · Desktop state=empty / loading / caseSensitive / noMatch / error / unavailable / truncated / returned）
- 分页状态的画板参考 PNG 待导出。理由：已有 Web 大结果截图，以及协议夹具里的跨页加载和错误截图。（SIGO-228 · Web state=largeResults / pageLoading / pageError）
- 同步状态的画板参考 PNG 待导出。理由：已在真实隔离 Web 分别核对等待画面、重新定位的文案与终端状态，并保存截图。（SIGO-228 · Web state=waitingForScreen / refreshed）
- 刷新失败的 Web 实现截图与画板参考 PNG 待补。理由：视图测试覆盖刷新失败及重试，待在工作台确认错误状态并取图。（SIGO-228 · Web state=refreshError）
- 大结果的桌面画板参考 PNG 待导出。理由：真实 Electron 断言共 1004 项及首段 1000 项后另存大结果截图。（SIGO-228 · Desktop state=largeResults）
- 分页和同步状态的桌面实现截图与画板参考 PNG 待补。理由：待分别在桌面触发对应状态并核对文案与按钮。（SIGO-228 · Desktop state=pageLoading / pageError / waitingForScreen / refreshed / refreshError）

### Desktop · 快捷键编辑器（DeskKeyboardSettings）

- 别名示例使用字号动作，实际一览随当前客户端接入的动作目录显示。。理由：字号动作由后续子票接入，编辑器已读取来自目录的有效别名。（SIGO-241 · Desktop platform=desktop，state=list / recording / position / conflict / terminalConflict / protected / unavailable / disabled / terminal / layoutConflict）
- 快捷键设置加入备份与恢复卡、导入预览、冲突与停用项、恢复确认和损坏反馈，编辑器加入单动作恢复。理由：沿用同一设置路由和编辑器。画板缺少文件读写、逐项排除冲突和设备范围确认的状态，使用现有卡片和对话框呈现。（SIGO-243 · Desktop platform=desktop，state=list / recording / position / conflict / terminalConflict / protected / unavailable / disabled / terminal / layoutConflict）
- 快捷键设置增加主动试按区域，展示当前组合、上下文和归属，失焦或退出清空。。理由：画板没有诊断状态；沿用设置卡片与现有组件，状态见 docs/design/SIGO-244-shortcut-diagnostic.md。（SIGO-244 · Desktop platform=desktop，state=list / recording / position / conflict / terminalConflict / protected / unavailable / disabled / terminal / layoutConflict、Web platform=web，state=list / recording / position / conflict / protected / unavailable / disabled / terminal / layoutConflict）
- 「返回输出区」动作提供重新校准入口，复用终端键盘画板的试按、未收到及已收到状态，并提示当前组合与冲突。。理由：桌面画板未包含退出键校准；须在试按区收到新组合并确认保存，已有退出键才会被替换。（SIGO-228 · Desktop platform=desktop，state=list / recording / position / conflict / terminalConflict / protected / unavailable / disabled / terminal / layoutConflict）
- 快捷键设置加入备份与恢复卡、导入预览、冲突与停用项、恢复确认和损坏反馈，编辑器加入单动作恢复。理由：沿用同一设置路由和编辑器，明确保留本机试按过的退出键。画板缺少文件读写、逐项排除冲突和设备范围确认的状态。（SIGO-243 · Web platform=web，state=list / recording / position / conflict / protected / unavailable / disabled / terminal / layoutConflict）

<!-- design:deviations:end -->

## 尚未覆盖

- 桌面系统通知、Android 富通知、折叠屏、按键栏自定义页。
- 对话视图（ADR-0012）：iPad 和 Android 的对话视图、窗格地图的卡片缩略图、对话视图的生成中和出错状态、工具调用展开后的样子。Desktop / Web 画板已全部卡片化（2026-11-27），只剩 IPadSplit 等平板画板的窗格还没改成卡片，实现时按「窗格卡片」决策处理。
- 依赖尚未实现的能力：core 的 agent 状态上报（OSC 7501）、请求有效性与处理者（过期提醒用）、内置演示环境（「先看演示」用）。
