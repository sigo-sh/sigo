// shell-convergence.mjs — 两壳收敛的两条 ESLint 闸（ADR-0331 §2 §4，SIG-150）。
//
// 1. `no-percent-unit-math`：`apps/{web,mobile}/src/**` 与 `apps/mobile/app/**` 的非测试文件禁
//    `.times(100)` / `.multipliedBy(100)` / `.div(100)` / `.dividedBy(100)` 与数字字面量 `* 100`。
//    `.times(100)` 是单位换算不是业务算术，58 处各写一遍等于 58 处可能把百分数再乘一次；
//    出口：`@sigla/shared-kernel` 的 `formatRatioPercent(ratio, decimals)`，或进所属 context 的 `domain/calculators/`。
//    存量冻在 `shell-percent-unit.baseline.json`（`{ violations: { <文件>: <条数> } }`），规则自带**双向棘轮**：
//    某文件超额 → 超出的那几处报错；低于额度 → 在该文件第 1 行报「baseline 过期」，逼着同步收紧。
//    环境变量 `SHELL_PERCENT_UNIT_BASELINE`：`off` 报出全部命中（生成 baseline / 红绿环拿全量真值用），
//    或一个路径（红绿环验额度逻辑，不碰真实 baseline）。
// 2. `no-lingui-outside-headless`：`contexts/*/src/{domain,application,infrastructure}/**` 与
//    `contexts/*/src/{index,server}.ts` 禁 import `@lingui/*`。这些层被 `/server` 门可达，Worker 不渲染 UI 文案；
//    两壳共用文案住 `headless/`。无 baseline；唯一豁免 `contexts/notifications/src/domain/**`（服务端渲染推送，见 LINGUI_EXEMPT）。
//
// 为什么是本地插件而不是 `no-restricted-syntax` / `no-restricted-imports`：这两个 key 在本仓按路径多块覆写
// （后者**整体替换**前者），新块必顶掉某份禁列；独立 ruleId 也让红绿环（scripts/arch-rule-fixtures.mjs）能精确断言是哪条咬的。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const SHELL_PERCENT_UNIT_BASELINE_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "shell-percent-unit.baseline.json",
);

export const SHELL_PERCENT_UNIT_FILES = [
  "apps/web/src/**/*.{ts,tsx}",
  "apps/mobile/src/**/*.{ts,tsx}",
  "apps/mobile/app/**/*.{ts,tsx}",
];

export const LINGUI_BOUNDARY_FILES = [
  "contexts/*/src/{domain,application,infrastructure}/**/*.{ts,tsx}",
  "contexts/*/src/{index,server}.ts",
  // 交易集共享内核（ADR-0343）：只有 `headless/` 可放 lingui 纯函数，其余层与 `.` / `/server` 门不碰。
  "packages/trading-kernel/src/{index,server}.ts",
  "packages/trading-kernel/src/{chase,order-ticket,reject,slippage,twap,testing}/**/*.{ts,tsx}",
];

const TEST_FILE =
  /\.(test|spec)\.[cm]?[jt]sx?$|\.fixture\.[cm]?[jt]sx?$|\/(__mocks__|__fixtures__|tests)\//;
const PERCENT_METHODS = new Set(["times", "multipliedBy", "div", "dividedBy"]);
const LINGUI_SOURCE = /^@lingui\//;
/**
 * lingui 边界的豁免（逐条理由）：
 * - `contexts/notifications/src/domain/**`：推送文案由服务端按设备 locale 渲染（ADR-0243 §3 不变），该 context 的
 *   `notificationText.ts` 用 `@lingui/core` 的 `setupI18n` 加载编译后的 locale catalog（`locales` 目录下各语言的 `messages.ts`）。
 *   这是 Worker 侧**渲染推送**，不是两壳共用的 UI 文案，不该挪进 `headless/`（那里要被两壳 import）。
 */
const LINGUI_EXEMPT = [/^contexts\/notifications\/src\/domain\//];

function relativeOf(filename) {
  return toPosix(path.relative(REPO_ROOT, filename));
}

function isHundred(node) {
  return (
    node?.type === "Literal" &&
    (node.value === 100 || (typeof node.value === "string" && node.value.trim() === "100"))
  );
}

const baselineCache = new Map();

function loadBaseline() {
  const override = process.env.SHELL_PERCENT_UNIT_BASELINE;
  if (override === "off") return {};
  const file = override ? path.resolve(override) : SHELL_PERCENT_UNIT_BASELINE_PATH;
  if (!baselineCache.has(file)) {
    try {
      baselineCache.set(file, JSON.parse(fs.readFileSync(file, "utf8")).violations ?? {});
    } catch {
      // baseline 缺失 / 损坏 → 当空集：存量全报（响亮），而不是静默全放（哑闸）。
      baselineCache.set(file, {});
    }
  }
  return baselineCache.get(file);
}

const noPercentUnitMath = {
  meta: {
    type: "problem",
    docs: { description: "两壳禁手写 ×100 / ÷100 的百分比单位换算（ADR-0331 §4）" },
    schema: [],
    messages: {
      percentUnit:
        "壳里不手写 ×100 / ÷100 单位换算（ADR-0331 §4）：比率展示用 `@sigla/shared-kernel` 的 `formatRatioPercent(ratio, decimals)`；" +
        "带业务含义的换算进所属 context 的 `domain/calculators/`，壳只留格式化。",
      staleBaseline:
        "baseline 过期（ADR-0331 §4）：本文件 ×100 / ÷100 存量已降到 {{actual}} 处，baseline 记 {{frozen}} 处。" +
        "跑 `node scripts/shell-percent-unit-baseline.mjs --update` 同步收紧。",
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    const rel = relativeOf(filename);
    if (TEST_FILE.test(rel)) return {};
    const hits = [];
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier" &&
          PERCENT_METHODS.has(callee.property.name) &&
          isHundred(node.arguments[0])
        )
          hits.push(node);
      },
      BinaryExpression(node) {
        if (node.operator === "*" && (isHundred(node.left) || isHundred(node.right)))
          hits.push(node);
      },
      "Program:exit"(program) {
        const frozen = loadBaseline()[rel] ?? 0;
        // 源码顺序消耗额度：前 N 处是存量，第 N+1 处起报错。
        hits.sort((a, b) => a.range[0] - b.range[0]);
        for (const node of hits.slice(frozen)) context.report({ node, messageId: "percentUnit" });
        if (hits.length < frozen)
          context.report({
            node: program,
            loc: { line: 1, column: 0 },
            messageId: "staleBaseline",
            data: { actual: String(hits.length), frozen: String(frozen) },
          });
      },
    };
  },
};

const noLinguiOutsideHeadless = {
  meta: {
    type: "problem",
    docs: {
      description:
        "context 的 domain / application / infrastructure / 包根禁 import @lingui/*（ADR-0331 §2）",
    },
    schema: [],
    messages: {
      lingui:
        "`{{source}}`：lingui 只准进 `contexts/*/src/headless/**`（交易集共享内核另可进 `packages/trading-kernel/src/headless/**`，ADR-0331 §2 / ADR-0343）。domain / application / infrastructure 与 `index.ts` / `server.ts` 被 `/server` 门可达，" +
        "Worker 不渲染 UI 文案。两壳逐字相同的文案移到 `headless/` 产成句字符串，判定留 `domain/calculators/`；推送文案仍由 `apps/server` 按设备 locale 渲染。",
    },
  },
  create(context) {
    if (LINGUI_EXEMPT.some((re) => re.test(relativeOf(context.filename ?? context.getFilename()))))
      return {};
    const check = (node, source) => {
      if (
        source?.type === "Literal" &&
        typeof source.value === "string" &&
        LINGUI_SOURCE.test(source.value)
      )
        context.report({ node, messageId: "lingui", data: { source: source.value } });
    };
    return {
      ImportDeclaration: (node) => check(node, node.source),
      ExportNamedDeclaration: (node) => check(node, node.source),
      ExportAllDeclaration: (node) => check(node, node.source),
      ImportExpression: (node) => check(node, node.source),
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments.length === 1
        )
          check(node, node.arguments[0]);
      },
    };
  },
};

export const shellConvergence = {
  rules: {
    "no-percent-unit-math": noPercentUnitMath,
    "no-lingui-outside-headless": noLinguiOutsideHeadless,
  },
};
