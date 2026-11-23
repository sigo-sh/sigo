// 把本 Worker 打成单文件 ESM，给别的 Worker 的集成测当 miniflare 辅助 worker 用（SIG-88：apps/bot 的集成测经真 `TradeExecutionRpc`
// 与 Queue 事件跑写意图全链路）。只给测试用，不进部署产物（部署走 `wrangler deploy`）。
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 打包到 `outFile`（绝对路径），回该路径。 */
export async function buildExecutionTestWorker(outFile) {
  mkdirSync(path.dirname(outFile), { recursive: true });
  await build({
    absWorkingDir: ROOT,
    entryPoints: ["src/index.ts"],
    outfile: outFile,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    mainFields: ["module", "main"],
    conditions: ["workerd", "worker", "import"],
    external: ["cloudflare:*", "node:*"],
    minify: false,
    legalComments: "none",
    logLevel: "warning",
  });
  return outFile;
}

// `node scripts/build-test-worker.mjs <outFile>`：别的包的 vitest 配置按路径调（不跨包 import）。
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = await buildExecutionTestWorker(
    path.resolve(process.argv[2] ?? path.join(ROOT, ".wrangler/test-worker/index.mjs")),
  );
  console.log(out);
}
