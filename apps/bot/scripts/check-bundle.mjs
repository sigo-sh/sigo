// CI 打包闸（ADR-0188 §2.7）：`wrangler deploy --dry-run` 按真实部署条件打 Worker，断言
//   1. gzip 体积 ≤ 预算（Workers 付费档上限 10 MB；预算留给 SIGLA-1656 的 Think harness + provider 栈）；
//   2. 产物不含 react / react-dom / zustand（`/server` 门纪律，lint 守 import、这里守真实产物）。
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// 1.5 MiB → 2 MiB（SIGLA-2479）：Skill 库落地后实测 gzip 1650.7 KiB；仍远低于付费档 10 MB 上限，
// 留 ~350 KiB 余量给后续 harness，再超先看 metafile 里谁涨了。
const GZIP_BUDGET_BYTES = 2 * 1024 * 1024;
const FORBIDDEN_PACKAGES = /node_modules\/(react|react-dom|zustand)\//;

const botRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outdir = mkdtempSync(path.join(tmpdir(), "sigla-bot-bundle-"));
// 从 bot 包解析 wrangler：全仓 catalog 单版本 + hoisted 布局下它装在根 node_modules，不在 apps/bot 下
// （SIGLA-2509）。按解析而非写死路径，日后版本再分叉、装回 apps/bot/node_modules 也照样找得到。
const wranglerPkg = createRequire(path.join(botRoot, "package.json")).resolve(
  "wrangler/package.json",
);
const wrangler = path.join(path.dirname(wranglerPkg), "bin/wrangler.js");
// 默认打顶层 env（testnet）；`node scripts/check-bundle.mjs --env mainnet` 打生产 env。
const envArgs = process.argv.length > 2 ? process.argv.slice(2) : ["--env="];

try {
  const result = spawnSync(
    process.execPath,
    // `--containers-rollout=none`：只打 Worker 产物、不构建云电脑容器镜像——本闸只管 Worker bundle，
    // 构建镜像要 Docker，而 CI runner 容器刻意不挂 docker.sock（ADR-0308 §7）。
    [
      wrangler,
      "deploy",
      "--dry-run",
      "--containers-rollout=none",
      "--outdir",
      outdir,
      "--metafile",
      ...envArgs,
    ],
    { cwd: botRoot, stdio: ["ignore", "ignore", "inherit"] },
  );
  if (result.status !== 0)
    throw new Error(
      `wrangler deploy --dry-run 失败（exit ${result.status}${result.error ? `，${result.error.message}` : ""}）`,
    );

  const code = readFileSync(path.join(outdir, "index.js"));
  const metafile = JSON.parse(readFileSync(path.join(outdir, "bundle-meta.json"), "utf8"));
  const inputs = Object.keys(metafile.inputs);
  const forbidden = inputs.filter((input) => FORBIDDEN_PACKAGES.test(input));
  const gzipBytes = gzipSync(code).length;

  const failures = [];
  if (!inputs.some((input) => input.endsWith("contexts/bot/src/server.ts"))) {
    failures.push("产物里没有 @sigla/bot/server 门（防空跑）");
  }
  if (forbidden.length > 0)
    failures.push(`产物混入 React / zustand：\n  ${forbidden.join("\n  ")}`);
  if (gzipBytes > GZIP_BUDGET_BYTES) {
    failures.push(`gzip ${gzipBytes} B 超出预算 ${GZIP_BUDGET_BYTES} B`);
  }

  const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;
  process.stdout.write(
    `apps/bot bundle：raw ${kib(code.length)} / gzip ${kib(gzipBytes)}（预算 ${kib(GZIP_BUDGET_BYTES)}）` +
      "\n",
  );
  if (failures.length > 0) {
    console.error(`🔴 打包闸未过：\n- ${failures.join("\n- ")}`);
    process.exitCode = 1;
  }
} finally {
  rmSync(outdir, { recursive: true, force: true });
}
