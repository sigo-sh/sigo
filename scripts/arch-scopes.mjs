#!/usr/bin/env node
// arch-scopes.mjs — harness「路径 scope」单一事实源（ADR-0007 Addendum #2 的推广）。
//
// 背景：2026-06 的 packages/ → features/ 迁移把 3 个 .claude hook（finance-guard /
// post-edit-tsc / stop-affected-e2e——末者已于 2026-07 随 ADR-0050 整链退役）+
// code-reviewer agent 的硬编码路径 scope 全部
// 打成空集，且因为是 bash 字面量、无人探针，静默失活数月。根因不是「碰巧写错」，
// 而是「每个护栏面各自硬编码 scope」这一写法。
//
// 本模块把「哪条规则作用在哪些路径」收成单一 JS 源：bash hook 需要的「路径匹配」由这里以
// ERE 正则定义，hook 通过 `--match`/`--filter` CLI 查询，不再自带任何仓库路径字面量
// （harness-path-probe.mjs 强制 hook 内零硬编码路径）。
//
// ⚠️ 性能铁律：本文件被 hook 在**每次编辑的热路径**上 `node` 调用（pre-edit 阻塞 + 2 个 post-edit）。
// 必须零重依赖——**禁止 import eslint.config.mjs**（会加载整个 ESLint 插件图，每次 ~0.75s × 3）。
// SCOPES 正则自包含；与 eslint.config.mjs 的金融/React-free/ui glob 保持人工对齐即可，glob 侧由
// arch-glob-coverage.mjs 独立守护，不在本热路径里做交叉校验。
//
// 用法：
//   node scripts/arch-scopes.mjs --match <scope> <path>   # in-scope → exit 0，否则 exit 1
//   node scripts/arch-scopes.mjs --filter <scope>         # stdin 逐行路径 → 仅打印 in-scope 行
//   node scripts/arch-scopes.mjs --regex <scope>          # 打印该 scope 的 include ERE（不含 exclude）
//   node scripts/arch-scopes.mjs --list                   # 列出所有 scope
//   node scripts/arch-scopes.mjs --prefixes               # 输出所有 scope 的存在性前缀（供探针）
//   node scripts/arch-scopes.mjs --emit                    # 输出 JSON
import { pathToFileURL } from "node:url";

// ── bash hook 面向的路径 scope ──────────────────────────────────────────────
// 每个 scope：
//   include  — ERE，命中即「可能在 scope 内」
//   exclude  — ERE，命中即剔除（测试 / 声明 / barrel 等）；null 表示不剔除
//   prefixes — 该 scope 赖以成立的具体目录前缀；harness-path-probe 断言它们仍存在，
//              空集即响亮报错（把「scope 静默失活」从无声变成 CI 红）。
//   label    — 人读标签
export const SCOPES = {
  // 金融算术敏感层：contexts/ 下业务 context 包全 src（含 headless/）。镜像 eslint FINANCIAL_LAYER_FILES。
  // ui/ 层已随 ADR-0049 退役，headless/ 纳入金融护栏（React hook 里同样禁裸算）。
  // pre-edit-finance-guard 用：写入前拦 Number()/toNumber()/Math 取整算术。
  financial: {
    label: "金融算术敏感层（contexts src）",
    include: "^contexts/[^/]+/src/.*\\.tsx?$",
    exclude: "(/tests?/)|(\\.(test|spec)\\.tsx?$)",
    prefixes: ["contexts"],
  },

  // 装配层：两壳的页面/屏区块。新建文件时目录落点是「写下那一刻」的决策——
  // 事后的 lint / 探针只能在 push 时红、要返工；pre-write-placement-advisor 用本 scope
  // 在创建瞬间把落点判据递到眼前。镜像 eslint ASSEMBLY_LAYER_FILES。
  assembly: {
    label: "装配层（web pages / mobile screens 区块）",
    include: "^apps/(web/src/pages|mobile/src/screens)/[^/]+/.*\\.tsx?$",
    exclude: "(\\.(test|spec)\\.tsx?$)|(\\.d\\.ts$)",
    prefixes: ["apps/web/src/pages", "apps/mobile/src/screens"],
  },

  // 交易写入口审计的三类生产 scope。注册表只描述稳定文件名模式与数字契约，
  // 物理目录由这里派生；同 scope 内重排无需再维护精确路径清单。
  tradingWriteWeb: {
    label: "Web 交易写入口与委托",
    include:
      "^apps/web/src/(?:pages/trade/.*|account/components/position-actions/useCloseAll)\\.tsx?$",
    exclude: "(\\.(test|spec|stories)\\.tsx?$)|(\\.d\\.ts$)",
    prefixes: ["apps/web/src/pages/trade", "apps/web/src/account/components/position-actions"],
  },
  tradingWriteMobile: {
    label: "Mobile 交易写入口",
    include: "^apps/mobile/src/screens/trade/.*\\.tsx?$",
    exclude: "(\\.(test|spec|stories)\\.tsx?$)|(\\.d\\.ts$)",
    prefixes: ["apps/mobile/src/screens/trade"],
  },
  tradingWriteLowerDefense: {
    label: "交易 context headless 最后防御",
    include: "^contexts/(perps|spot|outcome)/src/headless/hooks/.*\\.tsx?$",
    exclude: "(\\.(test|spec)\\.tsx?$)|(\\.d\\.ts$)",
    prefixes: [
      "contexts/perps/src/headless/hooks",
      "contexts/spot/src/headless/hooks",
      "contexts/outcome/src/headless/hooks",
    ],
  },

  // 纯逻辑核：domain + application + shared-kernel / trading-kernel src。
  // 这些是「给输入断输出」就能测的纯逻辑，最该有 sibling 测试。
  // post-edit-test-nudge 用：改了纯核却没碰对应 *.test.ts → advise 补测试。
  pureCore: {
    label: "纯逻辑核（domain/application/shared-kernel/trading-kernel）",
    include: "(^contexts/[^/]+/src/(domain|application)/)|(^packages/(shared|trading)-kernel/src/)",
    exclude: "(\\.(test|spec)\\.tsx?$)|(\\.d\\.ts$)|(/index\\.tsx?$)",
    prefixes: ["contexts", "packages/shared-kernel/src", "packages/trading-kernel/src"],
  },
};

export function inScope(scopeName, filePath) {
  const scope = SCOPES[scopeName];
  if (!scope)
    throw new Error(`未知 scope: ${scopeName}（有效：${Object.keys(SCOPES).join(", ")}）`);
  if (!new RegExp(scope.include).test(filePath)) return false;
  if (scope.exclude && new RegExp(scope.exclude).test(filePath)) return false;
  return true;
}

// 所有 scope 的存在性前缀（去重）——harness-path-probe.mjs 用它断言「scope 未失活」。
export function allPrefixes() {
  return [...new Set(Object.values(SCOPES).flatMap((s) => s.prefixes))];
}

// ── CLI ─────────────────────────────────────────────────────────────────────
// import.meta CLI 守卫：仅作为脚本直接执行时跑，被 import 时不触发。
// 用 pathToFileURL 而非手拼 `file://`——后者对含空格/特殊字符的路径会与百分号编码的
// import.meta.url 不匹配，导致 CLI 静默不执行。
const isMain = import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const [, , flag, scopeArg, pathArg] = process.argv;
  if (flag === "--match") {
    process.exit(inScope(scopeArg, pathArg ?? "") ? 0 : 1);
  } else if (flag === "--filter") {
    // stdin 逐行读路径，仅输出 in-scope 的行（一个 node 进程处理整张变更清单）
    const chunks = [];
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () => {
      for (const line of chunks.join("").split("\n")) {
        if (line && inScope(scopeArg, line)) console.log(line);
      }
    });
  } else if (flag === "--regex") {
    const s = SCOPES[scopeArg];
    if (!s) {
      console.error(`未知 scope: ${scopeArg}`);
      process.exit(2);
    }
    console.log(s.include);
  } else if (flag === "--list") {
    for (const [name, s] of Object.entries(SCOPES)) console.log(`${name}\t${s.label}`);
  } else if (flag === "--prefixes") {
    console.log(allPrefixes().join("\n"));
  } else if (flag === "--emit") {
    console.log(JSON.stringify(SCOPES, null, 2));
  } else {
    console.error(
      "用法：--match <scope> <path> | --filter <scope> | --regex <scope> | --list | --prefixes | --emit\n" +
        `scope: ${Object.keys(SCOPES).join(" | ")}`,
    );
    process.exit(2);
  }
}
