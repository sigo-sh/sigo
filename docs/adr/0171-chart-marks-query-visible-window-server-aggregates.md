---
status: accepted
date: 2026-10-10
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 成交 marker 按可见窗口异步查询，聚合与原值由 HL 权威源提供

Status: accepted（2026-10-10，SIGLA-1208）；仅 supersede [ADR-0017](./0017-perps-chart-overlays-readonly-projection.md) 的「同步数组 props → ref」及「客户端按 oid 聚合」两条。其余中立 presentation / marks 与 lines 分治、领域边界不变。

## 背景

客户端按 oid 聚合会混并跨 bar 的 resting fills，组首 dir 受倒序影响；自算 VWAP 再按 tick 舍入丢失 HL 聚合价格。同步 getMarks 在账户历史尚未到时先回空，再靠数组变化 refresh，造成视口与网络的时序耦合。

## 决策

- TV 每次 getMarks(from,to) 通过 widget 的中立 callback `onRequestTradeMarkers` 异步请求。widget 只映射 vendor shape / resolution 时间，绝不自取 HL。`tradeMarkersVersion` 表示身份、市场、显示偏好、语言与 WS 失效代次；刷新先 clearMarks 再 refreshMarks。
- perps / spot infrastructure 经 SDK 调 `userFillsByTime`，毫秒 inclusive 窗口与 `aggregateByTime:true`，分别按 coin / SpotMarket.hlCoin 过滤。一条返回成交对应一 marker；tooltip 使用实体保存的 dir / sz / px 原串，不聚合、不算 VWAP、不做 tick 舍入。壳用 Lingui 模板 `{dir}: {size} at {price}`。
- published headless 提供窗口 query options 与投影，壳 hook 调 fetchQuery。RQ 缓存 DTO，key 只有 context / address / coin / network / from / to 原语（ADR-0169）；实体投影在 infrastructure 按 DTO 引用记忆化。连续相同窗口复用；当前 coin WS burst 300ms debounce 后刷新。WS snapshot、重连、退订均失效旧窗口，未完成查询取消；userFillsByTime 沿用 transport 的敏感读豁免，避免 1s 成功响应短缓存遮住新成交。
- 每次 getMarks callback 恰一次，包括失败与过期请求；失败返回空并记录上下文。合法并发增量窗口各自回调；旧地址 / coin / resolution / widget 生命周期结果返回空，不能回灌新图表。vendor 会把空回调的区间也合并到 loadedRange，因此过期请求结束后在下一任务重新 clear / refresh 当前仍存活的 widget，避免旧区间遮住新周期的近期成交。
- marker 时间按当前 HL interval 对齐 UTC bar 起点，展示时区不能搬动日线午夜。W/M 原始 candle 锚点的 spike 与实际 vendor 验证见 `.scratch/sigla-1208/`。

## 限制与出处

HL 单次最多 2000 fills、只提供最近 10000；本票不增加分页，不改 mobile、配色或尺寸。spot `sz="4.0"` 保留尾零，原串优先于旧截图中的 `4`。

- [HL fills by time](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills-by-time)
- [TV getMarks](https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.IDatafeedChartApi/#getmarks)
- [TV Datafeed API（D/W/M bar 使用 UTC 00:00）](https://www.tradingview.com/charting-library-docs/latest/connecting_data/Datafeed-API/)
