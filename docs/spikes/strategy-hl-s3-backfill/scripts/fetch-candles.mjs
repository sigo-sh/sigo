#!/usr/bin/env node
// 拉 HL candleSnapshot 参考数据 + 探测各周期能回溯到的最早时间。只用公开 info API，不需要任何凭证。
//
// 用法：node fetch-candles.mjs [--coins BTC,ETH,COMP] [--out ../data]
// 产出：
//   <out>/earliest.json                       各币 × 各周期：startTime=0 时接口实际回的首根/末根/根数，及「首根之前 30 天」窗口是否为空
//   <out>/candles/<coin>-<interval>.json.gz   15m / 1h 参考 K 线（完整 5000 根窗口），行格式 [t, o, h, l, c, v, n]，o..v 保持 HL 原始字符串
//
// 文档：candleSnapshot「Only the most recent 5000 candles are available」
//   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { info, INTERVAL_MS } from "./hl-info.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (acc, a, i, arr) => (a.startsWith("--") ? [...acc, [a.slice(2), arr[i + 1]]] : acc),
      [],
    ),
);
const coins = (args.coins ?? "BTC,ETH,COMP").split(",");
const outDir = args.out ?? join(here, "../data");
const PROBE_INTERVALS = ["15m", "1h", "4h", "1d"];
const SAVE_INTERVALS = new Set(["15m", "1h"]);

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
mkdirSync(join(outDir, "candles"), { recursive: true });

const now = Date.now();
const earliest = {
  fetchedAt: iso(now),
  note: "startTime=0, endTime=fetchedAt；HL 只回最近 5000 根",
  rows: [],
};

for (const coin of coins) {
  for (const interval of PROBE_INTERVALS) {
    const all = await info({
      type: "candleSnapshot",
      req: { coin, interval, startTime: 0, endTime: now },
    });
    const first = all[0]?.t ?? null;
    const last = all.at(-1)?.t ?? null;
    // 首根之前 30 天的窗口：若为空 → 首根就是接口可回溯的硬边界（而不是分页问题）
    let beforeFirst = null;
    if (first != null) {
      const probe = await info({
        type: "candleSnapshot",
        req: { coin, interval, startTime: first - 30 * 86_400_000, endTime: first - 1 },
      });
      beforeFirst = probe.length;
    }
    // 连续性：相邻 t 的间隔不等于周期 → 该周期有空洞（无成交的区间是否出 candle）
    let gaps = 0;
    let zeroTrades = 0;
    const firstTraded = all.find((c) => c.n > 0)?.t ?? null;
    for (let i = 0; i < all.length; i++) {
      if (i && all[i].t - all[i - 1].t !== INTERVAL_MS[interval]) gaps++;
      if (all[i].n === 0) zeroTrades++;
    }
    const row = {
      coin,
      interval,
      count: all.length,
      first: iso(first),
      firstTraded: iso(firstTraded), // 首根 n>0 的 candle（1d 会回上线前 n=0 的占位 candle）
      last: iso(last),
      spanDays: first == null ? 0 : +((last - first) / 86_400_000).toFixed(1),
      candlesBeforeFirstIn30d: beforeFirst,
      gaps,
      zeroTradeCandles: zeroTrades,
    };
    earliest.rows.push(row);
    console.log(JSON.stringify(row));

    if (SAVE_INTERVALS.has(interval)) {
      const rows = all.map((c) => [c.t, c.o, c.h, c.l, c.c, c.v, c.n]);
      const file = join(outDir, "candles", `${coin}-${interval}.json.gz`);
      writeFileSync(
        file,
        gzipSync(
          JSON.stringify({
            coin,
            interval,
            fetchedAt: iso(now),
            columns: ["t", "o", "h", "l", "c", "v", "n"],
            rows,
          }),
        ),
      );
    }
  }
}

writeFileSync(join(outDir, "earliest.json"), JSON.stringify(earliest, null, 2) + "\n");
console.log(`wrote ${join(outDir, "earliest.json")}`);
