---
status: accepted
date: 2026-06-19
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Outcome 下单面板：Yes/No 双 token 模型 + 镜像 spot 全栈

## Status

accepted（2026-06-19，`/grill-with-docs` 会话产出）

深化 [ADR-0029](./0029-outcome-slug-url-and-active-store.md)（outcome URL/active store 已落地，导航 Yes-only）+ [ADR-0009](./0009-downstream-client-tactical-ddd.md)（每交易 context 一个 OrderSession 聚合 + 读模型投影）。落地 PRD：`.scratch/outcome-order-panel/PRD.md`。

## 背景

`@sigla/outcome` 的 `OutcomeOrderForm` 此前是 stub。HL HIP-4 预测市场是 **spot 式、全额抵押、无杠杆无清算** 的市场，每个 outcome 有 **Yes / No 两个 token、订单簿合并共享流动性**（买 Yes @ p ≡ 卖 No @ 1-p）。下单 asset `a = 1e8 + (outcomeId*10 + side)`；报价币种 `quoteToken` 非恒 USDC（实测有 USDH 盘）；当前协议手续费为 0。

## 决策

### 1. 交易双 token（Yes + No），但导航仍 Yes-only

面板支持买/卖 × **Yes/No** × 市价/限价四轴。**Yes/No 是面板内子选择，不进 URL**——active store / slug / SymbolSelector 仍只认 Yes 侧（ADR-0029 不变）。

原因：outcome 是 spot 式 token、**不能裸卖空**，要表达「押反面」必须能买 No token，否则产品只剩一半。而把 Yes/No 升格为导航维度会使 slug/store/选择器都翻倍，收益不抵复杂度——子选择放面板内即可。

No 侧零额外订阅成本：合并簿下 No 盘口/中间价由 Yes 侧镜像派生（`px → 1-px`、bids↔asks）。

### 2. 在 `@sigla/outcome` 内镜像 spot 全栈，不抽 spot/outcome 共享层

新建 `OutcomeMarket`（读模型）/ `OutcomeOrderSession`（聚合）/ `OutcomeExchangeRepository`（写 ACL）/ `assessOutcomeOrderDraft`（评估）/ `useOutcomeOrderDraft`（store）/ `OutcomeOrderForm`+子件，逐层对照 spot 同名物建造。

原因：跨 context 铁律下 outcome 够不到 spot 的 order internals（spot 没发布）；且两者差异够大——Yes/No 双 token、合并簿、价 clamp 0~1、quoteToken 泛化、`szDecimals` 不来自 spotMeta。过早抽共享层会把这些差异塞进错误的公共抽象。与既有先例一致：spot 当初也未复用 perps，而是镜像。

### 3. quoteToken 泛化（USDC / USDH）

读模型从 `outcomeMeta.outcomes[].quoteToken` 取币种；可用余额 / 成本 / 最小名义价值 / 单位一律按它；`OutcomeOrderBookView` 表头由写死 `USDC` 改为按 quoteToken 派生。持仓与可用读 `spotClearinghouseState.balances[]`（按 `token === outcomeId*10+side` 匹配）。

## 考虑过的方案

- **Yes-only（不做 No）**：数据模型最小，但用户无法开反向仓位，预测市场核心能力缺失。
- **Yes/No 升格为导航维度（slug 含 side）**：slug/store/选择器/URL sync 全翻倍，HL 官方 UI 也不这么做（side 在面板内切）。
- **抽 spot/outcome 共享 order 抽象**：差异点（双 token / 合并簿 / 0~1 clamp / quoteToken / szDecimals 来源）会污染公共抽象；违反 YAGNI 与「镜像先例」。
- **v1 仅 USDC 盘**：大佬目标盘 Akami 恰是 USDH，砍掉等于砍掉主用例。

## Consequences

- `@sigla/outcome` 新增：`OutcomeMarket` / `OutcomeOrderSession` / `OutcomeExchangeRepository`(submit+cancel) / `assessOutcomeOrderDraft`+`resolveOutcomeMarketPrice` / `useOutcomeOrderDraft` / `useOutcomeBalances` / `OutcomeOrderForm`+子件；`ActiveOutcomeMarket` 扩展承载 `OutcomeMarket` 读模型。
- `OutcomeOrderBookView` 表头改为 quoteToken 派生（USDH 盘正确性必须）。
- **遗留依赖（spike）**：outcome token 的 `szDecimals` / 价 tick / 最小名义价值未由现有 endpoint 给出，实现期实测 1~2 盘校准，代码留可注入常量。
- **范围边界**：底部 `AccountActivityView` 的 outcome 持仓/委托列表展示列为 follow-up；v1 限价单可提交可撤但面板内暂无委托列表 UI。
- testnet QA 跑通下单/撤单签名活路径方可上生产。
