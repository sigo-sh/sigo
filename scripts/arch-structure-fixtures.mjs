#!/usr/bin/env node
import { execFileSync } from "node:child_process";

const fixtures = [
  ["薄路由闸", "scripts/arch-thin-routes.mjs"],
  ["context 层根闸", "scripts/arch-context-layer-root.mjs"],
  ["两壳同名镜像闸", "scripts/arch-shell-mirror.mjs"],
  ["两壳功能目录对称闸", "scripts/arch-shell-symmetry.mjs"],
];

for (const [label, script] of fixtures) {
  execFileSync("node", [script, "--self-test"], { stdio: "inherit" });
  process.stdout.write(`✓ ${label} fixture\n`);
}

process.stdout.write(`\n✓ 架构结构闸捕获率：${fixtures.length}/${fixtures.length}\n`);
