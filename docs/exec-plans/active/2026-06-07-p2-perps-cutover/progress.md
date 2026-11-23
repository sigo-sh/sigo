# 进度日志（按时间倒序）

## 2026-06-07 — 交易页全面 cutover + account-read 迁移（里程碑）

**交易页现已全面运行在 @sigla/perps 新架构**（仅 K线 TradingView 还是旧栈）：
- **account-read 迁移**：accountMappers(mapAccountState unified 权益等,忠实迁) + PerpsInfoRepository.getAccountState/getOpenOrders/getUserFills + useAccountSummary/useOpenOrders/useUserFills + useCancelOrder(ExchangeRepository.cancelOrder) + useExchangeRepo(place/cancel 复用)。
- **B2 footer**：PerpsOrderForm 加杠杆输入 + footer 估算(强平价/成本/可用,经 MarginService.estimateForOrder + useAccountSummary)。
- **account UI cutover**：PositionsView/OpenOrdersView(含撤单)/FillsView 自洽组件;TradePage 大幅瘦身为「路由+布局+@sigla/perps 组件」,不再用 trade-core account 流。
- **删 orphan**：旧 account 表组件(PositionsTable/OpenOrdersTable/RecentFillsTable/AccountHeader)删除。
- 验证:全程 typecheck 净增 0、各包 check-types/lint/test 全绿、apps/web test 299 passed(5 失败=既有 NumberInputCore TD-010)。

**剩余（增量 / live-gated）**：
- 旧 account hooks(useAccountSummary 等)仍被其它页面(平仓对话框/SymbolSelector)用,待那些面迁移后删
- 旧 order-write 簇(useCreateOrder + createOrder hooks)被平仓流用,待平仓迁移
- K线 candle Datafeed 迁移
- spot/vaults/staking/funds/portfolio 的 infra+ui(需各自新增 app 路由/页面 = 产品功能建设)
- Phase C 删 trade-core perps 孤儿 + testnet 全面回归验证

## 2026-06-07 — A2/A3 cutover 完成 + 读簇删除（交易页市场+下单已在新栈）

- **A2/B3 cutover**：TradePage 的 header/orderbook/trades/下单 切到 @sigla/perps（MarketHeaderView/OrderBookView/RecentTradesView/PerpsOrderForm + usePerpMarket(s)）；退役 read+write tracer。
- **A3 删读簇**：market/orderbook/recent-trades 组件 + 3 个旧订阅 hook + stale 测试删除（grep 确认 orphan）；typecheck 净增 0、apps/web test 无新破坏。
- **新栈现为交易页市场+下单的权威栈**。K线仍走旧 LazyTradingView；持仓/订单/成交 tabs + 平仓走旧 account 流（useCreateOrder 仍被持仓平仓用，非 orphan）。
- **剩余（live-gated / 深耦合，按 best-practice 不盲删/盲建）**：
  - B2 下单面板 parity（杠杆/TP-SL/滑点/footer 经 MarginService）—— PerpsOrderForm 当前最小版
  - account-read 迁移（持仓/订单/成交/平仓 → @sigla/perps+account）→ 才能删 useCreateOrder/useUniverse/assetCtxs 等剩余双份（B4/TD-016 写部分）
  - K线 candle Datafeed 迁移（A1b）
  - Phase C：删 trade-core perps 孤儿（cutover 经 testnet 证实后）
  - → 这些需大佬跑 dev app + testnet 的 write-then-run 循环验证。

## 2026-06-07 — A1 + B1 + B1b 完成（perps headless 栈整层迁完，验证通过）

**已迁入 `@sigla/perps` 并验证（perps 243 test 全绿、check-types/lint 干净、全量 typecheck 净增 0）：**
- **读（A1）**：PerpsSubscriptionRepository 扩 l2Book/trades/assetCtx + OrderBookAggregator + AssetCtx + 读 hooks（useOrderBook/useRecentTrades/useAssetCtx）
- **计算（B1）**：5 calculators（IM/MMR/Liquidation/PnL/Funding，含 worked-example 测）
- **账户+保证金（B1b）**：Position/AccountSummary 实体 + AccountDto + MarginService；shared-kernel 新增 address 模块（Address + asAddress…）
- 至此 perps 的 **domain / application / infrastructure / 读 hooks** 已基本完整在新栈。

**剩余 = live-gated，盲做会牺牲质量（best-practice 边界）：**
- B2 全功能下单面板 parity（杠杆/TP-SL/滑点/footer）+ OrderDraft store/mapper 迁移：深耦合 UI，且需可视验证
- A2/A3/B3/B4 UI cutover（交易页换新组件/表单、退役 tracer）：需跑 app 看行情/盘口/下单无回归
- Phase C 删 trade-core perps 孤儿：需 cutover 经 testnet 证实后才安全删
- → 这些需**大佬跑 dev app + testnet** 配合（write-then-run 循环），非我能盲做完。

## 2026-06-07 — 计划起草

- P0/P1 收官后,大佬选 P2 = **Perps 全面 cutover**(往深坐实,验证 strangler-fig 能删旧码不破)。
- 两阶段:Phase A 读迁移(行情/盘口/成交/K线)→ Phase B 写 parity + cutover(完整下单面板)→ Phase C 收敛 trade-core perps 孤儿。
- 关键约束:D-002 trade-core 本期不全删(Enable Trading 签名仍经它);D-003 严格 strangler-fig 先 parity 后删。
- 体量大,Phase A/B 各含 testnet 验证检查点,可分多次 ship。
- 状态:**未开工**,待独立 worktree + D-001/002/003 确认后从 Phase A1 起。
