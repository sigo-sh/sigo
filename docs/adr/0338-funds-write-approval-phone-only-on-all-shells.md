---
status: accepted
date: 2026-11-19
supersedes: []
amends:
  - 0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app
superseded_by: []
amended_by: []
codified_in:
  - contexts/bot/CONTEXT.md
---

# 0338. 资金写审批只认手机批准：web / 桌面只能拒绝，服务端按审批 kind 强制

Date: 2026-11-19

## Status

Accepted（大佬拍板：ADR-0201 与 ADR-0306 §7 冲突时以较新的 ADR-0306 §7 为准；落地票 SIG-186）。合入后正文冻结，只有上面的 frontmatter 可改（规则见 [`README.md`](./README.md)）。

修订 [0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app](./0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app.md) §3「Web / 桌面 Bot 下单：应用内确认即下单」与 §4「风险边界的变化」。0201 的 §1、§2（交易页 Bot tab、其余页面不嵌 Bot）不变。

## 背景

两份 accepted 的 ADR 对同一件事给了相反的裁决：

- [0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app](./0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app.md)（2026-10-27）§3：Web / 桌面上 Bot 给出的订单「在卡片上确认后，Bot 以服务端 agent key 直接下单，不推手机」，并据此把 [0197-bot-on-all-shells-and-client-scoped-session-capabilities](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md) §2 表「M2 交易审批」一行的 web / desktop 列改成应用内确认。
- [0306-channel-v1-telegram-private-chat](./0306-channel-v1-telegram-private-chat.md)（2026-11-15）§7 能力分档表：「M2 交易审批、启用 / 撤销 agent 授权、调高策略闸」一行 mobile ✓、web / desktop「✗ 推到手机」、Telegram「✗ 推到手机」，分档原则写「动钱和改授权边界仍只在手机上（ADR-0197 不变）」。

代码跟的是 0201：web 资金写确认卡（下单 / 平仓、撤单、改单、仓位 TP/SL、TWAP / 逐仓保证金 / 杠杆、批量下单）都有批准键；`POST /bots/:botId/approvals/:approvalId` 只要求 `confirmProposal` 能力，`ApprovalService.answer` 只对开实盘（`start_live_deployment`）回 `phone_required`。SIG-186 在本地 Worker + 所有者 DO 上实测：同一所有者的 web 会话对一张 `venue_write` 卡 `POST { approved: true }` → 200，订单签名提交并成交。能力表里另有一个 `approveTrade` 能力，声明了但没有任何调用方，表和真实的门对不上。

Telegram 侧已按 0306 做：`telegramApprovalTier` 对 `venue_write` 恒 `to_phone`。

## 决定

1. **资金写审批（`kind = venue_write`）只认手机批准。** 现行裁决以 0306 §7 为准，覆盖 0201 §3 的「应用内确认即下单」。web / 桌面 / Telegram 都不能批准资金写；拒绝不限端（拒绝只会收窄，与 kill switch 同向）。
2. **服务端强制，不靠 UI 不出按钮。** `ApprovalService.answer` 按审批的 `kind` 判：`venue_write` 的批准在 `client !== "mobile"` 时回 `phone_required`、卡保持待确认；HTTP 映射为 403 `PHONE_REQUIRED`（与开实盘同一条路径）。部署注入的手机专属动作（开实盘）照旧。
3. **不进会话能力表。** 答卡端点在读到审批之前不知道它是不是资金写，按会话能力表拦不住；删掉悬空的 `approveTrade` 能力，门只有 `ApprovalService.answer` 一处。
4. **web / 桌面资金写确认卡不出批准键**，改为「Confirm on your phone」提示（与开实盘卡同一说法），保留拒绝键。mobile 卡不变。
5. 0201 §4 的风险边界随之收回到 0197 的原状：拿到 web / 桌面会话的人不能经 Bot 动钱。策略闸与「授权只在手机」两道约束照旧保留。

## 考虑过的选项

- **保留 0201（web 可批），改 0306 §7 的表**：0306 的分档原则是「Telegram 身份泄露上限：动不了钱」，它与 0197「会话泄露上限：动不了钱」是同一条安全线；0201 放开 web 后这条线在 Sigla 会话上已经不成立，只在 Telegram 上成立，两套口径。大佬裁定以较新的 0306 为准。否决。
- **只改 UI、不改服务端**：UI 不出按钮挡不住直接调端点的会话（SIG-186 已实测 200 下单）。否决。
- **在路由层按能力表拦**：路由在读审批前不知道 `kind`，要么先读一遍审批（多一次 DO 往返、和 `answer` 的判定分叉），要么把能力表扩成「按 kind」——门就有两处。否决，门只放在 `ApprovalService.answer`。
- **在 0201 正文追加修订段**：违反 [0333-adr-immutable-after-merge-living-docs-hold-current-rules](./0333-adr-immutable-after-merge-living-docs-hold-current-rules.md)，推翻旧决策要写新 ADR。否决。

## 后果

- 桌面主场上 Bot 给出的订单要回到手机批准，0201 想消除的那次设备往返回来了；用户在 web 交易页自己用下单表单提交不受影响（那是用户本人签名，不经 Bot 审批）。
- 从 web 发起的聊天产生的资金写卡目前没有专门的手机推送（只有 Routine 来源与 Telegram 来源的审批会推）；用户要自己打开手机 App 的同一条线程批准。是否补「web 来源资金写卡推到手机」另开票。
- `apps/bot/tests/eval` 的文字闸仍禁止模型把手机说成唯一批准端（SIGLA-1893）。对 web 会话发起的资金写，这条判词与本决定不再一致；改判词要动 eval 打分口径，按 SIG-186 约定先评论、另开票，不在本票改。
