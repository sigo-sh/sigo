---
status: accepted
date: 2026-09-28
supersedes: []
amends:
  - 0107-perps-universe-spans-perp-dex-multiverse
  - 0142-market-selector-package-and-asset-class-facets
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0152: 全市场 asset ctx 改走 WS 批量订阅，Portfolio 只订持仓 coin

## 状态

Accepted（2026-09-28，大佬在 [SIGLA-894](https://linear.app/forsigner/issue/SIGLA-894) 的分诊 grilling 中裁定）。

**部分 supersede** [ADR-0107](./0107-perps-universe-spans-perp-dex-multiverse.md)「代价是订阅面变宽」一段中「ctx 拉取走 React Query」，以及「批量 ctx 端点不存在」这条前提；也 supersede [ADR-0142](./0142-market-selector-package-and-asset-class-facets.md) §4 中「逐可发现 dex 取 ctx」的取数方式。可发现 Perp Dex 作为**展示集合**的判据不变，只是不再用来框定取数集合。

## 背景

全市场 ctx 靠 React Query 每 10s 轮询：主 dex 1 份 `metaAndAssetCtxs`，加上每个可发现 HIP-3 dex 各 1 份（mainnet 目前 4 个）。每份响应都带完整的 meta，而 meta 几乎不变，拉它只是为了按下标拿 coin 名。mainnet 每 10s 约 159KB，其中约 40% 是 meta。Portfolio 同样订阅这份全市场 ctx，但实际只用持仓 coin 的 `markPx`；而且只覆盖主 dex，HIP-3 持仓拿不到 markPx，PnL 显示为 `—`。

ADR-0107 认定批量 ctx 端点不存在。这个结论只对 HTTP 成立：`allPerpMetasAndAssetCtxs` 实测返回 deserialize 错误。官方 WS 文档另外列了 `allDexsAssetCtxs` 和 `fastAssetCtxs` 两个订阅（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions>），SDK 0.33.1 两个都支持。实测见 [`docs/spikes/hl-batch-asset-ctxs/FINDINGS.md`](../spikes/hl-batch-asset-ctxs/FINDINGS.md)：

- `allDexsAssetCtxs` 约每 15s 推一次**全量**快照，覆盖全部 dex。mainnet 每帧 117KB，testnet 每帧 182KB。订阅后约 190ms 收到首帧。
- 每个 dex 的 ctx 数组长度与 `allPerpMetas` 对应 universe 的长度逐一相等，可以按下标 join。
- wire 字段是**字符串**，形状与 HTTP `metaAndAssetCtxs` 的 ctx 一致，另外多出 `premium` / `impactPxs` / `dayBaseVlm`。文档写的 `number` 与实际不符，不能按文档类型解码。

## 决策

### 决策 1：全市场表用 `allDexsAssetCtxs` 单订阅，删掉逐 dex 轮询

- perps 的 infrastructure 层新增 `allDexsAssetCtxs` channel。它经共享 WS transport 订阅（ADR-0008：全应用一条连接），并包装成一个常量 key 的 `latest` feed，复用 `defineCoinFeed` 的 RAF 合帧和零引用宽限期。
- `useAllAssetCtxs(demand)` 名字不变，语义扩展为**全部 perp dex** 的 coin → `AssetCtx`。只有 `demand.data === true` 时才 retain。失焦后退订，但保留最后一份快照（ADR-0130、ADR-0149）。
- 首帧够快，不需要 HTTP 首屏兜底。断线后的重连和重订阅由 transport 负责，不加 HTTP 降级。
- 逐 dex 取数路径删除：`useDiscoverablePerpDexAssetCtxs`、`useAssetCtxsForDexes`，以及 repository 上的 `getAssetCtxsForDexes`。两壳的市场表改为只消费一份 Map；可发现性过滤原本就在行级，不受影响。

### 决策 2：meta 与 ctx 分离，按下标 join，错位时丢帧

- meta 只取 `allPerpMetas` 的现有缓存（ADR-0107 TTL 60s）。ctx 帧与 universe 按 dex 名和下标 join。
- 某个 dex 的 ctx 长度与缓存 universe 的长度不一致时（新上币，缓存和推送帧之间有时间差），**丢弃该 dex 本帧的 ctx，并重取 `allPerpMetas`**。其他 dex 照常 join。绝不按错位的下标 join，否则价格会挂到错的币上。
- 错位持续期间按退避重取 `allPerpMetas`（5s 起翻倍，封顶 60s），直到对齐；重取仍回旧表或失败都不算终止，失焦即停（SIGLA-911）。只重取一次不够：HL 两侧的一致性时间差官方文档没有说明，重取那一刻仍可能拿到旧表。

### 决策 3：跨帧保持 identity

WS 推送不经过 React Query 的结构共享。解码后按 coin 比较 wire 字段：全部相等就复用上一帧的 `AssetCtx` 对象；整帧没有任何 coin 变化时，Map 也保持同一引用。ADR-0151 的增量行缓存依赖这一点才能命中。

### 决策 4：Portfolio 只订持仓 coin 的 `activeAssetCtx`

perps 包根新增 `useMarkPrices(coins, demand)`：逐 coin retain 现有的 `activeAssetCtx` feed，返回 `ReadonlyMap<coin, markPx>`。内容不变时引用也不变。Portfolio 的持仓投影改用它，不再订阅全市场 ctx，同时覆盖 HIP-3 持仓。

## 取舍

- **接受：刷新从 10s 变成约 15s。** 市场表的排序和展示对这个间隔不敏感。需要实时价格的地方（交易页行情条、持仓行）本来就走 `activeAssetCtx`。
- **接受：testnet 流量反而更高**（268 个 dex，每 10s 约 121KB，现行约 116KB）。生产环境看 mainnet，mainnet 流量约减半，请求数从 5 降到 0。
- **否决：市场表用 `fastAssetCtxs`。** 它只有 `markPx` / `midPx`，成交量、funding、OI 仍要轮询，一行数据要从两个源拼。它还是 raw DEFLATE 压缩，Hermes 要引入 inflate 依赖；约 1s 的推送频率也需要额外节流。
- **否决：Portfolio 共用 `allDexsAssetCtxs`。** 只为几个持仓去收全量 117KB/15s，而且 15s 对持仓 PnL 偏慢。
- **否决：继续 HTTP 轮询、只做 identity 保持。** HTTP 端点必然带 meta，流量省不下来。

## 后果

- `useAllAssetCtxs` 覆盖全部 dex，web FavoriteBar 这类调用方不用改就能拿到 HIP-3 ctx。
- `PerpsInfoRepository.getAllAssetCtxs`（HTTP）暂时保留，因为 `contexts/perps/scripts` 下的诊断脚本还在用。
- 验收口径以 SIGLA-894 的 agent brief 为准。
