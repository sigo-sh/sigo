# SIG-193 连续 1m 行情归档

## 采集与盘中检查

- production 在已有的 HL WebSocket 上为每个主 DEX 永续加订 1m。订阅覆盖整根且收盘已过 5 秒时，取该根最后一次推送。两笔成交之间缺推送的分钟用前收平推，成交量为 `"0.0"`，`n = 0`。静默超过两根、重连、刚订阅或解码失败时走 REST。无成交的尾部等后续成交让 HL 确认。 [HL WebSocket 订阅](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions#data-type-definitions) · [15m 零成交实测](../strategy-ws-candles/FINDINGS.md)
- 首轮与新币都从 `candleSnapshot` 可取的最近 5000 根已收盘数据起步。恢复时从连续序列游标之后补抓。超出窗口的缺口记 `archive_gap_unrecoverable`，日志带 `interval: "1m"`，保留后续可用数据。 [HL Candle snapshot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot)
- production 的盘中检查在收盘后 5 秒优先读 SQLite 缓冲。缺覆盖的币沿用 REST / allMids，活跃主 DEX 币的原生 REST 行也收进同一份缓冲。allMids 合成行留在本地，已收下的归档行始终优先。staging 继续在 +2 秒用本地数据做检查。迁移 6 为 `minute_candles` 加 `n`，保留旧本地分钟供盘中检查，并用新游标建立连续归档。
- 2026-11-19 UTC 从 HL 公共 `meta` 读到 179 个在交易的主 DEX 永续。只读抽取 BTC、XTEN 各 181 根最新收盘附近的分钟，两个序列相邻开盘均差 60,000 ms。XTEN 的 36 根零成交分钟均为平 OHLC、`v = "0.0"`、`n = 0`。七列 JSON 行平均约 71 B（BTC）和 66 B（XTEN）。 [HL 主 DEX 元数据](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perpetuals-metadata) · [HL Candle snapshot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot)

## 分块、修订与 5m

- `candles/<coin>/1m/<YYYY-MM-DD>/<HH>.json` 每个币每 UTC 小时一个对象。正文为 `{v: 1, coin, interval: "1m", hour, revision: 1, candles}`，`hour` 为 UTC 小时起点的毫秒时间戳，行用 SIG-194 的 `[time, open, high, low, close, volume, n?]`。OHLCV 保留十进制字符串。首次回补从窗口实际起点开始。
- SQLite 在采集游标到达小时末端后分批封存，每批最多 12 个对象，4 个并发。条件 PUT 只创建新对象，回执丢失时核对同键同内容后确认。已封存分钟通常在 SQLite 再留 26 小时，供最长 1d 的盘中监视复用。
- 旧键 `candles/<coin>/1m/<YYYY-MM-DD>.json` 保留。未来更正使用全局清单 `revisions.json`，另存 `<HH>.r<N>.json`，读端按 `asOfRevision` 选择不超过给定值的最新修订。本票的自动写入只创建修订 1。 [SIG-194 修订规则](../strategy-archive-enrichment/FINDINGS.md)
- 5m 选从齐全的五根 1m 聚合，避免增加订阅与重复存储。以 UTC 五分钟起点对齐，复用 `combineBucket` 的零成交口径，取第一根有成交子线的开盘价、按成交子线比较高低，取最后一根收盘价，成交量与笔数求和。全部零成交时用前收占位，缺子线时留空。5m 判断周期和读端接线留在后续票，15m 继续使用独立原生流。

## 容量

| 项目 | 179 币的新增量 |
| --- | --- |
| WebSocket | 179 条 1m，加既有 179 条 15m 和 SIG-191 的 1 条 `allDexsAssetCtxs`，同一连接共 359 个订阅。按 assetCtx 逐币订阅的最坏方案为 537 个，两者均低于每 IP 1000 个限制。 |
| REST 首轮回补 | 单币上限 103 权重（20 + ⌊5000 / 60⌋），179 币上界 18,437。1m 每滚动 60 秒最多 120，且在 15m、盘中检查之后，只使用 600 总预算的余量，先按请求窗口上界预留。满窗口时一分钟约回补一币，理想约 3 小时，账户请求、常规采集和限流会延长。 |
| REST 日常核对 | 短窗口每次约 20，额外每满 60 根 +1。179 币同时掉流时，按 120 份额最多每分钟 6 个短窗口，约半小时完成首轮扫描，实际取决于可用余量。静默币的空响应隔 5 分钟再查。 |
| R2 PUT | 稳态最多 179 × 24 = 4,296 次/天，30 天约 128,880 次。首轮 5000 根每币至多触及 85 个小时，分期约 15,215 个对象上界，当前小时随稳态封存。 |
| R2 存储 | 稳态每月约 773 万行。按 66–80 B/行、约 100 B/对象开销估算，每 30 天新增约 0.52–0.63 GB 原始 JSON。首轮回补约 89.5 万行，另约 0.06–0.07 GB。 |

[HL 每 IP 连接数、订阅数与请求权重](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)

## 验收

- `contexts/strategy/src/application/archive/collector.test.ts` 覆盖原生 1m 回补、封存键、行格式、修订读取、WS 平推、静默回退、权重让行、窗口缺口及写入丢回执。
- `apps/strategy/src/intrabar.integration.test.ts` 用 Workers DO、SQLite 和本地 R2 验证盘中检查复用 WS 进缓冲的分钟，并核对同一小时的归档值。原有采集与 staging 权限用例仍走现有 Worker 测试。
- 合并涉及的共用文件有 `ArchiveCollector.ts`、`platform/hlStream.ts`、`chunkFormat.ts`、`archiveWriter.ts`、`archive/ports.ts`、`throttle.ts`、`hlMarketData.ts`、`collectorRepository.ts`、`collectorMigrations.ts`、迁移快照与数据字典、`collectorHarness.ts` 和 `@sigla/strategy/server` 导出。迁移 6 已接在 SIG-191 的迁移 5 之后。
- 待大佬确认并部署 production 后，以主 DEX `meta` 的活跃币表核对最近一个完整 UTC 小时。逐币检查小时块的键、修订和 60 个升序分钟，按 HL 原生快照复核缺块、交易笔数与零成交分钟。对 HL 自身仍未生成的静默尾部等下一笔成交后复查，并记录首轮回补尚未覆盖的币、1m 缺口或封存失败以及对盘中检查的影响。
