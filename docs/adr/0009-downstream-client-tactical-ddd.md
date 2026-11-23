---
status: accepted
date: 2026-06-06
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 下游客户端战术 DDD：不给读投影套聚合根，唯一真聚合是 OrderSession

## Status

accepted（2026-06-06，`/grill-with-docs` 会话产出）

## 决策

每个 context 内部的战术 DDD 采用**下游客户端模型**，而非经典「处处聚合根」：

- **Value Object** = 协议规则（`HyperliquidPriceFormat` / `Cloid` / `Nonce` / `Address`），纯、不可变。
- **读模型 Entity** = 带稳定 identity 的投影（`PerpMarket` by coin、`Position` by coin、`Order` by oid/cloid），做格式化/派生，**不强制写不变量**。
- **纯 Calculator / Service** = 镜像 HL 公式（PnL / Liquidation / IM / MMR / Funding）；盘口只对服务端 grouped levels 做 `OrderBookDepthProjection` 读投影（ADR-0098）。
- **Command / Action intent** = 写侧意图对象。
- **唯一真聚合 = `OrderSession`（in-flight 订单生命周期）**，每交易 context 一个：cloid 索引 + nonce 单调 + 乐观态 + 断线 reconcile。

## 为什么(real trade-off)

经典聚合根是「事务一致性边界 + 强制不变量」。但**HL L1 拥有写模型与所有事务一致性**——前端是下游客户端，Position/Order 的权威状态在链上。给它们硬套聚合根是 cargo-cult：加 ceremony，却拿不到聚合本该给的属性（你不拥有那份一致性）。

考虑过三条：

1. **下游客户端模型（采纳）**：VO + 读投影 Entity + 纯 Calculator + Command intent。
2. **处处聚合根**：Position/Order/Account 都建成聚合根强制不变量——cargo-cult，前端无写权。
3. **不上任何战术 ceremony**：只要类型化读模型 + 函数——欠模了真正该建模的协议 VO（价格规则/cloid/nonce）与本地一致性边界。

关键洞察：前端**确实拥有**一段一致性——「用户提交下单」到「HL 经 WS 确认」之间的乐观本地状态（cloid 索引 / in-flight 订单 / pending cancel / nonce 单调 / reconcile）。这一个、且仅这一个配得上叫聚合（`OrderSession`），其余皆读投影 + 纯计算。选 1 既不 cargo-cult 也不欠模。

## Consequences

- 现有 `Position` / `PerpMarket` / `AccountSummary` / `Order` 实体定位明确为「读投影 Entity」，不背负聚合根职责。
- 现有 `Cloid` + reconcile 逻辑归拢为各交易 context 的 `OrderSession` 聚合。
  - 脚注（落地修正 D-005，2026-06-06）：**nonce 单调实际归 Account context**，不在 OrderSession——nktkas `ExchangeClient` 签名时经 `nonceManager` 回调自拉 nonce，单调源须唯一。OrderSession 只拥有 cloid 唯一 + 乐观生命周期 + reconcile。
- Zustand store 按 context 隔离（subscription 解码器喂）；不建内部 domain-event 总线，跨 context 走 published 读模型 + Supplier 契约。
- HL 公式（PnL / liquidation / margin tier / funding）的正确性以官方文档为准，calculator 旁附文档 URL（沿用既有约束）。
