---
status: accepted
date: 2026-10-27
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0338-funds-write-approval-phone-only-on-all-shells
codified_in: []
---

# 0201. Bot 只嵌在交易页下单栏 tab，取消停靠面板；Web / 桌面 Bot 下单在应用内确认

Date: 2026-10-27

## Status

Accepted（桌面端设计会话，大佬拍板）。设计稿已改在 Sigla Design canvas 的 Desktop 页（`web-trade` 下单栏、`web-bot-dock` 的 `tab` 形态、`web-trade-dock` 演示板；Portfolio / Earn / Leaderboard 去掉停靠面板）；尚未实现。

部分取代：

- [ADR-0199](./0199-web-information-architecture-collapsible-sidebar-and-bot-dock.md) §3「停靠面板：Bot 页以外任意页 ⌘J 呼出」——整体取消。交易页改为下单栏的 Bot tab；其余页面不嵌 Bot，左栏 bot 直接进 Bot 页。
- [ADR-0197](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md) §2 表中「M2 交易审批」一行的 web / desktop 列——由「推到手机」改为在应用内确认后直接下单。同一行的「启用 / 撤销 bot 的 agent 授权、调高策略闸」仍推到手机。

## Context

ADR-0199 的停靠面板宽 400px，窗口 < 1600 时覆盖在交易页右侧，正好盖住下单区与账户区；交易时最不该被挡的就是这两块。它和 Bot 页又是两份完整线程 UI。

同时，ADR-0197 让 Web / 桌面上的 Bot 交易一律推到手机审批。这让 Bot 在交易页给出的具体操作（如「止损设在 77,800」）落不了地：用户要么拿手机，要么自己切到下单表单照抄。Sigla 的 Bot 本来就能用服务端 agent key 下单（[ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md)），产品定位是「AI agent 交易工作台」，推手机这一步在桌面主场上是多余的摩擦。

对标 Minara：交易页右栏「AI Copilot / Manual」同栏切换，不额外占宽。

## Decision

### 1. 交易页：Bot 与下单同栏切 tab

- 下单栏顶部两个 tab：`Order`（默认）与 `Bot`。记住用户上次停在哪个。
- 交易页 ⌘J（焦点在页内）、左栏 bot 头像、持仓 / 挂单行的就近入口，都是切到 `Bot` tab 并选中对应 bot，不再打开停靠面板。
- 账户区在两个 tab 下都常驻。
- `Bot` tab 内容：顶部切换 bot、当前币种与仓位自动作为上下文（只传领域 ID，ADR-0197 §3 不变）、本次的短对话、输入框；完整历史经「在 Bot 页打开」进 Bot 页。
- 切到 `Bot` 时下单栏宽度不足 320px 则临时撑到 320，切回 `Order` 恢复。

### 2. 其余页面不嵌 Bot

- Markets / Portfolio / Earn / Leaderboard 等页面不再有停靠面板，也不嵌任何 Bot 面板。
- 这些页面上点左栏 bot 头像，直接进 Bot 页对应线程；页面里的「问 Bot」类入口（如 Markets 的「Ask a bot about the market」）同样跳 Bot 页。
- 理由：Bot 在交易页的价值来自「当前仓位 + 能直接下单」，其余页面没有这个闭环，嵌一个面板只是把 Bot 页挤小了一份重复 UI。

### 3. Web / 桌面 Bot 下单：应用内确认即下单

- Bot 给出具体订单时，对话里出一张订单卡片（市场、方向、类型、数量、触发价 / 价格、预估盈亏），按钮为「Place order」与「Edit in order form」。
- 「Place order」：用户在卡片上确认后，Bot 以服务端 agent key 直接下单，不推手机。卡片原地变为「Placed by <bot> · 时间」。
- 「Edit in order form」：切回 `Order` tab，表单按卡片预填，由用户自己提交。
- 仍推到手机的：启用 / 撤销 bot 的 agent 授权、调高策略闸。

### 4. 风险边界的变化

ADR-0197 原先的会话泄露上限是「动不了钱」。本决策后，拿到 Web / 桌面会话的人可以经 Bot 下单。上限由两道闸约束：

- 策略闸（单笔 / 日内上限、可交易市场等）在服务端执行，Web / 桌面不能调高，调高必须过手机。
- agent 授权的启用与撤销仍只能在手机上做；撤销后 Bot 立即失去下单能力。

## Rejected Alternatives

- **保留停靠面板，只让它在窄窗口避开下单区**：仍多占一栏宽度，且与 Bot 页重复一份完整线程 UI。
- **交易页以外的页面保留停靠面板**：这些页面没有仓位上下文与下单闭环，面板只是 Bot 页的缩小重复。
- **Bot tab 只做「填入下单表单」、下单仍由用户在表单提交**：前提是 Bot 不能下单，与产品定位不符；保留为卡片上的可选路径。
- **Web 上 Bot 下单继续推手机审批**：桌面主场上多一台设备的往返，Bot 的建议落不了地。风险改由策略闸与手机独占的授权操作约束。
