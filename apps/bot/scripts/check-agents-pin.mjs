// CI 闸：`agents` 必须锁精确版本（ADR-0188：Think harness 是 experimental，任一版本都可能改 API；
// 升级 = 改这一处精确版本 + 走 AgentRuntime port 回归）。全仓凡声明 `agents` 的包都必须同一精确版本，
// 且与实际安装版本一致（防 lockfile / hoist 漂移）。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EXACT = /^\d+\.\d+\.\d+$/;

const declared = [];
for (const group of ["apps", "contexts", "packages", "tooling"]) {
  for (const name of readdirSync(path.join(repoRoot, group))) {
    const manifest = path.join(repoRoot, group, name, "package.json");
    if (!existsSync(manifest)) continue;
    const pkg = JSON.parse(readFileSync(manifest, "utf8"));
    for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
      const spec = pkg[field]?.agents;
      if (spec !== undefined) declared.push({ where: `${group}/${name} ${field}`, spec });
    }
  }
}

const failures = [];
const bot = declared.find((entry) => entry.where === "apps/bot dependencies");
if (!bot) failures.push("apps/bot 没有声明 agents 依赖");
for (const entry of declared) {
  if (!EXACT.test(entry.spec)) failures.push(`${entry.where}: "${entry.spec}" 不是精确版本`);
  else if (bot && entry.spec !== bot.spec) {
    failures.push(`${entry.where}: "${entry.spec}" 与 apps/bot 的 "${bot.spec}" 不一致`);
  }
}
const installedManifest = path.join(repoRoot, "node_modules/agents/package.json");
const installed = existsSync(installedManifest)
  ? JSON.parse(readFileSync(installedManifest, "utf8")).version
  : null;
if (bot && installed !== bot.spec) {
  failures.push(`安装的 agents 是 ${installed ?? "（未安装）"}，声明的是 ${bot.spec}`);
}

if (failures.length > 0) {
  console.error(`🔴 agents 精确版本闸未过：\n- ${failures.join("\n- ")}`);
  process.exitCode = 1;
} else {
  process.stdout.write(`agents 锁定 ${bot.spec}（${declared.length} 处声明，安装版本一致）` + "\n");
}
