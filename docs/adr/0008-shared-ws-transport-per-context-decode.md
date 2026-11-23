---
status: accepted
date: 2026-06-06
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0324-realtime-feed-freshness-contract
codified_in: []
---

# 实时数据:共享 WS 传输层 + 各 context 自解码

## Status

accepted（2026-06-06，`/grill-with-docs` 会话产出，配套 ADR-0007）

## 决策

跨所有 context 的 Hyperliquid WebSocket 实时数据，采用**单连接共享传输 + 各 context 自解码**：

- `@sigla/shared-kernel/hl-acl` 持有唯一的 `HyperliquidTransport`（包 SDK `SubscriptionClient`）：单条 WS 连接、原始 channel 多路复用 + refcount + 断线自动重连/重订阅 + 连接健康监测。**零领域整形**，只暴露 `subscribe(channelSpec, rawHandler): Unsubscribe`。
- 每个 context 的 `infrastructure/` 各有自己的 SubscriptionRepository，向 transport 订阅所需 channel，把 raw payload 解码为本 context 的 domain event。
- 跨 context 的原始流（`allMids`、`webData2`）由 transport **原样 fan-out**：refcount 保证线上仅一份订阅，各 context 从同一份 raw 里挑自己的 keys/字段解码（Perps 解持仓/保证金、Spot 解余额、Account 解 builder-fee 状态）。**没有 context 拥有别人的解码**。
- 职责切分：重连/重订阅属 transport（连接级）；领域 reconcile（openOrders 快照 diff 本地 cloid index）属拥有订单的 context；mid freshness 各 context 各持一份。

## 为什么(real trade-off)

HL WS 一条连接能扛多路订阅，但每 IP 连接数 / 每连接订阅数有上限——**绝不能每 context 各开连接**。于是连接必须共享，问题只剩「在哪解码」。考虑过三条：

1. **各 context 自解码（采纳）**：跨 context 零耦合、边界最硬。代价仅 raw payload 被多次遍历（开销 trivial）。
2. **在 kernel 集中解码成中立结构**：避免重复遍历、mid freshness 单一源；但把领域解码推进 Shared Kernel，砸了「kernel 无状态无领域」原则，制造迷你共享状态。
3. **专设 Market Data context 统管 WS + 解码**：所有 context 耦合到它，是 Portfolio「上帝 context 陷阱」的实时版，违反 Supplier/Conformist 模型。

决定性原则：**流的「连接」是基础设施（进 kernel），流的「语义」是各自领域（留各 context）**，这两件事不应被任何单一 context 垄断。选 1 与 ADR-0007 的「跨 context 硬边界」一致。

## Consequences

- `allMids` 的 F1 过滤、mid freshness 从原 trade-core 单一 `UniverseService` 拆为 Perps（perps keys）与 Spot（spot keys）各自持有。
- 现有 trade-core 单一 `SubscriptionRepository`（混装 market/user/assetCtxs 事件）按 context 切开，传输层下沉 kernel。
- 解码契约真做时需对 HL 官方文档核对 WS 连接/订阅上限与 `webData2` 在 perp/spot 下的字段形态，必要时 spike 实测。

## Amendment（2026-06-08，trade-core 退役 `/grill-with-docs` 会话）

原决策的「连接=基础设施 / 语义=领域」是**二分**，落 trade-core 退役时发现它漏了一类，实为**三分**：

| 类别 | 归属 | 例子 |
|---|---|---|
| 连接传输 | shared-kernel | `HyperliquidTransport` |
| **领域中立原语**（机械解码，无 context 专属判断） | **shared-kernel** | **candle（OHLCV）** / 价格格式 `HyperliquidPriceFormat` / `Money` |
| context 投影（解码需 context 专属 key/字段选择） | 各 context | position/margin（perp）、balance（spot）、builder-fee（account）、`allMids` F1 过滤、L2 tick 分组 |

**判据**：解码是否需要「哪些 key/字段是本 context 的」这类**领域判断**。

- **需要** → 是「语义解码」，留 context（原决策 option 1 不变）。`allMids` 一个 dict 混装全市场，「哪些是 perp」是 context 知识，故拆各 context。
- **不需要**（纯 JSON 字段改名 + 数值解析 + 枚举映射，perp/spot 同形）→ 是「中立原语」，进 kernel。**candle 是 per-coin per-subscription**（订 `BTC 1m` 只回 BTC，无过滤/投影判断），比 mid 还干净；TV 价格格式走 symbol info 的 `pricescale`/`minmov`，candle 解码不依赖 `PerpMarket.szDecimals`，无暗线耦合。

这**不是重开**原 §为什么 否决的 option 2——option 2 是把 `position/margin/balance` 这类**投影**推进 kernel（确实砸「kernel 无领域」）；中立原语本就无 context 语义可砸。`HyperliquidPriceFormat` 早已在 kernel 即是先例。

**落地**：candle 能力（`Candle` 类型 / `CandleInterval` / `intervalToMs` / `tvResolutionToHlInterval` / candle 机械解码）落 shared-kernel；TradingView `IBasicDataFeed` 适配器（widget-specific）留 `apps/web/trade`（ADR-0010 page glue）消费之；trade-core 的 `InfoRepository.candleSnapshot` / `SubscriptionRepository.subscribeCandles` / `CandleInterval` 随退役删除。
