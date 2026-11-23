---
status: accepted
date: 2026-06-18
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0028 OrderBookPanel 落 packages/widgets，L2 + MarketConfig 通用接口

**状态**: 已接受  
**日期**: 2026-06-18  
**背景**: spot 的 OrderBook UI 是简陋的 64 行裸表格，缺聚合/深度条/price bar/三态视图/成交 tab 等功能；perps 拥有完整实现但深度耦合 `PerpMarket`。需要 perps/spot 共用同一套盘口 UI。

> **2026-08-16 · Superseded in part by [ADR-0098](./0098-hyperliquid-native-order-book-aggregation.md)**：
> generic renderer 边界继续成立；客户端 numeric-step 候选、价格分桶与 widget 自持 grouping 已退役。
> 当前 widget 只接收中立 grouping control，并只对 HL 服务端 grouped levels 做累计深度投影。

---

## 决策

在 `packages/widgets` 新建 `OrderBookPanel`——一个完整「盘口面板」（OrderBook + Trades 两 tab）——作为跨 context 共享 widget。

**Widget 接口**（通用，无 HL 语义）：

```ts
interface OrderBookPanelProps {
  asks: L2Level[];            // { px: string; sz: string } — 协议原始字符串
  bids: L2Level[];
  midPrice?: string;
  market: MarketConfig;       // { baseCoin, quoteCoin, formatPrice/Size/QuoteValue }
  grouping: GroupingControl;  // 中立 option ID/label/select；不含 HL descriptor/precision
  trades: RecentTrade[];      // { px, sz, side: "buy"|"sell", time: number }
  onLevelClick?: (price: string, side: "bid" | "ask") => void;
}
```

**Widget 自己持有**：服务端 grouped levels 的累计深度读投影、注入 formatter、view mode / size unit 等 UI 状态、高度自适应布局。

**Context 只负责**：HL 服务端 grouping 的 WS 订阅、候选/偏好/状态机 + 薄适配器。壳把中立 control 与格式化器映射给 widget。

Spot 同步新建 `SpotTradesFeed` + `useSpotRecentTrades`，与 perps 的 `TradesFeed` 对称，供 adapter 喂入 `trades` prop。

---

## 为什么

**为何不保留在 perps 让 spot import**：跨 context 直接 import 是架构铁律禁止的（ADR-0007）。

**历史决策（已由 ADR-0098 supersede）**：曾把 numeric-step 聚合视为 widget 展示偏好。HL 原生
`l2Book` grouping 的 descriptor 同时决定 wire request、订阅身份与档位结果，证明它不是 renderer 内部细节；
因此聚合已回到服务端，widget 只做累计 Size/quote total、spread、imbalance、top-N 等读投影。

**与 TradingView widget 的对称性**：`TradingViewKlineWidget` 同样由 widget 持有 datafeed adapter 的内部复杂度，context 只传 `CandleFeed`。`OrderBookPanel` 沿用同一模式。

---

## 影响

- `packages/widgets` 新增 `OrderBookPanel` export（含 `L2Level`、`MarketConfig`、`RecentTrade` 类型）。
- `features/perps` 现有 `OrderBook`/`OrderBookPanel`/子组件重构为薄 adapter，聚合逻辑迁入 widget；`domain/orderbook/OrderBookModel`（spread/cumDepth/imbalance 派生）随之迁入 widget model 层。
- `features/spot` 新建 `SpotTradesFeed`、`useSpotRecentTrades`、`SpotOrderBookAdapter`，替换 `SpotOrderBookView`。
- `useOrderBookLayout` 留在 widget；旧 `OrderBookAggregator` / `useStepSelection` 已随 ADR-0098 删除。
