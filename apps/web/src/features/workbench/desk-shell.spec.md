---
board: DeskShell
component: apps/web/src/features/workbench/desk-shell.tsx#DeskShell
---

# DeskShell 桌面工作台外壳

Desktop / Web 工作台的整窗外壳：侧栏（Inbox / Spaces）、标签栏、窗格区和底栏，窗格从数据生成。画板 [DeskShell](../../../../../docs/design/DeskShell.dc.html)，被 MainCards、MainChat、DeskStatePanes、DeskPalette、DeskNewTerminal、DeskAddPhone、DeskStateCoreLost 复用；设计决策 [0010](../../../../../docs/design/decisions/0010-sidebar-inbox-spaces.md)、[0021](../../../../../docs/design/decisions/0021-pane-card-shell.md)、[0022](../../../../../docs/design/decisions/0022-pane-card-geometry.md)。代码的 `DeskShell`（`desk-shell.tsx`）承载整窗网格、侧栏收起和主区调暗：网格装侧栏与主区，侧栏是 `WorkbenchSidebar`，主区（标签栏、窗格区、`WorkbenchStatusBar` 底栏）由 `Workspace` 或终端页给出。

## 结构

- 根：`DeskShell` 的整窗网格，底色 `surface-canvas`，主区不包边，标签栏、窗格区、底栏直接铺在画布上（决策 0055）。没有侧栏时根元素只做透明容器（`contents`）。
- 侧栏：浮在窗口内的圆角面板（宽 280，四周留 8，`radius-panel`），`surface-vibrancy` 半透明材质加 `elevation-sidebar`，不画分隔线（macOS 桌面实际走原生 vibrancy）。顶部是窗口按钮（仅 `platform=desktop`）、收起、新建，下面一个胶囊搜索框（⌘K）。分组标题 12 / 600 `fg-subtle`，不画常驻折叠箭头，分组之间靠留白。Bots 行单行，行高 34（头像 22、名字、暂停 / 离线小图标，右侧琥珀计数或时间；最后一句话只进悬停提示和 `aria-label`），手动暂停且没有待办的 Bot 折成一行「已暂停 N」；Space 行高 34，前面是 22 的 `tile-*` 圆角方块（`radius-control`）；选中行是 `radius-row` 的 `fill-selected` 浅灰底。工作树子行只写一个名字（名字和分支末段相同写分支，不同写名字，另一个进悬停提示）。Inbox 行单行，行高 30（状态图标、标题、Space、时间），等你处理的问题只进悬停提示和 `aria-description`；`⌘J` 提示在 Inbox 段头右侧，段头计数角标只在 Inbox 折叠时显示（2026-12-03 侧栏高度修订，见决策 0051）。底部账号行：头像 30、名字、套餐胶囊、添加手机、设置。失联的电脑在侧栏标出失联时长。
- 标签栏：高 52，左边 Space 方块加名字；`role="tablist"` 是 `fill-regular` 浅底胶囊，选中标签是 `surface-float` 白滑块加 `elevation-rest`；后面是圆形「新建标签」按钮（`surface-float` 加细环），再右是「正在查看」胶囊（`viewer`）。
- 窗格区：按布局平铺 [PaneCard](../../ui/pane-card.spec.md) 卡片，卡片间距 6，超过 4 个窗格收到 4；只有一个窗格（含单个终端页）时同样是焦点卡片，四周留 6。`dimMain` 时标签栏和窗格区调暗 45%、去色、不接受指针，侧栏和底栏不变；`workNotice` 是浮在工作区上方的非阻断提示卡片。
- 底栏：电脑和终端计数、焦点终端的分支，失联时计数跟着变。

## 变体

- `platform=desktop`：画窗口按钮，设置入口是「设置」。
- `platform=web`：不画窗口按钮，其余同桌面。

## 状态

- `focus`：claude / zsh / dev
- `claudeView`：terminal / chat / changes
- `requestMode`：options / terminal
- `platform`：desktop / web
- `bots`：off / empty / populated / localOffline / quotaExhausted
- `sidebarCollapsed`：true / false

`bots` 是侧栏 Bots 段（决策 0051 / 0054）：`off` 是未开通 Bots 的现状外壳；其余四档在 Spaces 之上画扁平 Bots 段、Inbox 里带 Bot 头像的任务行和左下账号行。`focus` 是焦点窗格（画板的三张示例卡片）；`claudeView` 是 claude 卡片的视图；`requestMode` 透传给对话视图里的请求卡片。`sidebarCollapsed` 是侧栏收起：侧栏不画，顶栏最左出现红绿灯（桌面）、展开按钮和当前 Space 名；展开时顶栏不写 Space 名（决策 0055 顶栏修订）。

## Props 对应

| 画板               | 代码                              | 说明                                                                |
| ------------------ | --------------------------------- | ------------------------------------------------------------------- |
| `focus`            | `CoreWorkspace` 内部状态          | 代码的焦点窗格是本机视图状态，不由外部传入                          |
| `claudeView`       | —                                 | 代码没有对话视图（SIGO-142 偏差）                                   |
| `requestMode`      | —                                 | 同上                                                                |
| `platform`         | `desktopWorkbench`（模块常量）    | 代码按运行环境判断，不是 prop                                       |
| `panes`            | `directory` + 布局（`useLayout`） | 代码从 core 目录和布局树生成窗格                                    |
| `viewer`           | `ViewerPresence`（标签栏）        | 代码由在线查看者生成，不是 prop；画板已挪到底栏（SIGO-316）         |
| `sidebarCollapsed` | `DeskShell.sidebarCollapsed`      | 收起后顶栏显示 Space 名还没实现（SIGO-316）                         |
| `offlineMachine`   | `CoreLinkContext.computer`        | 失联电脑由 `workbench-page.tsx` 经 context 下发                     |
| `offlineFor`       | `CoreLinkContext.computer.since`  | 代码给时间点，文案在组件里算                                        |
| `dimMain`          | `DeskShell.dimMain`               | 外壳按 prop 给根元素加 `data-core="lost"` 调暗                      |
| `workNotice`       | `notices`（`DesktopCoreLost`）    | 代码把提示放进窗格区顶部的 `notices` 插槽                           |
| `grid`             | —                                 | 画板用来排概览网格；代码按布局树平铺，不是 prop                     |
| `diffStats`        | —                                 | 代码没有变更统计（决策 0038）                                       |
| `inbox`            | —                                 | Inbox 置顶与行菜单还没实现（SIGO-278）                              |
| `paneProps`        | —                                 | 画板在默认窗格上叠加 PaneCard 状态，代码按布局树生成窗格，不是 prop |
| `toast`            | `sonner` 的 `toast`               | 撤销关闭提示还没实现（SIGO-280），代码沿用全局 toast                |
| `bots`             | —                                 | Bots 段、Inbox Bot 任务行和账号行还没实现（SIGO-309）               |
| `botSelected`      | —                                 | 当前打开的 Bot 会话在侧栏高亮，还没实现（SIGO-309）                 |
| `plan`             | —                                 | 账号行的套餐标记（Pro / 体验中），还没实现（SIGO-309）              |
| `botAdd`           | —                                 | 画板用来在列表顶部加刚建好的 Bot；代码按数据生成，不是 prop         |

## Token

- `surface-canvas`：整窗底色
- `surface-vibrancy`：侧栏半透明材质
- `elevation-sidebar`：侧栏细描边加柔阴影
- `surface-float`：选中标签滑块（加 `line-hair` 细描边）
- `fill-regular`：搜索框
- `radius-panel`：侧栏圆角
- `radius-row`：侧栏行圆角
- `radius-tile`：Space 方块圆角
- `surface-card`：焦点卡片、`workNotice` 卡片表面
- `surface-card-dim`：非焦点卡片表面
- `elevation-lift`：焦点卡片、`workNotice` 卡片阴影
- `fill-selected`：侧栏选中行
- `fill-segment`：标签栏选中标签、胶囊底
- `fg`：主文字
- `fg-muted`：侧栏次要文字
- `fg-subtle`：分组标题、计数
- `line`：键帽描边
- `line-hair`：侧栏分组内分隔
- `accent`：主按钮、链接
- `fg-on-accent`：主按钮文字
- `tile-1`：Space 方块色（`tile-1`…`tile-4` 同理）
- `fg-on-tile-1`：方块上的字母
- `status-attention`：Inbox 等你处理图标
- `status-active`：进行中图标
- `status-done`：已完成图标、在线点
- `danger`：失联、出错
- `radius-panel`：终端卡片圆角

## 可访问语义

- 侧栏 `aside` + `aria-label="Inbox 与 Spaces"`；标签栏 `role="tablist"`，每个标签 `role="tab"` + `aria-selected`。
- 窗格区里每张卡片按 PaneCard 规格；`dimMain` 时调暗的区域 `aria-hidden` 且不可聚焦。
- `workNotice` 卡片 `role="alert"`；图标按钮都有 `aria-label`（收起侧栏、新建标签、设置、账号与设备）。

## 禁止

- 外壳不画分隔线，不用半透明或壁纸。
- 未读不用彩色圆点，用加粗（决策 0009）；蓝色只表示进行中。
- `workNotice` 不是阻断式对话框：不用 `elevation-modal` 和遮罩；警告图标用 `danger`，不用琥珀。
- 不写字面色值。

## 偏差

记在 manifest 的 DeskShell 条目（SIGO-141）：

- 画板已按决策 [0055](../../../../../docs/design/decisions/0055-desktop-macos-native-style.md) 改成 macOS 原生风格（浮起半透明侧栏、单行 Bot 行、胶囊标签页），代码仍是旧外观；记在 manifest 偏差「0055 新外观未实现」（SIGO-309）。
- `DeskShell` 只承载整窗网格、侧栏收起（`sidebarCollapsed`）和 `dimMain`；画板的 `focus`、`panes`、`viewer`、`offlineMachine`/`offlineFor`、`grid` 由数据和 context 给出，`platform` 取自 `WorkbenchContext`，`workNotice` 走 `Workspace` 的 `notices` 插槽（见上表）。
- 没有对话视图（`claudeView=chat`、`requestMode`）。
