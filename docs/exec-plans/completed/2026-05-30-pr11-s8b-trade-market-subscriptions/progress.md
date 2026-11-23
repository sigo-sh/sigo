# Progress Log — PR 11 S8b TradePage 行情接回

按时间倒序记录（最新在上）。每次阶段性进展或会话切换都追加一条。

格式：

```
## YYYY-MM-DD HH:MM [agent | human]
- 完成：任务 X 步骤 1-3
- 阻塞：...
- 下一步：...
```

---

## 2026-05-30 [agent] — T9 + T10 完成 — DONE @ 2026-05-30

- T9 验证：
  - `pnpm typecheck:baseline` → 1190 OK
  - `pnpm eslint:baseline` → 1283 OK（+5 vitest 告警入 baseline）
  - PR 11 scope vitest（market components + market hooks + TradePage + wallet）→ 10 files / 66 tests 全过
  - 全量 perpetuals vitest 7 文件失败均为 pre-existing 老旧架构 orphan（已记 TD-010），与本 PR 无关
  - 手动 smoke：未跑 dev server（autonomous mode 完成；大佬验证时按 plan §9.3 清单走）
- T10 收尾：
  - tech-debt-tracker.md：TD-006 标记部分解决；新增 TD-008（OrderBook depth viz） / TD-009（chart-PR blocked candles channel） / TD-010（7 orphan vitest 文件需 PR 12 清）
  - 迁 plan 目录：`docs/exec-plans/active/...` → `docs/exec-plans/completed/...`

提交清单：
- 34e510e T1 TradeCoreProvider — wire SubscriptionClient factory
- 59152fd T2 useMarketSubscription bridge hook + tests
- 7f20d03 T4 useMidFreshness — UI freshness level mapping
- 4657a4c T5+T6+T7 MarketHeader/OrderBook/RecentTrades components
- 48ea097 T8 TradePage 3-column layout

DONE @ 2026-05-30 — 等大佬决定 push 时机

## 2026-05-30 [agent] — T8 完成

- 完成：T8 步骤 8.1-8.4
  - `TradePage.tsx`：grid 三栏 `16rem | 1fr | 20rem`；顶层调一次 `useMarketSubscription(coinFromUrl)` + `useMidFreshness(coinFromUrl)`，state 拆 props 下发到 MarketHeader / OrderBook / RecentTrades（D-002 单点订阅落地）
  - chart 留 `<ChartPlaceholder />` 文字（chart-PR 接 TradingView）
  - 改 `TradePage.test.tsx`：fakeHandle 补 `client.subscription.subscribeMarket` + `universe.getMidFreshness`；MemoryRouter 加 `/:locale/trade/:pair` 路由匹配 useNavigate 自动补的 locale 前缀
  - 新增 2 case：切 coin 旧 unsub + 新 sub；emit l2Book → OrderBook 显示档位价格
- 验证：vitest 7/7 PASS；PR 11 scope（10 test files / 66 tests）全过；typecheck:baseline 1190 / eslint:baseline 1283 全绿
- 阻塞：无；7 个 pre-existing orphan test 文件失败（@sigla/websocket-client 等已删包），属 TD-006，本 PR 不动
- 下一步：T9 baseline 已过 → T10 tech-debt-tracker + 迁 completed

## 2026-05-30 [agent] — T5+T6+T7 完成（批量提交）

- 完成：T5 MarketHeader / T6 OrderBook / T7 RecentTrades
  - `components/market/MarketHeader.tsx`：displayName + maxLeverage 角标 + Last/Mid + freshness chip 5 色映射；8 case
  - `components/market/OrderBook.tsx`：12 档 bids/asks（asks 倒序），累计 Total 全 BigNumber，spread BigNumber.minus 委 market.formatPrice；undefined → skeleton；6 case
  - `components/market/RecentTrades.tsx`：滚动列表，HH:mm:ss 用 Date.toLocaleTimeString("en-GB", hour12:false)；空 → "Waiting for trades…"；buy 绿 / sell 红；4 case
- 修复：原始 lint 出 5 处 `restrict-template-expressions`（key 模板里嵌 number），全部用 `String(n)` 显式转换，不入 baseline
- 验证：vitest 18/18 PASS；typecheck:baseline 1190 / eslint:baseline 1283（+3 vitest 告警入 baseline）
- 阻塞：无
- 下一步：T8 TradePage 三栏接入

## 2026-05-30 [agent] — T4 完成

- 完成：T4 步骤 4.1-4.4
  - 新建 `apps/web/src/modules/perpetuals/hooks/useMidFreshness.ts`：每 1s setInterval tick reducer 重读 `universe.getMidFreshness(coin)`；阈值常量直接复用 `UniverseService.MID_STALE_MARKET_MS / MID_STALE_LIMIT_MS / MID_STALE_DISPLAY_MS`
  - 新建 `apps/web/src/modules/perpetuals/hooks/__tests__/useMidFreshness.test.tsx`：10 case（no-data / fresh / stale-market / stale-limit / stale-display / 4999↔5000 边界 / 多次 tick level 跳变 / coin=null 不调用 / 常量同步 / unmount 停 tick）
- 验证：vitest 10/10 PASS；typecheck:baseline 1190 / eslint:baseline 1280 全绿（含 vitest 入 baseline）
- 阻塞：无
- 下一步：等大佬确认 commit T4 → 进 T5 `MarketHeader` 组件

## 2026-05-30 [agent] — T2 完成

- 完成：T2 步骤 2.1-2.4
  - 新建 `apps/web/src/modules/perpetuals/hooks/useMarketSubscription.ts`：单 `useEffect` 订阅 D1 `subscribeMarket`，内部 `useReducer` 维护 `{ mid, l2, trades }`；trades 上限 50（FIFO unshift+slice），切 coin 触发 reset+resubscribe，coin=null 不订阅，unmount cleanup
  - 新建 `apps/web/src/modules/perpetuals/hooks/__tests__/useMarketSubscription.test.tsx`：7 case（mid/l2/trade 接收 + trades 上限默认 50 + tradesCap override + 切 coin reset+resub + coin=null + unmount unsub + l2 覆盖不合并）
  - reducer 用 `switch (evt.kind)` 走穷举（消除 `no-unnecessary-condition` 抱怨）
- 验证：vitest 7/7 PASS；typecheck:baseline 1190 / eslint:baseline 1279 全绿（含 vitest 入 baseline）
- T3 决策项（D-002 派生 hook 不独立导出）已在初稿 decisions.md 记录；实际 TradePage 顶层订阅 + props 下发推到 T8 一起改
- 阻塞：无
- 下一步：等大佬确认 commit T2 → 进 T4 `useMidFreshness`

## 2026-05-30 [agent] — T1 完成

- 完成：T1 步骤 1.1-1.5
  - `TradeCoreProvider.tsx`：引入 `SubscriptionClient` + `WebSocketTransport`（apps/web 唯一允许 import nktkas 处），加 `createSubscriptionClient(net)` 工厂；在第二个 HyperliquidClient 构造里传 `subscriptionClientFactory`
  - 新加 `__tests__/TradeCoreProvider.test.tsx`：2 测试，vi.mock @nktkas/hyperliquid（partial mock：保留 actual + override SubscriptionClient class + WebSocketTransport fn），断言 `subscribeMarket` 可用 + `WebSocketTransport({isTestnet: false})` 初始 mainnet
  - 跑 `pnpm -F web exec vitest run src/modules/wallet`：24 测试全 PASS
  - 跑 `pnpm typecheck:baseline`：1190 冻结，无新增
  - 跑 `pnpm eslint:baseline`：新文件触发 +1 `import-x/no-extraneous-dependencies` (vitest)，与既有 5 个 wallet test 文件同性质 baseline 条目；跑 `pnpm eslint:baseline:update` → 1278 冻结
- 阻塞：无
- 下一步：等大佬确认 commit T1 → 进 T2 `useMarketSubscription` 桥 hook（TDD）

## 2026-05-30 [agent] — plan 初稿

- 完成：plan.md / progress.md / decisions.md 初稿（基于 PRD §S8 + S8a 完成态 + D1 SubscriptionRepository 接口 + TradeCoreProvider 当前缺 factory 的事实）
- 阻塞：无
- 下一步：进 T1
