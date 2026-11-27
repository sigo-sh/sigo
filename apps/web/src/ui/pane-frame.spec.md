---
board: PaneCard
component: apps/web/src/ui/pane-frame.tsx#PaneFrame
---

# PaneFrame 窗格卡片

工作台里的一个窗格：一个终端（agent 会话）一张卡片，头部加主体，底部可挂一条状态条。画板 [PaneCard](../../../../docs/design/PaneCard.dc.html)，被 [DeskShell](../../../../docs/design/DeskShell.dc.html) 按窗格数据平铺；设计决策 [0021](../../../../docs/design/decisions/0021-pane-card-shell.md)–[0027](../../../../docs/design/decisions/0027-pane-card-tokens.md)。代码现在是 `PaneFrame` 加 `pane-chrome.tsx` 里的标题栏和状态条件，由 `WorkspacePane`（`workspace-layout.tsx`）组装。

## 结构

- 根：`section`，圆角 10（`radius-container`），`overflow: hidden`，纵向 flex。焦点卡片 `z-index` 高一级，免得阴影被相邻卡片盖住。
- 头部：高 34，左内边距 14、右 8，底边 `line-hair`。从左到右：状态图标（12）、标题（500）、副标题 `agent · worktree · 分支`（`fg-subtle`）、弹性空白、可选的 `note` 和 PTY `列×行`、`终端 | 对话` 分段切换（高 22）、焦点时才出现的拆分 / 放大 / 关闭图标按钮。点头部把焦点移到这张卡片。
- 提示条（`notice`，可选）：头部下方整宽，`fill-segment` 底、`line-hair` 底边，`role="alert"`。
- 主体：终端视图是终端画布，内边距取字符格整数倍（14 / 16）；对话视图是 [ChatThread](../../../../docs/design-system/components/ChatThread.spec.md)（`bare`）。`fitCols` 时按对方列数居中排版，两侧用 `fill-hover` 斜纹留边。
- 底部条（三选一，互斥）：等你回复条（高 34，`status-attention-dim` 底、`status-attention` 字，右侧「还有 N 个在等你」和 `⌘J 下一个`）；退出条（高 40，`fill-segment` 底，「重新运行」「关闭窗格」）；失联条（同退出条，「重试」，主体调暗去色、不接受指针）。

## 变体

无平台变体：Desktop 与 Web 同一张卡片，Web 才会出现失联条。只有一个窗格时铺满、不做卡片；超过 4 个窗格时卡片间距从 6 收到 4（间距由 DeskShell 管）。

## 状态

- `status`：attention / active / idle / exited
- `focused`：true / false
- `view`：terminal / chat / summary / changes（changes：只读变更视图，见决策 0038；summary：卡片低于 60 列或 8 行、或 ⌘− 概览时主体换成摘要，见决策 0035）
- `chatAvailable`：true / false
- `requestMode`：keys / options

`focused` 决定表面和阴影：焦点 `surface-card` + `elevation-lift`，非焦点 `surface-card-dim` + `elevation-rest`，内容不降不透明度。`status=attention` 时外加一圈 `status-attention-ring`，焦点卡片也加。`status=exited` 时状态图标换红叉、标题变 `fg-muted`。`chatAvailable=false` 时「对话」置灰并写悬停原因「普通终端没有对话记录」。`requestMode` 只透传给对话视图里的请求卡片。

## Props 对应

| 画板            | 代码                                      | 说明                                                                                           |
| --------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `focused`       | `focused`                                 | 同名同义                                                                                       |
| `title`         | `title`                                   | 画板是文字；代码是节点，放 `PaneHeading`                                                       |
| `status`        | `PaneHeading.status` / `condition`        | 代码用 Inbox 分组（`attention` 等）；`exited` 走 `condition={ kind: "exited" }`                |
| `meta`          | `PaneHeading.agent` + `worktree`          | 代码拼成 `agent · worktree`，还没有分支                                                        |
| `view`          | —                                         | 代码没有对话视图（SIGO-142 偏差）                                                              |
| `chatAvailable` | —                                         | 同上                                                                                           |
| `requestMode`   | —                                         | 同上；透传给 RequestCard                                                                       |
| `lines`         | `children`                                | 画板用 `[文字, 色调]` 片段画终端；代码放 `TerminalObserver` 画布                               |
| `footer`        | `footer`                                  | 画板是「等你回复」文字；代码是节点，放 `PaneAttentionBar` / `PaneExitBar` / `PaneLostBar` 之一 |
| `note`          | `actions`（`PaneControl`）                | 代码写「<设备> 刚输入过」                                                                      |
| `ptySize`       | `actions`（`PaneGrid`）                   | 代码总是显示 `列×行`，画板只在按对方尺寸时显示                                                 |
| `notice`        | `notice`                                  | 画板是 `{ title, missed, body }`；代码是节点，放 `TakeoverBanner`                              |
| `fitCols`       | —                                         | 代码由终端画布按对方列数排版，没有斜纹留边                                                     |
| `exit`          | `footer`（`PaneExitBar`）                 | 画板是文字；代码按退出码和时间生成文案                                                         |
| `offline`       | `footer`（`PaneLostBar`）                 | 同上；调暗由外层 `data-core="lost"` 样式做                                                     |
| `summary`       | —                                         | 代码没有摘要卡（决策 0035，待开票）                                                            |
| `footerMore`    | `footer` 插槽内容                         | 底条右侧「还有 N 个在等你 ⌘J」，空串隐藏（队列最后一张用）                                     |
| `diffStat`      | —                                         | 代码没有变更统计（决策 0038，待修订 ADR-0009 后开票）                                          |
| `changes`       | —                                         | 代码没有变更视图（同上）                                                                       |
| `onFocus`       | `onFocusCapture` / `onPointerDownCapture` | 代码挂在根 `section` 上，整张卡片都能聚焦，不只头部                                            |
| `onView`        | —                                         | 代码没有对话视图                                                                               |

## Token

- `surface-card`：焦点卡片表面
- `surface-card-dim`：非焦点卡片表面
- `elevation-lift`：焦点卡片阴影
- `elevation-rest`：非焦点卡片的中性细线
- `status-attention-ring`：等你处理的琥珀描边
- `radius-container`：卡片圆角 10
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
- 头部的标题按钮 `aria-pressed` 表示是否焦点卡片；`终端 | 对话` 是 `role="group"` + `aria-label="视图"`，两个按钮用 `aria-pressed`，不可用时 `disabled` 并给 `title` 说明原因。
- 图标按钮都有 `aria-label`（向右拆分、向下拆分、放大、关闭窗格）；状态图标 `aria-hidden`，状态写进 `aria-label`。
- 提示条 `role="alert"`，失联条 `role="status"`。键盘在窗格间切换时显示一次 `:focus-visible` 焦点环。

## 禁止

- 不用靛蓝描边或标题栏底色表示焦点；焦点只靠表面和阴影（决策 0023）。
- 非焦点卡片内容不降不透明度。
- 琥珀只表示等你处理；退出、失联不用琥珀描边。
- 不写字面色值和 px 字号；颜色、圆角、阴影都走上面的 token。
- 分拆、放大、关闭只在悬停或焦点时出现，不常驻。

## 偏差

记在 manifest 的 PaneCard 条目（SIGO-140）：

- 代码名是 `PaneFrame`，props 是节点插槽（`title`、`actions`、`notice`、`footer`），不是画板的数据 props；按卡片方案重做时改名 `PaneCard` 并对齐 props。
- 代码仍是旧的平铺窗格：无圆角，焦点用 `line-pane-focus` 内描边加 `fill-pane-focus` 标题栏底，非焦点内容 `opacity .6`，与决策 0021–0024 相反；等你处理没有琥珀描边。
- 没有 `终端 | 对话` 分段切换和对话视图（`view`、`chatAvailable`、`requestMode`、`onView`）。
- 提示条用 `accent-dim` 底、退出条用 `danger/10` 底、失联条用 `status-attention-dim` 底，画板三者都是 `fill-segment`。
