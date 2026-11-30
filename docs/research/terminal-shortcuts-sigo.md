# Sigo Web 与桌面快捷键源码覆盖研究（SIGO-226）

基准提交：`45f6caba109b722f8f5a90802eeb2b6fda87a95f`。2026-11-30，只读源码与测试；本轮未启动 core、浏览器或 Electron，未运行测试。下文「已有测试」仅表示仓库有对应断言，不代表本轮通过。

## 结论

统一登记表有 8 项，8 项均找到实际 `useShortcut` 处理器；Web 仅启用其中 5 项，设置、新建终端、关闭窗格三组键留给浏览器，功能本身仍有按钮/菜单或命令面板入口。桌面 8 项生成应用菜单并在 `before-input-event` 截获。登记表不是全部键盘能力清单：终端语义输入、复制粘贴、焦点退出、面板内动作、原生系统菜单角色均在表外。终端搜索 API 存在，但未找到工作台搜索 UI 或打开搜索快捷键，不能把 API 能力记为用户已有搜索键。

## 统一登记覆盖表

Apple 主修饰为 ⌘；其余平台主修饰为 Ctrl+Shift，下拆分额外加 Alt。键位按 `KeyboardEvent.code` 匹配，不随键盘布局变化，修饰键要求精确相等；组字中不匹配。来源：`packages/keymap/src/index.ts:17`、`:30`、`:81`、`:88`。

| 动作 | Apple / 其他平台 | Web | 桌面 | 实际处理器与语义 | 已有测试证据 |
| --- | --- | --- | --- | --- | --- |
| 设置 | ⌘, / Ctrl+Shift+, | 键不接，设置功能存在 | 接 | `apps/web/src/features/workbench/workbench-page.tsx:108`，仅 desktop 导航设置 | `apps/web/src/features/workbench/shortcuts.test.tsx:68`；`tooling/tests/desktop.spec.ts:222` |
| 命令面板 | ⌘K / Ctrl+Shift+K | 接 | 接 | `apps/web/src/features/workbench/workbench-sidebar.tsx:95`，切换开关 | `tooling/tests/command-palette.spec.ts:175`；`tooling/tests/desktop.spec.ts:507` |
| 收起侧栏 | ⌘\\ / Ctrl+Shift+\\ | 接 | 接 | `apps/web/src/features/workbench/workbench-page.tsx:107`，切换侧栏 | `tooling/tests/desktop.spec.ts:215` |
| 下一个等你处理 | ⌘J / Ctrl+Shift+J | 接 | 接 | `apps/web/src/features/inbox/inbox-sidebar.tsx:211`，选下一项、展开必要分组、标读并导航；无下一项无动作 | `apps/web/src/features/workbench/shortcuts.test.tsx:20`；`tooling/tests/inbox-sidebar.spec.ts:18` 定义平台键 |
| 新建终端 | ⌘T / Ctrl+Shift+T | 键不接，命令面板/加号可用 | 接 | `apps/web/src/features/workbench/workspace-layout.tsx:363` 开新标签创建框；单终端页 `apps/web/src/features/terminals/standalone-new-terminal.tsx:40` 开创建框 | 菜单登记 `tooling/tests/desktop.spec.ts:156`；Web 命令面板创建 `tooling/tests/command-palette.spec.ts:216` |
| 向右拆分 | ⌘D / Ctrl+Shift+D | 接 | 接 | `apps/web/src/features/workbench/workspace-layout.tsx:364` 调用 split(right)，打开创建流程 | `tooling/tests/desktop.spec.ts:301`；Web 拦截 `tooling/tests/observe.spec.ts:544` |
| 向下拆分 | ⇧⌘D / Ctrl+Alt+Shift+D | 接 | 接 | `apps/web/src/features/workbench/workspace-layout.tsx:365` 调用 split(down) | `tooling/tests/desktop.spec.ts:428` |
| 关闭窗格 | ⌘W / Ctrl+Shift+W | 键不接，菜单/中键可用 | 接 | `apps/web/src/features/workbench/workspace-layout.tsx:366`，仅焦点 block；`:339` 为 disposition keep，终端继续运行，与 endTerminal 区分 | `apps/web/src/features/workbench/shortcuts.test.tsx:84`；`tooling/tests/desktop.spec.ts:441` |

Web 三项排除对所有平台适用：`apps/web/src/features/workbench/shortcuts.ts:19`，并非只排除 macOS 的 ⌘ 键。Web capture 分发 `:48`；桌面只订阅 IPC `:68`；登记但未挂处理器的组合仍拦下，分发无动作 `:14`、`:44`。同一 ID 仅保留最后挂载处理器，卸载不会恢复先前处理器 `:78`。所以「登记」不等于任意路由/状态都可执行。登记唯一性、平台映射和组字测试见 `packages/keymap/src/index.test.ts:17`、`:46`、`:79`。

## 表外键盘能力与终端输入

| 能力 / 按法 | Web | 桌面 | 源码证据 | 已有测试 / 限制 |
| --- | --- | --- | --- | --- |
| 终端字符、Ctrl 组合、Alt 组合、Tab、Escape、Enter、退格、方向键、Home/End/PageUp/PageDown、F1–F24 等 | 语义输入 | 共用视图；Host 编码 | `packages/terminal-view/src/input/keyboard.ts:6` 识别物理键，`:181` 生成语义事件；`packages/terminal-view/src/view-input.ts:135` 发送 press/repeat/release；字节在 `packages/terminal-host/crates/host/src/differ.rs:313` 编码 | `packages/terminal-view/src/keyboard.test.ts:51` Tab 不移焦；`packages/terminal-host/src/input.test.ts:59` 光标模式、`:71` 控制字符、`:78` 基础键、`:88` Alt、`:93` kitty。Home/PageUp 是传给终端程序的键，未找到本地历史翻页快捷键 |
| ⌘ 组合、Ctrl+V（无 Alt，含 Ctrl+Shift+V） | 视图让宿主处理 | 共用规则，另受菜单角色影响 | `packages/terminal-view/src/input/keyboard.ts:137`；所有 meta 组合返回 null，Ctrl+V 留给 paste | `packages/terminal-view/src/input-events.test.ts:62`。不能据此断言每个浏览器/系统一定产生 paste |
| 复制选区（宿主 copy 事件，通常 ⌘C；其他平台 Ctrl+C 与终端控制字符需区分） | copy 事件填选区文本；拖选后自动尝试复制 | 共用，编辑菜单另有系统角色 | `packages/terminal-view/src/pointer/controller.ts:543`、`:557`、`:571`；Ctrl+C 本身仍会作为终端语义键，未见将其改成复制的 keydown 分支 | `packages/terminal-view/src/selection.test.ts:64` 测 copy 事件，不是系统真实键组合；剪贴板权限拒绝会静默放弃自动复制 |
| 粘贴、右键菜单粘贴 | 读取 text/plain，bracketed paste 按模式封装并剔除伪造结束括号 | 共用 | `packages/terminal-view/src/input/textarea-backend.ts:89`；`packages/terminal-view/src/view-input.ts:77`；右键准备原生输入菜单 `packages/terminal-view/src/pointer/context-menu.ts:46` | `packages/terminal-view/src/keyboard.test.ts:93`、`:100`；`packages/terminal-view/src/context-menu.test.ts:108`；`tooling/tests/observe.spec.ts:556` 使用合成 paste |
| Shift+Escape 退出终端输入；Enter 重新进入输入 | 有 | 共用 | `apps/web/src/features/workbench/terminal-observer.tsx:262`，Shift+Escape 把焦点移到外层 region；`:277` region 上 Enter 聚焦终端；组字/229 不退出 | `tooling/tests/desktop.spec.ts:514`；`tooling/tests/observe.spec.ts:448`。Shift+Escape 检查未排除额外 Ctrl/Alt/Meta |
| 命令面板 ⌘Enter / 非 Apple Ctrl+Enter 将所选已有终端放到右侧拆分 | 有，限定主区同一 environment/core | 共用 | `apps/web/src/features/workbench/command-palette.tsx:82`、`:242` | `tooling/tests/workbench-focus.spec.ts:257`；普通 Enter/Escape 来自 Command/Dialog 组件 |
| 创建框 ⌘Enter 或 Ctrl+Enter 提交 | 有 | 共用 | `apps/web/src/features/workbench/new-terminal.tsx:73`，实际两种修饰键都认，排除组字 | `tooling/tests/desktop.spec.ts:301` 描述该流程；本轮未单独核对所有输入场景 |
| 可聚焦分隔条方向键调整窗格尺寸 | 有 | 共用 | `apps/web/src/features/workbench/layout-tree.tsx:150`，横向左右/纵向上下，松键提交 | 未在本轮定位专门断言，不能作为实测通过 |
| 标签重命名 Enter 提交 / Escape 取消 | 有 | 共用 | `apps/web/src/features/workbench/workspace-tabs.tsx:260`，组字不触发 | `tooling/tests/desktop.spec.ts:450` Enter；Escape 未单独核验 |
| 终端历史滚动、Shift+滚轮平移、全屏程序滚轮转方向键 | 有 | 共用 | `packages/terminal-view/src/view-gestures.ts:44` 区分历史/鼠标报告/alternate screen；`apps/web/src/features/workbench/terminal-viewport.ts:182` Shift 处理平移，Ctrl 滚轮交宿主 | 测试文件存在 `packages/terminal-view/src/scroll.test.ts`、`smooth-scroll.test.ts`、`mouse.test.ts`、`tooling/tests/terminal-viewport.spec.ts`；未逐条运行 |
| 修饰键+鼠标选区/开链接 | ⌘点击链接，非 Mac Ctrl 点击也认；Option 矩形拖选，非 Mac Ctrl/⌘+Alt；Shift 扩展或绕过程序鼠标报告 | 共用 | `packages/terminal-view/src/pointer/controller.ts:309`、`:324`、`:326`；macOS Ctrl+左键按右键准备 | 未作为键盘快捷键登记；详见 selection、host-selection、links、context-menu 测试文件，未运行 |
| 终端内容搜索 | API 有；未找到产品搜索入口/快捷键 | 共用 API；未找到产品搜索入口/快捷键 | `packages/terminal-view/src/view.ts:329` search、`:334` searchStep、`:339` clearSearch；`packages/terminal-view/src/view-search.ts:48` 委托 Host，`:70` 循环选匹配。检索 apps/web 未发现调用终端 search/searchStep 的 UI | `packages/terminal-view/src/search.test.ts:26`、`:41`、`:60`、`:71` 为 API 测试，不能算 ⌘F/下一项快捷键证据 |
| 终端字体大小、完整画面/原字号视口模式 | 菜单/按钮有；未找到自定义增减字号快捷键 | 共用菜单，另有 Electron 页面缩放 | `apps/web/src/features/workbench/pane-menu.tsx:53`、`:123`；`apps/web/src/features/workbench/use-terminal-viewport.tsx:64` | 不应把 Electron zoomIn 当成终端字体大小快捷键；Ctrl+滚轮由视口让宿主处理，不代表应用自定义缩放 |

## Electron 菜单中额外存在的系统角色

`apps/desktop/src/shortcuts.ts:29` 安装菜单：about、services、hide、hideOthers、unhide、quit；`:47` editMenu；`:53` resetZoom / zoomIn / zoomOut；`:57` togglefullscreen、`:58` toggleDevTools；`:62` windowMenu。这些角色不在 `SHORTCUTS`，源代码没有写出其最终默认 accelerator，具体系统默认键不得仅凭经验补为「已核对」。菜单项存在也不意味着终端焦点下的原生编辑动作与普通文本输入框一致。本轮未查询 Electron 官方角色默认键、未核验运行时展开菜单、未核验平台差异。

登记表菜单生成见 `apps/desktop/src/shortcuts.ts:17`，原生截获见 `:71`。桌面传给 matchShortcut 的对象只有 code/meta/control/alt/shift（`:77`），未传 isComposing；Web 直接传 DOM 事件（`apps/web/src/features/workbench/shortcuts.ts:49`）。因此仅由 keymap 的组字单测不能证明桌面主进程组字时不拦工作台键，需后续定向核验；此处记录证据缺口，不判定实际故障。

## 验证边界与后续定向验收

- 全部结论是指定提交的静态证据；测试文件存在与测试本轮通过严格分开。
- 未启动隔离 core，未测 PTY 字节、输入法、系统剪贴板权限、真实键盘布局、Windows/Linux 桌面、Safari/Firefox 浏览器保留键行为。
- 登记表 8 项有通用映射测试；Web 三项排除中，settings/close-pane 找到专门单测，new-terminal 专门排除断言未在本轮定位，不能一概称三项都有专门回归。
- 桌面系统角色的默认键、终端焦点下系统编辑菜单、Ctrl+Shift+C 是否可复制、浏览器 Ctrl+滚轮实际缩放、搜索产品入口均需独立确认，勿由能力名推导。
- 下一轮优先按平台验证：桌面 8 项实际输入与单次派发、Web 5 项拦截和 3 项保留、Shift+Escape/Enter 焦点闭环、Ctrl+C 与 copy 事件区分、真实粘贴和 IME。无须为本轮研究启动 core。

## 可贴票精简结论

在提交 `45f6caba109b722f8f5a90802eeb2b6fda87a95f` 静态核对：keymap 8 项全部找到实际处理器；桌面 8 项由菜单及主进程截获，Web 启用 5 项并排除设置/新建终端/关闭窗格的组合键。表外另有终端输入、复制粘贴、Shift+Escape/Enter 焦点切换、面板修饰 Enter、分隔条方向键和 Electron 系统角色。终端搜索 API 与测试存在，未找到产品搜索 UI/快捷键；终端字号菜单与 Electron 页面缩放必须分开。报告逐项附源码与测试定位；本轮未启动 core、未运行测试，真实系统键、剪贴板、IME 与跨平台行为均未验证。
