/* eslint-disable no-console -- spike 驱动脚本，结果打到 stdout */
// SIGLA-1865：对 loader Worker 跑整套实验，原始 JSON 写到 results/<label>/。
// 用法：
//   本地：wrangler dev --port 8799 后  node run.mjs http://127.0.0.1:8799 local
//   线上：wrangler deploy 后          node run.mjs https://sigla-spike-strategy-dynamic-workers.<子域>.workers.dev online
// 本地默认跳过真死循环（本地不执行 cpuMs，死循环会卡死整个 workerd），加 --forever 才跑，且必须放最后。
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [base, label = "local", ...flags] = process.argv.slice(2);
if (!base) {
  console.error("用法：node run.mjs <baseUrl> <label> [--forever] [--billing]");
  process.exit(1);
}
const online = label !== "local";
const outDir = join(dirname(fileURLToPath(import.meta.url)), "results", label);
mkdirSync(outDir, { recursive: true });

async function hit(name, path, timeoutMs = 120_000) {
  const t0 = Date.now();
  let body;
  try {
    const r = await fetch(base + path, { signal: AbortSignal.timeout(timeoutMs) });
    const text = await r.text();
    try {
      body = { status: r.status, ...JSON.parse(text) };
    } catch {
      body = { status: r.status, raw: text.slice(0, 2000) };
    }
  } catch (e) {
    body = { clientError: `${e.name}: ${e.message}` };
  }
  body.clientWallMs = Date.now() - t0;
  body.at = new Date(t0).toISOString();
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(body, null, 2));
  console.log(`${name.padEnd(28)} ${body.status ?? body.clientError} ${body.clientWallMs}ms`);
  return body;
}

const nextMinute = () => new Promise((r) => setTimeout(r, 60_000 - (Date.now() % 60_000) + 2_000));

// 1. 断网
await hit("net-null", "/net?outbound=null");
await hit("net-omit", "/net?outbound=omit");
// 3. 时钟冻结 + 屏蔽
await hit("clock", "/clock?iters=50000000");
await hit("sandbox-control", "/sandbox?prelude=0");
await hit("sandbox-control-nonode", "/sandbox?prelude=0&nonode=1");
await hit("sandbox-prelude", "/sandbox?prelude=1");
await hit("sandbox-prelude-harden-nonode", "/sandbox?prelude=1&harden=1&nonode=1");
await hit("sandbox-prelude-harden-nonode-sub0", "/sandbox?prelude=1&harden=1&nonode=1&sub=0");
// 5. 多版本打包
await hit("multi-harden0", "/multi?harden=0&lazy=1");
await hit("multi-harden1-lazy", "/multi?harden=1&lazy=1");
await hit("multi-harden1-eager", "/multi?harden=1&lazy=0");
await hit("multi-harden1-lazy-30v", "/multi?harden=1&lazy=1&versions=30");
// 6. 冷启动 / CPU
await hit("bench-cold", `/bench?mode=cold&n=${online ? 30 : 20}`, 300_000);
await hit("bench-cold-64kb", `/bench?mode=cold&n=${online ? 30 : 20}&kb=64`, 300_000);
await hit("bench-warm", "/bench?mode=warm&n=200", 300_000);
await hit("bench-warm-state64kb", "/bench?mode=warm&n=200&stateKb=64", 300_000);
await hit("bench-backtest", "/bench?mode=backtest&n=5", 300_000);
// 2. cpuMs：有界忙循环（本地会跑完，线上应被掐）
await hit("cpu-spin-code-50", "/cpu?limit=50&how=code&op=spin&iters=300000000");
await hit("cpu-spin-entrypoint-50", "/cpu?limit=50&how=entrypoint&op=spin&iters=300000000");
// 4. 内存（本地不设上限，最多涨到 max 就停）
await hit("mem-buffer-inc", `/mem?mode=buffer&step=8&max=${online ? 512 : 384}`, 300_000);
await hit("mem-heap-inc", `/mem?mode=heap&step=8&max=${online ? 512 : 384}`, 300_000);
await hit(
  "mem-heap-single",
  `/mem?mode=heap&step=8&max=${online ? 512 : 384}&style=single`,
  300_000,
);

if (flags.includes("--billing")) {
  // 5. 计费计数：每步落在独立的整分钟窗口里，之后用 billing-count.mjs 按窗口查 distinctDynamicWorkerCount
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  for (const step of ["A", "B", "C", "D", "E"]) {
    await nextMinute();
    await hit(`billing-${step}`, `/billing?step=${step}&day=${day}`);
  }
}

if (online || flags.includes("--forever")) {
  // 2. 真死循环：本地会卡死 workerd，所以放最后
  for (const limit of [10, 50, 100, 500])
    await hit(`cpu-forever-code-${limit}`, `/cpu?limit=${limit}&how=code&op=forever`, 60_000);
  await hit("cpu-forever-entrypoint-50", "/cpu?limit=50&how=entrypoint&op=forever", 60_000);
  await hit("cpu-forever-fetch-50", "/cpu?limit=50&how=code&op=fetch", 60_000);
}
/* eslint-enable no-console -- 与文件头的 disable 成对 */
