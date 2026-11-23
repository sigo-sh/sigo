#!/usr/bin/env node
// 离线自测 compare-s3-candles.mjs 的解析 / 去重 / 归桶链路（不碰 S3、不碰 HL API）。
// 造一天的合成成交，按文档的三种行格式（node_fills_by_block / node_fills / node_trades）各写一份，
// 再造与之一致的参考 K 线快照，跑比对脚本，期望 0 不一致且 tid / taker / half 三个量口径全部命中。
// 需要本机 lz4（验证 LZ4 帧解压路径）。
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "hl-s3-selftest-"));
const DATE = "2026-10-28";
const D0 = Date.parse(`${DATE}T00:00:00Z`);
const M15 = 900_000;
const H1 = 3_600_000;

// 合成成交：每 15m 桶 3 笔（含恰在桶起点 0ms 的一笔、桶末 −1ms 的一笔），外加前一天末尾 / 后一天开头各一笔
const trades = [];
let tid = 1_000_000;
const push = (time, px) =>
  trades.push({ time, px, sz: "0.5", tid: tid++, hash: "0x" + tid.toString(16).padStart(64, "0") });
push(D0 - 1, 99_999);
for (let k = 0; k < 96; k++) {
  const t = D0 + k * M15;
  push(t, 100_000 + k); // 开
  push(t + 400_000, 100_000 + k + 7); // 高
  push(t + M15 - 1, 100_000 + k - 3); // 收（也是低）
}
push(D0 + 86_400_000, 123_456);

const user = (i) => "0x" + String(i).repeat(40).slice(0, 40);
const fillPair = (tr) => [
  [
    user(1),
    {
      coin: "BTC",
      px: `${tr.px}.0`,
      sz: tr.sz,
      side: "B",
      time: tr.time,
      startPosition: "0.0",
      dir: "Open Long",
      closedPnl: "0.0",
      hash: tr.hash,
      oid: 1,
      crossed: true,
      fee: "0.1",
      tid: tr.tid,
      feeToken: "USDC",
      twapId: null,
    },
  ],
  [
    user(2),
    {
      coin: "BTC",
      px: `${tr.px}.0`,
      sz: tr.sz,
      side: "A",
      time: tr.time,
      startPosition: "0.0",
      dir: "Open Short",
      closedPnl: "0.0",
      hash: tr.hash,
      oid: 2,
      crossed: false,
      fee: "0.0",
      tid: tr.tid,
      feeToken: "USDC",
      twapId: null,
    },
  ],
];
// 干扰项：别的币，必须被过滤掉
const noise = (time) => [
  user(3),
  {
    coin: "ETH",
    px: "4000.0",
    sz: "9",
    side: "B",
    time,
    hash: "0x0",
    oid: 3,
    crossed: true,
    tid: 1,
    feeToken: "USDC",
  },
];

const isoNoZ = (ms) => new Date(ms).toISOString().replace("Z", "");
const fmts = {
  // 新格式：一行一个块
  node_fills_by_block: trades.map((tr, i) =>
    JSON.stringify({
      local_time: isoNoZ(tr.time + 200),
      block_time: isoNoZ(tr.time),
      block_number: 800_000_000 + i,
      events: [...fillPair(tr), noise(tr.time)],
    }),
  ),
  // 旧 fills：一行一个 [user, fill]
  node_fills: trades.flatMap((tr) =>
    [...fillPair(tr), noise(tr.time)].map((l) => JSON.stringify(l)),
  ),
  // 旧 trades：一行一笔，side_info 双方
  node_trades: trades.map((tr) =>
    JSON.stringify({
      coin: "BTC",
      side: "B",
      time: isoNoZ(tr.time),
      px: `${tr.px}.0`,
      sz: tr.sz,
      hash: tr.hash,
      trade_dir_override: "Na",
      side_info: [
        { user: user(1), start_pos: "0", oid: 1, twap_id: null, cloid: null },
        { user: user(2), start_pos: "0", oid: 2, twap_id: null, cloid: null },
      ],
    }),
  ),
};

// 参考 K 线（独立于被测脚本的朴素计算）
function candles(ms) {
  const m = new Map();
  for (const tr of trades) {
    if (tr.time < D0 || tr.time >= D0 + 86_400_000) continue;
    const t = Math.floor(tr.time / ms) * ms;
    const c = m.get(t) ?? { t, o: tr.px, h: tr.px, l: tr.px, c: tr.px, n: 0 };
    c.h = Math.max(c.h, tr.px);
    c.l = Math.min(c.l, tr.px);
    c.c = tr.px;
    c.n++;
    m.set(t, c);
  }
  return [...m.values()].map((c) => [
    c.t,
    `${c.o}.0`,
    `${c.h}.0`,
    `${c.l}.0`,
    `${c.c}.0`,
    String(c.n * 0.5),
    c.n,
  ]);
}
const refDir = join(root, "ref");
mkdirSync(refDir);
for (const [iv, ms] of [
  ["15m", M15],
  ["1h", H1],
])
  writeFileSync(join(refDir, `BTC-${iv}.json.gz`), gzipSync(JSON.stringify({ rows: candles(ms) })));

let failed = 0;
for (const [ds, ls] of Object.entries(fmts)) {
  const dir = join(root, ds);
  mkdirSync(dir);
  // 拆成三个「小时文件」，中间那个用 LZ4 压缩、其余明文，两条读取路径都覆盖
  const a = Math.floor(ls.length / 3);
  const parts = [ls.slice(0, a), ls.slice(a, 2 * a), ls.slice(2 * a)];
  parts.forEach((p, i) => writeFileSync(join(dir, `${i}`), p.join("\n") + "\n"));
  execFileSync("lz4", ["-q", "-f", "--rm", join(dir, "1"), join(dir, "1.lz4")]);
  const out = join(root, "out");
  execFileSync(
    process.execPath,
    [
      join(here, "compare-s3-candles.mjs"),
      "--dataset",
      ds,
      "--date",
      DATE,
      "--coins",
      "BTC",
      "--local-dir",
      dir,
      "--ref",
      refDir,
      "--out",
      out,
    ],
    { stdio: "inherit" },
  );
  const rep = JSON.parse(readFileSync(join(out, `${ds}-${DATE}.json`), "utf8"));
  for (const r of rep.results) {
    const expectCompared = r.interval === "15m" ? 96 : 24;
    const okVol =
      ds === "node_trades" ||
      (r.volumeRuleMatches.tid === expectCompared &&
        r.volumeRuleMatches.taker === expectCompared &&
        r.volumeRuleMatches.half === expectCompared);
    const ok =
      r.compared === expectCompared &&
      r.mismatched === 0 &&
      okVol &&
      r.candlesOnlyInS3.length === 0;
    if (!ok) failed++;
    console.log(
      `${ok ? "✓" : "✗"} ${ds} ${r.interval} compared=${r.compared}/${expectCompared} mismatched=${r.mismatched}`,
    );
  }
}
console.log(failed ? `✗ ${failed} 项失败（工作目录 ${root}）` : `✓ 全部通过（工作目录 ${root}）`);
process.exit(failed ? 1 : 0);
