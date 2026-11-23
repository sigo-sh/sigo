#!/usr/bin/env node
// 打包沙箱里跑的两个模块（SIGLA-1870，ADR-0227 第 3 条）：引擎入口（`src/sandbox/guest/engine.ts`，含引擎核心与
// bignumber.js）和屏蔽层（`src/sandbox/guest/prelude.ts`），各打成一个 ESM 文本，写到 `src/sandbox/generated/*.txt`
// （wrangler 默认把 `.txt` 当 Text 模块导入，外壳拿它们拼 Dynamic Worker 的 modules）。生成物不入库：`dev` / `test` /
// `cf:deploy` 之前跑；绕过这几个脚本直接 `wrangler deploy` 会因为找不到生成物而打包失败。
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "src/sandbox/generated");

const ENTRIES = [
  ["src/sandbox/guest/engine.ts", "engine.txt"],
  ["src/sandbox/guest/prelude.ts", "prelude.txt"],
];

mkdirSync(OUT_DIR, { recursive: true });
for (const [entry, output] of ENTRIES) {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    mainFields: ["module", "main"],
    conditions: ["workerd", "worker", "import"],
    // 不压缩：引擎包的栈帧要可读；用户脚本的位置在版本模块里，和这里无关。
    minify: false,
    legalComments: "none",
    write: false,
    logLevel: "warning",
  });
  const [file] = result.outputFiles;
  writeFileSync(path.join(OUT_DIR, output), file.text);
  console.log(`sandbox: ${output} ${(file.text.length / 1024).toFixed(1)} KB`);
}
