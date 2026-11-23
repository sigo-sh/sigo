# HL WebSocket `candle` 推送 vs REST `candleSnapshot` 实测（SIGLA-2268）

日期：2026-11-12，UTC 约 01:50–03:31。只读 mainnet 公开行情（`https://api.hyperliquid.xyz/info`、`wss://api.hyperliquid.xyz/ws`），不涉及任何账户。**结论：收盘后 WS 最后一次推送与 REST 逐字段一致（15m 全部 179 个币里有推送的 175 个全对上）；没成交的根 WS 不推，REST 要等下一笔成交才补出那根，值是「前收平推、量 "0.0"、n = 0」；订阅时 HL 不保证补推当前这根，所以只有订阅确认之后才开盘的根能从流里取。** 据此 15m 采集改由行情流取（`contexts/strategy` 的 `closedBarsFromStream`）。

## 1. 推送形态

做了什么：Node 22 原生 `WebSocket` 连 mainnet `/ws`，订阅 6 个币的 1m `candle`（成交额最高 2 个 + 最低 4 个），跑 4 分钟，记每根最后一次推送。

- 订阅后先回 `{"channel":"subscriptionResponse","data":{"method":"subscribe","subscription":{"type":"candle","interval":"1m","coin":"BTC"}}}`。
- 推送是 `{"channel":"candle","data":{...}}`，`data` 是**单个对象**（302 条全是对象，0 条数组），字段 `t / T / s / i / o / c / h / l / v / n`。[文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)订阅表写 `Candle[]`、类型定义写 `Candle`，两处不一致；实现两种都收。
- 没有 `isSnapshot` 标记。订阅时**不保证**补推当前这根：§2 的 15m 实测里 GOAT 在订阅确认前有一笔成交，之后整根没收到推送（见下）。
- 推送频率：BTC 4 分钟 176 条、ETH 122 条，冷门币 1–2 条；只有成交时推。

## 2. 收盘值与 REST 逐字段比对

订阅之后完整的 3 根 1m（01:52–01:54），逐根拉 `candleSnapshot` 比 `o / c / h / l / v / n / T`：

| 币 | 有成交的根 | 不一致 | 最后一次推送相对收盘 |
|---|---|---|---|
| BTC | 3 | 0 | 收盘前 0.3–0.7 s |
| ETH | 3 | 0 | 收盘前 0.5–0.7 s |
| LAYER | 1 | 0 | 收盘前 24 s（之后没成交） |
| TNSR | 1 | 0 | 收盘前 9 s |

8/8 根一致。最后一次推送都在收盘前到达，所以「收盘过 5 秒（`CLOSE_SETTLE_MS`）取最后一次推送」不会漏掉尾部成交。

**15m、全部主 DEX perp**（03:15 那根，订阅在开盘后约 56 秒确认，03:30:05 起逐币拉 REST 比）：

- 一条连接订阅 179 个币，179 个全部确认，没有 `error`；14 分钟收到 8114 条推送（全是对象），约 **9.6 条 / 秒**。
- 有推送的 175 个币：最后一次推送与 REST 逐字段一致 175 / 175。
- 没推送的 4 个币：3 个 REST 也没有这根（没成交、尚未生成）；1 个（GOAT）REST 有一笔成交（`n = 1`），按 1m 落在 03:15 那一分钟，早于订阅确认，订阅时 HL 没有补推。所以实现只取「订阅确认早于开盘」的根，订阅之后才开盘的根才认「没推送 = 没成交」；订阅那一刻正在走的根一律走 REST。

## 3. 没成交的根

- 1m 尾部：BOME、XAI 三分钟都没成交，WS 没推，REST 也**没有**这几根。
- 15m / 1h 历史：成交额最低的 8 个币 7 天序列都**没有缺根**，但有 `v = 0` 的根（TNSR 15m 672 根里 299 根、1h 169 根里 21 根）。
- 4 个币 7 天里 569 根 `v = 0` 的 15m，**569 根全部是 o = h = l = c = 前一根收盘价、`v = "0.0"`、`n = 0`**。原文示例：

```json
{"t":1794280500000,"s":"TNSR","i":"15m","o":"0.02456","c":"0.02463","h":"0.02467","l":"0.02456","v":"18648.2","n":6}
{"t":1794281400000,"s":"TNSR","i":"15m","o":"0.02463","c":"0.02463","h":"0.02463","l":"0.02463","v":"0.0","n":0}
```

- 尾部没成交的根要等后面有了成交才出现：XAI 最后一根停在 32 分钟前。

结论：HL 的空根是「下一笔成交时把中间空的时段按前收补出来」。行情流采集照同一规则补：订阅确认早于这根开盘、之后一直连着，却没收到推送 ⇒ 没成交；而且要等后面有了推送（含正在走的那根）才补，尾部没成交的根和 REST 一样先不出现，游标停住，每日对账不会把它当成 HL 没有的根。停住超过 2 根改用 REST 核对一次（真没成交 REST 也没有；订阅静默坏掉则由 REST 补上）。仓库预录替身里 XTEN 的 14 根空根也都符合这条，`collector.test.ts` 用它断言整段与 HL 原生逐根一致。

## 4. 连接与上限（文档）

- 60 秒收不到客户端消息就断开，心跳 `{ "method": "ping" }` 回 `{ "channel": "pong" }`（[timeouts and heartbeats](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)）。实现复用共享 realtime（`createHyperliquidRealtime`，ADR-0008）：SDK keepAlive 15 秒 ping、5 秒收不到 pong 判断线并重连、重订已确认的订阅。
- 每个 IP 最多 10 条连接、1000 个订阅（[rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)）。当前主 DEX perp 179 个，一条连接 179 个订阅（实测全部确认）；币数涨到约 1000 才会撞订阅上限（盘中检查的 1m 不在本票范围，没改 WS）。

## 5. 没测到、留给 staging

- **Cloudflare 出口 IP 是共用的**：同一出口上别的 Cloudflare 用户也连 HL 时，10 条连接 / 1000 个订阅的限额是否被挤占，本地测不出。连不上或被断时 15m 自动回退 REST，`stream_down` 告警会报。
- **DO 作为 WebSocket 客户端收到的消息怎么计费**：[DO 计费文档](https://developers.cloudflare.com/durable-objects/platform/pricing/)只写了「收到的 WebSocket 消息按 20:1 计请求数」，针对的是 DO 接受的连接，出站连接没写。上线后看一周账单。
- 部署 Worker 会重启 DO、断开连接：下一次 alarm（≤ 1 分钟）重连，重连前开盘的那根走 REST。

## 复跑

全部是只读公开接口，Node 22：

1. **推送 vs REST**：连 `wss://api.hyperliquid.xyz/ws`，对若干币（15m 那次是 `metaAndAssetCtxs` 里全部未下架的币）发 `{"method":"subscribe","subscription":{"type":"candle","coin":"<COIN>","interval":"1m"}}`（或 `"15m"`），每 30 秒发 `{"method":"ping"}`，记 `channel === "candle"` 的每根最后一次推送（`${s}:${t}` 为键），收盘过 5 秒后对那根 POST `/info` `{"type":"candleSnapshot","req":{"coin","interval","startTime","endTime"}}` 逐字段比（本机网络会抖，请求要带重试）。
2. **空根的值**：对 `metaAndAssetCtxs` 里 `dayNtlVlm` 最低的几个币拉 7 天 15m `candleSnapshot`，数缺根与 `Number(v) === 0` 的根，并比它们的 o/h/l/c 与前一根 `c`。
