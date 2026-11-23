---
status: accepted
date: 2026-09-27
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0147: mobile 充提改 push 页、划转改 sheet——与 web Dialog 有意分化

## 状态

Accepted（2026-09-27，实现票 SIGLA-886 / SIGLA-887 / SIGLA-888）。Supersede [ADR-0036](./0036-mobile-routing-expo-router-tabs-and-store-driven-active-market.md) 第 5 条中「`transfer` = modal（`?mode=deposit|withdraw|internal`）」一句；其余 overlay 结构不变。`funds` 词汇 Universal Deposit/Withdraw Modal 同步更名为 **Universal Deposit/Withdraw Flow**。

## 背景

mobile 的 `/transfer` 是 root Stack 上 `presentation: "modal"` 的路由，iOS 渲染为 pageSheet：顶部留缝、背后页缩放，形似 bottom sheet；内含 Deposit / Withdraw / Transfer 三 tab，其中 Transfer 仅占位。web 则是三个独立 Dialog。

充提流程的形状（[ADR-0145](./0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing.md) 之后）：多资产 × 多网络、键盘输入、多步签名（USDT 兑换 approve → swap → deposit）、提交后等 credit 到账（CCTP / Unit）。

## 决策

1. **Deposit、Withdraw 各为一条 push 路由**（`/deposit`、`/withdraw`，card 呈现），删 `/transfer`。可选参数 `?asset=`：交易页入口传当前币，capability 不支持则回落 USDC；首页 / Portfolio 入口不传。
2. **划转（USD Class Transfer，Perps ⇄ Spot）走 `openSheet`**（[ADR-0063](./0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md)）——无链、无费、即时、表单极小，正是 sheet 语义。与路由拆分同批落地，不留占位入口。
3. **离开护栏只挡签名 / 广播期**：此期间禁返回手势与返回键；已提交、等到账可离开（资金安全由链保证，History 兜底）。全局到账追踪不在本决策内。
4. **web 不跟**：桌面 Dialog 保留交易上下文，大屏合理。两壳共享 headless hooks，壳层呈现各自选。

## 为什么 HL 充提不同于 ADR-0081

[ADR-0081](./0081-prediction-deposit-dialog-not-page.md) 裁定 Prediction 充值「就地开窗、不跳整页」，理由是它是十几秒的旁支动作。HL 充提不是：多资产多网络选择、多步签名、分钟级到账等待，且 mobile 小屏下背后页面无信息价值。形态随流程重量走，不是随「充值」这个词走。

## 被拒方案

- **保持 pageSheet modal**：流程中下拉极易误关，关即丢 credit tracking（SIGLA-879 已记）；视觉仍是「装成 sheet 的页面」。
- **fullScreenModal**：无顶缝但失去手势返回，只能点关闭，与其余 overlay 的 push 手感不一致。
- **三合一 tab 保留**：入口已表达意图，再给 tab 是冗余选择；划转与跨链充提性质不同，不该同表单壳。

## 后果

- 4 个入口、对应测试与 Maestro `login-sheet.devclient.yaml` 改指新路由。
- `TransferScreen` 拆为 Deposit / Withdraw 两屏，页头走 push overlay 规范。
