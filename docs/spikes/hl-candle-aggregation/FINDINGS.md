# HL K 线聚合口径：零成交 K 线与长周期聚合（SIGLA-1871）

- 日期：2026-11-01；数据：mainnet `candleSnapshot` / `fundingHistory`，录制在
  [`contexts/strategy/src/testing/fixtures/`](../../../contexts/strategy/src/testing/fixtures/)（BTC、XTEN，2026-10-29 ~ 11-01）
- 判官：HL 官方文档没写零成交时段怎么出 K 线，也没写长周期由什么构成（[info endpoint · Candle snapshot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot)）。
  本文是实测结论，落在 `contexts/strategy/src/domain/archive/aggregation.ts`，由 `aggregation.test.ts` 逐根对 HL 原生守住。

## 结论

| 问题 | 结论 | 证据 |
|---|---|---|
| 没有成交的 15m 时段出不出 K 线 | **出**：`v = "0.0"`、`n = 0`，OHLC 全是上一根的收盘价 | XTEN 15m 462 根里 14 根零成交；例：`[1793364300000, "0.2797", "0.2797", "0.2797", "0.2797", "0.0", 0]`，前一根收盘 `0.2797` |
| 原生 1h / 4h / 1d 的 open / high / low 怎么来 | **只取有成交的子 K 线**；零成交的占位价不参与 | 夹具里有两根 1h 能区分两种口径，HL 原生都等于「只取有成交」：2026-10-31 22:00 原生 o/h/l = `0.28082 / 0.28285 / 0.28082`（含占位算是 `0.28066 / 0.28285 / 0.28066`）；2026-11-01 01:00 原生 = `0.2814 / 0.2814 / 0.28139`（含占位 `0.28155 / 0.28155 / 0.28139`） |
| close / volume | close = 最后一根子 K 线的 close（占位收盘 = 上一笔成交价，口径一致）；volume = 子 K 线之和 | 同上，夹具逐根一致 |
| 整桶都没成交 | 原生长周期本身也是占位（OHLC = 上一根收盘） | 实现取第一根子 K 线的占位；夹具里没出现整桶零成交的长周期，**未复核** |
| `fundingHistory` 的 `time` | 结算时刻带几毫秒到几十毫秒的抖动（如 `1793232000005`、`1793235600043`） | BTC 夹具；归档原样保留，不对齐到整点 |
| `candleSnapshot` 一次最多给多少根 | 文档写「只给最近 5000 根」；实现方一次请求见到 5012 根，与 S3 spike 实测的 5000–5013 根一致 | [S3 spike FINDINGS §2](../strategy-hl-s3-backfill/FINDINGS.md)；本仓代码不依赖确切数字 |

## 复核命令

```sh
cd contexts/strategy
node -e '
const f = require("./src/testing/fixtures/hl-XTEN.json");
for (const h of f["1h"]) {
  const subs = f["15m"].filter((c) => c[0] >= h[0] && c[0] < h[0] + 3600000);
  const live = subs.filter((c) => Number(c[5]) > 0);
  if (subs.length < 4 || live.length === 0 || live.length === subs.length) continue;
  console.log(new Date(h[0]).toISOString(), "native", h.slice(1, 4).join(" "),
    "| live-only", live[0][1], Math.max(...live.map((c) => +c[2])), Math.min(...live.map((c) => +c[3])));
}'
```
