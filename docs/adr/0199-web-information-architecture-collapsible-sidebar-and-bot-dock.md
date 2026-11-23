---
status: accepted
date: 2026-10-26
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0200-web-sidebar-global-collapse-state-and-rail-tooltips
codified_in: []
---

# 0199. Web / 桌面信息架构：可折叠左栏 + Bot 首页 + 全局停靠面板

Date: 2026-10-26

## Status

> **2026-10-27 · Superseded in part by [ADR-0200](./0200-web-sidebar-global-collapse-state-and-rail-tooltips.md)**：§1「交易页默认收起，其余页默认展开；用户手动切换后按页面类型记住」改为全局单一收起状态（未手动切换时按窗口宽度 < 1440 默认收起）；§1「收起态悬停以浮层临时展开」改为悬停图标只出 tooltip。
>
> **2026-10-27 · Superseded in part by [ADR-0201](./0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app.md)**：§3 停靠面板整体取消。交易页改为下单栏的 Bot tab；其余页面不嵌 Bot，左栏 bot 直接进 Bot 页。

Accepted（桌面端设计会话，大佬授权按最佳实践决策）。设计稿在 Sigla Design canvas 的 Desktop 页；尚未实现。

取代 `apps/web` 现行顶部导航（Trade / Outcomes / Portfolio / Earn / Vaults / Staking / Leaderboard）。

## Context

Bot 三端化后成为产品核心（[ADR-0197](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md)）。顶部导航放不下 bot 列表，七个平铺一级入口也没有主次。交易页又需要横向空间放图表、盘口与下单面板，常驻宽侧栏会挤掉约 240px。

## Decision

### 1. 左栏可折叠，交易页默认收起

- 展开 248px，收起为 64px 图标栏（macOS 红绿灯 `trafficLightPosition` x=10，三点占 52px，64 刚好放下）。交易页默认收起，其余页默认展开；用户手动切换后按页面类型记住。
- 收起态悬停以浮层临时展开，不挤压内容。
- 自上而下：品牌与红绿灯区（桌面）→ 搜索（⌘K）→ 一级导航 → bot 列表（按最近活动排序、未读小圆点、+ 新建）→ 账户条。

### 2. 一级导航六项

Bot（登录后首页）· Markets · Trade · Portfolio · Earn · Leaderboard。

- Vaults / Staking / Supply 收进 Earn 的 tab。
- Outcomes 是 Markets 的一个 tab；交易页本就按 coin 语法切市场层。
- Referrals、Fees、已登录设备、设置、退出收进账户条的菜单。

### 3. Bot 的两个入口，共用一条线程

- **Bot 页**：左栏 bot 列表 + 居中线程（最大宽 720）+ 右侧 360px 检查栏（Profile / Routines / Runs，可收起）。没有 bot 时是 hero + 三张模板卡 + 输入框。
- **停靠面板**：Bot 页以外任意页 ⌘J 呼出，宽 400px；窗口 ≥ 1600 时挤压内容，否则覆盖。头部可切 bot，默认最近一个。
- 从交易页呼出时，当前 coin 与仓位自动成为输入框里可删的 chip，只带领域 ID（ADR-0197 §3）。

### 4. 交易页与窗口

- 64px 图标栏 + 现有图表 / 盘口 / 下单三栏，账户层恒在。
- 最小窗口 1280 × 800；宽度 < 1440 时盘口与成交合并为 tab。
- 主题跟随系统，无系统偏好时暗色。

### 5. 未登录可浏览

Markets 与 Trade 只读可看；下单、Bot、Portfolio 处弹登录（ADR-0196）。

## Rejected Alternatives

- **保留顶部导航 + Bot 只做停靠面板**：Bot 退成附属，没有承载多 bot 与 Routine 的地方。
- **常驻宽左栏（Minara 式）**：交易页损失约 240px 横向空间。
- **Outcomes / Vaults / Staking 各占一级**：一级入口过多且主次不分。
