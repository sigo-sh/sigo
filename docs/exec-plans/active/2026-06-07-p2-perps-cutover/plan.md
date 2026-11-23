# P2 — Perps 全面 cutover（read + write → @sigla/perps，删旧码）执行计划

> **给代理工作者**：调用 `subagent-driven-development` / `executing-plans`。`- [ ]` 追踪。**严格 strangler-fig：每个面先建 parity → 切换 → testnet 验 → 才删旧码，绝不 delete-first。**
> **前序**：P0（垂直切片 tracer）、P1（Account 生产化 + Perps 写最小路径）均已收官（`completed/`）。蓝图：CONTEXT-MAP + ADR-0007/8/9。

**目标**：把 **Perps 一个 context 彻底坐实在新栈**——交易页的行情/盘口/成交/K线（读）+ 完整下单面板（写）全部走 `@sigla/perps` + `@sigla/account`，退役所有 tracer，删除 trade-core perps 双份（收敛 TD-016 / TD-018）。**真正验证 strangler-fig：能删旧码而不破。**

**架构**：两阶段，每阶段内 strangler-fig。Phase A 读先行（低风险、且写 footer 也依赖行情）；Phase B 写 parity + cutover。

**技术栈**：@sigla/{perps,account,shared-kernel}、TanStack Query/Router、charting-library（TradingView Datafeed）。

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md`

---

## 范围

- ✅ 包含：Perps **读**（l2Book/trades/candles/assetCtxs 订阅解码 + OrderBookAggregator + 行情/盘口/成交/K线 UI）迁到 @sigla/perps；Perps **写**（杠杆/TP-SL/滑点/TIF/reduceOnly + MarginService 估算 + OrderDraft + PlaceOrderRequest mapper + footer）补齐 parity 后替换旧 CreateOrderPanel；退役 read+write tracer；删 trade-core perps 双份（仅确认无消费者者）。
- ❌ 不包含：**trade-core 不在本期全删**——Enable Trading 签名仍经 hyperliquid-auth→trade-core（D-002）；Portfolio / Funds / Spot / Vaults / Staking（后续）。

## 前置条件

- [ ] 独立 worktree；已读 P0/P1 completed + decisions
- [ ] testnet 账户就绪
- [ ] 先定 `decisions.md` D-001（读阶段 vs 写阶段顺序）/ D-002（trade-core 存废边界）

## Phase A — 读迁移（行情/盘口/成交/K线 → @sigla/perps）

### A1：扩 @sigla/perps 订阅 ACL（l2Book / trades / assetCtx）✅
- [x] `PerpsSubscriptionRepository` 扩 `subscribeL2Book` / `subscribeTrades` / `subscribeAssetCtx`（经共享 transport refcount，解码 L2BookSnapshot / PerpTrade / AssetCtx）。candle 留 A1b（TradingView Datafeed 单独接）。
- [x] domain `OrderBookAggregator`（`aggregateLevels`，从 trade-core 迁，含测）+ `AssetCtx` 类型 + 读 hooks `useOrderBook` / `useRecentTrades` / `useAssetCtx`
- [x] perps check-types/lint 全绿、test 118/118。提交（见下）。

### A2：交易页读组件切到 @sigla/perps ✅
- [x] 新建 @sigla/perps 行情视图 `MarketHeaderView`/`OrderBookView`/`RecentTradesView`（消费 useAssetCtx/useOrderBook/useRecentTrades + aggregateLevels），TradePage 改用之 + usePerpMarket(s)
- [x] 退役 read tracer（MarkPrice 删）+ write tracer（PerpsWriteTracer 删）
- [ ] ⏳ testnet：行情/盘口/成交实时无回归（待大佬跑；typecheck/lint 已绿）。K线仍走旧 LazyTradingView（candle Datafeed 迁移留 A1b/后续）

### A3：删读侧双份 ✅
- [x] grep 确认 orphan 后删 market-read 簇（components/market·orderbook·recent-trades + useMarketSubscription/useAllAssetCtxsSubscription/useMidFreshness + stale 测试）
- [x] 全量 typecheck 净增 0、apps/web test 无新破坏（5 失败为既有 NumberInputCore TD-010）。TD-016 读部分收敛。

## Phase B — 写 parity + cutover（完整下单面板 → @sigla/perps）

### B1：迁保证金/计算到 @sigla/perps ✅
- [x] `MarginService` + 5 calculators（IM/MMR/Liquidation/PnL/Funding）+ Position/AccountSummary 实体 + AccountDto 迁入 @sigla/perps（worked-example 测随迁，B1+B1b）。shared-kernel 新增 address 模块。
- [x] perps test 243 全绿、check-types/lint 干净。提交（`640984a` calculators / `c761fb5` 实体+MarginService）。

### B2：写表单 parity
- [ ] OrderDraft store（Zustand）+ PlaceOrderRequest mapper 迁入 @sigla/perps ui/application
- [ ] `PerpsOrderForm` 扩到 parity：杠杆滑块 / TP-SL（attachedTpsl）/ 滑点设置 / TIF(Gtc/Ioc/Alo) / reduceOnly / footer 估算（强平价/成本/Max/费率，经 MarginService）
- [ ] 单测（mapper / 估算）+ 提交

### B3：替换旧面板
- [ ] TradePage form 槽位换成新 `PerpsOrderForm`（parity 版）；退役 **write tracer**（PerpsWriteTracer）
- [ ] testnet：完整下单矩阵（限价/市价/止损/TP-SL/杠杆/reduceOnly）无回归
- [ ] 提交

### B4：删写侧双份
- [ ] 确认无消费者后删旧 `CreateOrderPanel` / `useCreateOrder` / trade-core `PlaceOrderUseCase` 的 apps/web 消费
- [ ] 收敛 TD-016 write 部分 + TD-018 关闭 + 提交

## Phase C — 收敛 trade-core perps 孤儿
- [ ] 删 trade-core 中**仅 perps 用且已无消费者**的副本（PerpMarket/HyperliquidPriceFormat/OrderBookAggregator/MarginService 等原件）——逐个确认无 import 再删
- [ ] ⚠️ **trade-core 不全删**：Enable Trading 签名仍经 hyperliquid-auth→trade-core（D-002）。记剩余 trade-core 存废边界为后续任务。

---

## 验证（每阶段 + 收尾）
- [ ] `pnpm typecheck` 净增 0（TD-015 既有不计）
- [ ] `pnpm lint` 全绿 + 边界规则生效
- [ ] 各包 `test` 全绿
- [ ] testnet：读实时无回归 + 完整下单矩阵无回归
- [ ] 删旧码后 dev server 仍起、交易页全功能无回归

## 完成动作
- [ ] tech-debt 更新（TD-016 收敛、TD-018 关闭，新债记录）
- [ ] `git mv` → `completed/`；progress "DONE @ <date>"
- [ ] 起 P3（Portfolio 读投影 + Funds，或 trade-core 签名层收敛）
