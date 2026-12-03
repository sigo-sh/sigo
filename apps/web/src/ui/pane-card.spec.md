---
board: PaneCard
component: apps/web/src/ui/pane-card.tsx#PaneCard
---

# PaneCard 窗格卡片

工作台里的一个窗格：一个终端（agent 会话）一张卡片，头部加主体，底部可挂一条状态条。画板 [PaneCard](../../../../docs/design/PaneCard.dc.html)，被 [DeskShell](../../../../docs/design/DeskShell.dc.html) 按窗格数据平铺；设计决策 [0021](../../../../docs/design/decisions/0021-pane-card-shell.md)–[0027](../../../../docs/design/decisions/0027-pane-card-tokens.md)。代码组件 `PaneCard` 画卡片外观和头部左半；头部右侧的 `note`、窗格菜单（含 `终端 | 对话` 视图单选），以及提示条、底部条由 `pane-chrome.tsx`、`pane-menu.tsx` 给出，`WorkspacePane`（`workspace-layout.tsx`）组装。头部对齐 Herdr App 只有一行，与画板的偏差见 manifest。

## 结构

- 根：`section`，圆角 14（`radius-pane`），`overflow: hidden`，纵向 flex；0.5px `line-hair` 细描边加柔和阴影（`elevation-rest` / 焦点 `elevation-lift`），等你处理时细描边换成 1.5px `status-attention-ring` 琥珀描边（决策 0055 / 0024）。焦点卡片 `z-index` 高一级，免得阴影被相邻卡片盖住。
- 头部：高 40，左内边距 14、右 8，不画底边。从左到右：状态图标（14）、标题（600）、副标题 `agent · worktree · 分支`（`fg-subtle`）、弹性空白、有对话视图时的胶囊分段「终端 / 对话」（`fill-regular` 浅底、`surface-float` 白滑块）、可选的 `note`、圆形窗格菜单 `⋯`。头部不换行：窄卡片里先截副标题再截标题，终端主体始终拿到整卡高度。PTY `列×行` 只给读屏（`sr-only`）；变更视图仍从窗格菜单进。点头部把焦点移到这张卡片。
- 提示条（`notice`，可选）：头部下方、四周留 6 的 `radius-row` 圆角块，`fill-regular` 底，`role="alert"`。
- 主体：终端视图是内嵌的终端底（左右下留 6、圆角 10 `radius-container`、`surface-terminal` 底），内边距 10 / 12；对话视图是 [ChatThread](./chat-thread.spec.md)（`bare`，经 `chat` 插槽传入；切到对话时终端主体卸载，免得隐藏的画布量到 0×0 改小 PTY）。`fitCols` 时按对方列数居中排版，两侧用 `fill-hover` 斜纹留边。
- 底部条（三选一，互斥）：等你回复条（高 34，不铺底，`status-attention` 字，右侧「还有 N 个在等你」和 `⌘J 下一个` 胶囊）；退出条（高 40，四周留 6 的 `radius-row` 圆角块，`fill-regular` 底，胶囊按钮「重新运行」「关闭窗格」）；失联条（同退出条，「重试」，主体调暗去色、不接受指针）。

## 变体

无平台变体：Desktop 与 Web 同一张卡片，Web 才会出现失联条。只有一个窗格时同样是卡片，四周留 6 的 ground 边，按焦点卡片渲染（SIGO-155）；超过 4 个窗格时卡片间距从 6 收到 4（间距由 DeskShell 管，代码是 `.workspace-tree` 的 `data-panes` 与 `spacing-pane-gap` / `spacing-pane-gap-dense`）。

## 状态

- `status`：attention / active / idle / exited
- `focused`：true / false
- `view`：terminal / chat / summary / changes（changes：只读变更视图，见决策 0038；summary：卡片低于 60 列或 8 行、或 ⌘− 概览时主体换成摘要，见决策 0035）
- `chatAvailable`：true / false
- `requestMode`：keys / options

`focused` 决定表面和阴影：焦点 `surface-card` + `elevation-lift`，非焦点 `surface-card-dim` + `elevation-rest`，内容不降不透明度。卡片把当前表面写成 `--pane-card-surface`，终端拿它当默认底色，焦点切换时整张卡片（含终端主体）一起变亮，不重建终端、不清屏。`status=attention` 时外加一圈 `status-attention-ring`，焦点卡片也加。`status=exited` 时状态图标换红叉、标题变 `fg-muted`。`chatAvailable=false` 时主体留在终端；窗格菜单里「对话」置灰，原因写在选项后面。`requestMode` 只透传给对话视图里的请求卡片。对话视图里请求卡片取代等你回复条，调用方此时不传 `footer` 的等你回复条。

## Props 对应

| 画板            | 代码                                      | 说明                                                                                                                |
| --------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `focused`       | `focused`                                 | 同名同义                                                                                                            |
| `title`         | `title`                                   | 同名同义（字符串）                                                                                                  |
| `status`        | `status`                                  | 同名；代码多一个 `done`（Inbox 的已完成分组），`exited` 由终端 `finished` 映射                                      |
| `meta`          | `meta`                                    | 同名；代码拼成 `agent · worktree`，还没有分支；失联时是电脑名                                                       |
| `view`          | `view`                                    | 同名；代码只有 terminal / chat（summary、changes 未实现）。切换在窗格菜单里                                         |
| `chatAvailable` | `chatAvailable`                           | 同名；置灰原因由窗格菜单的 `view.reason` 给（工作台对 agent 终端写「还读不到这个 agent 的对话记录」）               |
| `requestMode`   | `chat` 插槽                               | 不单列：调用方在 `chat` 里放 `ChatThread`，由它的 `request.options` 决定                                            |
| `lines`         | `children`                                | 画板用 `[文字, 色调]` 片段画终端；代码放 `TerminalObserver` 画布                                                    |
| `footer`        | `footer`                                  | 画板是「等你回复」文字；代码是节点，放 `PaneAttentionBar` / `PaneExitBar` / `PaneLostBar` 之一                      |
| `note`          | `actions`（`PaneControl`）                | 代码写「<设备> 刚输入过」                                                                                           |
| `ptySize`       | `actions`（`PaneGrid`）                   | 窗格头部不显示，只给读屏；单个终端页仍可见                                                                          |
| `notice`        | `notice`                                  | 画板是 `{ title, missed, body }`；代码是节点，放 `TakeoverBanner`                                                   |
| `fitCols`       | —                                         | 代码由终端画布按对方列数排版，没有斜纹留边                                                                          |
| `exit`          | `footer`（`PaneExitBar`）                 | 画板是文字；代码按退出码和时间生成文案，`status="exited"` 换红叉                                                    |
| `offline`       | `offline` + `footer`（`PaneLostBar`）     | 画板是文字；代码 `offline` 是布尔值（图标、标题、`aria-label`），文案在失联条；调暗由外层 `data-core="lost"` 样式做 |
| `summary`       | —                                         | 代码没有摘要卡（决策 0035，待开票）                                                                                 |
| `footerMore`    | `footer` 插槽内容                         | 底条右侧「还有 N 个在等你 ⌘J」，空串隐藏（队列最后一张用）                                                          |
| `diffStat`      | —                                         | 代码没有变更统计（决策 0038，待修订 ADR-0009 后开票）                                                               |
| `changes`       | —                                         | 代码没有变更视图（同上）                                                                                            |
| `changesState`  | —                                         | 变更视图的空、无仓库、不可预览、失败状态（SIGO-277），代码未实现                                                    |
| `menu`          | `PaneMenu` 展开状态                       | 画板用它展开菜单并高亮一项；菜单新增「插入文件…」（SIGO-281）未实现                                                 |
| `drop`          | —                                         | 拖文件进窗格的接收态（SIGO-281），未实现                                                                            |
| `transfer`      | 终端反馈区                                | 插入文件的上传、完成、失败、结果未知反馈（SIGO-281），未实现                                                        |
| `marks`         | —                                         | 命令位置刻度、跳到的行高亮和无标记提示（提示符跳转），未实现                                                        |
| `interrupted`   | —                                         | 电脑重启或宿主丢失后的已中断卡与续接（重启续接），未实现                                                            |
| `onFocus`       | `onFocusCapture` / `onPointerDownCapture` | 代码挂在根 `section` 上，整张卡片都能聚焦，不只头部                                                                 |
| `onView`        | `onView`                                  | 同名同义；不传时切换只读                                                                                            |

代码另有 `actions`（头部右侧插槽）、`menu`（窗格菜单，头部最右，代替画板焦点时的图标按钮和分段切换）和 `chat`（对话视图主体），画板没有对应属性。

## Token

- `surface-card`：焦点卡片表面
- `surface-card-dim`：非焦点卡片表面
- `elevation-lift`：焦点卡片阴影
- `elevation-rest`：非焦点卡片的中性细线
- `status-attention-ring`：等你处理的琥珀描边
- `radius-pane`：卡片圆角 14
- `radius-container`：内嵌终端底圆角 10
- `radius-row`：提示条、底部条圆角
- `surface-terminal`：内嵌终端底
- `surface-float`：分段白滑块、底部条按钮
- `fill-regular`：分段浅底、提示条和退出 / 失联条底、`⌘J` 胶囊
- `line-hair`：头部底边、底部条顶边
- `line`：键帽描边、底部条按钮描边
- `fg`：标题、主文字
- `fg-muted`：退出后标题、提示条次要文字
- `fg-subtle`：副标题、`note`、`列×行`
- `fill-segment`：分段切换底、提示条和退出 / 失联条底
- `fill-segment-on`：分段切换选中项、底部条主按钮
- `fill-hover`：图标按钮悬停、`fitCols` 斜纹
- `status-attention`：等你处理图标、等你回复条文字
- `status-attention-dim`：等你回复条底
- `status-active`：进行中图标
- `status-done`：终端里完成色调
- `danger`：退出红叉
- `accent`：终端里强调色调
- `fg-terminal`：终端正文和光标
- `fg-terminal-dim`：终端暗色调
- `font-mono`：终端、`列×行`、键帽
- `text-body`：头部文字 13
- `text-label`：底部条文字 12
- `text-caption`：`列×行`、分段切换 11

## 可访问语义

- 根 `section` 的 `aria-label` 是「<标题> 终端」，退出时加「，进程已退出」，失联时加「，电脑失联」，有 `note` 时接在后面。
- 头部的标题按钮 `aria-pressed` 表示是否焦点卡片；`终端 | 对话` 在窗格菜单里是 `aria-label="视图"` 的单选组；「对话」不可用时 `disabled`，原因写在选项文字里。
- 图标按钮都有 `aria-label`（向右拆分、向下拆分、放大、关闭窗格）；状态图标 `aria-hidden`，状态写进 `aria-label`。
- 提示条 `role="alert"`，失联条 `role="status"`。键盘在窗格间切换时显示一次 `:focus-visible` 焦点环。

## 禁止

- 不用靛蓝描边或标题栏底色表示焦点；焦点只靠表面和阴影（决策 0023）。
- 非焦点卡片内容不降不透明度。
- 琥珀只表示等你处理；退出、失联不用琥珀描边。
- 不写字面色值和 px 字号；颜色、圆角、阴影都走上面的 token。
- 分拆、放大、关闭只在悬停或焦点时出现，不常驻。

## 偏差

记在 manifest 的 PaneCard 条目：

- 画板已按决策 [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md) 改成 macOS 原生风格（圆角 14、细描边、标题栏胶囊分段、内嵌终端底），代码仍是旧外观；记在 manifest 偏差「0055 新外观未实现」（SIGO-309）。
- 代码 props 只把 `status`、`focused`、`title`、`meta` 做成数据；`ptySize`、`note` 在 `actions` 插槽，`notice`、`footer`（含退出、失联）是节点，`offline` 是布尔值，`status` 多一个 `done`（SIGO-140）。
- 头部没有常驻的拆分 / 放大 / 关闭图标按钮，由窗格菜单（`⋯` 与右键菜单）给出（SIGO-140）。
- 终端主体的内边距沿用终端画布现有留白，没按字符格取 14 / 16；`fitCols` 的斜纹留边未实现；键盘切窗格时没有一次性的 `:focus-visible` 焦点环（SIGO-140）。终端主体的默认底色已跟卡片表面（焦点时整卡变亮）。
