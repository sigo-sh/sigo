---
status: accepted
date: 2026-06-19
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0031-realtime-feed-mechanism-in-shared-kernel
codified_in: []
---

# Spot 实时数据全面迁移至 WebSocket

## Status

accepted（2026-06-19，`/grill-with-docs` 会话产出）

## 决策

将 spot context 的三类数据源从 HTTP 轮询全面迁移至 WebSocket，同时把 `CoinFeed` 基础设施原语提升至 `@sigla/shared-kernel`：

| 数据 | 旧方案 | 新方案 | 归属层（ADR-0015） |
|---|---|---|---|
| spot mid 价格（USDC Value 用） | `spotMetaAndAssetCtxs` HTTP 10s | `allMids` WS → `SpotMidsFeed` | 行情层 zustand |
| spot 余额数量 | `spotClearinghouseState` HTTP 5s | `spotClearinghouseState` WS → `setQueryData` | React Query（账户层） |
| SpotTicker（markPx/24h/vol/marketCap） | `spotMetaAndAssetCtxs` HTTP 10s | `activeSpotAssetCtx` WS → `SpotAssetCtxFeed` | 行情层 zustand per-coin |

`spotMetaAndAssetCtxs` 降级为**市场元数据**专用：60s 低频 HTTP 轮询，只取 `SpotMarket[]`（`tokenIdx` / `wsCoin` / `szDecimals` / `quote`），midPx 字段丢弃不用。

## 关键设计决策

### SpotMidsFeed：store key = wsCoin，翻译留 React 层

store 存 `{ mids: Record<wsCoin, midPx> }`，过滤条件为 allMids key 以 `@` 开头（HL 协议稳定特征，spot market = `@{index}`，perps = 裸 coin name）。

feed 内部**零映射注入**——`balance.token → market.wsCoin` 的翻译在 React hook（`useSpotBalances`）用 `SpotMarket[]` 完成：
```
balance.token（tokenIdx，唯一）
  → markets.find(m => m.tokenIdx === balance.token && m.quote === "USDC")
  → market.wsCoin
  → SpotMidsFeed.store.mids[market.wsCoin]
```

背景：`spotMetaAndAssetCtxs` 的 `universe` 中同一 base token 可对应多个 market（testnet HYPE 出现 20 次，均为同一 tokenIdx=1105，但配不同 quote）。因此 coin name 和 pairName 均**非唯一**——唯一 key 是 `tokenIdx`（token 维度）或 `wsCoin`（market 维度）。

### SpotAssetCtxFeed：CoinFeed<SpotAssetCtxState>，key = wsCoin

`activeSpotAssetCtx` 是 per-coin 订阅，天然适配 `CoinFeed` 的 retain/release 模型。key 选 `wsCoin` 而非 coin name，因为同一 coin name 可对应多个 market（如 HYPE/USDC 和 HYPE/TZERO）。

UI hook：`useSpotTicker(market: SpotMarket)` → `feed.retain(market.wsCoin)`，隐藏协议 key 细节。

### spot 余额：WS 推 setQueryData，HTTP 降为 fallback

`useSpotBalances` hook 内同时持有两路：
1. `useEffect` 订阅 `spotClearinghouseState` WS → `queryClient.setQueryData(["spot","balances",address], raw)`（主路径）
2. `useQuery` HTTP 轮询 30s（WS 断线 fallback，保留 RQ 的失效/重试/devtools 生态）

账户数据不进行情层 store，原因：频率低（余额变化是秒级事件）、需要 RQ 的 `enabled` / 断线重拉能力，且「凡 WS 皆行情层」是错误归类——**频率和身份**才是 ADR-0015 的判据，传输方式不是。

### WS channel 选型：细 channel 胜出

选 `spotClearinghouseState`（spot 专属），不选 `webData3`（聚合）。
理由：窄契约优于胖聚合——`webData3` 是没有能力维护多连接的客户端的补丁，`HyperliquidTransport` refcount fan-out 让「两个订阅」和「一个订阅」连接成本相同；聚合 channel 的 schema 风险和 context 边界破坏（spot context 需解析 perp 字段才能跳过）不可接受。

### CoinFeed 提升至 shared-kernel

`CoinFeed<S>`（per-coin keyed store 注册表，refcount + zustand vanilla）零领域知识，符合 ADR-0008 amendment「中立原语进 kernel」判据。perps 和 spot 均从 `@sigla/shared-kernel` import，不重复实现。

## 为什么（real trade-off）

**为什么换 WS**：`spotMetaAndAssetCtxs` midPx 最多 10s 旧，导致余额 USDC Value 与官方 app 有可感知差距；同时该接口 `ctxs` 数组以 `u.index` 稀疏索引而非迭代位置索引，直接导致 HYPE 使用 AGAIN 价格的 index 对齐 bug（已修复，见 `rawCtxs[i]` → `rawCtxs[u.index]`）。WS 从根本上消除这类轮询延迟和索引错配风险。

**为什么不把 SpotMidsFeed 做成 tokenIdx → midPx**：需要在 feed 构造时注入 token→wsCoin 映射，且映射随 60s 元数据刷新动态变化——这让一个无状态行情原语变成有外部依赖的有状态组件。翻译职责放 React 层（已有 markets 数据）更内聚，feed 保持零注入。

**为什么不用 activeSpotAssetCtx 同时解决 mid price + SpotTicker**：Balances 面板同时展示多个 token（4~10 个），若为每个 token 单独订阅 `activeSpotAssetCtx` 则订阅数不固定且随账户持仓变动；`allMids` 单订阅覆盖全市场，天然适合「多 coin 批量查价」场景。SpotTicker 是当前活跃市场单 coin 视图，per-coin 订阅正好。

## Consequences

- `SpotMarket` 实体新增 `tokenIdx: number` 字段（来自 `meta.tokens` 下标）
- `SpotSubscriptionRepository` 新增 `subscribeSpotClearinghouseState(addr, cb)` 方法
- `SpotSubscriptionRepository` 新增 `subscribeAllMids(cb)` 方法（与 perps 同 transport channel，refcount 保证单条 WS 订阅）
- `SpotInfoRepository.getSpotMarketsAndCtxs()` 返回值去掉 `ctxs`（midPx 不再从 HTTP 取），只返回 `markets`；调用方 `refetchInterval` 从 10s 改 60s
- `spotRuntime` 新增 `midsFeed: SpotMidsFeed` 和 `assetCtxFeed: SpotAssetCtxFeed`
- `@sigla/shared-kernel` 新增 `CoinFeed` 导出；perps 的 `CoinFeed.ts` 改为从 kernel import
- `useSpotBalances` 重构：加 WS effect + `setQueryData`，`getMidPx` 改走 `SpotMidsFeed` + market 翻译
- `useSpotMarketsAndCtxs` 重命名为 `useSpotMarkets`（不再有 ctxs），`refetchInterval` 60s
