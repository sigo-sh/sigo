#!/usr/bin/env node
// 架构审计唯一入口：CI gates job 与本地 `pnpm check` 跑同一份清单（ADR-0308）。
// 只收「审计仓库现状」的闸（秒级）；守闸本身「咬得动」的 fixture / self-test 红绿环仍只进 CI。
// 全部跑完再汇总，一次报出所有红闸，不在第一个红处停。
// 设计稿已弃用，设计稿镜像 / 结构闸不在清单内（ADR-0359）。
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");

const AUDITS = [
  ["架构关键 glob 空集断言", "scripts/arch-glob-coverage.mjs"],
  ["harness 路径探针", "scripts/harness-path-probe.mjs"],
  ["headless 门纯净度", "scripts/arch-headless-purity.mjs"],
  ["两壳薄路由", "scripts/arch-thin-routes.mjs"],
  ["context 层根 ≤10", "scripts/arch-context-layer-root.mjs"],
  ["装配层目录形态", "scripts/arch-dir-shape.mjs"],
  ["两壳同名镜像文件", "scripts/arch-shell-mirror.mjs"],
  ["两壳功能目录对称", "scripts/arch-shell-symmetry.mjs"],
  ["交易 ticket 边界", "scripts/arch-order-ticket.mjs"],
  ["shared-kernel / trading-kernel 准入", "scripts/arch-kernel-admission.mjs"],
  ["context 包根门 + 壳 mock 包根 / /shell 门", "scripts/arch-root-gate.mjs"],
  ["bot 分层依赖方向", "scripts/arch-agent-layering.mjs"],
  [
    "契约门收口（门齐全 / 形状只经 /contract / 手写路由不增 / 鉴权在 before）",
    "scripts/arch-contract-door.mjs",
  ],
  [
    "统一聊天界面（正文只经 RichText / 界面零 context / social ⊥ bot）",
    "scripts/arch-chat-surface.mjs",
  ],
  ["CONTEXT-MAP 覆盖", "scripts/context-map-coverage.mjs"],
  ["ADR 编号撞号", "scripts/adr-number-collision.mjs"],
  ["ADR 正文不可改 + frontmatter 关系", "scripts/adr-immutable.mjs"],
  ["ADR 索引无漂移", "scripts/adr-index.mjs", "--check"],
  ["ADR 引证时效", "scripts/arch-adr-citations.mjs"],
  ["mobile metro 单例收敛", "scripts/arch-metro-singletons.mjs"],
  ["motion seam 单出口", "scripts/arch-motion-seam.mjs"],
  ["mobile 原生依赖准入登记", "scripts/native-dependency-admissions.mjs"],
  ["数据字典登记", "scripts/arch-data-dictionaries.mjs"],
  ["CI 闸存在性（workflow / job 登记）", "scripts/ci-required.mjs"],
  ["旧品牌名零残留（严格）", "scripts/brand-residual-guard.mjs"],
];

const failed = [];
for (const [label, script, ...args] of AUDITS) {
  process.stdout.write(`\n── ${label}（${[script, ...args].join(" ")}）\n`);
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
  if (result.status !== 0) failed.push(label);
}

if (failed.length > 0) {
  console.error(`\n✗ 架构审计 ${failed.length}/${AUDITS.length} 红：${failed.join("、")}`);
  process.exit(1);
}
process.stdout.write(`\n✓ 架构审计 ${AUDITS.length}/${AUDITS.length} 绿\n`);
