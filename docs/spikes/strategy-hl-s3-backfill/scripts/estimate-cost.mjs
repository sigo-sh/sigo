#!/usr/bin/env node
// 读 estimate-size.mjs 的两份产出，推「一次性回补」的下载量 / 费用 / 耗时。纯算术，不联网。
// 全部是估算：真实体积以 `aws s3 ls --recursive --summarize` 为准（命令见 FINDINGS「待 AWS 实测」）。
//
// 用法：node estimate-cost.mjs [--from 2025-07] [--to 2026-09] [--bytes-per-fill 119] [--parse-mbps 150]
//   --from / --to：按月闭区间（YYYY-MM），默认 2025-07 → 2026-09（新格式起点的 spec 说法 → 15m 接口窗口起点）
//   --bytes-per-fill：LZ4 后每条 fill 字节数，默认取 fill-bytes-sample.json 的 byBlock.lz4BytesPerFill
//   --parse-mbps：单核解压+解析吞吐（MB/s，未压缩口径），默认 150（本机合成数据实测，见 FINDINGS）
//
// 价格（AWS Price List API，ap-northeast-1；raw/aws-pricing-ap-northeast-1.json）：
//   传出到公网 $0.114/GB（首 10 TB/月）、$0.089/GB（其后 40 TB）；GET $0.0037/万次；LIST $0.0047/千次；
//   同区（ap-northeast-1）AWS 服务读取不收传出费（https://aws.amazon.com/s3/pricing/ Data transfer）。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : d;
};
const est = join(here, "../data/estimate");
const counts = JSON.parse(readFileSync(join(est, "trade-counts-monthly.json"), "utf8"));
const sample = JSON.parse(readFileSync(join(est, "fill-bytes-sample.json"), "utf8"));
const from = opt("from", "2025-07");
const to = opt("to", "2026-09");
const bpf = Number(opt("bytes-per-fill", sample.byBlock.lz4BytesPerFill));
const ratio = sample.byBlock.ratio;
const parseMBps = Number(opt("parse-mbps", "150"));

const GB = 1024 ** 3;
const internet = (gb) => Math.min(gb, 10240) * 0.114 + Math.max(0, gb - 10240) * 0.089;

let totTrades = 0;
let totDays = 0;
const rows = [];
for (const [m, kinds] of Object.entries(counts.byMonth).sort()) {
  if (m < from || m > to) continue;
  const trades = Object.values(kinds).reduce((s, n) => s + n, 0);
  const [y, mo] = m.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const gb = (trades * 2 * bpf) / GB; // 每笔成交两条 fill（买卖双方）
  rows.push({
    month: m,
    tradesPerDay: Math.round(trades / daysInMonth),
    mainPerpShare: +((kinds["perp-main"] ?? 0) / trades).toFixed(2),
    gbPerDay: +(gb / daysInMonth).toFixed(2),
    gbMonth: +gb.toFixed(1),
  });
  totTrades += trades;
  totDays += daysInMonth;
}
const totGb = (totTrades * 2 * bpf) / GB;
const objects = totDays * 24; // 每小时一个对象（目录结构待实测）
const req = (objects * 0.37) / 1e6 + (totDays * 0.0047) / 1e3;
const rawGb = totGb * ratio;
const cpuHours = (rawGb * 1024) / parseMBps / 3600;

console.table(rows);
console.log(
  JSON.stringify(
    {
      window: `${from} → ${to}（${totDays} 天）`,
      assumptions: {
        lz4BytesPerFill: bpf,
        lz4Ratio: ratio,
        fillsPerTrade: 2,
        objectsPerDay: 24,
        parseMBpsSingleCore: parseMBps,
      },
      trades: totTrades,
      downloadGB: +totGb.toFixed(0),
      uncompressedGB: +rawGb.toFixed(0),
      costUSD: {
        toInternet: +(internet(totGb) + req).toFixed(0),
        sameRegionEC2: +req.toFixed(2),
      },
      singleCoreParseHours: +cpuHours.toFixed(1),
    },
    null,
    2,
  ),
);
