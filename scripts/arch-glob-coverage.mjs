#!/usr/bin/env node
// arch-glob-coverage.mjs
// 架构关键 eslint glob 的「空集断言探针」（ADR-0007 Addendum #2）。
//
// 根因背景：eslint.config.mjs 的铁律块（三层 React-free / 跨 context 只走 index / 金融算术）
// 用 files glob 圈定 scope。ESLint 不会因某 config 块 glob 匹配 0 文件而报警——
// 2026-06-07 context 包 packages/ → features/ 迁移时，glob 硬编码旧路径静默失活，无人发现。
//
// 本探针把每条架构关键 glob 跑一遍 `git ls-files :(glob)`，匹配 0 文件即响亮报错，
// 把「glob 静默失活」这一精确失败模式从「无声」变成「CI 红」。
//
// glob 常量直接 import 自 eslint.config.mjs（单一事实源），探针不自行硬编码，避免二次漂移。
//
// 用法：node scripts/arch-glob-coverage.mjs
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { WEB_DESIGN_SCALE_FILES } from "@sigla/eslint-rules/web-design-scale";

import {
  ASSEMBLY_LAYER_FILES,
  CHAT_KERNEL_PACKAGE_FILES,
  CONVERSATION_STORE_PACKAGE_FILES,
  FINANCIAL_LAYER_FILES,
  ID_LIB_GATE_FILES,
  LOCALE_SEO_HEAD_FILES,
  MARKET_SELECTOR_PACKAGE_FILES,
  QUOTE_FORMAT_GATE_FILES,
  REACT_FREE_LAYER_FILES,
  SCREEN_IDENTITY_GATE_FILES,
  SENTRY_IMPORT_FENCE_FILES,
  SERVER_RUNTIME_FILES,
  STRATEGY_SIGNAL_LAYER_FILES,
  WALLET_CUSTODY_FILES,
  WALLET_ERROR_SHAPE_FILES,
} from "../eslint.config.mjs";

// 架构关键 glob 集合：每条都必须命中 ≥1 文件，否则对应铁律 / 金融护栏已失活。
// 注：context ui/ 层已随 ADR-0049 全数退役（JSX 回壳），其空集探针连同 CONTEXT_UI_FILES 一并移除。
const CRITICAL_GLOBS = [
  ["铁律 React-free 层", REACT_FREE_LAYER_FILES],
  ["金融算术层", FINANCIAL_LAYER_FILES],
  ["装配层 package-by-feature 纪律", ASSEMBLY_LAYER_FILES],
  ["服务端运行时门纪律（ADR-0083 D4）", SERVER_RUNTIME_FILES],
  ["钱包托管判别式纪律（#108）", WALLET_CUSTODY_FILES],
  ["钱包错误闭合分类纪律（#117）", WALLET_ERROR_SHAPE_FILES],
  ["金额舍位手搓闸（SIGLA-735 / ADR-0132 D5）", QUOTE_FORMAT_GATE_FILES],
  ["screens 不得自判身份纪律（SIGLA-824 / ADR-0141）", SCREEN_IDENTITY_GATE_FILES],
  ["选择器语义包边界（ADR-0142 §2）", MARKET_SELECTOR_PACKAGE_FILES],
  ["会话 store 横向包边界（ADR-0237 决策 1）", CONVERSATION_STORE_PACKAGE_FILES],
  ["统一消息视图横向包边界（ADR-0365 §1）", CHAT_KERNEL_PACKAGE_FILES],
  ["locale-aware SEO head 的 CJK 豁免（SIGLA-1533）", LOCALE_SEO_HEAD_FILES],
  ["web 字号 / 圆角闸（SIGLA-1851 / ADR-0223 D8）", WEB_DESIGN_SCALE_FILES],
  ["策略引擎信号层的金融算术例外（ADR-0226）", STRATEGY_SIGNAL_LAYER_FILES],
  ["ID 生成库单门闸（SIGLA-1931 / SIGLA-1926 约定 4）", ID_LIB_GATE_FILES],
  ["Sentry SDK 接线闸（ADR-0317 §3）", SENTRY_IMPORT_FENCE_FILES],
];

// 预埋 glob：给尚未建壳的部署单元先把护栏 scope 圈好（SIGLA-1651：`apps/bot` 的 `/server` 门纪律）。
// 锚目录不存在 ⇒ 空集是预期，只提示不判红；锚目录一建出来就回到「必须非空」——壳建了却漏罩，照样红。
// 预埋 glob 的「咬得动」由 arch-rule-fixtures 在临时壳里造样本证明（空集探针证明不了）。
const PREPLANTED_GLOBS = new Map([["apps/bot/src/**/*.{ts,tsx}", "apps/bot"]]);

// brace 展开（git pathspec :(glob) 不支持 brace，需先展开）：迭代展开所有 {a,b,...} 组，
// 直到无残留——支持多 brace（如 {domain,app}/**/*.{ts,tsx}），不止单个 {ts,tsx}。
export function expandBraces(pattern) {
  let out = [pattern];
  // 每轮把每个 pattern 的「第一个」brace 展开，循环到全部消解；无嵌套 brace。
  while (out.some((p) => p.includes("{"))) {
    out = out.flatMap((p) => {
      const m = p.match(/\{([^{}]+)\}/);
      if (!m) return [p];
      return m[1].split(",").map((opt) => p.replace(m[0], opt));
    });
  }
  return out;
}

// 用 git pathspec :(glob) 匹配已跟踪文件（git glob 原生支持 ** / *，但不支持 brace）。
function matchCount(glob) {
  let total = 0;
  for (const expanded of expandBraces(glob)) {
    const out = execFileSync("git", ["ls-files", "--", `:(glob)${expanded}`], {
      encoding: "utf8",
    });
    total += out.split("\n").filter(Boolean).length;
  }
  return total;
}

// 只有被直接执行时才跑全仓扫描——棘轮脚本（quote-format-gate-baseline.mjs）要 import 上面的
// expandBraces 复用同一份 brace 展开，import 时不该顺带跑一遍探针。
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let dead = 0;
  for (const [label, globs] of CRITICAL_GLOBS) {
    for (const glob of globs) {
      const n = matchCount(glob);
      const anchor = PREPLANTED_GLOBS.get(glob);
      if (n === 0 && anchor !== undefined && !existsSync(anchor)) {
        console.log(`⏳ [${label}] 预埋（${anchor} 未建）: ${glob}`);
        continue;
      }
      if (n === 0) {
        dead += 1;
        console.error(`✗ [${label}] glob 匹配 0 文件（已失活）: ${glob}`);
      } else {
        console.log(`✓ [${label}] ${n} 文件: ${glob}`);
      }
    }
  }

  if (dead > 0) {
    console.error(
      `\n❌ ${dead} 条架构关键 glob 匹配空集——对应铁律 / 金融护栏已静默失活。\n` +
        `   多半是 context 包物理落点变了而 eslint.config.mjs 的 glob 没跟上（见 ADR-0007 Addendum #2）。\n` +
        `   修 eslint.config.mjs 里对应的 *_LAYER_FILES / CONTEXT_UI_FILES 常量后重跑。`,
    );
    process.exit(1);
  }

  console.log(`\n✅ 架构 glob 覆盖 OK：${CRITICAL_GLOBS.length} 组护栏全部命中。`);
}
