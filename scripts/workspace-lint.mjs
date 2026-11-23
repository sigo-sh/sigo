#!/usr/bin/env node
// workspace-lint.mjs —— 每个 workspace 的 `lint` task 的唯一实现（ADR-0308 §3，SIGLA-2502）。
//
// 在包目录下由 turbo 调起（`node ../../scripts/workspace-lint.mjs`），从仓库根以根 eslint.config.mjs
// lint 本包**整棵**目录（不只 src：web e2e/、bot tests/ 等一并在内），口径与原 `scripts/eslint-repo.mjs`
// 逐 unit 跑法一致：`--quiet`（warn 不阻断，任一 error 即红）。
// 🔒 只读：不 --fix、不 prettier --write——CI 与缓存回放只认「当前内容」的结论；要自动修用根 `pnpm lint:fix`。
// 不用 eslint 自身的 --cache：type-aware 规则的结论依赖别的文件，per-file 缓存跨提交会给出过期结论；
// 缓存粒度交给 turbo（包内容 + 经 ^transit 链入的上游包）。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { WORKSPACE_HEAP_MB } from "./workspace-heap.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ESLINT = path.join(ROOT, "node_modules/eslint/bin/eslint.js");
const unit = path.relative(ROOT, process.cwd()).split(path.sep).join("/");
if (unit === "" || unit.startsWith("..")) {
  console.error(`✗ workspace-lint：须在 workspace 目录下运行（当前 ${process.cwd()}）`);
  process.exit(1);
}

const started = Date.now();
const result = spawnSync(
  process.execPath,
  [ESLINT, "--quiet", "--no-error-on-unmatched-pattern", `${unit}/**/*.{ts,tsx,js,jsx,mjs,cjs}`],
  {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      // 堆上限必须低于 CI runner 的 5G cgroup（理由见 workspace-heap.mjs）。
      NODE_OPTIONS:
        `${process.env.NODE_OPTIONS ?? ""} --max-old-space-size=${WORKSPACE_HEAP_MB}`.trim(),
    },
  },
);
const seconds = ((Date.now() - started) / 1000).toFixed(1);
if (result.signal) {
  // 被信号杀掉时 ESLint 来不及输出任何东西，不点名就只剩一行看不懂的 exit 1。
  console.error(
    `✗ eslint ${unit}  ${seconds}s —— 进程被 ${result.signal} 杀掉（多半是内存超出容器限额）`,
  );
  process.exit(1);
}
if (result.status !== 0) {
  console.error(
    `✗ eslint ${unit}  ${seconds}s —— 修掉再推；确属合理例外用 \`// eslint-disable-next-line <rule> -- 原因\`（裸 disable 本身也是 error）。`,
  );
  process.exit(result.status ?? 1);
}
process.stdout.write(`✓ eslint ${unit}  ${seconds}s\n`);
