#!/usr/bin/env node
// HL S3 成交记录 → 15m / 1h OHLCV，与 candleSnapshot 逐根比对。
// 零 npm 依赖：Node 内置 + 外部 CLI `aws`（下载）与 `lz4`（解压，HL 文档示例同样用 LZ4）。
//
// 文档依据（判官）：
//   - 桶与数据集：https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data
//       node_fills_by_block（新）= 非验证节点 `--write-fills --batch-by-block` 的产物；
//       node_fills（旧）「matches the API format」；node_trades（旧）「does not」。
//   - 行格式：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/nodes/l1-data-schemas
//       node_trades 一行一笔成交，side_info[0]=买方、[1]=卖方，time 为无时区 ISO 串；
//       node_fills 一行 `[user, fill]`，fill.time 为毫秒时间戳。
//   - 按块批量的外层：https://github.com/hyperliquid-dex/node （README `--batch-by-block`：
//       「one block per line … schema is {local_time, block_time, block_number, events}, where events is a list」）
//   - candle 口径：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot
//       t = 开盘时间，T = t + 周期 − 1ms（文档示例 15m：T − t = 899999），n = 成交笔数，v = 基础币成交量。
//
// 去重口径（这是本 spike 要实测的点之一，脚本三种都算、报告哪种对得上 candle 的 v / n）：
//   - fills 数据集：一笔成交在双方各出一条 fill（node_trades 的 side_info 恒为 2 = 买卖双方），
//       · tid    ：按 (coin, tid) 去重——假设同一笔成交两侧 fill 共享 tid（脚本会统计每个 tid 出现几次来验证）
//       · taker  ：只取 crossed=true 的一侧（每笔成交恰有一个 taker 的假设）
//       · half   ：全部 fill 的 sz 求和 ÷ 2
//     OHLC / n 用 tid 去重后的成交序列（按文件内出现顺序，同毫秒内即执行顺序）。
//   - node_trades：一行就是一笔成交（双方都在 side_info 里），不需要去重。
//
// 用法（有 AWS 凭证后）：
//   node compare-s3-candles.mjs --dataset node_fills_by_block --date 2026-10-28 [--days 1] \
//     [--coins BTC,ETH,COMP] [--intervals 15m,1h] [--cache ~/hl-s3-cache] [--max-gb 20] [--yes]
//   不知道桶内目录结构时，先只列不下：加 --list-only
//   目录模板不是默认猜测时：--prefix-template "node_fills_by_block/hourly/{yyyymmdd}/"
//   参考 K 线已滚出 HL 的 5000 根窗口时：--ref ../data/candles（读 fetch-candles.mjs 存下的快照）
//   不走 S3、直接读本地文件（自测 / 别处下好的）：--local-dir <dir>（目录下按文件名排序全部读）
//
// 产出：<out>/<dataset>-<date>.json 明细 + 控制台汇总。
import { execFileSync, spawn } from "node:child_process";
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { info, INTERVAL_MS } from "./hl-info.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BUCKET = "hl-mainnet-node-data";
// 桶在 ap-northeast-1（2026-11-01 匿名 HEAD 返回的 x-amz-bucket-region）
const BUCKET_REGION = "ap-northeast-1";

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const flag = (k) => argv.includes(`--${k}`);
const opt = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d;
};
const dataset = opt("dataset", "node_fills_by_block");
const date = opt("date");
const days = Number(opt("days", "1"));
const coins = opt("coins", "BTC,ETH,COMP").split(",");
const intervals = opt("intervals", "15m,1h").split(",");
const cacheDir = opt("cache", join(homedir(), "hl-s3-cache")).replace(/^~/, homedir());
const outDir = opt("out", join(here, "../data/compare"));
const maxGb = Number(opt("max-gb", "20"));
const refDir = opt("ref");
const localDir = opt("local-dir");
const prefixTemplate = opt("prefix-template");
const detailLimit = Number(opt("detail-limit", "50"));
// node_trades 的 time 是无时区 ISO 串，默认按 UTC 解；实测不对时可调
const tradesTzOffsetMin = Number(opt("trades-tz-offset-min", "0"));

if (!["node_fills_by_block", "node_fills", "node_trades"].includes(dataset))
  die(`--dataset 只支持 node_fills_by_block | node_fills | node_trades`);
if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) die("缺 --date YYYY-MM-DD（UTC 日）");
for (const iv of intervals) if (!INTERVAL_MS[iv]) die(`不支持的周期 ${iv}`);

function die(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

// ---------- 定点十进制（避免浮点：价格/数量全程 BigInt，scale = 1e12） ----------
const SCALE = 12;
const TEN = 10n ** BigInt(SCALE);
function dec(s) {
  s = String(s).trim();
  const neg = s.startsWith("-");
  if (neg) s = s.slice(1);
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`不是十进制数：${s}`);
  const [i, f = ""] = s.split(".");
  if (f.length > SCALE) throw new Error(`小数位超过 ${SCALE}：${s}`);
  const v = BigInt(i) * TEN + BigInt((f + "0".repeat(SCALE)).slice(0, SCALE));
  return neg ? -v : v;
}
function fmt(v) {
  const neg = v < 0n;
  if (neg) v = -v;
  const i = v / TEN;
  const f = (v % TEN).toString().padStart(SCALE, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + i.toString() + (f ? "." + f : "");
}

// ---------- S3 ----------
function aws(args, { capture = true } = {}) {
  try {
    return execFileSync(
      "aws",
      [...args, "--request-payer", "requester", "--region", BUCKET_REGION],
      {
        encoding: "utf8",
        stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
        maxBuffer: 1 << 28,
      },
    );
  } catch (err) {
    if (err.code === "ENOENT")
      die(
        "找不到 aws CLI：https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html",
      );
    throw err;
  }
}

/** `aws s3 ls` 输出 → [{ key, size }]；目录行（PRE x/）→ { prefix } */
function s3ls(prefix) {
  let out = "";
  try {
    out = aws(["s3", "ls", `s3://${BUCKET}/${prefix}`]);
  } catch {
    return [];
  }
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const pre = line.match(/^\s*PRE (.+)$/);
      if (pre) return { prefix: prefix + pre[1] };
      const m = line.match(/^\S+ \S+\s+(\d+) (.+)$/);
      return m ? { key: prefix + m[2], size: Number(m[1]) } : null;
    })
    .filter(Boolean);
}

const ymd = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");
const addDays = (d, n) => new Date(d.getTime() + n * 86_400_000);

/** 找某一天的对象列表。目录结构文档未写明，按候选模板依次试 */
function objectsForDay(day) {
  const candidates = prefixTemplate
    ? [prefixTemplate]
    : [
        `${dataset}/hourly/{yyyymmdd}/`,
        `${dataset}/{yyyymmdd}/`,
        `${dataset}/hourly/{yyyy-mm-dd}/`,
      ];
  for (const tpl of candidates) {
    const p = tpl
      .replaceAll("{yyyymmdd}", ymd(day))
      .replaceAll("{yyyy-mm-dd}", day.toISOString().slice(0, 10));
    const objs = s3ls(p).filter((o) => o.key);
    if (objs.length) return { prefix: p, objs };
  }
  return { prefix: null, objs: [] };
}

const hourOf = (key) => Number(basename(key).match(/^(\d+)/)?.[1] ?? NaN);

function planDownloads() {
  const start = new Date(`${date}T00:00:00Z`);
  const plan = [];
  // 前一天最后一个文件 + 目标日全部 + 后一天第一个文件：文件按哪个时钟切小时文档没写，用事件 time 归桶，两头各多拿一个兜边界
  const prev = objectsForDay(addDays(start, -1));
  if (prev.objs.length) plan.push(prev.objs.sort((a, b) => hourOf(a.key) - hourOf(b.key)).at(-1));
  for (let i = 0; i < days; i++) {
    const d = objectsForDay(addDays(start, i));
    if (!d.objs.length) {
      console.error(`✗ ${dataset} 在 ${ymd(addDays(start, i))} 下没找到对象。桶顶层：`);
      for (const o of s3ls(`${dataset}/`).slice(0, 20)) console.error("   ", o.prefix ?? o.key);
      console.error(
        '  → 看清目录结构后用 --prefix-template 指定，例如 "node_fills_by_block/hourly/{yyyymmdd}/"',
      );
      process.exit(2);
    }
    console.log(`  ${d.prefix}：${d.objs.length} 个对象`);
    plan.push(...d.objs.sort((a, b) => hourOf(a.key) - hourOf(b.key)));
  }
  const next = objectsForDay(addDays(start, days));
  if (next.objs.length) plan.push(next.objs.sort((a, b) => hourOf(a.key) - hourOf(b.key))[0]);
  return plan;
}

/** 传出费估算：同区 EC2 拉取免传出费；拉到公网按 ap-northeast-1 首档 $0.114/GB（AWS Price List API，2026-09-16 版） */
function costLine(bytes, nObjects) {
  const gb = bytes / 1024 ** 3;
  const req = (nObjects * 0.37) / 1e6; // GET $0.0037 / 1 万次
  return `${gb.toFixed(2)} GB，${nObjects} 个 GET ≈ 公网 $${(gb * 0.114 + req).toFixed(2)} / 同区 EC2 $${req.toFixed(4)}`;
}

function download(plan) {
  const total = plan.reduce((s, o) => s + o.size, 0);
  console.log(`  计划下载 ${costLine(total, plan.length)}`);
  if (total / 1024 ** 3 > maxGb) die(`超过 --max-gb ${maxGb}，确认预算后调大`);
  if (flag("list-only")) {
    for (const o of plan) console.log(`   ${o.key}\t${o.size}`);
    process.exit(0);
  }
  if (!flag("yes")) {
    console.log("  （加 --yes 确认下载；requester pays，费用记到当前 AWS 账户）");
    process.exit(0);
  }
  const files = [];
  for (const o of plan) {
    const local = join(cacheDir, o.key);
    if (!existsSync(local) || statSync(local).size !== o.size) {
      mkdirSync(dirname(local), { recursive: true });
      aws(["s3", "cp", `s3://${BUCKET}/${o.key}`, local, "--only-show-errors"], { capture: false });
    }
    files.push(local);
  }
  return files;
}

// ---------- 读文件（自动识别 LZ4 帧） ----------
function isLz4(file) {
  const fd = openSync(file, "r");
  const b = Buffer.alloc(4);
  readSync(fd, b, 0, 4, 0);
  closeSync(fd);
  return b.readUInt32LE(0) === 0x184d2204;
}

async function* lines(file) {
  let input;
  let child;
  if (isLz4(file)) {
    child = spawn("lz4", ["-dc", file], { stdio: ["ignore", "pipe", "inherit"] });
    child.on("error", (e) =>
      die(e.code === "ENOENT" ? "找不到 lz4 CLI（brew install lz4 / apt install lz4）" : e.message),
    );
    input = child.stdout;
  } else {
    input = createReadStream(file);
  }
  const rl = createInterface({ input, crlfDelay: Infinity });
  for await (const l of rl) if (l.trim()) yield l;
}

// ---------- 解析：统一成 { coin, time(ms), px, sz, side, tid?, crossed?, user? } ----------
const coinSet = new Set(coins);
const stats = { lines: 0, events: 0, kept: 0, parseErrors: 0, shapes: {} };
const bump = (k) => (stats.shapes[k] = (stats.shapes[k] ?? 0) + 1);

function* eventsOfLine(obj) {
  if (dataset === "node_trades") {
    bump("trade");
    yield { kind: "trade", t: obj };
    return;
  }
  // node_fills（hourly）：[user, fill]；node_fills_by_block：{ ..., events: [[user, fill], ...] }
  if (Array.isArray(obj)) {
    bump("[user,fill]");
    yield { kind: "fill", user: obj[0], f: obj[1] };
  } else if (obj && Array.isArray(obj.events)) {
    bump("block");
    for (const e of obj.events) {
      if (Array.isArray(e)) yield { kind: "fill", user: e[0], f: e[1] };
      else if (e && e.coin)
        yield { kind: "fill", user: e.user, f: e }; // 防御：events 若是扁平 fill
      else bump("unknown-event");
    }
  } else if (obj && obj.coin) {
    bump("bare-fill");
    yield { kind: "fill", user: obj.user, f: obj };
  } else bump("unknown-line");
}

function tradeTimeMs(s) {
  // l1-data-schemas 示例 "2024-07-26T08:26:25.899"（无时区）；节点可能输出纳秒精度，截到毫秒
  const m = String(s).match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?/);
  if (!m) return NaN;
  const ms = (m[2] ?? ".0").slice(1, 4).padEnd(3, "0");
  return Date.parse(`${m[1]}.${ms}Z`) - tradesTzOffsetMin * 60_000;
}

// ---------- 主流程 ----------
const files = localDir
  ? readdirSync(localDir)
      .filter((f) => !f.startsWith("."))
      .sort((a, b) => hourOf(a) - hourOf(b) || a.localeCompare(b))
      .map((f) => join(localDir, f))
  : (console.log(`S3 s3://${BUCKET}/${dataset} @ ${date} × ${days}d`), download(planDownloads()));

/** per coin：按出现顺序的成交（已去重），以及 fills 口径统计 */
const perCoin = Object.fromEntries(
  coins.map((c) => [
    c,
    {
      trades: [],
      seenTid: new Map(),
      allFillSz: new Map(),
      takerSz: new Map(),
      fillsPerTid: new Map(),
    },
  ]),
);
let minTime = Infinity;
let maxTime = -Infinity;

for (const file of files) {
  for await (const line of lines(file)) {
    stats.lines++;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      stats.parseErrors++;
      continue;
    }
    for (const ev of eventsOfLine(obj)) {
      stats.events++;
      if (ev.kind === "trade") {
        const t = ev.t;
        const time = tradeTimeMs(t.time);
        if (Number.isFinite(time))
          ((minTime = Math.min(minTime, time)), (maxTime = Math.max(maxTime, time)));
        if (!coinSet.has(t.coin)) continue;
        stats.kept++;
        perCoin[t.coin].trades.push({ time, px: dec(t.px), sz: dec(t.sz) });
        continue;
      }
      const f = ev.f;
      if (!f || typeof f.time !== "number") continue;
      minTime = Math.min(minTime, f.time);
      maxTime = Math.max(maxTime, f.time);
      if (!coinSet.has(f.coin)) continue;
      stats.kept++;
      const pc = perCoin[f.coin];
      const sz = dec(f.sz);
      const bucketKey = f.time; // 量口径按毫秒先累计，出 candle 时再归桶
      pc.allFillSz.set(bucketKey, (pc.allFillSz.get(bucketKey) ?? 0n) + sz);
      if (f.crossed === true) pc.takerSz.set(bucketKey, (pc.takerSz.get(bucketKey) ?? 0n) + sz);
      const tid = f.tid == null ? `${f.hash}:${f.px}:${f.sz}:${f.time}` : String(f.tid);
      pc.fillsPerTid.set(tid, (pc.fillsPerTid.get(tid) ?? 0) + 1);
      if (!pc.seenTid.has(tid)) {
        pc.seenTid.set(tid, true);
        pc.trades.push({ time: f.time, px: dec(f.px), sz });
      }
    }
  }
}

console.log(
  `读入 ${files.length} 个文件，${stats.lines} 行 / ${stats.events} 个事件，目标币事件 ${stats.kept}，解析失败 ${stats.parseErrors}`,
);
console.log(`行形态：${JSON.stringify(stats.shapes)}`);
console.log(`数据覆盖：${new Date(minTime).toISOString()} → ${new Date(maxTime).toISOString()}`);

// ---------- 参考 K 线 ----------
const dayStart = Date.parse(`${date}T00:00:00Z`);
const dayEnd = dayStart + days * 86_400_000; // 不含

async function refCandles(coin, interval) {
  if (refDir) {
    const p = join(refDir, `${coin}-${interval}.json.gz`);
    if (existsSync(p)) {
      const j = JSON.parse(gunzipSync(readFileSync(p)).toString());
      return j.rows
        .map(([t, o, h, l, c, v, n]) => ({ t, o, h, l, c, v, n }))
        .filter((c) => c.t >= dayStart && c.t < dayEnd);
    }
  }
  const rows = await info({
    type: "candleSnapshot",
    req: { coin, interval, startTime: dayStart, endTime: dayEnd - 1 },
  });
  return rows.filter((c) => c.t >= dayStart && c.t < dayEnd);
}

// ---------- 聚合 + 比对 ----------
function aggregate(trades, intervalMs) {
  const m = new Map();
  for (const tr of trades) {
    const t = Math.floor(tr.time / intervalMs) * intervalMs; // [t, t+周期) 归桶，与文档 T = t + 周期 − 1 一致
    let c = m.get(t);
    if (!c) m.set(t, (c = { t, o: tr.px, h: tr.px, l: tr.px, c: tr.px, v: 0n, n: 0 }));
    if (tr.px > c.h) c.h = tr.px;
    if (tr.px < c.l) c.l = tr.px;
    c.c = tr.px;
    c.v += tr.sz;
    c.n++;
  }
  return m;
}

function sumByBucket(msMap, intervalMs) {
  const m = new Map();
  for (const [ms, v] of msMap) {
    const t = Math.floor(ms / intervalMs) * intervalMs;
    m.set(t, (m.get(t) ?? 0n) + v);
  }
  return m;
}

const report = {
  dataset,
  date,
  days,
  generatedAt: new Date().toISOString(),
  files: files.map((f) => basename(f)),
  coverage: { from: new Date(minTime).toISOString(), to: new Date(maxTime).toISOString() },
  lineShapes: stats.shapes,
  results: [],
};

for (const coin of coins) {
  const pc = perCoin[coin];
  // 同一时间戳内按出现顺序已是执行序；跨文件按时间稳定排序
  pc.trades.sort((a, b) => a.time - b.time);
  const tidHistogram = {};
  for (const n of pc.fillsPerTid.values()) tidHistogram[n] = (tidHistogram[n] ?? 0) + 1;

  for (const interval of intervals) {
    const ms = INTERVAL_MS[interval];
    const agg = aggregate(pc.trades, ms);
    const allSz = sumByBucket(pc.allFillSz, ms);
    const takerSz = sumByBucket(pc.takerSz, ms);
    const ref = await refCandles(coin, interval);
    // 只比完整落在数据覆盖范围内、且已收盘的 candle
    const comparable = ref.filter(
      (c) => c.t >= minTime && c.t + ms - 1 <= maxTime && c.t + ms <= Date.now(),
    );
    const fields = ["o", "h", "l", "c", "v", "n"];
    const mism = Object.fromEntries(fields.map((f) => [f, 0]));
    const volMatch = { tid: 0, taker: 0, half: 0 };
    const details = [];
    let anyMismatch = 0;
    for (const r of comparable) {
      const a = agg.get(r.t);
      const row = { t: new Date(r.t).toISOString(), diffs: {} };
      if (!a) {
        anyMismatch++;
        row.missingFromS3 = true;
        row.ref = { o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, n: r.n };
        if (details.length < detailLimit) details.push(row);
        continue;
      }
      const got = { o: fmt(a.o), h: fmt(a.h), l: fmt(a.l), c: fmt(a.c), v: fmt(a.v), n: a.n };
      for (const f of ["o", "h", "l", "c", "v"])
        if (dec(r[f]) !== dec(got[f])) (mism[f]++, (row.diffs[f] = { ref: r[f], s3: got[f] }));
      if (r.n !== got.n) (mism.n++, (row.diffs.n = { ref: r.n, s3: got.n }));
      if (dataset !== "node_trades") {
        const rv = dec(r.v);
        if (rv === a.v) volMatch.tid++;
        if (rv === (takerSz.get(r.t) ?? 0n)) volMatch.taker++;
        if (rv * 2n === (allSz.get(r.t) ?? 0n)) volMatch.half++;
      }
      if (Object.keys(row.diffs).length) {
        anyMismatch++;
        // 边界诊断：该 candle 前后 1 秒内是否有成交（归桶边界 / 时钟口径问题的典型症状）
        const edge = pc.trades.filter(
          (x) => Math.abs(x.time - r.t) <= 1000 || Math.abs(x.time - (r.t + ms)) <= 1000,
        );
        row.tradesWithin1sOfEdges = edge.length;
        if (details.length < detailLimit) details.push(row);
      }
    }
    const extraInS3 = [...agg.keys()].filter(
      (t) =>
        t >= dayStart &&
        t < dayEnd &&
        t >= minTime &&
        t + ms - 1 <= maxTime &&
        !ref.some((r) => r.t === t),
    );
    const res = {
      coin,
      interval,
      refCandles: ref.length,
      compared: comparable.length,
      mismatched: anyMismatch,
      mismatchRatio: comparable.length ? +(anyMismatch / comparable.length).toFixed(4) : null,
      fieldMismatch: mism,
      volumeRuleMatches: dataset === "node_trades" ? undefined : volMatch,
      fillsPerTidHistogram: dataset === "node_trades" ? undefined : tidHistogram,
      candlesOnlyInS3: extraInS3.map((t) => new Date(t).toISOString()),
      details,
    };
    report.results.push(res);
    const vm = res.volumeRuleMatches
      ? ` v口径命中 tid/taker/half=${volMatch.tid}/${volMatch.taker}/${volMatch.half}`
      : "";
    console.log(
      `${coin.padEnd(6)} ${interval.padEnd(3)} 比对 ${String(res.compared).padStart(3)} 根，不一致 ${anyMismatch}（${((res.mismatchRatio ?? 0) * 100).toFixed(2)}%）` +
        ` o/h/l/c/v/n=${fields.map((f) => mism[f]).join("/")}${vm}` +
        (res.fillsPerTidHistogram ? ` 每tid fill数=${JSON.stringify(tidHistogram)}` : ""),
    );
  }
}

mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `${dataset}-${date}${days > 1 ? `+${days}d` : ""}.json`);
writeFileSync(outFile, JSON.stringify(report, null, 2) + "\n");
console.log(`明细：${outFile}`);
