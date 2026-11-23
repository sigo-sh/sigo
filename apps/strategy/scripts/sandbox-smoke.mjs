#!/usr/bin/env node
// 沙箱逃逸冒烟（SIGLA-1870，spec §10）：本地 workerd 不执行 `cpuMs` 和 128 MB 内存上限（SIGLA-1865 FINDINGS §2 / §4），
// 「死循环 / 超内存的脚本被终止」只能对部署好的环境验。走公开 API（要一个该环境的会话 token），会在该所有者名下建一个
// 「sandbox smoke」脚本和几个版本、回测（每次跑占 4 次当日回测配额）。
//
//   node scripts/sandbox-smoke.mjs https://strategy.testnet.sigla.pro <session-token>
//
// 期望：fetch / Date 保存时 422；死循环 → 回测失败 cpu_limit_exceeded（新 isolate 首次约 2 s + 2 × 5 s 才掐，整次请求
// 十几秒）；一次性涨爆内存 → memory_limit_exceeded；对照组正常完成。
const [base, token] = process.argv.slice(2);
if (base === undefined || token === undefined) {
  console.error("usage: node scripts/sandbox-smoke.mjs <base-url> <session-token>");
  process.exit(2);
}

async function call(method, path, body) {
  const response = await fetch(`${base}/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() };
}

const CASES = [
  { name: "network", source: 'fetch("https://example.com/");', expect: { saveStatus: 422 } },
  { name: "clock", source: "const t = Date.now();", expect: { saveStatus: 422 } },
  { name: "control", source: "const rsi = ta.rsi(close, 14);", expect: { outcome: "completed" } },
  { name: "endless loop", source: "for (;;) {}", expect: { code: "cpu_limit_exceeded" } },
  {
    name: "memory blowup",
    source: "const blocks = [];\nfor (;;) blocks.push(new Array(1 << 20).fill(close.at(0)));",
    expect: { code: "memory_limit_exceeded" },
  },
];

const script = await call("POST", "/scripts", { name: "sandbox smoke", description: "SIGLA-1870" });
if (script.status !== 201)
  throw new Error(`create script: ${script.status} ${JSON.stringify(script.json)}`);
const scriptId = script.json.script.id;
const runConfig = await call("POST", `/scripts/${scriptId}/run-configs`, {
  coin: "BTC",
  interval: "4h",
  leverage: 1,
});
const runConfigId = runConfig.json.runConfig.id;

let failures = 0;
for (const testCase of CASES) {
  const saved = await call("POST", `/scripts/${scriptId}/versions`, { source: testCase.source });
  let verdict;
  if (testCase.expect.saveStatus !== undefined) {
    verdict = saved.status === testCase.expect.saveStatus ? "ok" : "FAIL";
    console.log(`${verdict}  ${testCase.name}: save ${saved.status} ${saved.json.detail ?? ""}`);
  } else {
    const started = Date.now();
    const backtest = await call("POST", "/backtests", {
      versionId: saved.json.version.id,
      runConfigId,
      lookback: { amount: 1, unit: "months" },
    });
    const outcome = backtest.json.backtest?.outcome;
    const actual = outcome?.status === "failed" ? outcome.error.code : outcome?.status;
    const wanted = testCase.expect.code ?? testCase.expect.outcome;
    verdict = actual === wanted ? "ok" : "FAIL";
    console.log(
      `${verdict}  ${testCase.name}: ${backtest.status} ${actual} (${Date.now() - started} ms)`,
    );
  }
  if (verdict !== "ok") failures += 1;
}
process.exit(failures === 0 ? 0 : 1);
