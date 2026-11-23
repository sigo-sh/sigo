#!/usr/bin/env node
// Worker 启动 CPU 预算闸（SIG-228 跟进）。Cloudflare 对每个 isolate 的启动（产物解析编译 + 全部模块顶层求值）有 CPU 硬上限，
// 超了 `wrangler versions upload` 直接拒（「Script startup exceeded CPU time limit」，release-testnet 整轮回退）。
// 本闸在 CI 里把这条线提前：
//
//   1. 按真实部署条件打每个 Worker：`wrangler deploy --dry-run --containers-rollout=none`（同 bot 的 ci:bundle，不构建容器镜像）；
//   2. 在 Node 里同线程加载产物：`cloudflare:*` 换成最小桩，wrangler 的 Text / Data / Wasm 模块按扩展名还原，
//      全局 `WebSocket` 先换成桩（Node 的 WebSocket 是 undici 懒加载，第一次访问要多付 ~20 ms，workerd 原生没有这笔）；
//   3. 量「导入整个产物」的 CPU（解析 + 编译 + 顶层求值），多跑取中位；
//   4. 同一进程再量一份固定的合成基准模块，算比值 = 产物 CPU / 基准 CPU——换机器（本地 / CI runner）比值稳定，绝对毫秒不稳定；
//   5. 比值超预算即红。
//
// 预算怎么定（SIG-228 跟进实测，本机 5 次中位）：bot 被 Cloudflare 拒的那版（develop 2f1607d406）比值 1.41，修后 1.02；
// strategy 0.60、server 0.69。被拒那版就是「贴线」的参照：bot 预算卡在它之下约 15%，strategy / server 卡在它的六成。
// 红了先查哪些模块在顶层干活（惰性构建 / 首次使用时再 import / 拆依赖），别直接抬预算。
//
// 用法：node scripts/check-worker-startup.mjs                全部 Worker（bot / strategy / server / execution）
//       node scripts/check-worker-startup.mjs bot            只量一个
//       node scripts/check-worker-startup.mjs --print        只打印比值不判（调预算用）
//       node scripts/check-worker-startup.mjs --self-test    判定逻辑红绿环（ci-fixtures 自动发现）
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 被 Cloudflare 拒的那版 bot（develop 2f1607d406）在本闸口径下的比值，预算以它为参照。 */
export const BOT_REJECTED_RATIO = 1.41;

/** 每个 Worker 的预算（比值上限），定法见文件头。 */
export const BUDGETS = {
  bot: 1.2,
  strategy: 0.85,
  server: 0.85,
  execution: 0.85,
};

const RUNS = 5;

/** 判定（纯函数，红绿环测它）：中位比值超预算即违约。 */
export function judge(worker, ratios, budget) {
  const sorted = [...ratios].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return {
    worker,
    median,
    budget,
    ok: median <= budget,
    message:
      median <= budget
        ? `${worker}：启动 CPU 比值 ${median.toFixed(2)}（预算 ${budget}）`
        : `${worker}：启动 CPU 比值 ${median.toFixed(2)} 超出预算 ${budget}——先看哪些模块顶层在干活（惰性构建 / 首次使用时再 import），别直接抬预算`,
  };
}

// ── 测量 ────────────────────────────────────────────────────────────────────

/** 子进程里跑的测量脚本：注册同线程模块钩子 → 量基准 → 量产物，回一行 JSON。 */
const PROBE = String.raw`
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const STUB = [
  "class Base { constructor(ctx, bindings) { this.ctx = ctx; this.bindings = bindings; } }",
  "export class DurableObject extends Base {}",
  "export class WorkerEntrypoint extends Base {}",
  "export class WorkflowEntrypoint extends Base {}",
  "export class RpcTarget {}",
  "export class RpcStub {}",
  "const bindingsStub = {};",
  "export { bindingsStub as env };",
  "export function waitUntil() {}",
  "export default {};",
].join("\n");

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("cloudflare:"))
      return { url: "data:text/javascript," + encodeURIComponent(STUB), shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (/\.(txt|html|md|sql|css)$/.test(url))
      return { format: "module", source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")) + ";", shortCircuit: true };
    if (/\.wasm$/.test(url))
      return { format: "module", source: "export default new WebAssembly.Module(new Uint8Array(" + JSON.stringify([...readFileSync(new URL(url))]) + "));", shortCircuit: true };
    if (/\.bin$/.test(url))
      return { format: "module", source: "export default new Uint8Array(" + JSON.stringify([...readFileSync(new URL(url))]) + ").buffer;", shortCircuit: true };
    return next(url, context);
  },
});

globalThis.WebSocket = class WebSocket {};
const cpuUsage = process.cpuUsage.bind(process);
const write = process.stdout.write.bind(process.stdout);
const cpuOf = async (file) => {
  const start = cpuUsage();
  await import(pathToFileURL(file).href);
  const used = cpuUsage(start);
  return (used.user + used.system) / 1000;
};
const [baseline, bundle] = process.argv.slice(2);
const baselineMs = await cpuOf(baseline);
const bundleMs = await cpuOf(bundle);
write(JSON.stringify({ baselineMs, bundleMs }) + "\n");
`;

/**
 * 合成基准：确定性生成的 ESM（几千个函数 / 对象字面量 / 闭包 + 一段顶层求值），量的正是「解析编译 + 顶层求值」这类开销。
 * 只用来给机器速度定标，内容不重要，固定即可。
 */
function baselineSource() {
  const parts = [];
  for (let i = 0; i < 4000; i++) {
    parts.push(
      `function f${i}(a, b) { const o = { k${i}: a, v: b, list: [a, b, ${i}], nested: { x: a + ${i}, y: String(b) } }; return o.nested.x > ${i} ? o : null; }`,
      `const c${i} = Object.freeze({ id: ${i}, name: "n${i}", tags: ["t${i % 7}", "u${i % 11}"], run: (x) => f${i}(x, ${i}) });`,
    );
  }
  parts.push(
    "let acc = 0;",
    "for (let r = 0; r < 40; r++) for (const c of [" +
      Array.from({ length: 4000 }, (_, i) => `c${i}`).join(",") +
      "]) { const v = c.run(r); if (v !== null) acc += v.list.length; }",
    "export default acc;",
  );
  return parts.join("\n");
}

function bundleWorker(worker, outdir) {
  const wranglerPkg = createRequire(path.join(ROOT, "apps", worker, "package.json")).resolve(
    "wrangler/package.json",
  );
  const wrangler = path.join(path.dirname(wranglerPkg), "bin/wrangler.js");
  // 与发布打包（scripts/release/bundle.mjs）同口径：app 有 `release:prebuild` 先跑（如 strategy 的沙箱产物），
  // 否则干净检出里 dry-run 缺生成文件直接失败
  const appDir = path.join(ROOT, "apps", worker);
  const pkg = JSON.parse(readFileSync(path.join(appDir, "package.json"), "utf8"));
  if (pkg.scripts?.["release:prebuild"]) {
    const prebuild = spawnSync("pnpm", ["run", "release:prebuild"], {
      cwd: appDir,
      stdio: ["ignore", "ignore", "inherit"],
    });
    if (prebuild.status !== 0)
      throw new Error(`${worker}：release:prebuild 失败（exit ${prebuild.status}）`);
  }
  const result = spawnSync(
    process.execPath,
    [wrangler, "deploy", "--dry-run", "--containers-rollout=none", "--outdir", outdir, "--env="],
    { cwd: path.join(ROOT, "apps", worker), stdio: ["ignore", "ignore", "inherit"] },
  );
  if (result.status !== 0)
    throw new Error(`${worker}：wrangler deploy --dry-run 失败（exit ${result.status}）`);
  return path.join(outdir, "index.js");
}

function measure(worker, work) {
  const outdir = path.join(work, worker);
  const bundle = bundleWorker(worker, outdir);
  const probe = path.join(work, "probe.mjs");
  const baseline = path.join(work, "baseline.mjs");
  const ratios = [];
  for (let run = 0; run < RUNS; run++) {
    // 每轮新进程 + 基准文件换名：模块缓存不跨轮，量的都是冷启动
    const runBaseline = baseline.replace(".mjs", `-${run}.mjs`);
    writeFileSync(runBaseline, baselineSource());
    const result = spawnSync(process.execPath, ["--no-warnings", probe, runBaseline, bundle], {
      cwd: outdir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    });
    if (result.status !== 0) throw new Error(`${worker}：加载产物失败（exit ${result.status}）`);
    const line = result.stdout.trim().split("\n").at(-1) ?? "";
    const { baselineMs, bundleMs } = JSON.parse(line);
    ratios.push(bundleMs / baselineMs);
  }
  return ratios;
}

// ── 红绿环 ──────────────────────────────────────────────────────────────────

function selfTest() {
  const cases = [
    { name: "中位在预算内 → 绿", ratios: [1.0, 1.1, 1.05, 3.5, 0.9], budget: 1.2, ok: true },
    {
      name: "中位超预算 → 红（个别快跑不救）",
      ratios: [1.3, 0.5, 1.35, 1.25, 1.4],
      budget: 1.2,
      ok: false,
    },
    { name: "恰在预算上 → 绿", ratios: [1.2, 1.2, 1.2], budget: 1.2, ok: true },
    {
      name: "被拒那版的比值必须过不了 bot 预算",
      ratios: [BOT_REJECTED_RATIO],
      budget: BUDGETS.bot,
      ok: false,
    },
  ];
  const bad = cases.filter((c) => judge("probe", c.ratios, c.budget).ok !== c.ok);
  for (const c of cases) console.log(`${bad.includes(c) ? "✗" : "✓"} ${c.name}`);
  if (bad.length > 0) {
    console.error(`\n✗ check-worker-startup 红绿环 ${bad.length}/${cases.length} 红`);
    process.exit(1);
  }
  console.log(`\n✓ check-worker-startup 红绿环 ${cases.length}/${cases.length} 绿`);
}

// ── 入口 ────────────────────────────────────────────────────────────────────

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else {
    const print = process.argv.includes("--print");
    const named = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
    const workers = named.length > 0 ? named : Object.keys(BUDGETS);
    const work = mkdtempSync(path.join(tmpdir(), "sigla-worker-startup-"));
    try {
      writeFileSync(path.join(work, "probe.mjs"), PROBE);
      const failures = [];
      for (const worker of workers) {
        if (!(worker in BUDGETS))
          throw new Error(`未知 Worker：${worker}（可选 ${Object.keys(BUDGETS).join(" / ")}）`);
        const ratios = measure(worker, work);
        const verdict = judge(worker, ratios, BUDGETS[worker]);
        console.log(
          `${verdict.ok || print ? "✓" : "✗"} ${verdict.message}  [${ratios.map((r) => r.toFixed(2)).join(" ")}]`,
        );
        if (!verdict.ok && !print) failures.push(verdict.message);
      }
      if (failures.length > 0) {
        console.error(`\n🔴 Worker 启动 CPU 预算闸未过：\n- ${failures.join("\n- ")}`);
        process.exitCode = 1;
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
}
