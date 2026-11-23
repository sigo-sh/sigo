#!/usr/bin/env node
// worker-types-dev-vars-fixtures.mjs — Worker 壳 `ci:types-drift` 不读本地 dev vars 的红绿环。
//
// wrangler types 会把 `.dev.vars`（或 `.env*`）里的键当 secret 写进 worker-configuration.d.ts。
// `CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false` 只挡 `.env*`，挡不住 `.dev.vars`；本地有 `.dev.vars`
// 时漂移闸假红（CI 无该文件所以绿），会挡住合 develop 前的本地 pnpm check（ADR-0308 §10）。
// 修法：显式传 `--env-file=/dev/null`——wrangler 4.x 的 getVarsForDev 在 envFiles 非空时跳过 `.dev.vars`，
// 再由上面那个环境变量关掉 env 文件读取，两条脚本就完全不读 dev vars。
//
// 对每个带 `ci:types-drift` 的 apps/* 壳，在临时目录里复制一份壳（不含 node_modules），种一个哨兵 `.dev.vars`：
//   绿：原样跑 `ci:types-drift` 必须退出 0；
//   红：去掉 `--env-file=/dev/null` 再跑必须非 0（证明哨兵真会污染类型、本环咬得动）；
//   形状：`ci:types-drift` 必须恰是 `cf:types` + ` --check`（生成与校验同口径，不会一条修了另一条漏）。
// 不碰真实壳目录：本地真实 `.dev.vars` 原样保留。
//
// 用法：node scripts/worker-types-dev-vars-fixtures.mjs
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ENV_FILE_FLAG = " --env-file=/dev/null";
const SENTINEL = "SIGLA_TYPES_DRIFT_SENTINEL";

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

function run(command, cwd) {
  const binPaths = [
    path.join(cwd, "node_modules", ".bin"),
    path.join(REPO_ROOT, "node_modules", ".bin"),
  ];
  return spawnSync("sh", ["-c", command], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: [...binPaths, process.env.PATH].join(path.delimiter) },
  });
}

const workers = readdirSync(path.join(REPO_ROOT, "apps"))
  .map((name) => ({ name, dir: path.join(REPO_ROOT, "apps", name) }))
  .filter(({ dir }) => existsSync(path.join(dir, "package.json")))
  .map((worker) => ({
    ...worker,
    scripts: JSON.parse(readFileSync(path.join(worker.dir, "package.json"), "utf8")).scripts ?? {},
  }))
  .filter(({ scripts }) => typeof scripts["ci:types-drift"] === "string");

// fail-closed：一个都没发现 = 发现规则失灵，不许静默变绿。
if (workers.length === 0) {
  console.error("✗ worker-types-dev-vars-fixtures：没发现任何带 ci:types-drift 的 apps/* 壳");
  process.exit(1);
}

for (const { name, dir, scripts } of workers) {
  const drift = scripts["ci:types-drift"];
  record(
    `${name} ci:types-drift = cf:types + --check`,
    drift === `${scripts["cf:types"]} --check`,
    `cf:types=${JSON.stringify(scripts["cf:types"])} ci:types-drift=${JSON.stringify(drift)}`,
  );
  record(
    `${name} ci:types-drift 带${ENV_FILE_FLAG}`,
    drift.includes(ENV_FILE_FLAG),
    `缺${ENV_FILE_FLAG}，本地 .dev.vars 会漏进类型`,
  );

  const sandbox = mkdtempSync(path.join(tmpdir(), `types-dev-vars-${name}-`));
  try {
    cpSync(dir, sandbox, {
      recursive: true,
      filter: (src) => {
        const base = path.basename(src);
        return base !== "node_modules" && !base.startsWith(".dev.vars") && !base.startsWith(".env");
      },
    });
    // node_modules 软链回真实壳，供 wrangler 解析依赖与 bin
    const realModules = path.join(dir, "node_modules");
    if (existsSync(realModules))
      symlinkSync(realModules, path.join(sandbox, "node_modules"), "dir");
    writeFileSync(path.join(sandbox, ".dev.vars"), `${SENTINEL}=1\n`);

    const green = run(drift, sandbox);
    record(
      `${name} 有 .dev.vars 时 ci:types-drift 绿`,
      green.status === 0,
      `退出 ${green.status}：${(green.stderr || green.stdout).trim().split("\n").slice(-3).join(" | ")}`,
    );

    const red = run(drift.replace(ENV_FILE_FLAG, ""), sandbox);
    record(
      `${name} 去掉${ENV_FILE_FLAG} 后哨兵 .dev.vars 必须让漂移闸红`,
      red.status !== 0 && /out of date/.test(`${red.stdout}${red.stderr}`),
      `退出 ${red.status}，期望「out of date」：哨兵没污染类型 = 本环咬不动（wrangler 读 dev vars 的行为变了？）`,
    );
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

for (const { label, ok } of checks) console.log(`${ok ? "✓" : "✗"} ${label}`);
if (failures.length > 0) {
  console.error(`\n✗ worker-types-dev-vars-fixtures：${failures.length} 项红`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`\n✓ worker-types-dev-vars-fixtures：${checks.length} 项全绿`);
