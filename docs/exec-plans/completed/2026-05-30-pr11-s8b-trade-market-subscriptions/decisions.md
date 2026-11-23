# Decisions Log — PR 11 S8b

执行中产生的重要决策（ADR-lite）。每条决策一个 section，按时间倒序。

---

## D-001: TradeCoreProvider 注入 `subscriptionClientFactory`（2026-05-30）

**Context**：PR 4d 在 trade-core 实现了 `NktkasSubscriptionRepository` 但 apps/web 的 `TradeCoreProvider` 没传 `subscriptionClientFactory`，导致 `HyperliquidClient.subscription` 永远是 `NotImplementedError` stub —— S8b 必须先解封这一层。

**Options considered**：
- A: factory 入参 `Network` 字符串（最简）
- B: factory 入参 `NetworkConfig` 实例（与 HyperliquidClient 内部签名一致）
- C: apps/web 自建 SubscriptionClient 并旁路注入到 client.subscription（绕过 trade-core 工厂）

**Decision**：B。`HyperliquidClient.subscriptionClientFactory` 的签名就是 `(network: NetworkConfig) => SubscriptionClient`，apps/web 直接复用；切 network 时 HyperliquidClient 内部重新调 factory，apps/web 不必感知。C 违反分层（apps/web 不应碰 trade-core internal state）。

**Consequences**：apps/web 引入 `import { SubscriptionClient, WebSocketTransport } from "@nktkas/hyperliquid"` —— 这是 apps/web 唯一允许 import nktkas 的地方（factory 边界），后续 grep 校验要把这里加白名单。

**References**：`packages/trade-core/src/infrastructure/hyperliquid/HyperliquidClient.ts` `buildSubscriptionRepo` / PRD §D1。

---

## D-002: 派生 hook 不导出，TradePage 顶层单点订阅 + props 下发（2026-05-30）

**Context**：若 `MarketHeader / OrderBook / RecentTrades` 各自调 `useMarketSubscription(coin)`，会触发三次 `client.subscription.subscribeMarket(coin, cb)`，分别建 3 套 l2Book / trades WS 订阅 —— D1 内部 allMids 有 refcount 共享，但 l2Book + trades 不共享，**重复 WS 流量**。

**Options considered**：
- A: 派生 hook 各自调 `useMarketSubscription`（最简，但浪费 WS）
- B: TradePage 顶层调一次，state 拆 props 下发到 3 个 child（极简，本 PR 仅 3 个消费者）
- C: 引入 module-local Context `<TradeMarketContext.Provider>`（适合 child 树长大；本 PR 过度设计）

**Decision**：B。本 PR child 树小、subscribe 单一来源易追；child 多到 5+ 时再升级到 C。

**Consequences**：本 PR 不导出 `useMidPrice / useL2Book / useRecentTrades` 独立 hook（避免误用），后续 PR 若多组件需用同一 state，先抽 Context 再说。

**References**：`apps/web/src/modules/perpetuals/CLAUDE.md` §禁止事项「跨组件直接传递超过 2 层的 props 应用 Store 或 Context」—— 本 PR props 深度 ≤ 1 层（TradePage → child），未触发该规则；child 数 ≥ 4 时回看。

---

## D-003: `useMidFreshness` level 命名按「结果方向」语义（2026-05-30）

**Context**：UniverseService 暴露的常量是 `MID_STALE_MARKET_MS = 5s` / `MID_STALE_LIMIT_MS = 30s` / `MID_STALE_DISPLAY_MS = 60s` —— 名字是「市价单接受最大延迟 5s」「限价单接受最大延迟 30s」「UI 显示最大延迟 60s」。直接把 hook level 命名映射这三个常量会让消费方困惑（"stale-market" 是指「市价单 stale 了」还是「market data stale 了」？）。

**Options considered**：
- A: level 用「能干嘛」语义：`"market-ok" | "limit-ok" | "display-ok" | "stale" | "no-data"`
- B: level 用「结果方向」语义：`"fresh" | "stale-market" | "stale-limit" | "stale-display" | "no-data"` —— 其中 `stale-market` = 市价单已不可下，`stale-limit` = 限价单也不可下
- C: 暴露原始 `ageMs` 让组件自己判断

**Decision**：B + JSDoc 上把每个 level 的具体语义写清。组件用 `freshness.level === "fresh"` 等比较即可。

**Consequences**：组件层不依赖 UniverseService 常量值；trade-core 常量调整时 hook 内部统一改阈值。

**References**：`packages/trade-core/src/domain/services/UniverseService.ts:MID_STALE_*`。

---

## D-004: 本 PR 不扩 `PerpMarket` 千分位格式化方法（2026-05-30）

**Context**：MarketHeader Last / Mid 显示需要千分位（`23,456.78` vs `23456.78`）。trade-core `PerpMarket` 当前只有 `formatPrice`（裸值）。`apps/web` 模块规范禁止裸用 `toThousandString` —— 需扩 PerpMarket 加 `formatPriceFormatted`。

**Options considered**：
- A: 本 PR 同步扩 PerpMarket 加 `formatPriceFormatted` + 测试（trade-core 改动 + 单测）
- B: 本 PR 不扩，header 用 `formatPrice` 裸值；千分位扩展留 S8c 一并做（届时下单面板也需要）
- C: 在 MarketHeader 内 grep 出 `toThousandString` 黑名单 → 触犯 perpetuals/AGENTS.md 格式化硬性规则

**Decision**：B。trade UI v1 容忍裸值；S8c 引入 CreateOrderPanel 时统一在 PerpMarket 加 `formatPriceFormatted` + `formatSizeFormatted` + `formatQuoteValueFormatted`（一次性 batch 扩展更稳）。C 直接违反硬规则。

**Consequences**：MarketHeader / OrderBook / RecentTrades 本 PR 全部走 `formatPrice` / `formatSize` 裸值；S8c 替换为 `*Formatted` 全局一刀切。

**References**：`apps/web/src/modules/perpetuals/AGENTS.md` §格式化硬性规则；`packages/trade-core/AGENTS.md` §格式化硬性规则。
