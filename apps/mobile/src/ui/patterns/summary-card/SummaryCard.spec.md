---
component: apps/mobile/src/ui/patterns/summary-card/SummaryCard.tsx#SummaryCard
---

# SummaryCard 摘要卡

Inbox 每行的摘要卡（决策 0036）：状态点、标题、问题或最后摘要、耗时、worktree / 电脑，卡内动作放在正文跳转区之外的 footer。iOS 按 [IOSInbox](../../../../../../docs/design/IOSInbox.dc.html)、Android 按 [AndroidInbox](../../../../../../docs/design/AndroidInbox.dc.html) 的摘要卡实现；它是页面内组合件，没有独立的「组件 ·」画板。

## 结构

- 根卡：左右外边距 16、上下 4，1px 透明描边；等你处理时描边换 `status-attention-ring`。圆角 iOS 20 / Android 16，`surface-card` 底，`overflow: hidden`。
- 侧栏选中底：在 `surface-sidebar` 上铺 `accent-dim`，保留琥珀细环与原正文颜色。
- 正文跳转区：`Pressable`，内边距 iOS 14 / Android 16，纵向间距 8；包含头部和请求文本。
- 头部：行首方块、正文两行。标题行是标题 + 状态点（iOS）+ 耗时；说明行是状态点（Android）+ 标签 + 说明文字。说明行单行截断，时长单行保留宽度，标题行由调用方的 `UnreadTitle` 截断。标题未读用 700，已读用 500。
- 请求：等你处理时用 `text-callout`（iOS 16/21pt、Android 16/24sp），最多三行、`fg` 色并带「?」前缀；其他状态用 `text-body`，最多两行、`fg-request` 色。
- footer：可选，正文区之外；上间距 12，左右与底部内边距跟随正文。五个回复键在同一行，普通键等宽，esc 为普通键的 1.2 倍。每键的最小高度 iOS 44 / Android 48，左右各补 2 的命中区，提示在按键下方，间距 8。点键不会触发整卡导航。

## 变体

- `platform=ios`：圆角 20、内边距 14、头部间距 10，状态点在标题行。
- `platform=android`：圆角 16、内边距 16、头部间距 12，状态点在说明行。平台取 `useMobilePlatform()`，页面不自己分支。

- `variant=sidebar`：宽窗口侧栏行统一左右内缩 8pt、用 `RAD.card`（14pt）圆角；着色层独立圆角，根卡保留可见溢出。未选中卡仍用 `surface-card`。

## 状态

- `attention`：false / true。true 时琥珀细环、请求文字用 `fg` 并最多三行、耗时用 `status-attention`。
- `selected`：false / true。true 时铺 `accent-dim`。
- `dimmed`：false / true。true 时整卡 55% 透明，只用于电脑离线；核对、只读等其他不可用态不走淡化。
- `disabled`：false / true。true 时正文不可点，`accessibilityState.disabled`，按键和读屏动作都应停用；视觉不额外变淡。
- `replyKeys` / `footer`：有回复键或提示时才渲染正文下方的动作槽。

`time` 为空串时不显示时长；`request` 为 null 时不显示请求行。

## Props 对应

没有画板状态属性可对应；下表是代码入口与用途。

| 入口                 | 代码                                                                 | 说明                                               |
| -------------------- | -------------------------------------------------------------------- | -------------------------------------------------- |
| 行首方块             | `leading`                                                            | 传 `SpaceTile`                                     |
| 标题                 | `title`                                                              | 传 `UnreadTitle`，占满标题行剩余宽度               |
| 状态点               | `status`                                                             | 传 `StatusDot`；iOS / Android 位置不同             |
| 耗时                 | `time`                                                               | 两端均用中文时长，空串不显示                       |
| 问题 / 最后摘要      | `request`                                                            | null 不显示                                        |
| 说明行标签           | `tag`                                                                | 传 `Tag`，可空                                     |
| 说明行文字           | `meta`                                                               | worktree 目录、helper、电脑等                      |
| 回复键 / 提示        | `replyKeys` / `footer`                                               | 键面、读屏名、动作、宽度由调用方声明；提示单独传入 |
| 整卡点击 / 长按      | `onPress` / `onLongPress`                                            | 由页面决定导航或快速回复                           |
| 读屏名 / 状态 / 动作 | `accessibilityLabel` / `accessibilityState` / `accessibilityActions` | 页面提供                                           |

## Token

- `surface-card`：常规卡底
- `surface-sidebar`：侧栏选中层底色；无该 token 的平台沿用 `surface-canvas`
- `status-attention-ring`：等你处理的细环
- `accent-dim`：选中底色
- `fg` / `fg-request` / `fg-subtle`：标题、请求、说明与时长
- `status-attention`：等你处理的请求前缀与时长
- `text-title`：标题，iOS 17/22pt、Android 16/24sp
- `text-body`：摘要，iOS 15/20pt、Android 14/20sp
- `text-label`：时长、说明，iOS 13pt、Android 12sp
- `fill-key`：回复键底色

## 可访问语义

- 整卡是一个 `button`，读屏名由页面拼好（标题、未读、静音、状态、种类、问题、说明）；`accessibilityState` 报 `disabled` / `selected`。
- 页面可加 `accessibilityActions`（如 `reply`）和 `onAccessibilityAction`，读屏用户不必精确点 footer 按键。
- footer 里的回复键在整卡 `Pressable` 之外，读屏顺序在正文之后；每个键自己声明 `button`、动作名和 `busy` / `disabled`。
- 不可用（`disabled`）时正文不可点，动作键各自禁用，不靠颜色或透明度表达。

## 禁止

- 不写字面色值；视觉值只走 token。
- 非焦点卡片不按焦点降不透明度（决策 0023）；`dimmed` 只表示电脑离线。
- 不用蓝色表示「等你处理」；注意色走 `status-attention*`（决策 0008）。
- 不把卡内动作塞进正文跳转区，避免点回复键时触发整卡导航。
- 不推断 agent 状态或 Space 名；字段缺失时留空或降级。

## 偏差

无。与 IOSInbox / AndroidInbox 摘要卡的已知偏差（缺真实 Space / worktree 映射、非 blocked 不显示摘要）记在 manifest 对应条目，票号 SIGO-204。
