---
status: accepted
date: 2026-10-27
supersedes: []
amends:
  - 0199-web-information-architecture-collapsible-sidebar-and-bot-dock
superseded_by: []
amended_by: []
codified_in: []
---

# 0200. Web 左栏：收起状态全局唯一，收起态用 tooltip 不浮出

Date: 2026-10-27

## Status

Accepted（桌面端设计会话，大佬拍板）。设计稿已改在 Sigla Design canvas 的 Desktop 页（`web-sidebar`、`web-shell-states` 与各宿主屏）；尚未实现。

部分取代 [ADR-0199](./0199-web-information-architecture-collapsible-sidebar-and-bot-dock.md) §1 的两条：「交易页默认收起，其余页默认展开；用户手动切换后按页面类型记住」与「收起态悬停以浮层临时展开」。§1 其余（248 / 64px 尺寸、自上而下的分区）不变。

## Context

ADR-0199 落到 canvas 上走查后暴露两个问题：

- **悬停浮出误触发**：交易页的图表画线工具栏紧贴左栏，鼠标往工具栏移动时扫过图标栏就弹出整栏浮层，正好盖住画线工具。用户收起左栏是为了腾空间，悬停又展开等于没收。
- **按页面类型记忆让左栏「自己变」**：在交易页（收起）点 Markets，跳过去的页面按自己的默认值展开，看起来像点左栏图标会展开它。同一个控件在不同页面状态不同，用户无法预期。

对标的 Linear、Codex 均是全局单一收起状态，收起态悬停图标只给 tooltip。

## Decision

### 1. 收起状态全局唯一

- 收起 / 展开只由左栏顶部的切换按钮与 ⌘\ 改变，所有页面共用这一个状态。点导航、bot、搜索、账户都不改变它。
- 用户手动切换过：一直按记住的值，不再看窗口宽度。
- 从未切换过：窗口宽度 < 1440 默认收起，≥ 1440 默认展开。最小窗口 1280 时展开会只给图表 / 盘口 / 下单留 1032px，偏挤，故用宽度兜底；不再按页面类型给默认值。

### 2. 收起态不浮出，图标给 tooltip

- 悬停图标只显示 tooltip（图标右侧，`--tooltip` 底色），不展开整栏，也不做贴左边缘的「偷看」。
- 内容：导航项为名称；bot 为名称 + 状态（`Paused` / `Unread`，收起后只剩小圆点，状态靠 tooltip 说出来）；搜索、展开按钮带快捷键（⌘K、⌘\）；账户为短地址 + 网络。
- 时机：首次悬停延迟约 400ms；离开一个图标 300ms 内移到下一个时立即切换；键盘聚焦立即出。对应 Radix Tooltip 的 `delayDuration` / `skipDelayDuration`。
- 收起态点账户头像只弹账户菜单，不展开左栏。

## Rejected Alternatives

- **保留按页面类型记忆**：交易页默认收起的初衷（腾横向空间）由 §1 的窗口宽度兜底覆盖，不必让同一个左栏在不同页面状态不一。
- **保留悬停浮出、加延迟**：延迟只能减少误触发，不能消除；浮层盖住交易页工具栏的问题仍在。
- **贴左边缘偷看（Linear 式）**：交易页左边缘就是图表工具栏，同样误触发，收益小于成本。
