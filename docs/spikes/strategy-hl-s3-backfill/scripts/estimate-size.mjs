#!/usr/bin/env node
// 在拿不到 S3 的情况下，用公开 info API 推 node_fills* 每天大概多大。纯估算，结论以 `aws s3 ls --summarize` 实测为准。
//
// 思路：
//   A. 成交笔数：对全部币（主 DEX perp 含已下架 + HIP-3 各 dex + spot）拉 1M candle，取每月 `n`（成交笔数）求和。
//      candle 的 `n` 字段见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot
//      S3 的 hourly 文件是「全市场一个文件」，不能按币下载 → 体积要按全市场算，和要回补几个币无关。
//   B. 每条 fill 的字节数 + LZ4 压缩比：拿 recentTrades 里出现的真实地址，拉 userFills（API 格式，
//      文档说 node_fills「matches the API format」https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data），
//      拼成 node_fills 行 `[user, fill]`，用本机 lz4 CLI 压缩量体积。
//
// 用法：node estimate-size.mjs [--phase A|B|AB] [--out ../data/estimate]
// 需要：B 阶段要本机有 `lz4`（brew install lz4）。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { info } from "./hl-info.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (acc, a, i, arr) => (a.startsWith("--") ? [...acc, [a.slice(2), arr[i + 1]]] : acc),
      [],
    ),
);
const phase = args.phase ?? "AB";
const outDir = args.out ?? join(here, "../data/estimate");
mkdirSync(outDir, { recursive: true });
const ym = (ms) => new Date(ms).toISOString().slice(0, 7);

async function allCoins() {
  const coins = [];
  const meta = await info({ type: "meta" });
  for (const u of meta.universe)
    coins.push({ coin: u.name, kind: "perp-main", delisted: !!u.isDelisted });
  const dexs = await info({ type: "perpDexs" });
  for (const d of dexs) {
    if (!d) continue; // 第 0 项为 null = 主 DEX
    const m = await info({ type: "meta", dex: d.name });
    for (const u of m.universe)
      coins.push({ coin: u.name, kind: `perp-hip3`, dex: d.name, delisted: !!u.isDelisted });
  }
  const spot = await info({ type: "spotMeta" });
  for (const u of spot.universe) coins.push({ coin: u.name, kind: "spot" });
  return {
    coins,
    mainPerpCount: meta.universe.length,
    mainPerpActive: meta.universe.filter((u) => !u.isDelisted).length,
  };
}

async function phaseA() {
  const { coins, mainPerpCount, mainPerpActive } = await allCoins();
  console.log(
    `coins: ${coins.length}（主 DEX perp ${mainPerpCount}，其中未下架 ${mainPerpActive}）`,
  );
  const byMonth = {}; // month -> kind -> trades
  const perCoin = [];
  let i = 0;
  for (const c of coins) {
    i++;
    let rows = [];
    try {
      rows = await info({
        type: "candleSnapshot",
        req: { coin: c.coin, interval: "1M", startTime: Date.UTC(2023, 0, 1), endTime: Date.now() },
      });
    } catch (err) {
      console.warn(`skip ${c.coin}: ${err.message}`);
      continue;
    }
    let total = 0;
    for (const r of rows) {
      const m = ym(r.t);
      byMonth[m] ??= {};
      byMonth[m][c.kind] = (byMonth[m][c.kind] ?? 0) + r.n;
      total += r.n;
    }
    perCoin.push({ ...c, trades: total });
    if (i % 50 === 0) console.log(`  ${i}/${coins.length}`);
  }
  const out = {
    fetchedAt: new Date().toISOString(),
    note: "1M candle 的 n 求和；当月为不完整月。已下架的 HIP-3 / spot 若 candleSnapshot 不再返回则漏计（低估）。",
    mainPerpCount,
    mainPerpActive,
    coinCount: coins.length,
    byMonth,
    top: perCoin.sort((a, b) => b.trades - a.trades).slice(0, 30),
  };
  writeFileSync(join(outDir, "trade-counts-monthly.json"), JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote trade-counts-monthly.json`);
}

async function phaseB() {
  // 取若干币的 recentTrades，收集真实成交地址（users = [buyer, seller]）
  const users = new Set();
  for (const coin of ["BTC", "ETH", "HYPE", "SOL", "COMP", "xyz:XYZ100", "@107"]) {
    try {
      const t = await info({ type: "recentTrades", coin });
      for (const x of t) for (const u of x.users ?? []) users.add(u);
    } catch {
      // 个别币没有 recentTrades（或限流）就跳过：只是凑地址样本，少一个币不影响估算
    }
  }
  const sample = [...users].slice(0, 24);
  const lines = [];
  for (const u of sample) {
    const fills = await info({ type: "userFills", user: u });
    for (const f of fills) lines.push([u, f]);
  }
  lines.sort((a, b) => a[1].time - b[1].time); // 时间序交错，接近真实文件（多地址混排）
  // 形态 1：node_fills/hourly —— 一行一个 [user, fill]
  const hourly = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  // 形态 2：node_fills_by_block —— 一行一个块 {local_time, block_time, block_number, events}
  //   这里用「同一毫秒 time」近似同一块；真实块更大 → 包装开销被高估一点点
  const blocks = new Map();
  for (const l of lines) {
    const k = l[1].time;
    if (!blocks.has(k)) blocks.set(k, []);
    blocks.get(k).push(l);
  }
  let bn = 800_000_000;
  const byBlock =
    [...blocks.entries()]
      .map(([t, ev]) =>
        JSON.stringify({
          local_time: new Date(t + 150).toISOString().replace("Z", "000"),
          block_time: new Date(t).toISOString().replace("Z", "000"),
          block_number: bn++,
          events: ev,
        }),
      )
      .join("\n") + "\n";

  const lz4Size = (text) =>
    execFileSync("lz4", ["-c", "-q"], { input: text, maxBuffer: 1 << 30 }).length;
  const res = {
    fetchedAt: new Date().toISOString(),
    sampledUsers: sample.length,
    fills: lines.length,
    hourly: { rawBytes: Buffer.byteLength(hourly), lz4Bytes: lz4Size(hourly) },
    byBlock: {
      blocks: blocks.size,
      rawBytes: Buffer.byteLength(byBlock),
      lz4Bytes: lz4Size(byBlock),
    },
  };
  for (const k of ["hourly", "byBlock"]) {
    res[k].rawBytesPerFill = +(res[k].rawBytes / lines.length).toFixed(1);
    res[k].lz4BytesPerFill = +(res[k].lz4Bytes / lines.length).toFixed(1);
    res[k].ratio = +(res[k].rawBytes / res[k].lz4Bytes).toFixed(2);
  }
  writeFileSync(join(outDir, "fill-bytes-sample.json"), JSON.stringify(res, null, 2) + "\n");
  console.log(JSON.stringify(res, null, 2));
}

if (phase.includes("B")) await phaseB();
if (phase.includes("A")) await phaseA();
