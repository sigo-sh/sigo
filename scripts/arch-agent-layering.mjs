#!/usr/bin/env node
// bot 分层依赖方向闸（ADR-0327 §8，现行依赖表见 CONTEXT-MAP.md「bot 分层」与 ADR-0363）。
//
// 读各单元 `package.json` 的 `dependencies` 与非测试源码的全部 `@sigla/*` 导入（值 / 类型 / 再导出 / 动态 import），
// 按下面 UNITS 的「允许依赖」判；`@sigla/shared-kernel` 对所有单元恒可依赖。违反即红，提示指向 ADR-0327。
// 不看：`*.test.*`、`__fixtures__/`、`testing` 门（它们本就要把别的单元摆进来）、`devDependencies`。
//
// 豁免 cap = 0：不留白名单。核心 → 能力 context 的存量反转是分批做的，BASELINE_FILE 是「待反转清单」，
// 只许缩不许涨（涨 = 新违规报红；条目不再违规 = 过期报红，逼着删条目）；清零后文件删除、闸变严格。
//
// 用法：node scripts/arch-agent-layering.mjs                审计仓库现状（arch-audit 清单内）
//       node scripts/arch-agent-layering.mjs --update        把待反转清单收缩到现状（只许缩，新违规拒写；文件不存在时首次建档）
//       node scripts/arch-agent-layering.mjs --self-test     红绿环（ci-fixtures 自动发现）
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_FILE = "scripts/arch-agent-layering.baseline.json";
const ADR = "docs/adr/0327-bot-agent-layering-capability-contexts-and-composition-root.md";

/** 对所有单元恒可依赖的基座（ADR-0363 §1）。 */
const ALWAYS_ALLOWED = ["@sigla/shared-kernel"];

/** 能力 context 共用的平台依赖：DO SQLite 基座、runtime 注入、用户域。 */
const CAPABILITY_BASE = [
  "@sigla/agent-tooling",
  "@sigla/contract-kit",
  "@sigla/do-sqlite",
  "@sigla/runtime-registry",
  "@sigla/users",
];

/**
 * 单元 → 目录 + 允许依赖。规则一（能力 context 互不依赖也不依赖核心）、规则二（核心不依赖能力 context）、
 * 规则三（非 trade-execution 的 bot 单元不依赖交易 context）都由「只列允许的」自然推出：没列的 = 不许。
 */
export const UNITS = {
  "@sigla/approval-protocol": { dir: "packages/approval-protocol", allow: [] },
  "@sigla/agent-tooling": { dir: "packages/agent-tooling", allow: ["@sigla/approval-protocol"] },
  "@sigla/do-sqlite": { dir: "packages/do-sqlite", allow: [] },
  "@sigla/agent-harness": {
    dir: "packages/agent-harness",
    allow: ["@sigla/agent-tooling", "@sigla/approval-protocol"],
  },
  "@sigla/bot": {
    dir: "contexts/bot",
    allow: [
      "@sigla/agent-tooling",
      "@sigla/agent-harness",
      "@sigla/approval-protocol",
      "@sigla/contract-kit",
      "@sigla/do-sqlite",
      "@sigla/users",
      "@sigla/conversation-store",
      // 三种会话共用的统一消息视图（ADR-0365 §2）：横向包，无领域不变量，bot 只做投影。
      "@sigla/chat-kernel",
      "@sigla/durable-work",
      "@sigla/notifications",
      "@sigla/observability",
      "@sigla/runtime-registry",
    ],
  },
  "@sigla/model-access": { dir: "contexts/model-access", allow: CAPABILITY_BASE },
  "@sigla/connectors": {
    dir: "contexts/connectors",
    allow: [...CAPABILITY_BASE, "@sigla/approval-protocol"],
  },
  "@sigla/skills": { dir: "contexts/skills", allow: CAPABILITY_BASE },
  "@sigla/routines": { dir: "contexts/routines", allow: CAPABILITY_BASE },
  "@sigla/execution-target": {
    dir: "contexts/execution-target",
    allow: [...CAPABILITY_BASE, "@sigla/approval-protocol"],
  },
};

/**
 * 交易侧单元（ADR-0320）：只列禁止项（它们依赖一大批交易 context，列允许项没意义）。
 * 反向规则：交易侧不许依赖 bot 核心与任一能力 context，只经 agent-tooling / approval-protocol 的契约对接。
 */
export const TRADING_UNITS = {
  "@sigla/trade-execution": { dir: "contexts/trade-execution" },
  "@sigla/strategy": { dir: "contexts/strategy" },
};
const BOT_SIDE = [
  "@sigla/bot",
  "@sigla/model-access",
  "@sigla/connectors",
  "@sigla/skills",
  "@sigla/routines",
  "@sigla/execution-target",
  "@sigla/agent-harness",
];

const FIX =
  `修法：能力 context 要的核心 / 兄弟 context 事实，声明成本 context 的端口，由 apps/bot（组合根）实现并注入；` +
  `共享词表下沉 @sigla/agent-tooling；交易 context 的读写走 trade-execution，不进 bot 各单元。依据 ${ADR} §1 规则一至四、§8。`;

const SKIP_DIR = new Set(["node_modules", "__fixtures__", "testing", "dist", "coverage", ".turbo"]);
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;

/** `@sigla/skills/shell` → `@sigla/skills`；非 `@sigla/*` 返回 null。 */
function packageOf(specifier) {
  const match = /^(@sigla\/[^/]+)/.exec(specifier);
  return match ? match[1] : null;
}

function walk(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIR.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (
      SOURCE_FILE.test(entry.name) &&
      !TEST_FILE.test(entry.name) &&
      !/^testing\.[cm]?[jt]sx?$/.test(entry.name)
    ) {
      out.push(path.join(dir, entry.name));
    }
  }
}

/** 一个文件里的全部模块说明符（import / export from / import() / require）。 */
function specifiersOf(file) {
  const text = fs.readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = new Set();
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.add(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0]) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      found.add(node.arguments[0].text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.add(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found];
}

/**
 * 核心的契约门可以引能力 context 的契约门（ADR-0363 §7）：线上形状的组合（如模板实例化回执里的 Routine 视图），不是行为依赖；
 * 只限核心 `src/contract/**` 里对 `@sigla/<能力>/contract` 的导入，反向（能力契约引核心契约）不放。
 */
const CONTRACT_COMPOSER = "@sigla/bot";
const CAPABILITIES = BOT_SIDE.filter(
  (unit) => unit !== CONTRACT_COMPOSER && unit !== "@sigla/agent-harness",
);

function isContractComposition(name, unit, root, file, specifier) {
  if (name !== CONTRACT_COMPOSER) return false;
  const contractDir = path.join(root, unit.dir, "src", "contract") + path.sep;
  if (!file.startsWith(contractDir)) return false;
  const match = /^(@sigla\/[^/]+)\/contract$/.exec(specifier);
  return match !== null && CAPABILITIES.includes(match[1]);
}

/** 一个单元的违规：`{ unit, target, where }`，`where` 是 package.json 或源文件相对路径。 */
function violationsOf(root, name, unit) {
  const forbidden = (target) =>
    unit.allow
      ? target !== name && !ALWAYS_ALLOWED.includes(target) && !unit.allow.includes(target)
      : BOT_SIDE.includes(target);
  const found = [];
  const files = [];
  walk(path.join(root, unit.dir, "src"), files);
  // 只经契约组合引用的包：package.json 里的依赖照样放行（不然装不上）
  const contractOnly = new Set();
  const otherUse = new Set();
  for (const file of files) {
    for (const specifier of specifiersOf(file)) {
      const target = packageOf(specifier);
      if (!target) continue;
      if (isContractComposition(name, unit, root, file, specifier)) contractOnly.add(target);
      else otherUse.add(target);
    }
  }
  const pkgPath = path.join(root, unit.dir, "package.json");
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    for (const target of Object.keys(pkg.dependencies ?? {})) {
      if (contractOnly.has(target) && !otherUse.has(target)) continue;
      if (target.startsWith("@sigla/") && forbidden(target)) {
        found.push({ unit: name, target, where: `${unit.dir}/package.json` });
      }
    }
  }
  for (const file of files) {
    for (const specifier of specifiersOf(file)) {
      const target = packageOf(specifier);
      if (
        target &&
        !isContractComposition(name, unit, root, file, specifier) &&
        forbidden(target)
      ) {
        found.push({
          unit: name,
          target,
          where: path.relative(root, file).split(path.sep).join("/"),
        });
      }
    }
  }
  return found;
}

export function scan(root) {
  const all = [];
  for (const [name, unit] of Object.entries(UNITS)) all.push(...violationsOf(root, name, unit));
  for (const [name, unit] of Object.entries(TRADING_UNITS)) {
    all.push(...violationsOf(root, name, unit));
  }
  const key = (v) => `${v.where} -> ${v.target}`;
  return [...new Map(all.map((v) => [key(v), v])).values()].sort((a, b) =>
    key(a).localeCompare(key(b)),
  );
}

const keyOf = (v) => `${v.where} -> ${v.target}`;

/** 现状违规对待反转清单：返回要报的问题行。 */
export function evaluate(violations, baseline) {
  const problems = [];
  const allowed = new Set(baseline);
  const current = new Set(violations.map(keyOf));
  for (const v of violations) {
    if (!allowed.has(keyOf(v))) {
      problems.push(`${v.where}：${v.unit} 依赖 ${v.target}，方向不合 ADR-0327 §1`);
    }
  }
  for (const entry of baseline) {
    if (!current.has(entry)) {
      problems.push(`${BASELINE_FILE}：「${entry}」已不再违规，删掉这条（清单只许缩）`);
    }
  }
  return problems;
}

function readBaseline(root) {
  const file = path.join(root, BASELINE_FILE);
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, "utf8")).entries ?? [];
}

function main() {
  const violations = scan(ROOT);
  const baseline = readBaseline(ROOT);
  if (process.argv.includes("--update")) {
    const fresh = violations.filter((v) => !baseline.includes(keyOf(v)));
    const firstTime = !fs.existsSync(path.join(ROOT, BASELINE_FILE));
    if (!firstTime && fresh.length > 0) {
      console.error(
        `✗ 拒绝写清单：有新违规（清单只许缩）：\n  - ${fresh.map(keyOf).join("\n  - ")}\n${FIX}`,
      );
      process.exit(1);
    }
    const entries = violations.map(keyOf);
    if (entries.length === 0) {
      fs.rmSync(path.join(ROOT, BASELINE_FILE), { force: true });
      console.log("✓ 待反转清单已清零，文件已删除，闸转严格");
    } else {
      fs.writeFileSync(
        path.join(ROOT, BASELINE_FILE),
        `${JSON.stringify({ _note: `核心 → 能力 context 的待反转清单，只许缩（见 scripts/arch-agent-layering.mjs 头注、${ADR}）`, entries }, null, 2)}\n`,
      );
      console.log(`✓ 待反转清单收缩到 ${entries.length} 条`);
    }
    return;
  }
  const problems = evaluate(violations, baseline);
  if (problems.length > 0) {
    console.error(
      `✗ arch:agent-layering ${problems.length} 处：\n  - ${problems.join("\n  - ")}\n${FIX}`,
    );
    process.exit(1);
  }
  console.log(
    `✓ arch:agent-layering：${Object.keys(UNITS).length + Object.keys(TRADING_UNITS).length} 个单元依赖方向合规` +
      (baseline.length > 0 ? `（核心待反转清单余 ${baseline.length} 条）` : "（豁免 0）"),
  );
}

function selfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arch-agent-layering-"));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), text);
  };
  const pkg = (dir, deps = []) =>
    write(
      `${dir}/package.json`,
      JSON.stringify({ dependencies: Object.fromEntries(deps.map((d) => [d, "workspace:*"])) }),
    );
  const failures = [];
  const expect = (label, got, ok) => {
    if (!ok(got)) failures.push(`${label}：得到 ${JSON.stringify(got)}`);
  };
  const problems = (baseline = []) => evaluate(scan(tmp), baseline);
  try {
    // 绿：各单元只依赖允许项；测试 / fixture / testing 门不看
    pkg("contexts/bot", ["@sigla/agent-tooling", "@sigla/shared-kernel"]);
    write("contexts/bot/src/a.ts", 'import { x } from "@sigla/agent-tooling";\nexport { x };\n');
    write("contexts/bot/src/a.test.ts", 'import "@sigla/skills";\n');
    write("contexts/bot/src/__fixtures__/h.ts", 'import "@sigla/trade-execution/testing";\n');
    pkg("contexts/skills", ["@sigla/agent-tooling", "@sigla/do-sqlite"]);
    write(
      "contexts/skills/src/a.ts",
      'import "@sigla/do-sqlite";\nimport "@sigla/shared-kernel/server";\n',
    );
    pkg("contexts/trade-execution", ["@sigla/perps", "@sigla/agent-tooling"]);
    write("contexts/trade-execution/src/a.ts", 'import "@sigla/perps/server";\n');
    expect("绿：全合规", problems(), (p) => p.length === 0);

    write(
      "contexts/skills/src/bad.ts",
      'import type { T } from "@sigla/bot";\nexport type U = T;\n',
    );
    expect("红：能力 context 依赖 @sigla/bot", problems(), (p) =>
      p.some((x) => x.includes("contexts/skills/src/bad.ts") && x.includes("@sigla/bot")),
    );
    fs.rmSync(path.join(tmp, "contexts/skills/src/bad.ts"));

    write("contexts/skills/src/sib.ts", 'export * from "@sigla/connectors/server";\n');
    expect("红：能力 context 依赖兄弟能力（export from）", problems(), (p) =>
      p.some((x) => x.includes("sib.ts") && x.includes("@sigla/connectors")),
    );
    fs.rmSync(path.join(tmp, "contexts/skills/src/sib.ts"));

    write("contexts/routines/src/m.ts", 'export const lazy = () => import("@sigla/perps");\n');
    pkg("contexts/routines", ["@sigla/spot"]);
    expect(
      "红：能力 context 依赖交易 context（动态 import + package.json）",
      problems(),
      (p) =>
        p.some((x) => x.includes("routines/src/m.ts") && x.includes("@sigla/perps")) &&
        p.some((x) => x.includes("routines/package.json") && x.includes("@sigla/spot")),
    );
    fs.rmSync(path.join(tmp, "contexts/routines"), { recursive: true });

    write("contexts/bot/src/core.ts", 'import { s } from "@sigla/skills/shell";\nexport { s };\n');
    expect("红：核心依赖能力 context", problems(), (p) =>
      p.some((x) => x.includes("contexts/bot/src/core.ts") && x.includes("@sigla/skills")),
    );
    expect(
      "绿：待反转清单内的存量放行",
      problems(["contexts/bot/src/core.ts -> @sigla/skills"]),
      (p) => p.length === 0,
    );
    expect(
      "红：清单里的条目已不违规 = 过期",
      problems([
        "contexts/bot/src/core.ts -> @sigla/skills",
        "contexts/bot/src/gone.ts -> @sigla/routines",
      ]),
      (p) => p.some((x) => x.includes("gone.ts") && x.includes("已不再违规")),
    );
    fs.rmSync(path.join(tmp, "contexts/bot/src/core.ts"));

    write("contexts/trade-execution/src/b.ts", 'import "@sigla/bot/server";\n');
    expect("红：交易侧依赖 bot 核心", problems(), (p) =>
      p.some((x) => x.includes("trade-execution/src/b.ts") && x.includes("@sigla/bot")),
    );
    fs.rmSync(path.join(tmp, "contexts/trade-execution/src/b.ts"));

    pkg("packages/agent-harness", ["@sigla/agent-tooling", "@sigla/model-access"]);
    expect("红：harness 包依赖能力 context（package.json）", problems(), (p) =>
      p.some((x) => x.includes("agent-harness/package.json") && x.includes("@sigla/model-access")),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (failures.length > 0) {
    console.error(
      `✗ arch:agent-layering 红绿环 ${failures.length} 处判定错误：\n  - ${failures.join("\n  - ")}`,
    );
    process.exit(1);
  }
  console.log(
    "✓ arch:agent-layering 红绿环：能力→核心 / 能力→能力 / 能力→交易 / 核心→能力 / 交易→bot / package.json 依赖转红，测试与 fixture 不看，待反转清单四态命中",
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv.includes("--self-test")) selfTest();
  else main();
}
