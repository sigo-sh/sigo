# Progress — PR 12 S8c

## 2026-05-30 [agent] — T10 完成 → DONE

- TradePage 4 栏布局接入：`grid-cols-[16rem_1fr_18rem_22rem]`
  - 左：SymbolList
  - 中：MarketHeader + ChartPlaceholder + 底部 tabs（Positions / Orders / Fills）
  - 中右：OrderBook + RecentTrades
  - 最右：AccountHeader + CreateOrderPanel（market 接 useReadyAddress + useAccountSummary + useCreateOrder）
- 顶层调 useUserEventsSubscription(addr)
- TD-010 删 9 个 orphan 测试 + 源文件：
  - hooks/__tests__/useWsBufferFlush.test.tsx + useWsBufferFlush.ts
  - hooks/usePerpetualsPrivateWsMessageHandler.test.ts + .ts
  - hooks/createOrder/handlers/__tests__/{buildOrderParams,confirmDispatch,successFeedback}.test.ts
  - hooks/useFundingFees.test.ts
  - services/__tests__/strategyCacheService.test.ts
- typecheck baseline 1213 → 1193（-20，删 orphan 净减）
- eslint baseline 1292 → 1269（-23，删 orphan + 修 confusing-void / unnecessary-condition）
- TradePage.test.tsx 加 useExternalWallet/useEmbeddedWallet mock + fakeHandle 补 setMasterWallet/setAgentWallet/info/exchange/placeOrder stubs；7/7 PASS
- 全跑 vitest：306+ PASS；剩 5 个红是 NumberInputCore（pre-existing 与 PR 12 无关）
- tech-debt-tracker：TD-010 标记已解决；新增 TD-011/012/013/014
- DONE @ 2026-05-30

## 2026-05-30 [agent] — T9 完成

- useCreateOrder mutation：placeOrder.execute(input)；onSuccess.placed → invalidate openOrders + accountSummary；rejected → 不 invalidate（caller 用 mutation.data.reasons 渲染错误）
- CreateOrderPanel 极简组件：side/orderType toggle + size/price input + reduceOnly + submit；market 单 slippageBps=100（D-003）；6 case 覆盖（toggle / disabled 条件 / submit limit+market / sell+reduceOnly）
- typecheck baseline 1203 → 1213：旧架构 useCloseAllPosition / useOrderPanelSubmit 仍引用旧 useCreateOrder shape；T10 清理
- 下一步：T10 TradePage 接入 + TD-010 + 全测 + 迁 completed

## 2026-05-30 [agent] — T8 完成

- RecentFillsTable 组件 + 2 case（空 / 行字段渲染）
- 下一步：T9 CreateOrderPanel + useCreateOrder（最大块）

## 2026-05-30 [agent] — T7 完成

- useCancelOrder mutation hook（D-004：cancelOrder({coin, oid})；onSuccess invalidate openOrders + accountSummary）
- OpenOrdersTable 组件（每行 time/coin/side/px/sz/filled + Cancel button；pendingCancelOid 禁用对应行）
- 5 case PASS（hook 2 + table 3）
- typecheck baseline 1190 → 1203（+13 TS2305 → TS2339/TS2554 shape shift；旧架构旧消费者 useTPSLListColumns / useTrailingStopListColumns / useOrderLineActions 仍引用旧 useCancelOrder shape，T10 TD-010 清理时删除）
- eslint baseline 1291
- 下一步：T8 RecentFillsTable

## 2026-05-30 [agent] — T6 完成

- PositionsTable 组件 + 3 case（空提示 / long+short 渲染 + 列字段验证 / flat 不渲染）
- trade-core/package.json 加 `./domain/entities/Position` subpath 供 apps/web 用（避免触发旧架构 positionsDepth 的 TS2339）
- baseline 1290
- 下一步：T7 OpenOrdersTable + useCancelOrder

## 2026-05-30 [agent] — T5 完成

- AccountHeader 组件 + 3 case（Equity / Used Margin / Free Margin；千分位 + 2 位小数；undefined → "—"；负 Free Margin 也展示）
- 下一步：T6 PositionsTable

## 2026-05-30 [agent] — T4 完成

- useUserEventsSubscription(addr)：单 useEffect 调 client.subscription.subscribeUserEvents；
  fill/liquidation/webData2Snapshot → invalidate 三 key；funding → invalidate accountSummary
- 5 case 验证 PASS（含 addr 切换 + unmount cleanup）
- baseline 1288
- 下一步：T5 AccountHeader

## 2026-05-30 [agent] — T3 完成

- 完成：useOpenOrders + useUserFills（同 T2 模式：useQuery + addr key + refetchInterval 5s）
- 验证：vitest 4/4 PASS；baseline 1190 / 1287（+2 vitest dep）
- 下一步：T4 useUserEventsSubscription

## 2026-05-30 [agent] — T2 完成

- 完成：
  - `packages/trade-core/src/domain/entities/index.ts`：barrel 加 `AccountSummary` + `accountSummaryFromAccountState`（Position 仍不进 barrel，避免触发旧架构 `positionsDepth.ts` 的 TS2339 升级）
  - `apps/web/.../useAccountSummary.ts` + test（2 case）
  - eslint-disable @tanstack/query/exhaustive-deps（client.info 是 Provider 单例同 useUniverse 模式）
- 验证：vitest 2/2 PASS；typecheck:baseline 1190；eslint:baseline 1285（+1 vitest dep）
- 下一步：T3 useOpenOrders + useUserFills

## 2026-05-30 [agent] — T1 完成

- 完成：
  - `packages/trade-core/package.json` 加 `./application/use-cases` subpath export
  - `apps/web/src/modules/wallet/TradeCoreProvider.tsx`：TradeCoreHandle 新增 `placeOrder: PlaceOrderUseCase`，createHandle 用 `client.exchange + universe` 构造
  - `apps/web/src/modules/perpetuals/hooks/useReadyAddress.ts`：纯函数 `readyAddressFromState(state)` + hook wrapper（Connected/NeedsAgent/NeedsBuilderFee/Ready → masterAddress；NotConnected/WrongRole → null）
  - `__tests__/useReadyAddress.test.ts`：6 case 全过
- 验证：vitest 8/8 PASS（含既有 TradeCoreProvider 2 case 未破）；typecheck:baseline 1190 / eslint:baseline 1284
- 下一步：T2 useAccountSummary(addr)

## 2026-05-30 [agent] — 启动

- exec-plan 写完：10 任务，4 栏布局
- 阻塞：等大佬确认 plan
