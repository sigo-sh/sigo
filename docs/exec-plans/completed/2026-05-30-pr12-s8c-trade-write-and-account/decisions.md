# Decisions — PR 12 S8c

## D-001 — Account/Orders/Fills 用 React Query + WS push invalidate

**问题**：账户 / 挂单 / 成交 数据源选 RQ vs Zustand vs subscription？

**决策**：React Query 单一来源，5s `refetchInterval` 兜底；T4 `useUserEventsSubscription` 在 fill/funding/liquidation 推送时 `qc.invalidateQueries` 主驱动刷新。不引 zustand store（CLAUDE.md §「服务端数据 → React Query」）。

**为什么**：
- WS push 是低延迟主路径，但 SDK 历史经验显示偶发漏推 → tail polling 必要
- RQ 缓存 + invalidate 模型与 PR 11 useUniverse / D4 useWalletOnboarding 一致
- 不引 zustand 避免「服务端状态进 store」反模式

## D-002 — PlaceOrderUseCase 在 TradeCoreProvider 单例

**问题**：D6 PlaceOrderUseCase 在哪里实例化？

**决策**：TradeCoreProvider 单例懒构造，挂到 TradeCoreHandle.placeOrder；hook 直接 `useTradeCore().placeOrder.execute(input)`。

**为什么**：
- D6 use-case 依赖 `client.exchange + universe` 单例，多实例无意义
- 与 T1 TradeCoreProvider 的 createHandle 同款生命周期管理（client.dispose 同时清）
- 测试只需 mock TradeCoreHandle.placeOrder.execute spy

## D-003 — projectedLeverage 第一版固定 1，slippageBps 固定 100

**问题**：CreateOrderPanel UI 是否给杠杆滑块 / 市价滑点选项？

**决策**：第一版不给。`PlaceOrderRequest` 内 market 单 `slippageBps = 100`（1%），`PlaceOrderUseCase.execute(projectedLeverage = 1)`。下一 PR 接杠杆滑块 + Settings 滑点配置。

**为什么**：
- minimal scope；防 PR 失控
- HL 默认 slippage 也是 1%
- projectedLeverage 用于 PreSubmitValidator 的 wallet free margin 充足检查；先用 1 起步，下一 PR 杠杆滑块时再算 IM 用真值

## D-004 — Cancel order 用 oid（不用 cloid）

**问题**：撤单走 `cancelOrder({coin, oid})` 还是 `cancelByCloid({coin, cloid})`？

**决策**：第一版只用 oid。OpenOrder 有 `oid` 字段，UI 直接用。

**为什么**：
- 简化第一版 happy path
- cloid 路径主要用于 reconcileOnReconnect 时本地 cloid index diff（D1 内部）
- 后续若发现用户场景需 cloid（例如 WS 抖动期间用户点 cancel 但 oid 还没到位），再升级

## D-005 — 删 TD-010 orphan 文件策略

**问题**：删 7 个测试文件 + 其源文件级联清理边界？

**决策**：
1. 测试文件直接删（不在 PR 12 scope）
2. 源文件 grep 全仓消费者，无引用 → 删；有引用 → 评估是否本 PR 一并替换
3. `createOrder/handlers/*.ts` + `createOrder/services/*.ts` 整组评估：若 T9 useCreateOrder 新版完整覆盖老 `useCreateOrder.tsx` 链路，老链路全删；否则留 TD 标记下一 PR
4. `strategyCacheService.ts` 整删（HL 无 strategy 概念）
5. `useFundingFeesQuery.ts` 整删（FundingHeader 推到独立 PR）

**为什么**：
- 减少 vitest 红 + 减少未来误踩的 baseline 漂移
- 「删你的烂摊子」原则：我没引入这些 orphan，但它们影响 PR 12 的 vitest scope，顺手清

## D-006 — TradePage 4 栏布局 vs Tabs 折叠

**问题**：4 栏（左 SymbolList ｜ 中 chart+底部 tabs ｜ 中右 OrderBook+Trades ｜ 最右 OrderPanel+Account）vs 3 栏 + 折叠？

**决策**：4 栏 `grid-cols-[16rem_1fr_18rem_22rem]`。

**为什么**：
- mainnet 桌面端主战场，水平空间足够（基于 1440+ 设计）
- OrderPanel 长期挂右侧符合 CEX 惯例
- 移动端响应式后续独立 PR（v1 桌面 dogfood）
