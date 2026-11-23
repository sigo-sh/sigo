#!/usr/bin/env node
// workspace-check-types.mjs —— 每个 workspace 的 `check-types` task 的唯一实现（ADR-0308 §3，SIGLA-2502）。
//
// 在包目录下由 turbo 调起（`node ../../scripts/workspace-check-types.mjs`），对本包**全部** tsconfig
// （tsconfig.json / tsconfig.test.json / tsconfig.stories.json，含 e2e/、webview-src/ 等子目录）逐个
// `tsc -p <cfg> --noEmit`。项目自动发现、不手写清单：新增 tsconfig 不必改 package.json。
// 是否每个包都走本脚本、是否每个 .ts 都被某个 tsconfig 覆盖，由 `node scripts/typecheck.mjs` 审计。
//
// 包内串行：并行度交给 turbo（`--concurrency`），单进程峰值 = 本包最大那个 tsc，CI 才算得清内存账。
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { discoverPackageProjects } from "./typecheck.mjs";
import { WORKSPACE_HEAP_MB } from "./workspace-heap.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TSC = path.join(ROOT, "node_modules/typescript/bin/tsc");
const packageDirectory = process.cwd();
const label = path.relative(ROOT, packageDirectory) || ".";

const projects = discoverPackageProjects(packageDirectory);
if (projects.length === 0) {
  // fail-closed：走了本脚本却一个 tsconfig 都没有，多半是 cwd 错位，别静默绿。
  console.error(`✗ check-types ${label}：没有发现任何 tsconfig`);
  process.exit(1);
}

let failed = 0;
for (const config of projects) {
  const started = Date.now();
  // 堆上限显式给：容器里 Node 按 cgroup 推默认堆（5G 容器约 2G），mobile 的 tsc 会 heap OOM（SIGLA-2502 CI 实测）；
  // 取值与理由见 workspace-heap.mjs（与 workspace-lint.mjs 同一常量）。
  const args = [
    `--max-old-space-size=${WORKSPACE_HEAP_MB}`,
    TSC,
    "-p",
    config,
    "--noEmit",
    "--pretty",
    "false",
  ];
  const result = spawnSync(process.execPath, args, {
    cwd: packageDirectory,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const name = path.relative(packageDirectory, config);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status === 0) {
    process.stdout.write(`✓ tsc ${label}/${name}  ${seconds}s\n`);
  } else {
    failed += 1;
    process.stdout.write(`✗ tsc ${label}/${name}  ${seconds}s\n${result.stdout}${result.stderr}`);
  }
}
if (failed > 0) process.exit(1);
