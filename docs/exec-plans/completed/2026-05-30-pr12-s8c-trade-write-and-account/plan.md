# PR 12（Phase 3 / S8c）— TradePage 写链路 + 账户面板接回

> **给代理工作者**：调用 `subagent-driven-development` 或 `executing-plans` skill 逐任务实现。所有步骤用 `- [ ]` 复选框追踪。

**目标**：在 PR 11 行情通线基础上，把下单 / 撤单 / 持仓 / 挂单 / 成交 链路全部接回 HL D1 + D6（apps/web 调 `useTradeCore().client.exchange / info` 单例 + `useWalletOnboarding().state` Ready 的 masterAddress）。完成后 `/trade/{COIN}-USDC` 是完整可用的交易页面（mainnet 真金白银 dogfood）。

**架构**：
1. **Read 链路**：`useAccountSummary(addr) / useOpenOrders(addr) / useUserFills(addr)` 三个 RQ hook；queryKey 含 addr + network；refetchInterval 兜底 5s，主驱动靠 T4 用户事件推送 invalidate。
2. **Realtime 链路**：`useUserEventsSubscription(addr)` 顶层调一次，接 D1 `subscription.subscribeUserEvents` 单 `useEffect`，回调里 `qc.invalidateQueries(["openOrders", addr])` + `["userFills", addr]` + `["accountSummary", addr]`（fill/liquidation 三者全 invalid；funding 只 invalid accountSummary）。
3. **Write 链路**：`useCreateOrder()` 内组装 `PlaceOrderRequest` → 通过新建 `application/use-cases/PlaceOrderUseCase` 实例（在 TradeCoreProvider 暴露）→ 处理 `placed | rejected` 二分支；toast/inline error。`useCancelOrder()` 同模式，直接调 `client.exchange.cancelOrder({coin, oid})`。
4. **PlaceOrderUseCase 实例化**：D6 use-case 需要 `exchange + universe`，TradeCoreProvider 多挂一个 `placeOrder: PlaceOrderUseCase`（懒构造）。
5. **UI 组件**（全新，零旧架构复用）：`AccountHeader` / `PositionsTable` / `OpenOrdersTable` / `RecentFillsTable` / `CreateOrderPanel`（极简版）；TradePage 改 4 区布局：左 SymbolList ｜ 中 上=MarketHeader+chart 下=三 tabs ｜ 右 OrderBook+Trades ｜ 中下右下=CreateOrderPanel；实际布局优先用 `grid-cols-[16rem_1fr_18rem_22rem]` 四栏。
6. **TD-010 清理**：删 7 个 orphan vitest 文件（`useWsBufferFlush.test.tsx` / `usePerpetualsPrivateWsMessageHandler.test.ts` / `createOrder/handlers/__tests__/*` 3 个 / `useFundingFees.test.ts` / `strategyCacheService.test.ts`）+ 其 import 的源文件（确认无消费者）。

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md`

---

## 范围

✅ 包含：
- TradeCoreProvider 暴露 `placeOrder: PlaceOrderUseCase` 实例
- `useAccountSummary / useOpenOrders / useUserFills` RQ hooks（含 5s tail refetch）
- `useUserEventsSubscription` 单点订阅 + invalidate 策略
- `AccountHeader`：accountValue / withdrawable / freeMargin / totalMarginUsed（裸 PerpMarket-free，用 USDC 通用格式 `BigNumber.toFixed(2)` —— 走 `formatQuoteValue`-class util，但 AccountSummary 已是 BigNumber，直接 toFixed(2) 加千分位即可）
- `PositionsTable`：open positions 列表，每行 coin / direction / size / entryPx / leverage / mode / liqPx（如有）
- `OpenOrdersTable`：每行 coin / side / size / limitPx / origSz / timestamp / [Cancel] button
- `RecentFillsTable`：每行 time / coin / side / px / sz / dir
- `CreateOrderPanel`（极简）：buy/sell toggle / limit/market toggle / size input / price input (limit only) / reduceOnly checkbox / Submit
- `useCreateOrder()` mutation hook（PlaceOrderUseCase.execute → `placed | rejected` UI 分支；toast）
- `useCancelOrder()` mutation hook（client.exchange.cancelOrder + invalidate）
- TradePage 4 栏布局接入所有上述组件
- TD-010 orphan vitest + 源文件清理（含级联清理）
- 测试：每个 hook + 每个 table component + CreateOrderPanel submit 路径
- baseline 不增（清理后预期净减）

❌ 不包含（推到 PR 13/14 或独立 polish PR）：
- attachedTpsl（下单时挂 TP/SL）
- updateLeverage / updateIsolatedMargin（杠杆滑块 + 仓位边际调整）
- TradingView Chart（chart-PR，blocked candles channel）
- ScheduleCancel UI 开关（Settings 已有 hook 接入，UI 留下一 PR）
- 多账户 / multi-account view（PRD §Out of Scope）
- Strategy / TWAP / scaled order / trailing TP（feature PRD 重审后另起）
- modifyOrder / batchModify UI（v1 cancel + 重下即可）
- FundingHeader（独立 PR）
- favorite-bar / SymbolCategoryTabs / SymbolPopover（PR 11 已说明）
- FavoriteBtn (`components/FavoriteBtn.tsx`)、Dialog、orderbook/、recent-trades/、depth/、tradingview/、strategy/、TPSLInput/、calculator/、currencyDetail/、funding/、viewHeader/ 等老 components 仍 orphan（chart-PR / S8d 一起清）

---

## 文件清单

### apps/web 新增
| 文件 | 性质 | 说明 |
|---|---|---|
| `modules/wallet/TradeCoreProvider.tsx` | **改** | createHandle 新挂 `placeOrder: PlaceOrderUseCase`；TradeCoreHandle 加字段 |
| `modules/wallet/index.ts` + `useTradeCore.ts` | **改** | 暴露新字段 |
| `modules/perpetuals/hooks/useReadyAddress.ts` | **新** | 从 useWalletOnboarding state 取 masterAddress（Ready / NeedsBuilderFee / NeedsAgent 都返回；其他返回 null） |
| `modules/perpetuals/hooks/useAccountSummary.ts` + test | **新** | RQ + addr key；返回 AccountSummary entity；refetchInterval 5s |
| `modules/perpetuals/hooks/useOpenOrders.ts` + test | **新** | RQ + addr key；返回 OpenOrder[] |
| `modules/perpetuals/hooks/useUserFills.ts` + test | **新** | RQ + addr key；返回 UserFill[]（最近 200 条） |
| `modules/perpetuals/hooks/useUserEventsSubscription.ts` + test | **新** | 单 useEffect 调 subscribeUserEvents；invalidate RQ caches |
| `modules/perpetuals/hooks/useCreateOrder.ts` + test | **新** | useMutation + PlaceOrderUseCase.execute；onSuccess 处理 `placed/rejected` |
| `modules/perpetuals/hooks/useCancelOrder.ts` + test | **新** | useMutation + client.exchange.cancelOrder；onSuccess invalidate openOrders + accountSummary |
| `modules/perpetuals/components/account/AccountHeader.tsx` + test | **新** | accountValue / freeMargin / totalMarginUsed 展示；isLoading skeleton |
| `modules/perpetuals/components/account/PositionsTable.tsx` + test | **新** | 持仓列表 |
| `modules/perpetuals/components/account/OpenOrdersTable.tsx` + test | **新** | 挂单列表 + Cancel |
| `modules/perpetuals/components/account/RecentFillsTable.tsx` + test | **新** | 成交列表 |
| `modules/perpetuals/components/order/CreateOrderPanel.tsx` + test | **新** | 下单面板 |
| `modules/perpetuals/pages/TradePage.tsx` | **改** | 4 栏布局接入 |
| `modules/perpetuals/__tests__/TradePage.test.tsx` | **改** | fakeHandle 加 placeOrder + 私链 subscription/info；新增 case |

### apps/web 删除（TD-010 + 级联孤儿）
| 文件 | 操作 |
|---|---|
| `modules/perpetuals/hooks/__tests__/useWsBufferFlush.test.tsx` | **删** |
| `modules/perpetuals/hooks/useWsBufferFlush.ts` | **删**（仅被测试引用） |
| `modules/perpetuals/services/wsBufferService.ts` | **删**（被 useWsBufferFlush 引用） |
| `modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.test.ts` | **删** |
| `modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.ts` | **删**（无非测试消费者） |
| `modules/perpetuals/hooks/createOrder/handlers/__tests__/buildOrderParams.test.ts` | **删** |
| `modules/perpetuals/hooks/createOrder/handlers/__tests__/confirmDispatch.test.ts` | **删** |
| `modules/perpetuals/hooks/createOrder/handlers/__tests__/successFeedback.test.ts` | **删** |
| `modules/perpetuals/hooks/createOrder/handlers/*.ts`（含 buildOrderParams / confirmDispatch / successFeedback / executeOrderDispatch） | **评估**：若 useCreateOrder.tsx 老文件已被 T9 新版替换则连根删 |
| `modules/perpetuals/hooks/createOrder/services/*` | **评估**：同上 |
| `modules/perpetuals/hooks/useFundingFees.test.ts` + `useFundingFeesQuery.ts` | **评估**：FundingHeader 推到独立 PR，老文件先删 |
| `modules/perpetuals/services/__tests__/strategyCacheService.test.ts` + `strategyCacheService.ts` | **评估**：HL 无 strategy 概念，整删 |

> 删除前 grep 确认消费者（任何引用都得跟着删 / 改）。

---

## 任务清单

### 任务 1：TradeCoreProvider 暴露 PlaceOrderUseCase + useReadyAddress

**文件**：
- 改：`modules/wallet/TradeCoreProvider.tsx` / `index.ts` / `useTradeCore.ts`
- 新：`modules/perpetuals/hooks/useReadyAddress.ts` + test

**实现**：
- TradeCoreHandle 加 `placeOrder: PlaceOrderUseCase`；createHandle 用 `client.exchange + universe` 构造
- `useReadyAddress(): Address | null` 从 useWalletOnboarding state 取 masterAddress（4 个 state 返回 addr，2 个返回 null）

- [ ] 步骤 1.1：写 useReadyAddress test 5 case（NotConnected/WrongRole/Connected/NeedsAgent/NeedsBuilderFee/Ready）
- [ ] 步骤 1.2：实现；跑测试 PASS
- [ ] 步骤 1.3：TradeCoreProvider 加 placeOrder
- [ ] 步骤 1.4：提交 `feat(phase-3/pr-12): S8c T1 — TradeCoreProvider placeOrder + useReadyAddress`

### 任务 2：useAccountSummary(addr)

**API**：

```ts
export function useAccountSummary(addr: Address | null): {
  data: AccountSummary | undefined;
  isLoading: boolean;
  error: unknown;
};
```

**实现**：useQuery；queryKey `["accountSummary", net, addr]`；queryFn `client.info.getAccountState(addr) → accountSummaryFromAccountState`；refetchInterval 5_000；enabled = addr !== null。

- [ ] 步骤 2.1-2.4：test → impl → PASS → commit

### 任务 3：useOpenOrders + useUserFills

同 T2 模式。fills 取最近 200 条（不分页，第一版）。

- [ ] 步骤 3.1-3.4：test → impl → PASS → commit

### 任务 4：useUserEventsSubscription(addr) + invalidate

**实现**：单 useEffect 调 `client.subscription.subscribeUserEvents(addr, cb)`；cb 内 switch `evt.kind`：
- `fill` → invalidate `openOrders + userFills + accountSummary`
- `liquidation` → invalidate 三者
- `funding` → invalidate accountSummary
- `webData2Snapshot` → invalidate 三者

addr=null 不订阅；切 addr 自动 reconnect。

- [ ] 步骤 4.1-4.4：test（mock subscribeUserEvents + spy qc.invalidateQueries） → impl → PASS → commit

### 任务 5：AccountHeader 组件

**Props**：`{ summary: AccountSummary | undefined; isLoading: boolean }`

**渲染**：3 个 stat：Equity / Free Margin / Used Margin（USDC 两位小数 + 千分位）；undefined 时 skeleton "—"。

- [ ] 步骤 5.1-5.2：test + impl + commit

### 任务 6：PositionsTable

**Props**：`{ positions: ReadonlyArray<Position>; marketsByCoin: Map<string, PerpMarket> }`

**渲染**：每行 coin / direction / size / entryPx / leverage / mode / liqPx；空 → "No open positions"。

- [ ] 步骤 6.1-6.2：test + impl + commit

### 任务 7：OpenOrdersTable + useCancelOrder

**Props**：`{ orders: ReadonlyArray<OpenOrder>; marketsByCoin: Map<string, PerpMarket>; onCancel: (oid: number, coin: string) => void }`

**useCancelOrder** mutation：`mutationFn: ({oid, coin}) => client.exchange.cancelOrder({oid, coin})`；onSuccess invalidate openOrders + accountSummary；toast 成功 / 失败。

- [ ] 步骤 7.1-7.4：test → impl → cancel button wired → commit

### 任务 8：RecentFillsTable

**Props**：`{ fills: ReadonlyArray<UserFill>; marketsByCoin: Map<string, PerpMarket> }`

每行 time（HH:mm:ss）/ coin / side / px / sz / dir；空 → "No recent fills"。

- [ ] 步骤 8.1-8.2：test + impl + commit

### 任务 9：CreateOrderPanel（极简） + useCreateOrder

**CreateOrderPanel Props**：`{ market: PerpMarket; midPx: string | undefined }`

UI 控件：
- side toggle (`buy` / `sell`)
- orderType toggle (`limit` / `market`)
- size input（接受 string，PerpMarket.formatSize 校验 + isValidSizeLot 红边）
- price input（limit 才显示；PerpMarket.formatPrice + isValidPriceTick）
- reduceOnly checkbox
- Submit button（disabled when wallet state ≠ Ready 或 input invalid）

**useCreateOrder** mutation：
- 入参：`PlaceOrderRequest`（caller 组装）+ accountSummary + walletState
- mutationFn：调 `placeOrder.execute({ request, accountSummary, userRole: "user", walletState: state.kind, projectedLeverage: 1 })`
  > projectedLeverage 第一版固定 1（PreSubmitValidator 用），下一 PR 接杠杆滑块改
- onSuccess `{kind:"placed"}` → toast 成功 + invalidate openOrders/accountSummary
- onSuccess `{kind:"rejected"}` → toast 失败 + 第一条 reason.code

- [ ] 步骤 9.1-9.4：useCreateOrder test → impl → CreateOrderPanel test → impl → 集成 → commit

### 任务 10：TradePage 4 栏布局接入 + TD-010 清理

**TradePage**：
- 4 栏：`grid-cols-[16rem_1fr_18rem_22rem]`
- 左：SymbolList（不变）
- 中：上 MarketHeader + ChartPlaceholder，下三 tabs（Positions / Orders / Fills）
- 中右：OrderBook + RecentTrades（合并到 18rem 列）
- 最右：AccountHeader + CreateOrderPanel
- useReadyAddress + useAccountSummary + useOpenOrders + useUserFills + useUserEventsSubscription 全在顶层

**TD-010 清理**：先 grep 每个待删文件的消费者，确认无引用再删；删完跑 vitest + baseline。

**改测试**：fakeHandle 补 `client.exchange.cancelOrder = vi.fn()` + `client.info.getAccountState/getOpenOrders/getUserFills`；既有 7 case 改 stub，新增「placeOrder rejected reason 展示」+「cancel order 调到 client.exchange」+「user event 触发 RQ invalidate」3 case。

- [ ] 步骤 10.1：grep 消费者
- [ ] 步骤 10.2：删 orphan
- [ ] 步骤 10.3：TradePage 接入
- [ ] 步骤 10.4：测试改造 + 全跑
- [ ] 步骤 10.5：baselines 全绿
- [ ] 步骤 10.6：手动 smoke（dev server / mainnet 下单 + 撤单 + 持仓刷新）
- [ ] 步骤 10.7：tech-debt-tracker 更新 + 迁 completed
- [ ] 步骤 10.8：提交收尾

---

## 决策（落 decisions.md）

- **D-001**：account/orders/fills 用 React Query + refetchInterval 5s 兜底 + WS push invalidate 主驱动；不引 zustand store（PRD §S 表 "服务端数据 → React Query"）
- **D-002**：PlaceOrderUseCase 在 TradeCoreProvider 单例懒构造；hook 直接 useTradeCore 拿，不在 hook 内 new
- **D-003**：CreateOrderPanel `projectedLeverage` 第一版固定 1（无杠杆滑块；下一 PR 接）；marketSlippageBps 第一版固定 100（1%）
- **D-004**：cancel order 第一版用 oid（不用 cloid）；cloid 路径在 reconcileOnReconnect 实装后再上
- **D-005**：删 TD-010 orphan 严格 grep 确认无消费者；createOrder/handlers/services 整目录评估能删则删（若 useCreateOrder.tsx 老文件被 T9 新版替换路径覆盖）

---

## 验证

- [ ] `pnpm -F web test` PR 12 scope 全绿
- [ ] `pnpm typecheck:baseline` / `pnpm eslint:baseline` 不增（删 orphan 后预期净减）
- [ ] 手动 smoke（mainnet）：
  - `/zh-CN/trade/ETH-USDC` 接 Privy 后 AccountHeader 显示真账户数值
  - 下小额 limit buy 单 → toast 成功 + OpenOrders 出现 → 点 Cancel → toast 成功 + OpenOrders 消失
  - 下市价单（IOC slippage 1%）成交 → RecentFills 出现新行 + Positions 更新
  - 切换 coin OrderBook/Trades/Position 跟随刷新

## 风险

- **PlaceOrderUseCase 落地走 D6 + D1 全链路第一次真打**：可能暴露 PreSubmitValidator 某条规则与 UI 输入字段不一致；遇到先看 reason.code，对照 PRD §D6
- **subscribeUserEvents 真连可能首次出现 fill 漏推**：实测如有，回 NktkasSubscriptionRepository 看 SDK 回调形态
- **删 createOrder/handlers 可能误伤其他 hook**：先 grep import path，再删

## 完成动作

- [ ] tech-debt-tracker 增 TD-011（attachedTpsl / leverage / isolatedMargin UI 未做） + TD-012（ScheduleCancel UI switch 未做）；TD-010 标记已解决
- [ ] `git mv` plan 迁 completed
- [ ] progress.md 末尾 `DONE @ <date>`
