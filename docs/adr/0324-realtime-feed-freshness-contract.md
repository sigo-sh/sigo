---
status: accepted
date: 2026-11-17
supersedes: []
amends:
  - 0008-shared-ws-transport-per-context-decode
superseded_by: []
amended_by: []
codified_in: []
---

# 0324. 实时数据新鲜度契约：transport 按 channel 计时，壳必须渲染 stale / lost

Date: 2026-11-17

## Status

Accepted（2026-11-17，SIG-50 代拍板，大佬授权「按最佳实践定、不背历史包袱」）。

- **修订** [ADR-0008](./0008-shared-ws-transport-per-context-decode.md) 的 transport 职责：transport 除 fan-out 外，还记每条 channel 的**活性**（末帧时间、失效、配额）。这是机制，不是领域整形；领域解码仍归各 context。`packages/shared-kernel/CONTEXT.md`「HyperliquidTransport」词条的 _Avoid_ 同步收紧。
- **承** [ADR-0129](./0129-account-read-projection-descends-into-feed-store-headless-hooks-are-not-compute-sites.md)：perps 账户链迁入 `defineAccountFeed`，账户流只剩一套范式。
- **推翻** SIGLA-1443 的「`allDexsClearinghouseState` 纯 WS、无 HTTP 兜底」（代码注释级决定，无 ADR）。

## 背景

代码层面（未做端到端验证，按「潜在」处理）存在陈旧数据当新鲜显示的路径：

1. `HyperliquidTransport.failChannel` 对非瞬时失败删 channel，消费方只 `console.warn`；`allDexsClearinghouseState` 无兜底，持仓冻结到刷新。
2. `useAccountStream` 的健康判据按地址合并：`clearinghouseState`、`openOrders`、`spotState`（经 `subscribeAccountSummary` 用旧 perp 重发）任一帧都 `markTick`。`clearinghouseState` 单独断掉时，另两条 channel 的帧让健康保持为真，5s REST 兜底不启动。
3. `HyperliquidRealtimeRuntime.connection` 在 web / mobile 壳零消费方（只有 `apps/server` 通知源在用）；mobile 未注入 `onlineSignal`。除盘口外，mids / 标记价 / PnL 断线期间照常显示最后一帧。
4. 同一条 `spotState` 由 spot、perps、vaults 各自解码，陈旧判据各不相同。
5. transport 不记订阅配额，vaults 按多地址订阅 user channel。

## HL 协议事实（官方文档）

- 限额按 IP 计：「Maximum of 1000 websocket subscriptions」「Maximum of 10 unique users across user-specific websocket subscriptions」「Maximum of 10 websocket connections」；REST「aggregated weight limit of 1200 per minute」，`clearinghouseState` / `spotClearinghouseState` / `allMids` / `l2Book` 权重 2。<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>
- `clearinghouseState` 的 `dex`「Defaults to the empty string which represents the first perp dex」，一次只查一个 DEX；没有返回全部 DEX 的 info 请求。<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals>
- `allDexsClearinghouseState` 是「Clearinghouse states across all dexs for specific user」；只有 `l2Book`（「pushed on each block that is at least 0.5 since last push」）、`bbo`、`userFundings` 写明推送节奏。<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions>
- 服务端 60s 无消息即断连。<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats>

**文档没写**、需 spike 实测的：`allDexsClearinghouseState` / `allMids` / `activeAssetCtx` / `activeAssetData` / `twapStates` 的推送节奏；「user-specific」的定义；超限时服务端的回包形状；退订后 unique user 名额是否当场释放；多标签页同 IP 的叠加。已实测：`clearinghouseState` / `openOrders` ~5s 周期快照 + 事件推送（`docs/spikes/hyperliquid-builder/account-ws-channels-FINDINGS.md`），`spotState` ~5s 全量（`contexts/spot/src/infrastructure/spotChannels.ts` 注释）。

## 决定

### 1. 三态新鲜度，按 channel 计时

`FeedFreshness = "fresh" | "stale" | "lost"`，kernel 导出类型与 `FreshnessSource`（`subscribe` / `getSnapshot`）。

| 态 | 判据 |
|---|---|
| `fresh` | 连接 `online`，且周期 channel 距末帧 ≤ `staleAfterMs`（事件 channel：订阅已确认） |
| `stale` | 连接 `reconnecting`，或周期 channel 距末帧 > `staleAfterMs`，或已订阅但首帧未到超过 `staleAfterMs` |
| `lost` | 连接 `offline`，或 channel 非瞬时失效 / 被配额拒绝 |

- 选项：A 时钟在 transport、每条 raw channel key 一份；B 时钟在 feed 原语、每个 feed 各算一份。**选 A**。理由：同一 key（如 `spotState:<addr>`）被三个 context 消费时只有一个真相，消掉判据分歧；别的 channel 的帧在结构上续不了命；B 删掉后复杂度在每个 feed 里重现，A 是深模块。
- 节奏表是协议事实，归 kernel `hl-acl`（`channelCadence`）：每种 channel 类型声明 `{ kind: "periodic", cadenceMs }` 或 `{ kind: "event" }`。`staleAfterMs = ceil(2.4 × cadenceMs)`（5s 周期 ⇒ 12s，与现行 `STALE_MS` 一致）。节奏未实测的 channel 先按 `event` 处理，spike 出数后改表。
- 复合读（如账户摘要 = perp + spot）取各输入的**最差态**（`lost` > `stale` > `fresh`）。
- 盘口 `HlOrderBook` 已有 `staleAfterMs` 机制，保留实现，只把对外状态映射成同一个 `FeedFreshness`。

### 2. transport 失效不再静默

非瞬时失效与配额拒绝把该 key 置 `lost` 并经 `FreshnessSource` 发布；消费方不得只 `console.warn`。有 HTTP 兜底的 feed 进入兜底；无兜底的 feed 由壳渲染 `lost`。

### 3. 持仓全集兜底

`allDexsClearinghouseState` 进入 `stale` / `lost` 时，按 `clearinghouseState(user, dex)` 轮询：`dex = ""` 恒在，加上最后一帧里有持仓或挂单保证金的 DEX。冷启动即 `lost`（无任何帧）时只轮询 `""`，其余 DEX 渲染 `lost`。单 DEX 权重 2，5s 一次 ⇒ 24 / 分钟；轮询 DEX 数上限 10（≤ 240 / 分钟，占 IP 预算 20%），超出的 DEX 保持 `lost`。WS 恢复 `fresh` 即停轮询（沿用 `defineAccountFeed` 的互斥落地）。

### 4. 账户流一套范式

perps 账户链（摘要 / 挂单 / 成交 / funding / TWAP 状态）迁入 `defineAccountFeed`；`defineAccountFeed` 补 `append` 模式。删 `useAccountStream` 的健康 store 与 React Query 写缓存；读 hook 变 feed 视图。`AccountFeedStatus.isStreamLive` 由 `freshness` 取代。spot / perps / vaults 各自解码 `spotState` 维持（ADR-0008 按 context 解码），但新鲜度共用同一个 key 的时钟。

### 5. 订阅配额

transport 计数：总订阅数（上限 1000）与带 `user` 参数的 channel 涉及的 unique user（上限 10）。新订阅会越限时拒绝，返回类型化错误 `SubscriptionQuotaExceeded`，该 key 置 `lost` 并上报（壳的错误上报通道）。上限是**每 IP**，transport 只能看见本连接，故本地上限取文档值不打折；多标签页叠加的风险由 spike 定量后再定是否打折。vaults 多地址订阅（`VaultAccountStateRepository.subscribe`）逐地址申请名额，拿不到名额的地址走 HTTP 轮询并照常标新鲜度。

### 6. 连接态接回 UI

mobile 注入 `onlineSignal`：`@react-native-community/netinfo` 的 `isInternetReachable` + `AppState`（后台 ⇒ 视作 offline，回前台先 `reconnecting` 直到首帧）。两壳都渲染全局连接指示与各数据块的 stale / lost 态；视觉表达走设计稿流程，设计问题归大佬。

### 7. stale 时禁用依赖预填

依赖数据非 `fresh` 时，headless controller 不提供预填输入：限价 mid 预填（传 `undefined`，复用 `orderTicketPriceDefault` 现有「mid 未到挂起」分支，不改 order-ticket 文件）、按可用保证金 / 余额的百分比与 Max 下单量、点盘口填价。**不拦提交**：HL 是权威源，过期参数由 HL 拒单。

## 后果

- transport 多一份每 key 状态与一张节奏表；`CONTEXT.md` 的 _Avoid_ 改为「领域解码与领域判断（如 mid 合法性）不进 transport」。
- 账户读 hook 的形状变化，壳侧消费方随迁移批次改。
- 新增两条 spike 依赖：节奏表的空格与配额行为。
- 与 SIG-49（trading-kernel 迁移、单例注入、包根门机检）共用 `packages/shared-kernel/src/{hl-acl,feeds}/index.ts` 与两壳 boot 文件；本 ADR 的新增导出须满足 SIG-49 的包根门规则（只出 hook / provider / 类型）。
