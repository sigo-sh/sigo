---
status: accepted
date: 2026-06-19
supersedes: []
amends:
  - 0030-spot-realtime-data-ws-migration
superseded_by: []
amended_by: []
codified_in: []
---

# 实时 feed 的 context-neutral 机制下沉 shared-kernel（下沉机制不下沉状态）

## Status

accepted（2026-06-19，`/improve-codebase-architecture` + `/grilling` 会话产出）

扩展 ADR-0008（amendment「中立原语进 kernel」）与 ADR-0015（行情层分层）；接续 ADR-0030（`CoinFeed` 提升 kernel）；amend ADR-0030 的 `SpotMidsFeed` `@` filter 细节。

## 决策

实时 feed 的 **context-neutral 机制**全部收进 `@sigla/shared-kernel`，各 context 只保留自己的 **channel decode + 读取层 selector** 当 thin adapter。下沉清单：

| 机制 | 落点 | 原状（重复处） |
|---|---|---|
| rAF 合帧器 `createRafLatest` / `createRafAppend` | `shared-kernel/src/feeds/` | perps 各一份；spot 本地复制 `createRafAppend` + 内联 rAF-latest |
| `MidsFeed`（allMids refcount + rAF-latest + zustand store） | `shared-kernel/src/feeds/MidsFeed.ts` | perps `MidsFeed` + spot `SpotMidsFeed` 骨架同构 |
| `wireOpenOrdersReconcile`（openOrders 快照 → `session.reconcile` 接线） | `shared-kernel/src/feeds/wireOpenOrdersReconcile.ts` | perps `wireOrderSessionReconcile` + spot 同名 95% 同构 |
| `Cloid` VO + `CloidGenerator` 端口 + `createCryptoCloidGenerator` | `shared-kernel/src/cloid/` | perps/spot 各 OrderSession 内重复定义 + generator 逐字重复 |

`reconcile` 经两个**结构化端口**解耦具体类型——`OpenOrdersSource`（perps/spot `SubscriptionRepository` 天然满足）+ `ReconcilableSession`（`OrderSession`/`SpotOrderSession` 天然满足），零适配代码。

### 核心原则：下沉「机制」，不下沉「状态」

- **机制（类 / 函数）下沉 kernel**：一份零知识实现，perps/spot/outcome 共用。
- **状态（实例）仍 per-context**：`MidsFeed` 实例由各 context 的 runtime 各建一个，**守 ADR-0008「mid freshness 各 context 各持一份」**。
- **明确否决「全 app 单一 MidsFeed 实例」**：见下「为什么」。

### `MidsFeed` 存全量 map，移除 spot 的 `@` filter

共享 `MidsFeed` **零参数**，store 忠实缓存 `allMids` 全量 map（perps 裸 coin + spot `@{index}` + outcome key 同存），对齐 ADR-0008 transport「零领域整形」。各 context 按自己的 key **精确取值**（`mids[coin]` / `mids[wsCoin]`），混入的他类 key 自然不被取到。

这 **amend 了 ADR-0030**：原 `SpotMidsFeed` 在写侧 filter `@` 前缀只存 spot 子集。该 filter **无功能目的**——消费方一律按 wsCoin 精确取值，filter 后的 map 与全量 map 取值结果一字不差，filter 唯一效果（修剪 store）无消费方可见收益。移除后反而更彻底贯彻 ADR-0030 自己的「feed 零注入」理想（写侧不再 hardcode 任何 context 专属判断）。

## 为什么（real trade-off）

ADR-0008 amendment 立的判据：解码是否需要「哪些 key/字段是本 context 的」领域判断——需要 → 留 context；不需要（纯机械）→ 进 kernel。本轮下沉的四类**全部是纯机制**：rAF 合帧是定时器、`MidsFeed`/`CoinFeed` 是 refcount+store 骨架、`Cloid` 是协议 VO、reconcile 接线是「收集快照 cloid 喂 session」的通用胶水——**零 context 领域判断**。它们被 copy-paste 是历史，不是边界：ADR-0030 已把 `CoinFeed` 下沉立了先例，本轮补齐其余。

**为什么否决「全 app 单一 MidsFeed 实例」**（最深但过界）：单实例确能消「两份全量 map 拷贝」，但——

1. **撞 ADR-0008**：line 51「mid freshness 各 context 各持一份」是刻意的 context 隔离（spot store 重置扰动不到 perps、生命周期 per-context 简单），不是历史包袱。
2. **收益边际、代价实在**：allMids 不大，两份 store 拷贝运行时无痛点（纯概念性重复）；单实例却要引入 kernel 级有状态 singleton、跨 context refcount 生命周期耦合、「谁拥有实例」归属问题。
3. **「一个 adapter = 假 seam」**：现无任何「必须全 app 一份 mids 实例」的需求，YAGNI。

故只下沉机制（消 copy-paste）、不下沉状态（守隔离）——这条分界让本候选既消重又不破任何已立不变量。

**为什么 `reconcile` 接线进 kernel 但不变量逻辑留 context**：`wireOpenOrdersReconcile` 是「订 openOrders → 收集 cloid → 调 `session.reconcile`」的通用接线（机制级，同 `CoinFeed`）；真正的对账**不变量**（已 ack 单出清、pending 不受快照管辖）在各 `OrderSession.reconcile` 内（领域级）。ADR-0008「reconcile 是领域级、不写进 transport」说的是**不变量逻辑**，不含这层 context-neutral 接线胶水——二者不矛盾。

## Consequences

- `@sigla/shared-kernel` 新增 published 导出：`createRafLatest`/`createRafAppend`（+ `RafLatest`/`RafAppend` 类型）、`MidsFeed`（+ `AllMids`/`MidsState`/`SubscribeAllMids`）、`wireOpenOrdersReconcile`（+ `OpenOrdersSource`/`ReconcilableSession`/`OpenOrderLike`）、`createCryptoCloidGenerator`（+ `Cloid`/`CloidGenerator`）。新增 `feeds/index.ts` barrel + `cloid/` 目录。
- `Cloid`/`CloidGenerator` 从 perps `OrderSession` / spot `SpotOrderSession` 删除，全量改 import 自 kernel（不留 re-export）。
- 删除：perps `rafLatest.ts`/`rafAppend.ts`/`MidsFeed.ts`/`cloidGenerator.ts`/`orderSessionReconcile.ts`；spot `SpotMidsFeed.ts`/`spotCloidGenerator.ts`/`spotOrderSessionReconcile.ts` + `spotMarketDataFeeds.ts` 内本地 `createRafAppend`/内联 rAF/手搓 refcount（改用 kernel `CoinFeed` + 合帧器）。
- spot `MidsFeed` 消费方（`useSpotMid`/`useSpotBalances`）不变（本就按 `mids[wsCoin]` 取值），`@` filter 删除对其透明。
- 测试：机制单测进 kernel（`feeds/` 下 rafLatest/rafAppend/MidsFeed/CoinFeed/wireOpenOrdersReconcile + `cloid/cryptoCloidGenerator`，共 6 文件），顺带补齐既有缺口 `CoinFeed.test.ts`；各 context 删机制重复测试、保留 flow 测试（context 的 decode + 经共享底座的接线装配）。
- 后续新 context（outcome 写路径 / vaults / staking）的实时 feed **直接继承 kernel 底座**，不再 copy-paste。
