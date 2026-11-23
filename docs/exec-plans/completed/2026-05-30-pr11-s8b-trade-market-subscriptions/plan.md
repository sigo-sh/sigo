# PR 11 — S8b: TradePage 行情接回（D1 SubscriptionRepository 通线 + OrderBook / RecentTrades / MarketHeader）

> **给代理工作者**：必须调用的子 skill：`subagent-driven-development`（推荐）或 `executing-plans` 逐任务实现。所有步骤使用复选框（`- [ ]`）追踪。

**目标**：在 `/trade/{COIN}-USDC` 页面把行情 WS 通线（allMids / l2Book / trades）从 D1 SubscriptionRepository 通到 React 视图，渲染最小可用的 OrderBook + RecentTrades + MarketHeader（含 last price / mid + freshness chip）。

**架构**：
1. `TradeCoreProvider` 注入 `subscriptionClientFactory: (network) => new SubscriptionClient({ transport: new WebSocketTransport({ isTestnet: net === "testnet" }) })`，解封 `client.subscription`。
2. 新增 `useMarketSubscription(coin)` 桥 hook：`useEffect` 调用 `client.subscription.subscribeMarket(coin, cb)`；cb 用 `useSyncExternalStore`-style ref + 内部 React state slot（mid / l2Book / trades）。**只此一处** `useEffect`，符合 coding-standards §useEffect 决策树「订阅清理」例外。
3. 派生 hook：`useMidPrice(coin)` / `useL2Book(coin)` / `useRecentTrades(coin)` 从 `useMarketSubscription` 拿。
4. 新组件（全新，零旧架构 store 依赖）：`MarketHeader`、`OrderBook`（极简两栏 bids/asks）、`RecentTrades`（trades 滚动列表）。所有数值经 `PerpMarket.formatPrice / formatSize / formatNotionalValue / formatQuoteValue`。
5. `TradePage` 改为三栏布局：左 `SymbolList`（已有）｜中 `MarketHeader` + chart 占位 ｜右 `OrderBook` + `RecentTrades`（tabs）。
6. 切 coin 时 unsubscribe → resubscribe（hook 内部 `useEffect` cleanup 自动管理）。allMids refcount 由 D1 NktkasSubscriptionRepository 内部处理，UI 不操心。

**技术栈**：React 19 / `@tanstack/react-query`（不用，本 PR 走原生 useEffect + useState）/ `@sigla/trade-core`（D1 SubscriptionRepository + PerpMarket + UniverseService）/ `@nktkas/hyperliquid` 仅在 TradeCoreProvider 注入 factory。

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md` ｜ **跨 session 交接**：见 `handoff.md`（按需建）

---

## 范围

- ✅ 包含：
  - **TradeCoreProvider 注入 `subscriptionClientFactory`**（当前 `client.subscription` 是 NotImplementedError stub —— 这是 PRD §D1 PR 4d 落地但未在 apps/web 接通的最后一步）
  - **`useMarketSubscription(coin)` 桥 hook**：单一 `useEffect` 订阅 + cleanup；内部 reducer 维护 `{ mid, l2: { bids[], asks[], time }, trades[] }`
  - **派生 hook**：`useMidPrice(coin)` / `useL2Book(coin)` / `useRecentTrades(coin)`
  - **`useMidFreshness(coin)`**：从 `useTradeCore().universe.getMidFreshness(coin)` 配合 `useGlobalSecondTick`-style 定时器读 ageMs；映射成 `"fresh" | "stale-display" | "stale-limit" | "stale-market" | "no-data"`
  - **`MarketHeader` 组件**：`{COIN}-USDC` + last price (来自最近 trade) + mid + freshness chip + maxLeverage 角标
  - **`OrderBook` 组件**：渲染最近一次 `l2Book` event（PRD §D1 输出 `levels: [bids, asks]`，每档 `{ px, sz, n }`），单侧最多 12 档，价格 `market.formatPrice`、量 `market.formatSize`、累计 USDC 名义 `market.formatQuoteValue`
  - **`RecentTrades` 组件**：滚动列表上限 50 条；时间 `HH:mm:ss`、量 `market.formatSize`、价 `market.formatPrice`、side `buy/sell` 红绿
  - **TradePage 三栏布局**：替换当前「占位 main」为 grid，接入上述组件 + chart 占位（chart 留 S8c/Chart-PR）
  - **测试**：
    - `useMarketSubscription` 单元（mock `subscription.subscribeMarket`：emit mid / l2Book / trade → assert hook state）
    - `OrderBook` / `RecentTrades` / `MarketHeader` 渲染快照（注入 fake state）
    - `TradePage` 集成：mock handle.client.subscription，验证切 coin 触发新 subscribe + 旧 unsubscribe
- ❌ 不包含：
  - **TradingView Chart 接入**：candles WS subscription 当前 D1 SubscriptionRepository 没暴露（PRD §D1 只列 allMids / l2Book / trades / userEvents / userFills）；接 candles 需先扩 SubscriptionRepository 接口 + Nktkas 实现 + UniverseService 配合 → 另起 PR（暂列 chart-PR）。本 PR 中部留 `<ChartPlaceholder />` 文字。
  - **CreateOrderPanel / 下单链路**：S8c (PR 12) 范围
  - **Positions / Orders / History tabs**：S8c (PR 12) 范围，需先接 D1 SubscriptionRepository.subscribeUserEvents + InfoRepository.getOpenOrders / getUserFills
  - **FavoriteBar / SymbolCategoryTabs / SymbolPopover**：S8d 或 chart-PR 之后再迁；本 PR `SymbolList` 极简列表已够用
  - **24h volume / open interest / funding rate 展示**：InfoRepository 已暴露但本 PR 不接（避免 scope creep；FundingHeader 单独 PR）
  - **旧架构时代 `components/orderbook/` `components/recent-trades/` `components/Chart.tsx` `components/ViewHeaderFields.tsx`** 的删除：lazy-only 不进 build；统一在后续 chart-PR / S8c 一并清理（避免本 PR 失控）
  - **`stores/perpetuals/symbol.ts` + `user.ts` 形态重写**：tech-debt TD-005，等 S8c 接下单 + 仓位时一并改为 `coin` 主键
  - **跨 tab nonce 同步 / WS reconcile 后 cloid index diff 接 UI 反馈**：D1 内部已实现 reconcileOnReconnect 钩子，但本 PR 行情侧不需要 reconcile（行情是公共 channel，断重连后 D1 SDK 自动 resubscribe）；user channel 的 reconcile 反馈是 S8c 的事
  - **rate limit budget 70%/90% UI throttle 提示**：S8c 接下单后才需要 UI 反馈

## 前置条件

- [ ] 已在 hyperliquid-rewrite 分支（已是）
- [ ] PR 6–10b 已 commit 落地（已是；本地 23 commits 未 push）
- [ ] 已读：
  - PRD §S8 (`docs/prd/perpetuals/hyperliquid-builder-migration.md`) + §D1 + §D2 + §Out-of-scope
  - D1 实现：`packages/trade-core/src/infrastructure/hyperliquid/NktkasSubscriptionRepository.ts`
  - D1 接口：`packages/trade-core/src/domain/repositories/SubscriptionRepository.ts`
  - D2 mid freshness：`UniverseService.MID_STALE_*` + `getMidFreshness`
  - TradeCoreProvider：`apps/web/src/modules/wallet/TradeCoreProvider.tsx`
  - 模块规范：`apps/web/src/modules/perpetuals/AGENTS.md` + `packages/trade-core/AGENTS.md`
  - HL 文档（落地结论必须附 URL 引证）：
    - WS 通道总览：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket
    - `allMids` / `l2Book` / `trades` payload：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions

---

## 文件结构总览

| 路径 | 动作 | 职责 |
|---|---|---|
| `apps/web/src/modules/wallet/TradeCoreProvider.tsx` | 改 | 构造 `subscriptionClientFactory`（注入 `WebSocketTransport`）；handle 加 `client.subscription` 不再走 stub |
| `apps/web/src/modules/wallet/__tests__/TradeCoreProvider.test.tsx` | 改 / 加 | 验证 factory 被注入 + 切 network 重建（已有则补 case） |
| `apps/web/src/modules/perpetuals/hooks/useMarketSubscription.ts` | **新** | `useEffect` 调 `client.subscription.subscribeMarket(coin, cb)`，cb 维护 `{ mid?, l2?, trades[] }` slot；切 coin / unmount cleanup |
| `apps/web/src/modules/perpetuals/hooks/__tests__/useMarketSubscription.test.tsx` | **新** | mock subscribe → emit event → assert state；切 coin 触发 unsub→sub；unmount 清理 |
| `apps/web/src/modules/perpetuals/hooks/useMidPrice.ts` | **新** | 从 `useMarketSubscription` slot 取 mid（mid 优先）；fallback 用 `universe.getMid(coin)`（universe 内部已被 allMids fanout 写入） |
| `apps/web/src/modules/perpetuals/hooks/useL2Book.ts` | **新** | 从 slot 取最新 `l2: { bids, asks, time }` |
| `apps/web/src/modules/perpetuals/hooks/useRecentTrades.ts` | **新** | 从 slot 取最近 N=50 条 trades，按 `time desc` |
| `apps/web/src/modules/perpetuals/hooks/useMidFreshness.ts` | **新** | 每秒 tick，读 `universe.getMidFreshness(coin).ageMs` → 阈值映射 `"fresh" \| "stale-display" \| "stale-limit" \| "stale-market" \| "no-data"` |
| `apps/web/src/modules/perpetuals/hooks/__tests__/useMidFreshness.test.tsx` | **新** | 各阈值边界 + 切 coin 重置 |
| `apps/web/src/modules/perpetuals/components/market/MarketHeader.tsx` | **新** | 顶部条：`{COIN}-USDC` + last price + mid + freshness chip + maxLeverage |
| `apps/web/src/modules/perpetuals/components/market/OrderBook.tsx` | **新** | 两栏极简 orderbook；asks 倒序 + bids 正序；最多 12 档每侧；右上角小标显示 server `time` |
| `apps/web/src/modules/perpetuals/components/market/RecentTrades.tsx` | **新** | 滚动 50 条，HH:mm:ss px sz side |
| `apps/web/src/modules/perpetuals/components/market/__tests__/*.test.tsx` | **新** | 三个组件渲染快照（注入 fake props） |
| `apps/web/src/modules/perpetuals/components/market/index.ts` | **新** | barrel：`MarketHeader / OrderBook / RecentTrades` |
| `apps/web/src/modules/perpetuals/pages/TradePage.tsx` | 改 | 三栏布局：`SymbolList`｜`MarketHeader` + ChartPlaceholder ｜`OrderBook` + `RecentTrades`（tabs） |
| `apps/web/src/modules/perpetuals/__tests__/TradePage.test.tsx` | 改 | 既有 5 测试全保；新增「切 coin 触发 unsub+sub」「OrderBook 渲染当前 coin」case |

> 实际改动以任务 1.x grep 结果定。

---

## 任务

### 任务 1：TradeCoreProvider 注入 `subscriptionClientFactory`

**目标**：当前 `client.subscription` 是 NotImplementedError stub（因 TradeCoreProvider 没传 factory）；接入 `WebSocketTransport` → `SubscriptionClient` 工厂，让 D1 通线。

**文件**：
- 修改：`apps/web/src/modules/wallet/TradeCoreProvider.tsx`
- 修改 / 加：`apps/web/src/modules/wallet/__tests__/TradeCoreProvider.test.tsx`

**实现要点**：

```tsx
import { SubscriptionClient, WebSocketTransport } from "@nktkas/hyperliquid";
// ...
function createHandle(): TradeCoreHandle {
  const network = networkConfig;
  const subscriptionClientFactory = (net: typeof networkConfig): SubscriptionClient => {
    const transport = new WebSocketTransport({
      isTestnet: net.getCurrentNetwork() === "testnet",
      // resubscribe: true（默认），断重连自动恢复行情订阅
    });
    return new SubscriptionClient({ transport });
  };

  const bootstrap = new HyperliquidClient({ network });
  const universe = new UniverseService(bootstrap.info);
  bootstrap.dispose();

  const client = new HyperliquidClient({ network, universe, subscriptionClientFactory });
  // ...
}
```

- [ ] **步骤 1.1**：grep `subscriptionClientFactory` 现有用法
  ```bash
  grep -rn "subscriptionClientFactory" apps/web/src packages/trade-core/src
  ```
  预期：仅 trade-core 内部 + HyperliquidClient.test 用到；apps/web 零命中。

- [ ] **步骤 1.2**：改 `TradeCoreProvider`，注入 factory。
  - 关键决策（落 `decisions.md` D-001）：factory 入参用 `NetworkConfig` 实例（与 HyperliquidClient 签名一致）；factory 内部读 `net.getCurrentNetwork()` 决定 isTestnet —— HyperliquidClient 切 network 时会重新调用 factory，自动跟随。

- [ ] **步骤 1.3**：测试。验证：
  - mount 后 `handle.client.subscription` 不抛 NotImplementedError（用 `subscribeMarket` smoke：mock cb，立刻 unsubscribe，断言无 throw）
  - StrictMode 双 mount 只创建一次 SubscriptionClient（lazy init via `useState(() => createHandle())` 已保障）
  - 测试 mock `@nktkas/hyperliquid` 的 `SubscriptionClient` 构造器（用 `vi.mock` + `vi.fn()` 桩），避免真的连 WS

- [ ] **步骤 1.4**：跑测试 PASS
  ```bash
  pnpm -F web exec vitest run apps/web/src/modules/wallet
  ```

- [ ] **步骤 1.5**：提交
  ```bash
  git add apps/web/src/modules/wallet/TradeCoreProvider.tsx apps/web/src/modules/wallet/__tests__/TradeCoreProvider.test.tsx
  git commit -m "feat(phase-3/pr-11): S8b TradeCoreProvider — wire SubscriptionClient factory"
  ```

---

### 任务 2：`useMarketSubscription(coin)` 桥 hook + 测试（TDD）

**文件**：
- 创建：`apps/web/src/modules/perpetuals/hooks/useMarketSubscription.ts`
- 创建：`apps/web/src/modules/perpetuals/hooks/__tests__/useMarketSubscription.test.tsx`

**API 设计**：

```ts
import type { MarketEvent } from "@sigla/trade-core/domain/repositories/SubscriptionRepository";

export interface L2Snapshot {
  readonly bids: ReadonlyArray<{ px: string; sz: string; n: number }>;
  readonly asks: ReadonlyArray<{ px: string; sz: string; n: number }>;
  readonly time: number;
}

export interface TradeEntry {
  readonly px: string;
  readonly sz: string;
  readonly side: "buy" | "sell";
  readonly time: number;
}

export interface MarketSubscriptionState {
  readonly mid: string | undefined;
  readonly l2: L2Snapshot | undefined;
  readonly trades: ReadonlyArray<TradeEntry>;
}

export interface UseMarketSubscriptionResult extends MarketSubscriptionState {
  /** 订阅状态：mount 中调用 subscribeMarket / 切 coin / unmount cleanup */
  readonly isSubscribed: boolean;
}

export function useMarketSubscription(
  coin: string | null,
  options?: { tradesCap?: number },
): UseMarketSubscriptionResult;
```

**实现规则**：
- 单一 `useEffect`（订阅清理是 coding-standards §useEffect 决策树明确允许的场景，注释引一下决策树）
- 内部三状态 slot：`useState<MarketSubscriptionState>` 初始 `{ mid: undefined, l2: undefined, trades: [] }`
- `coin === null` → 不订阅，state 回到初始
- trades 上限 `tradesCap ?? 50`：用 `setState(prev => ({ ...prev, trades: [evt, ...prev.trades].slice(0, cap) }))`
- l2Book 每个事件覆盖（不增量合并；PRD §D1 NktkasSubscriptionRepository 已是 snapshot per push）
- mid 直接覆盖最新值
- cleanup 调返回的 `unsub()`；切 coin 走 effect dep 变化触发 cleanup→重订阅
- `isSubscribed`：mount 后立刻 true，cleanup 时 false

**测试**：

```tsx
// useMarketSubscription.test.tsx 核心 case
describe("useMarketSubscription", () => {
  it("订阅后接收 mid / l2 / trade 事件");
  it("trades 上限默认 50 / 可覆盖");
  it("切 coin 时先调旧 unsub 再用新 coin subscribeMarket");
  it("coin=null 不订阅且 state 是初始空");
  it("unmount 调 unsub 清理");
  it("l2Book 事件覆盖旧 snapshot（不合并）");
});
```

- [ ] **步骤 2.1**：先写测试（mock TradeCoreContext + handle.client.subscription.subscribeMarket = vi.fn 返回 unsub）
- [ ] **步骤 2.2**：跑测试确认 FAIL
- [ ] **步骤 2.3**：写实现
- [ ] **步骤 2.4**：跑测试确认 PASS
- [ ] **步骤 2.5**：提交
  ```bash
  git commit -m "feat(phase-3/pr-11): S8b useMarketSubscription bridge hook + tests"
  ```

---

### 任务 3：派生 hook `useMidPrice` / `useL2Book` / `useRecentTrades`

**文件**：
- 创建：`apps/web/src/modules/perpetuals/hooks/useMidPrice.ts`
- 创建：`apps/web/src/modules/perpetuals/hooks/useL2Book.ts`
- 创建：`apps/web/src/modules/perpetuals/hooks/useRecentTrades.ts`

**实现**（极简，不写独立测试 —— 已被 `useMarketSubscription.test` + 组件渲染测试覆盖）：

```ts
// useMidPrice.ts
export function useMidPrice(coin: string | null): string | undefined {
  return useMarketSubscription(coin).mid;
}
// useL2Book.ts
export function useL2Book(coin: string | null): L2Snapshot | undefined {
  return useMarketSubscription(coin).l2;
}
// useRecentTrades.ts
export function useRecentTrades(coin: string | null): ReadonlyArray<TradeEntry> {
  return useMarketSubscription(coin).trades;
}
```

> ⚠️ 多次调用 `useMarketSubscription(coin)` 会在 D1 内部去 refcount allMids，但每个 hook 都会重复触发 `subscribeMarket` 的 l2Book + trades —— **这是浪费 WS 订阅**。
>
> 决策（落 `decisions.md` D-002）：派生 hook 在本 PR 内**先让所有 child 组件直接调** `useMarketSubscription(coin)` 一次，把整个 slot 通过 `props` 或 Context 下发给 `MarketHeader / OrderBook / RecentTrades` —— 避免重复订阅。派生 hook 暂时不导出，先用 props pass-down。后续若 child 树增长，再引入 module-local Context（`TradeMarketContext`）。

实际任务收敛为：

- [ ] **步骤 3.1**：不创建 `useMidPrice / useL2Book / useRecentTrades` 文件
- [ ] **步骤 3.2**：改 `TradePage.tsx` 在顶层调一次 `useMarketSubscription(coinFromUrl)`，把 `state` 拆 prop 下发到 `<MarketHeader mid={...} lastTrade={trades[0]} />` / `<OrderBook l2={...} market={market} />` / `<RecentTrades trades={...} market={market} />`
- [ ] **步骤 3.3**：在 `decisions.md` 记 D-002

---

### 任务 4：`useMidFreshness(coin)` hook + 测试

**文件**：
- 创建：`apps/web/src/modules/perpetuals/hooks/useMidFreshness.ts`
- 创建：`apps/web/src/modules/perpetuals/hooks/__tests__/useMidFreshness.test.tsx`

**API**：

```ts
export type MidFreshnessLevel = "fresh" | "stale-display" | "stale-limit" | "stale-market" | "no-data";

export interface UseMidFreshnessResult {
  level: MidFreshnessLevel;
  ageMs: number | null;
  px: string | undefined;
}

export function useMidFreshness(coin: string | null): UseMidFreshnessResult;
```

**实现**：
- `useEffect` setInterval 每 1000ms 触发 React state increment（避免读 `universe.getMidFreshness` 时整个组件不刷新）
- 阈值（PRD §D2 / UniverseService 常量）：
  - `ageMs < MID_STALE_MARKET_MS` (5s) → `"fresh"`
  - `< MID_STALE_LIMIT_MS` (30s) → `"stale-market"`（市价单不可下）
  - `< MID_STALE_DISPLAY_MS` (60s) → `"stale-limit"`（限价单不可下）
  - `≥ 60s` → `"stale-display"`（仅灰显）
  - mid 不存在 → `"no-data"`
- 切 coin 时清状态（不再有间隔残留）

> 注：上面 level 排序与 UniverseService 常量含义匹配，但命名映射要小心 —— `MID_STALE_MARKET_MS` 是市价下单接受的最大延迟（5s），超出 = 不可下市价单；`MID_STALE_LIMIT_MS` 同理；`MID_STALE_DISPLAY_MS` 是 UI 显示「灰显」阈值。这里 level 名取**结果方向**（fresh / stale-market = "市价单已 stale" / stale-limit = "限价单也 stale" / stale-display = "UI 也该灰显"）。决策落 D-003。

- [ ] **步骤 4.1**：先写测试（用 `vi.useFakeTimers` + 注入 fake `now` 给 UniverseService）
- [ ] **步骤 4.2**：跑测试 FAIL
- [ ] **步骤 4.3**：写实现
- [ ] **步骤 4.4**：跑测试 PASS
- [ ] **步骤 4.5**：提交
  ```bash
  git commit -m "feat(phase-3/pr-11): S8b useMidFreshness — UI freshness level mapping"
  ```

---

### 任务 5：`MarketHeader` 组件

**文件**：
- 创建：`apps/web/src/modules/perpetuals/components/market/MarketHeader.tsx`
- 创建：`apps/web/src/modules/perpetuals/components/market/__tests__/MarketHeader.test.tsx`

**Props**：

```ts
interface MarketHeaderProps {
  market: PerpMarket;
  mid: string | undefined;       // 来自 useMarketSubscription.mid
  lastTradePx: string | undefined; // trades[0]?.px
  freshness: MidFreshnessLevel;
}
```

**渲染**：
- 左：`{market.displayName}` + `maxLeverage` 角标（如 "50x"）
- 中：`Last` + `market.formatPriceFormatted?? market.formatPrice(lastTradePx)`（如有展示用 formatted 方法则用；否则 fallback `formatPrice`）
  - ⚠️ PerpMarket 当前没有 `formatPriceFormatted` —— 若需要千分位展示，先在 PerpMarket 扩展（trade-core 改动），或本 PR 仅用 `formatPrice` 不带千分位。决策落 D-004：本 PR 不扩 entity，header 用 `formatPrice` 裸值即可（trade UI v1 容忍）；千分位扩展留 S8c 一起做
- 右：`Mid` + `market.formatPrice(mid)` + freshness chip（color：fresh=green / stale-market=yellow / stale-limit=orange / stale-display=gray / no-data=red）

- [ ] **步骤 5.1**：组件实现 + 快照测试（freshness 各 level 显示对应 chip 文字）
- [ ] **步骤 5.2**：提交
  ```bash
  git commit -m "feat(phase-3/pr-11): S8b MarketHeader component"
  ```

---

### 任务 6：`OrderBook` 组件

**文件**：
- 创建：`apps/web/src/modules/perpetuals/components/market/OrderBook.tsx`
- 创建：`apps/web/src/modules/perpetuals/components/market/__tests__/OrderBook.test.tsx`

**Props**：

```ts
interface OrderBookProps {
  market: PerpMarket;
  l2: L2Snapshot | undefined;
  /** 单侧显示档数；默认 12 */
  depth?: number;
}
```

**渲染**：
- 顶部 columns：`Price (USDC) | Size ({coin}) | Total ({coin})`
- asks 从远到近反向排列（最高价在最上），bids 从近到远（最高价在最上）
- 累计 Total：`bids` 从最佳价向下累加 size；`asks` 同理
- 价格：`market.formatPrice(px)` / 量：`market.formatSize(sz)`
- 中间分隔行：`{spread}` = `asks[0].px - bids[0].px`（用 BigNumber，避免 number 算术）→ 委托 `PerpMarket.formatPrice`
- l2 undefined → 显示 12 行骨架占位

**测试**：
- 渲染 12 档每侧
- asks 顺序倒序
- bids 顺序正序
- l2 undefined → 显示骨架
- spread 计算正确（BigNumber 路径）

- [ ] **步骤 6.1**：实现 + 测试
- [ ] **步骤 6.2**：提交
  ```bash
  git commit -m "feat(phase-3/pr-11): S8b OrderBook component — minimal 12-level depth"
  ```

---

### 任务 7：`RecentTrades` 组件

**文件**：
- 创建：`apps/web/src/modules/perpetuals/components/market/RecentTrades.tsx`
- 创建：`apps/web/src/modules/perpetuals/components/market/__tests__/RecentTrades.test.tsx`

**Props**：

```ts
interface RecentTradesProps {
  market: PerpMarket;
  trades: ReadonlyArray<TradeEntry>;
}
```

**渲染**：
- 顶部 columns：`Time | Price (USDC) | Size ({coin})`
- 每行：`HH:mm:ss` (Date(time).toLocaleTimeString 或 `format-iso` —— 不引新 lib，用 native) + price `market.formatPrice(px)` + size `market.formatSize(sz)`，side buy 绿 / sell 红
- trades 空 → 显示 "Waiting for trades…"

- [ ] **步骤 7.1**：实现 + 测试
- [ ] **步骤 7.2**：提交
  ```bash
  git commit -m "feat(phase-3/pr-11): S8b RecentTrades component"
  ```

---

### 任务 8：`TradePage` 接入三栏布局 + 改测试

**文件**：
- 修改：`apps/web/src/modules/perpetuals/pages/TradePage.tsx`
- 修改：`apps/web/src/modules/perpetuals/__tests__/TradePage.test.tsx`

**新布局**：

```tsx
<div className="grid h-[calc(100vh-3.5rem)] grid-cols-[16rem_1fr_20rem]">
  <aside className="overflow-y-auto border-r">
    <SymbolList currentCoin={coinFromUrl} />
  </aside>

  <main className="flex flex-col border-r">
    <MarketHeader
      market={market}
      mid={subState.mid}
      lastTradePx={subState.trades[0]?.px}
      freshness={freshness.level}
    />
    <ChartPlaceholder />
    {/* chart-PR 之后挂 LazyTradingView */}
  </main>

  <aside className="flex flex-col">
    <Tabs defaultValue="orderbook">
      <TabsList><TabsTrigger value="orderbook">Book</TabsTrigger><TabsTrigger value="trades">Trades</TabsTrigger></TabsList>
      <TabsContent value="orderbook">
        <OrderBook market={market} l2={subState.l2} />
      </TabsContent>
      <TabsContent value="trades">
        <RecentTrades market={market} trades={subState.trades} />
      </TabsContent>
    </Tabs>
  </aside>
</div>
```

**guard**：market === undefined 时不挂上面组件（旧 not-available 分支保留）。`useMarketSubscription` 始终用 `coinFromUrl` 调（null 时不订阅）。

**测试增量**：
- 既有 5 测试全保（注意：之前测试不 mock subscribeMarket 会 throw —— **必须**给 fakeHandle 加上 `client.subscription.subscribeMarket = vi.fn(() => () => {})`）
- 新增「切 coin 时旧 unsub 被调 + 新 coin subscribeMarket 被调」
- 新增「OrderBook 渲染当前 coin 的 l2（emit 一个 l2Book event → 断言 askPriceFormatted 显示）」

- [ ] **步骤 8.1**：grep `TradePage` 当前消费者（只有 routes.tsx 一处）
- [ ] **步骤 8.2**：改 TradePage 实现 + 集成 hook
- [ ] **步骤 8.3**：改测试 + 跑通既有 5 case
- [ ] **步骤 8.4**：新增 2 case
- [ ] **步骤 8.5**：提交
  ```bash
  git commit -m "feat(phase-3/pr-11): S8b TradePage 3-column layout — wire MarketHeader/OrderBook/RecentTrades"
  ```

---

### 任务 9：手动 smoke + baseline

- [ ] **步骤 9.1**：跑全量 web 测试
  ```bash
  pnpm -F web test
  ```

- [ ] **步骤 9.2**：跑 baseline
  ```bash
  pnpm typecheck:baseline && pnpm eslint:baseline
  ```
  预期：净减少 / 不增（本 PR 全是新文件 + 删 placeholder）。

- [ ] **步骤 9.3**：dev server 手动验证（**mainnet endpoint 真连 WS**）
  ```bash
  pnpm -F web dev
  ```
  打开 `/zh-CN/trade/ETH-USDC`：
  - OrderBook 渲染若干档 bids / asks，价格随时间跳动
  - RecentTrades 5–10s 内出现新成交（high-vol 时段更快）
  - MarketHeader Last + Mid 都填上，freshness chip = `fresh`
  - 切换到 `/zh-CN/trade/BTC-USDC` → 行情切换无 stale 残留
  - DevTools Network → WS：可见 `wss://api.hyperliquid.xyz/ws` 连接，subscribe 帧含 `l2Book` + `trades` + `allMids`
  - 切 Settings testnet → reload → WS endpoint 换 `wss://api.hyperliquid-testnet.xyz/ws`
  - 关 tab 没有 unhandled rejection / WebSocket 残留连接（DevTools Application → Frames）

- [ ] **步骤 9.4**：若有 runtime crash 但 build OK → 进 `progress.md` 记录，回相应任务修复

---

### 任务 10：完成动作

- [ ] **步骤 10.1**：更新 `docs/exec-plans/tech-debt-tracker.md`
  - TD-006 状态更新：**部分解决**（行情类 components/orderbook + components/recent-trades 老旧架构文件仍 orphan，但被新 `components/market/*` 替代且新 TradePage 不引用；统一在 chart-PR 一并清理）
  - 新加 TD-008：`components/market/OrderBook` v1 不接 `EatingDepthTooltip` / `OrderBookPriceBar` / 累计深度可视化条 → S8c 或独立 polish PR 补
  - 新加 TD-009：TradingView Chart 接入 blocked on D1 SubscriptionRepository 扩展 candles channel + Datafeed adapter；另起 chart-PR

- [ ] **步骤 10.2**：迁移 plan 目录
  ```bash
  git mv docs/exec-plans/active/2026-05-30-pr11-s8b-trade-market-subscriptions docs/exec-plans/completed/2026-05-30-pr11-s8b-trade-market-subscriptions
  ```

- [ ] **步骤 10.3**：`progress.md` 末尾写 `DONE @ 2026-MM-DD`

- [ ] **步骤 10.4**：等大佬决定 push 时机

---

## 验证

- [ ] `pnpm -F web test` 全绿
- [ ] `pnpm typecheck:baseline` 不增错
- [ ] `pnpm eslint:baseline` 不增错
- [ ] 手动 smoke 全过（任务 9.3 清单）
- [ ] WS 真连接（mainnet + testnet 切换）正常
- [ ] 切 coin 时 OrderBook + RecentTrades 完全刷新（无前一 coin 残留）

## 风险与升级条件

- **WS 真连失败 / SDK API 与文档不符**：先查 HL 官方文档（PRD/AGENTS 硬规则），其次查 `_fallback/` parity oracle + spike `FINDINGS.md`；都不解 → 写 spike → FINDINGS → 升级
- **useEffect 二次订阅风暴**：StrictMode 双 mount + 多 child 调 hook → 确认 `useMarketSubscription` 在 TradePage 顶层只调一次（任务 3 D-002 决策）；若验证发现仍重复，加 module-local Context 单点订阅
- **D1 subscribeMarket 的 allMids refcount 在多 coin 切换时泄露 WS**：跑 unmount + reload 多次后检查 DevTools WS 帧；若发现重复 frame，回 NktkasSubscriptionRepository 内部排查 dispose 逻辑
- **TradingView Chart 是否同 PR 接入**：本 PR **不接**（candles channel 缺）；若大佬要求 chart 一并落，需先扩 D1 SubscriptionRepository 接口 + Nktkas 实现 → 升级
- context 超 80% → 写 `handoff.md`，新会话续

## 完成动作

- [ ] 把新发现的技术债追加到 `docs/exec-plans/tech-debt-tracker.md`
- [ ] `git mv docs/exec-plans/active/<task> docs/exec-plans/completed/<task>`
- [ ] 在 `progress.md` 末尾写 "DONE @ <date>"
