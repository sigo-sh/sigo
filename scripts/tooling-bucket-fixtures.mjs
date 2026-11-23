#!/usr/bin/env node
// tooling 四桶发现器的捕获率红绿环（SIGLA-115）。
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARCH_SCOPES = path.join(ROOT, "scripts/arch-scopes.mjs");
const TOOLING_FIXTURE = path.join(ROOT, "tooling/__fixture-tooling-bucket");
const CONTEXT_FIXTURE = path.join(ROOT, "contexts/__fixture-tooling-bucket");
const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

function run(command, args) {
  return spawnSync(command, args, { cwd: ROOT, encoding: "utf8" });
}

function output(result) {
  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

function writeToolingPackage(source) {
  fs.mkdirSync(path.join(TOOLING_FIXTURE, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(TOOLING_FIXTURE, "package.json"),
    JSON.stringify({
      name: "@sigla/__fixture-tooling-bucket",
      private: true,
      type: "module",
      exports: { ".": "./src/index.ts" },
    }),
  );
  fs.writeFileSync(path.join(TOOLING_FIXTURE, "src/index.ts"), source);
}

function writeContextConsumer() {
  fs.mkdirSync(path.join(CONTEXT_FIXTURE, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(CONTEXT_FIXTURE, "package.json"),
    JSON.stringify({
      name: "@sigla/__fixture-context-bucket",
      private: true,
      type: "module",
      exports: { ".": "./src/index.ts" },
    }),
  );
  fs.writeFileSync(
    path.join(CONTEXT_FIXTURE, "src/index.ts"),
    'export { fixture } from "@sigla/__fixture-tooling-bucket";\n',
  );
}

const originalScopes = fs.readFileSync(ARCH_SCOPES, "utf8");

try {
  fs.writeFileSync(ARCH_SCOPES, `${originalScopes}\n// tooling/__fixture-missing-path\n`);
  const missingPath = run("node", ["scripts/harness-path-probe.mjs"]);
  record(
    "harness 能捕获 tooling 死路径",
    missingPath.status === 1 && output(missingPath).includes("tooling/__fixture-missing-path"),
    "TOKEN_RE 未覆盖 tooling，或探针未点名死路径",
  );

  fs.writeFileSync(ARCH_SCOPES, `${originalScopes}\n// tooling/typescript-config\n`);
  const existingPath = run("node", ["scripts/harness-path-probe.mjs"]);
  record("harness 不误报 tooling 真实路径", existingPath.status === 0, output(existingPath));
  fs.writeFileSync(ARCH_SCOPES, originalScopes);

  writeToolingPackage('import "lucide-react";\nexport const fixture = true;\n');
  writeContextConsumer();
  const tainted = run("node", ["scripts/arch-headless-purity.mjs"]);
  record(
    "headless purity 跟进 tooling 工作区包闭包",
    tainted.status === 1 && output(tainted).includes("@sigla/__fixture-context-bucket"),
    "tooling 包未进入 workspace 映射，污染被静默漏掉",
  );

  writeToolingPackage("export const fixture = true;\n");
  const clean = run("node", ["scripts/arch-headless-purity.mjs"]);
  record("headless purity 放行干净 tooling 依赖", clean.status === 0, output(clean));
  fs.rmSync(CONTEXT_FIXTURE, { recursive: true, force: true });

  writeToolingPackage(
    'import { msg } from "@lingui/core/macro";\nexport const fixture = msg`fixture`;\n',
  );
  const discovery = execFileSync(
    "pnpm",
    [
      "exec",
      "tsx",
      "-e",
      'import config from "./packages/i18n-catalog/lingui.config.ts"; console.log(JSON.stringify(config.catalogs?.[0]?.include ?? []));',
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  record(
    "Lingui 自动发现 tooling macro 包",
    discovery.includes("tooling/__fixture-tooling-bucket/src"),
    "packages/i18n-catalog/lingui.config.ts 未把 tooling 加入 include",
  );

  const uncovered = run("node", ["scripts/i18n-catalog-coverage.mjs"]);
  record(
    "catalog coverage 捕获 tooling macro 漏录",
    uncovered.status === 1 && output(uncovered).includes("tooling/__fixture-tooling-bucket"),
    "coverage 探针未独立扫描 tooling",
  );

  writeToolingPackage("export const fixture = true;\n");
  const noMacro = run("node", ["scripts/i18n-catalog-coverage.mjs"]);
  record("catalog coverage 放行无 macro 的 tooling 包", noMacro.status === 0, output(noMacro));
} finally {
  fs.writeFileSync(ARCH_SCOPES, originalScopes);
  fs.rmSync(TOOLING_FIXTURE, { recursive: true, force: true });
  fs.rmSync(CONTEXT_FIXTURE, { recursive: true, force: true });
}

for (const check of checks) console.log(`${check.ok ? "✓" : "✗"} ${check.label}`);

if (failures.length > 0) {
  console.error(`\n❌ tooling 桶捕获率异常（${failures.length}/${checks.length} 项失败）：`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}

console.log(`\n✅ tooling 桶捕获率 OK：${checks.length}/${checks.length} 项。`);
