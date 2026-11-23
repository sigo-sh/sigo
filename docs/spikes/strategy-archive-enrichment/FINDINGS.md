# SIG-194 归档补存与回补

## 分块与数据修订号

- 沿用按月分块和全局数据修订号。基键为 `candles/<coin>/<interval>/<YYYY-MM>.json` 与 `funding/<coin>/<YYYY-MM>.json`。K 线行追加可选整数 `n`，格式为 `[time, open, high, low, close, volume, n?]`。资金费行追加可选十进制字符串 `premium`，格式为 `[time, rate, premium?]`。旧行由短元组表示字段缺失。
- 历史回补只给时间戳匹配的已归档行补字段，保留原行情值和覆盖区间。每批把涉及的月分块另存到 `*.r<N>.json`，再发布 `revisions.json`。现有月分块首次追加带新字段的行时也先创建新修订，后续正常采集继续向当前修订追加。首次创建的月分块依照现有契约从修订 1 开始。
- 读者按回测记录的修订号选每块不超过该号的最新修订。旧回测时间段里的短元组解码后仍缺少新字段。发布前的旧 Worker 对长元组校验严格，生产写入后如需回滚，读端也要保留长元组兼容。
- 行情流的零成交占位根写 `n = 0`。1h、4h、1d 用齐全的 15m 成交笔数求和，有原生数据时做对账并沿用 `reconcile_mismatch` 告警。历史范围里无法从完整 15m 求和的长周期，用对应周期的 HL 原生笔数。盘中检查的日分块格式仍为六列。 [WS 字段](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions#data-type-definitions) · [零成交实测](../strategy-ws-candles/FINDINGS.md)

## HL mainnet 公共只读实测

2026-11-19 UTC，用 `POST /info` 拉 BTC、XTEN 最近 20 天的 15m、1h、4h 和 1d。每个长周期只选已收盘且 15m 齐全的桶，逐根求和后与原生 `n` 比对。两个币各有 479 根 1h、119 根 4h、19 根 1d 可比，共 1,234 根，全部相等，其中 XTEN 有一根零成交 1h。 [K 线端点](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot)

BTC 的 `fundingHistory` 从 `startTime: 0` 开始，首条为 2023-05-12 00:00:00.048 UTC，第一、第二页均为 500 条。下一页从前一页最后时刻加 1 ms 开始。BTC 一次宽范围的 `candleSnapshot` 返回了以下结果，包含当时正在走的根。单查 2025-01-02 的 BTC 15m 返回空数组。 [资金费端点](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-historical-funding-rates) · [分页契约](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination)

| 周期 | 返回根数 | BTC 最早开盘 UTC |
| --- | ---: | --- |
| 15m | 5,010 | 2026-09-28 00:30 |
| 1h | 5,002 | 2026-04-24 19:00 |
| 4h | 5,001 | 2024-08-07 20:00 |
| 1d | 2,284 | 2020-08-19 00:00 |

实际回补范围取 HL 在运行时返回的窗口与现有归档的交集。活跃币的 15m、1h、4h 窗口持续前移，最早日期因币种和开跑时刻而异。请求覆盖 5,000 根再加一个权重档的余量，以容纳实测的短暂超出。下架的 MATIC 仍返回资金费历史，宽范围查询也能拿到停采前最后 5,000 根 15m 和 1h。因此请求范围按各序列的末端设定。

## 排期、权重与容量

- 首次 production 采集 tick 在同一 SQLite 事务内写排队标记并给已有序列排任务。复用 `jobs` 表保存下一页起点和固定终点，无 schema 迁移。历史任务晚于普通采集和对账，每次 alarm 先跑盘中检查，再执行至多一批回补。15m 优先回补，之后长周期才读取它做对账。每批 K 线最多 120 天，对应至多五个月分块。
- HL 每 IP 每分钟 1,200 权重，`fundingHistory` 为 20 加每满 20 条的权重，`candleSnapshot` 为 20 加每满 60 根的权重。回补复用滑动窗口与采集份额，资金费满页 45 权重，最长 15m 页不超过 104。采集合计预算 600，WS 稳定时普通采集与回补共用 150。WS 仍为一条既有连接、约 180 个既有订阅，本票增加 0 个订阅。HL 每 IP 上限为 10 条连接及 1,000 个订阅。 [HL 权重与订阅限制](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)
- 以 180 币均取最长样本估算，资金费约 1.1 万页，连同 K 线分页总计约 65 万权重。WS 稳定时扣除每小时资金费和每日对账，剩余约 11.9 万权重/日。按请求粒度、流回退和运行开销留余量，预计约 6–8 天，实际取决于市场存续时间、线上可用份额和重试。
- 历史回补估计一次性约 6–6.5 万次 R2 PUT，含月分块及每批清单，摊约 8 千–1.1 万次/日。按原归档十进制 JSON 行宽和跨页月分块重复留存估算，约新增 0.5–0.7 GB 持久存储。持续采集复用原有月分块 PUT，约 180 币、每月 30 天时新增字段约 6 MB/月。
- 全局修订清单按被修订的月分块数增长。上述上界估算下，清单可能达到约 1 MB，线上查覆盖时一并核对 `collection.alarmMs` 与回测读取耗时。

## 部署后核对

待部署后在采集 DO 的状态库查剩余任务。确认 DO 的 SQLite KV 标记 `archive_sig194_queued` 为真，再以任务数清零和 R2 最新修订的字段覆盖为交付证据。下面查询列出各周期的待处理范围和有过失败重试的任务数。

```sql
SELECT coalesce(json_extract(job_json, '$.interval'), 'funding') AS series,
       count(*) AS pending,
       min(json_extract(job_json, '$.from')) AS oldest_next_ms,
       max(json_extract(job_json, '$.through')) AS latest_target_ms,
       count(*) FILTER (WHERE attempts > 0) AS retrying
FROM jobs
WHERE key LIKE 'enrich:%'
GROUP BY series;
```

AC 的本地证据在 `collector.test.ts`、`collectorEnrichment.test.ts`、`archive.integration.test.ts` 和 `goldenBacktest.test.ts`。采集用例覆盖 REST/WS、聚合对账、旧修订、回补分页与权重让行，真实 DO 测试覆盖排队及 R2 修订读取，九项黄金回测使用原快照通过。
