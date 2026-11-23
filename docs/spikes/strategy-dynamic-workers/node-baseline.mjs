/* eslint-disable no-console -- spike 驱动脚本，结果打到 stdout */
// SIGLA-1865：同一份计算负载（guests/compute.guest.js）在本机 Node 上的 CPU 基线，用来和 workerd 本地 / 线上对照。
// 用法：node docs/spikes/strategy-dynamic-workers/node-baseline.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import BigNumber from "bignumber.js";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "src/guests/compute.guest.js"), "utf8");
const compute = await import(`data:text/javascript;base64,${Buffer.from(src).toString("base64")}`);

const cpuMs = (fn) => {
  const c0 = process.cpuUsage();
  fn();
  const c = process.cpuUsage(c0);
  return (c.user + c.system) / 1000;
};
const pct = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const summary = (a) => ({ n: a.length, p50: +pct(a, 50).toFixed(3), p95: +pct(a, 95).toFixed(3) });

const bars1000 = compute.genBars(1000, 42);
const bars35k = compute.genBars(35040, 42);
const state = { equity: "10000" };

// 冷：首次调用（含 JIT 预热前的解释执行）
const firstEval = cpuMs(() => compute.evaluateOnce({ close: bars1000.close, state }, BigNumber));
const evals = Array.from({ length: 200 }, () =>
  cpuMs(() => compute.evaluateOnce({ close: bars1000.close, state }, BigNumber)),
);
const firstBt = cpuMs(() => compute.backtest(bars35k, BigNumber));
const bts = Array.from({ length: 10 }, () => cpuMs(() => compute.backtest(bars35k, BigNumber)));

console.log(
  JSON.stringify(
    {
      node: process.version,
      evaluateOnce1000: { firstMs: +firstEval.toFixed(3), warm: summary(evals) },
      backtest35040: { firstMs: +firstBt.toFixed(3), warm: summary(bts) },
      backtestResult: compute.backtest(bars35k, BigNumber),
    },
    null,
    2,
  ),
);
/* eslint-enable no-console -- 与文件头的 disable 成对 */
