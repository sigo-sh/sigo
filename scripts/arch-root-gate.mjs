#!/usr/bin/env node
// context 包根门（`.`）机检 + 壳测试 mock 包根 / `/shell` 门豁免对账（ADR-0323 §5，SIG-104 / SIG-114）。
//
// 一、包根导出：TS compiler API 逐条读 `contexts/*/src/index.ts` 的导出，只放行
//   ① 类型（`export type` / `type` 修饰的具名导出 / 本文件声明的 interface、type alias）
//   ② `use*` hook ③ `*Provider` 组件 ④ 壳装配用的 `create*Runtime` / `*RuntimeSlot` / `bind*`。
//   其余值导出（domain 值、常量、infrastructure 函数、类、enum、default）报红；`export *` / `export * as` 一律报红。
//   判据按语法 + 名字：仓库开着 `verbatimModuleSyntax`，不带 `type` 的再导出必有值面，故不必建类型程序（秒级）。
//   ② 的 `use*` 另验实：沿相对路径再导出 / import 追到声明，函数体内一个 hook 调用都没有即「伪 hook」报红
//   （名字合规不等于语义合规，ADR-0341 SIG-49 补记）；声明形态判不了（工厂返回值等）的放行。
// 二、壳测试 `vi.mock("@sigla/<ctx>")` / `vi.mock("@sigla/<ctx>/shell")`：规则本体在
//   tooling/eslint-rules/shell-context-root-mock.mjs（lint 拦），本脚本用同一条规则（不读豁免）扫全量，
//   兜底 lint 罩不到的情形并对账规则侧豁免。
//
// 无 baseline（SIG-114 收口删除：存量已清零）。两侧各有一份豁免白名单（包根门 = 本文件 EXEMPTIONS，
// 壳 mock = 规则里的 SHELL_MOCK_EXEMPTIONS）：裁定过的长期例外，逐条写理由，cap 5；条目不再命中即「过期」报红。
// 用法：node scripts/arch-root-gate.mjs   审计仓库现状（arch-audit 清单内）
//       --self-test 红绿环（ci-fixtures 自动发现）
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import tsParser from "@typescript-eslint/parser";
import { ESLint } from "eslint";
import ts from "typescript";

import {
  contextPackageNames,
  SHELL_MOCK_EXEMPTION_CAP,
  SHELL_MOCK_EXEMPTIONS,
  SHELL_MOCK_FIX_GUIDE,
  shellContextRootMock,
} from "@sigla/eslint-rules/shell-context-root-mock";

import { SHELL_CONTEXT_ROOT_MOCK_FILES } from "../eslint.config.mjs";
import { expandBraces } from "./arch-glob-coverage.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const ADR =
  "docs/adr/0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md §5";
const EXPORT_FIX =
  "修法：壳要的格式化 / 校验 / 派生改由 headless controller 或读模型 hook 返回已算好的值（ADR-0009：公式归 domain，" +
  "UI 只格式化）；跨 context 中立的纯格式化去 @sigla/shared-kernel 的 display / number；测试摆设走 `/testing` 门；" +
  "Worker 壳要的走 `/server` 门。`export *` 改成逐名 `export type { … }` / 合规名的具名导出。";

/**
 * 豁免白名单：`{ "@sigla/<ctx>": [{ name, reason }] }`，每包 cap = EXEMPTION_CAP。
 * 裁定过的长期例外，必须逐条写理由；条目不再违规即过期报红。
 */
const FAVORITE_ENTRY_REASON =
  "壳 boot 交给 `@sigla/users` `bindFavoriteMarkets` 的收藏条目描述符（市场类型 / 本机持久化 key / store 引用），" +
  "只在非渲染的装配代码里用；不是 hook、也不是会产生绑定的 `bind*`（SIG-110 曾借 `bind*` 名过闸，SIG-114 改回值）。" +
  "单开 `/shell` 门要把 store 模块拆成 React-free 一份，换不来别的约束力";
export const EXEMPTIONS = {
  "@sigla/outcome": [{ name: "outcomeFavoriteMarketEntry", reason: FAVORITE_ENTRY_REASON }],
  "@sigla/perps": [{ name: "perpFavoriteMarketEntry", reason: FAVORITE_ENTRY_REASON }],
  "@sigla/spot": [{ name: "spotFavoriteMarketEntry", reason: FAVORITE_ENTRY_REASON }],
  "@sigla/users": [{ name: "watchedTradersFavoriteMarketEntry", reason: FAVORITE_ENTRY_REASON }],
};
export const EXEMPTION_CAP = 5;

/** 放行的值导出名（ADR-0323 §5 ②③④）。 */
const ALLOWED_VALUE_NAMES = [
  /^use[A-Z0-9]/, // ② hook
  /^[A-Z]\w*Provider$/, // ③ Provider 组件
  /^create\w*Runtime$/, // ④ 装配：runtime 工厂
  /^[a-z]\w*RuntimeSlot$/, // ④ 装配：registry slot
  /^bind[A-Z]/, // ④ 装配：绑定函数
];
export const isAllowedValueName = (name) => ALLOWED_VALUE_NAMES.some((re) => re.test(name));

const parse = (file, text = fs.readFileSync(file, "utf8")) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const hasModifier = (node, kind) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);

/** 一个门文件里违反 §5 的导出：值导出名 / `export * …` 形态串（按出现顺序去重）。 */
export function rootViolations(sourceFile) {
  const found = new Set();
  // 本文件声明的纯类型名：`export { T }`（无说明符）指向它们时算类型导出。
  const localTypes = new Set();
  const localValues = new Set();
  for (const node of sourceFile.statements) {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node))
      localTypes.add(node.name.text);
    else if (
      (ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name
    )
      localValues.add(node.name.text);
    else if (ts.isVariableStatement(node))
      for (const d of node.declarationList.declarations)
        if (ts.isIdentifier(d.name)) localValues.add(d.name.text);
  }
  const value = (name) => {
    if (!isAllowedValueName(name)) found.add(name);
  };

  for (const node of sourceFile.statements) {
    if (ts.isExportDeclaration(node)) {
      const from =
        node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
          ? node.moduleSpecifier.text
          : null;
      if (!node.exportClause) {
        found.add(`${node.isTypeOnly ? "export type *" : "export *"} from "${from}"`);
        continue;
      }
      if (ts.isNamespaceExport(node.exportClause)) {
        found.add(`export * as ${node.exportClause.name.text} from "${from}"`);
        continue;
      }
      if (node.isTypeOnly) continue;
      for (const element of node.exportClause.elements) {
        if (element.isTypeOnly) continue;
        const local = (element.propertyName ?? element.name).text;
        if (!from && localTypes.has(local) && !localValues.has(local)) continue;
        // 本地名与导出名都要合规：`export { formatFoo as useFoo }` 不能靠改名混过去。
        if (!isAllowedValueName(local)) found.add(element.name.text);
        else value(element.name.text);
      }
      continue;
    }
    if (ts.isExportAssignment(node)) {
      found.add("default");
      continue;
    }
    if (!hasModifier(node, ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) continue;
    if (hasModifier(node, ts.SyntaxKind.DefaultKeyword)) {
      found.add("default");
      continue;
    }
    if (ts.isFunctionDeclaration(node) && node.name) value(node.name.text);
    else if (ts.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) value(d.name.text);
        else found.add(d.name.getText(sourceFile)); // 解构导出：逐名归属不了，整体判红
      }
    } else if ((ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && node.name) {
      found.add(node.name.text); // 类 / enum 一律是值，§5 不按名放行
    } else if (ts.isModuleDeclaration(node)) {
      found.add(`namespace ${node.name.getText(sourceFile)}`);
    }
  }
  return [...found];
}

const HOOK_NAME = /^use([A-Z0-9]|$)/;

/** 节点内有没有 hook 调用：`useX(…)` / `obj.useX(…)` / `use(…)`。 */
function callsHook(node) {
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : null;
      if (name && HOOK_NAME.test(name)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

function resolveModule(fromFile, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`])
    if (fs.existsSync(candidate)) return candidate;
  return null;
}

/** `name` 在 `file` 里的声明调不调 hook：true / false；判不了（外部模块、非函数初值）→ null。 */
function declarationCallsHook(file, name, seen = new Set()) {
  const id = `${file}#${name}`;
  if (seen.has(id)) return null;
  seen.add(id);
  const sourceFile = parse(file);
  const follow = (specifier, local) => {
    const next = specifier ? resolveModule(file, specifier) : null;
    return next ? declarationCallsHook(next, local, seen) : null;
  };
  for (const node of sourceFile.statements) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name && node.body)
      return callsHook(node.body);
    if (ts.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
        const init = d.initializer;
        return ts.isArrowFunction(init) || ts.isFunctionExpression(init)
          ? callsHook(init.body)
          : null;
      }
    }
    if (
      ts.isExportDeclaration(node) &&
      node.exportClause &&
      ts.isNamedExports(node.exportClause) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      for (const e of node.exportClause.elements)
        if (e.name.text === name)
          return follow(node.moduleSpecifier.text, (e.propertyName ?? e.name).text);
    }
    if (
      ts.isImportDeclaration(node) &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      for (const e of node.importClause.namedBindings.elements)
        if (e.name.text === name)
          return follow(node.moduleSpecifier.text, (e.propertyName ?? e.name).text);
    }
  }
  return null;
}

/** 一个门文件里体内不调 hook 的 `use*` 值导出名（伪 hook）。 */
export function fakeHookViolations(gateFile) {
  const sourceFile = parse(gateFile);
  const found = new Set();
  for (const node of sourceFile.statements) {
    if (
      ts.isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.exportClause &&
      ts.isNamedExports(node.exportClause)
    ) {
      const from =
        node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
          ? node.moduleSpecifier.text
          : null;
      for (const e of node.exportClause.elements) {
        if (e.isTypeOnly || !HOOK_NAME.test(e.name.text)) continue;
        const local = (e.propertyName ?? e.name).text;
        const target = from ? resolveModule(gateFile, from) : gateFile;
        if (target && declarationCallsHook(target, local) === false) found.add(e.name.text);
      }
    } else if (
      hasModifier(node, ts.SyntaxKind.ExportKeyword) &&
      ts.isFunctionDeclaration(node) &&
      node.name &&
      HOOK_NAME.test(node.name.text) &&
      node.body &&
      !callsHook(node.body)
    ) {
      found.add(node.name.text);
    }
  }
  return [...found];
}

/** `{ "@sigla/<ctx>": [伪 hook…] }`。 */
export function scanFakeHooks(root = ROOT) {
  const out = {};
  const dir = path.join(root, "contexts");
  for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (!entry.isDirectory()) continue;
    const gate = path.join(dir, entry.name, "src/index.ts");
    const manifest = path.join(dir, entry.name, "package.json");
    if (!fs.existsSync(gate) || !fs.existsSync(manifest)) continue;
    const names = fakeHookViolations(gate).sort();
    if (names.length > 0) out[JSON.parse(fs.readFileSync(manifest, "utf8")).name] = names;
  }
  return sortKeys(out);
}

const FAKE_HOOK_FIX =
  "修法：真该订阅数据的（调用方都是先取 runtime / feed 数据再算）改成真读模型 hook——内部取数 + 调 domain 公式，" +
  "返回算好的结果；纯参数入、纯值出的改回普通函数名（不带 use 前缀），经 `/shell` 门给壳，调用点改普通函数调用。" +
  "不得以 use 前缀过包根门。";

/** `{ "@sigla/<ctx>": [违规…] }`：`contexts/*` 每个有 `src/index.ts` 的包。 */
export function scanRoots(root = ROOT) {
  const out = {};
  const dir = path.join(root, "contexts");
  for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (!entry.isDirectory()) continue;
    const gate = path.join(dir, entry.name, "src/index.ts");
    const manifest = path.join(dir, entry.name, "package.json");
    if (!fs.existsSync(gate) || !fs.existsSync(manifest)) continue;
    const { name } = JSON.parse(fs.readFileSync(manifest, "utf8"));
    out[name] = rootViolations(parse(gate)).sort();
  }
  return sortKeys(out);
}

/** 只装 mock 规则的 ESLint；`ruleOptions` 默认 exemptions=off（报全量）。 */
function createMockLinter(cwd, contexts, ruleOptions = { exemptions: "off" }) {
  return new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.{ts,tsx,mts,cts}"],
        languageOptions: {
          parser: tsParser,
          parserOptions: { ecmaFeatures: { jsx: true }, sourceType: "module" },
        },
        plugins: { "shell-context-root-mock": shellContextRootMock },
        rules: {
          "shell-context-root-mock/no-context-root-mock": [
            "error",
            { ...ruleOptions, ...(contexts ? { contexts } : {}) },
          ],
        },
      },
    ],
  });
}

/**
 * `{ "<仓库相对路径>": ["@sigla/<ctx>[/shell]", …] }`：用规则本体（exemptions=off）扫，与 lint 同一份判据。
 * `files` = 相对路径清单；只把含 `mock` 字样的文件喂给 ESLint（规则只认 `vi.mock` / `vi.doMock`，不含即不可能命中）。
 */
export async function scanMocks(root, files, contexts) {
  const linter = createMockLinter(root, contexts);
  const out = {};
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    if (!text.includes("mock") && !text.includes("Mock")) continue;
    const [result] = await linter.lintText(text, { filePath: path.join(root, rel) });
    for (const message of result?.messages ?? []) {
      if (message.fatal) throw new Error(`解析失败：${rel}:${message.line} ${message.message}`);
      if (message.ruleId !== "shell-context-root-mock/no-context-root-mock") continue;
      const specifier = /"(@sigla\/[^"]+)"/.exec(message.message)?.[1];
      if (!specifier)
        throw new Error(`反解不出包名（改了 rootMock 文案？）：${rel}:${message.line}`);
      out[rel] = [...new Set([...(out[rel] ?? []), specifier])].sort();
    }
  }
  return sortKeys(out);
}

/** 罩面内的已跟踪文件（`git ls-files`：天然排除 dist / node_modules）。 */
function mockGateFiles() {
  const files = new Set();
  for (const glob of SHELL_CONTEXT_ROOT_MOCK_FILES.flatMap(expandBraces)) {
    const out = execFileSync("git", ["ls-files", "--", `:(glob)${glob}`], {
      cwd: ROOT,
      encoding: "utf8",
    });
    for (const file of out.split("\n").filter(Boolean)) files.add(file);
  }
  return [...files].sort();
}

function sortKeys(object) {
  return Object.fromEntries(
    Object.keys(object)
      .sort()
      .map((k) => [k, object[k]]),
  );
}

/** `before` 里有、`after` 里没有的 `<键> → <名>` 对。 */
function missing(before, after) {
  const out = [];
  for (const [key, names] of Object.entries(before)) {
    const kept = new Set(after[key] ?? []);
    for (const name of names) if (!kept.has(name)) out.push({ key, name });
  }
  return out;
}

/** 一侧豁免的通用校验：cap（按 `capKey` 分组计数）、缺理由、过期（`hits(key)` 里已无该名）。 */
function checkExemptions({ label, exemptions, nameOf, capKeyOf, cap, hits }) {
  const problems = [];
  const perCap = new Map();
  for (const [key, list] of Object.entries(exemptions)) {
    for (const entry of list) {
      const name = nameOf(entry);
      const capKey = capKeyOf(key, entry);
      perCap.set(capKey, (perCap.get(capKey) ?? 0) + 1);
      if (!entry.reason?.trim()) problems.push(`${label}豁免缺理由：${key} → ${name}`);
      if (!(hits[key] ?? []).includes(name))
        problems.push(`${label}豁免过期：${key} → ${name} 已不再命中，删掉这条豁免。`);
    }
  }
  for (const [capKey, n] of perCap)
    if (n > cap)
      problems.push(`${label}豁免超 cap：${capKey} 有 ${n} 条（cap = ${cap}）。先清理再加。`);
  return problems;
}

/**
 * 违规 ∖ 豁免 = 红；豁免逐条校验。返回问题清单（空 = 绿）。纯函数，红绿环直接喂它。
 */
export function evaluate({
  roots,
  mocks,
  fakeHooks = {},
  exemptions = EXEMPTIONS,
  mockExemptions = SHELL_MOCK_EXEMPTIONS,
}) {
  const problems = [
    ...checkExemptions({
      label: "包根门",
      exemptions,
      nameOf: (e) => e.name,
      capKeyOf: (pkg) => pkg,
      cap: EXEMPTION_CAP,
      hits: roots,
    }),
    ...checkExemptions({
      label: "壳 mock ",
      exemptions: mockExemptions,
      nameOf: (e) => e.specifier,
      capKeyOf: (_file, e) => e.specifier,
      cap: SHELL_MOCK_EXEMPTION_CAP,
      hits: mocks,
    }),
  ];
  const exempt = Object.fromEntries(
    Object.entries(exemptions).map(([pkg, list]) => [pkg, list.map((e) => e.name)]),
  );
  const mockExempt = Object.fromEntries(
    Object.entries(mockExemptions).map(([file, list]) => [file, list.map((e) => e.specifier)]),
  );
  for (const { key, name } of missing(roots, exempt)) {
    problems.push(`包根违规导出：${key} → ${name}\n    ${EXPORT_FIX}\n    依据 ${ADR}`);
  }
  for (const [pkg, names] of Object.entries(fakeHooks)) {
    for (const name of names)
      problems.push(
        `包根伪 hook（体内不调任何 hook）：${pkg} → ${name}\n    ${FAKE_HOOK_FIX}\n    依据 ${ADR}；ADR-0341`,
      );
  }
  for (const { key, name } of missing(mocks, mockExempt)) {
    problems.push(
      `壳测试 mock 包根 / /shell 门：${key} → vi.mock("${name}")\n    ${SHELL_MOCK_FIX_GUIDE}`,
    );
  }
  return problems;
}

const count = (object) => Object.values(object).reduce((sum, list) => sum + list.length, 0);

async function main() {
  const roots = scanRoots();
  const contexts = contextPackageNames(ROOT);
  if (Object.keys(roots).length === 0)
    throw new Error("一个 contexts/*/src/index.ts 都没扫到——目录约定变了？");
  const files = mockGateFiles();
  if (files.length === 0)
    throw new Error("vi.mock 罩面内已跟踪文件为 0——SHELL_CONTEXT_ROOT_MOCK_FILES 失活");
  const mocks = await scanMocks(ROOT, files, contexts);

  const fakeHooks = scanFakeHooks();
  const problems = evaluate({ roots, mocks, fakeHooks });
  if (problems.length > 0) {
    console.error(`✗ 包根门 / 壳 mock 闸 ${problems.length} 处红（ADR-0323 §5）：\n`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  process.stdout.write(
    `✓ 包根门：${Object.keys(roots).length} 包，豁免 ${count(EXEMPTIONS)} 条，其余零违规；` +
      `壳 vi.mock 包根 / /shell 门：${files.length} 文件，豁免 ${count(SHELL_MOCK_EXEMPTIONS)} 条，其余零命中\n`,
  );
}

/** 红绿环：临时目录造假 context + 壳测试，逐类断言红 / 绿（不碰真源码与真豁免）。 */
async function selfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arch-root-gate-"));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), text);
  };
  const CLEAN_GATE = [
    'export type { Foo, Bar } from "./domain/types";',
    'export { type Baz, useFoo, FooProvider } from "./headless/foo";',
    'export { createFooRuntime } from "./headless/runtime";',
    'export { fooRuntimeSlot, bindFooAdapters } from "./headless/slot";',
    "export interface LocalShape { a: string }",
    "export type LocalAlias = string;",
    "export function useLocal() { return useFoo(); }",
    "",
  ].join("\n");
  const failures = [];
  const expect = (label, problems, predicate) => {
    if (!predicate(problems)) failures.push(`${label}：得到 ${JSON.stringify(problems)}`);
  };
  try {
    write("contexts/foo/package.json", JSON.stringify({ name: "@sigla/foo" }));
    write("contexts/foo/src/index.ts", CLEAN_GATE);
    const shellTest =
      'import { vi } from "vitest";\nvi.mock("@sigla/foo/testing");\nvi.mock("@sigla/foo/server");\nvi.mock("@sigla/shared-kernel");\n';
    write("apps/web/src/a.test.ts", shellTest);
    const contexts = ["@sigla/foo"];
    const files = ["apps/web/src/a.test.ts"];
    const run = async (extra = {}) =>
      evaluate({
        roots: scanRoots(tmp),
        fakeHooks: scanFakeHooks(tmp),
        mocks: await scanMocks(tmp, files, contexts),
        exemptions: {},
        mockExemptions: {},
        ...extra,
      });

    write(
      "contexts/foo/src/headless/foo.ts",
      'import { useSyncExternalStore } from "react";\nexport const useFoo = () => useSyncExternalStore(s, g);\nexport function FooProvider() {}\n',
    );
    // 绿：合规形态 + `/testing` / `/server` 子门与非 context mock 不咬
    expect("绿：合规导出、非咬子门", await run(), (p) => p.length === 0);

    // 红 0：伪 hook——本文件声明 / 沿再导出链追到的声明体内都没有 hook 调用
    write(
      "contexts/foo/src/headless/fake.ts",
      'export { useFakeInner as useFake } from "./fakeImpl";\n',
    );
    write(
      "contexts/foo/src/headless/fakeImpl.ts",
      "export function useFakeInner(a: number) { return a + 1; }\nexport const usePureArrow = (a: number) => a * 2;\n",
    );
    write(
      "contexts/foo/src/index.ts",
      `${CLEAN_GATE}export { useFake } from "./headless/fake";\nexport { usePureArrow } from "./headless/fakeImpl";\nexport function useLocalPure() { return 1; }\n`,
    );
    expect("红：伪 hook（再导出链 / 箭头 / 本文件声明）", await run(), (p) =>
      ["useFake", "usePureArrow", "useLocalPure"].every((n) =>
        p.some((x) => x.includes(`包根伪 hook（体内不调任何 hook）：@sigla/foo → ${n}`)),
      ),
    );
    write("contexts/foo/src/index.ts", CLEAN_GATE);

    // 红 1：值导出 / 常量 / 类 / 改名混入
    write(
      "contexts/foo/src/index.ts",
      `${CLEAN_GATE}export { formatFoo } from "./domain/format";\nexport const FOO_LIMIT = 3;\nexport class FooRepo {}\nexport { formatBar as useBar } from "./domain/bar";\n`,
    );
    expect("红：值导出 / 常量 / 类 / 改名混入", await run(), (p) =>
      ["formatFoo", "FOO_LIMIT", "FooRepo", "useBar"].every((n) =>
        p.some((x) => x.includes(`包根违规导出：@sigla/foo → ${n}`)),
      ),
    );

    // 红 2：export *
    write(
      "contexts/foo/src/index.ts",
      `${CLEAN_GATE}export * from "./domain/rules";\nexport * as ns from "./domain/ns";\n`,
    );
    expect(
      "红：export * / export * as",
      await run(),
      (p) =>
        p.some((x) => x.includes('export * from "./domain/rules"')) &&
        p.some((x) => x.includes('export * as ns from "./domain/ns"')),
    );
    write("contexts/foo/src/index.ts", CLEAN_GATE);

    // 红 3：壳测试 vi.mock 包根 / `/shell` 门（字符串 / doMock(import()) / 模板字面量）
    const mockCases = [
      ['vi.mock("@sigla/foo", () => ({}));', "@sigla/foo"],
      ['vi.doMock(import("@sigla/foo"));', "@sigla/foo"],
      ["vi.mock(`@sigla/foo`);", "@sigla/foo"],
      ['vi.mock("@sigla/foo/shell", async (o) => ({ ...(await o()) }));', "@sigla/foo/shell"],
      ['vi.doMock(import("@sigla/foo/shell"));', "@sigla/foo/shell"],
    ];
    for (const [line, specifier] of mockCases) {
      write("apps/web/src/a.test.ts", `${shellTest}${line}\n`);
      expect(`红：${line}`, await run(), (p) =>
        p.some((x) => x.includes(`a.test.ts → vi.mock("${specifier}")`)),
      );
    }
    // 豁免放行（逐文件 × 说明符）
    write("apps/web/src/a.test.ts", `${shellTest}vi.mock("@sigla/foo/shell");\n`);
    expect(
      "绿：mock 豁免放行",
      await run({
        mockExemptions: {
          "apps/web/src/a.test.ts": [{ specifier: "@sigla/foo/shell", reason: "裁定例外" }],
        },
      }),
      (p) => p.length === 0,
    );
    expect(
      "红：mock 豁免缺理由",
      await run({
        mockExemptions: {
          "apps/web/src/a.test.ts": [{ specifier: "@sigla/foo/shell", reason: "" }],
        },
      }),
      (p) => p.some((x) => x.includes("豁免缺理由")),
    );
    write("apps/web/src/a.test.ts", shellTest);
    expect(
      "红：mock 豁免过期",
      await run({
        mockExemptions: {
          "apps/web/src/a.test.ts": [{ specifier: "@sigla/foo/shell", reason: "x" }],
        },
      }),
      (p) => p.some((x) => x.includes("豁免过期")),
    );
    const sixFiles = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [
        `apps/web/src/f${i}.test.ts`,
        [{ specifier: "@sigla/foo/shell", reason: "x" }],
      ]),
    );
    expect("红：mock 豁免超 cap", await run({ mockExemptions: sixFiles }), (p) =>
      p.some((x) => x.includes("豁免超 cap：@sigla/foo/shell")),
    );

    // lint 侧：规则本体（读真豁免表）同样咬 `/shell` 门、放过 `/testing`
    write("apps/web/src/a.test.ts", `${shellTest}vi.mock("@sigla/foo/shell");\n`);
    const lintSide = createMockLinter(tmp, ["@sigla/foo"], {});
    const [linted] = await lintSide.lintFiles([path.join(tmp, "apps/web/src/a.test.ts")]);
    const lintHits = linted.messages.map((m) => /"(@sigla\/[^"]+)"/.exec(m.message)?.[1]);
    if (lintHits.length !== 1 || lintHits[0] !== "@sigla/foo/shell") {
      failures.push(`lint 侧：期望只报 @sigla/foo/shell，得到 ${JSON.stringify(lintHits)}`);
    }
    write("apps/web/src/a.test.ts", shellTest);

    // 包根豁免：放行 / 过期 / 超 cap / 缺理由
    write(
      "contexts/foo/src/index.ts",
      `${CLEAN_GATE}export { legacyValue } from "./domain/legacy";\n`,
    );
    expect(
      "绿：包根豁免放行",
      await run({ exemptions: { "@sigla/foo": [{ name: "legacyValue", reason: "裁定例外" }] } }),
      (p) => p.length === 0,
    );
    expect(
      "红：包根豁免过期",
      await run({
        exemptions: {
          "@sigla/foo": [
            { name: "legacyValue", reason: "x" },
            { name: "gone", reason: "x" },
          ],
        },
      }),
      (p) => p.some((x) => x.includes("豁免过期：@sigla/foo → gone")),
    );
    const six = Array.from({ length: 6 }, (_, i) => ({ name: `v${i}`, reason: "x" }));
    expect("红：包根豁免超 cap", await run({ exemptions: { "@sigla/foo": six } }), (p) =>
      p.some((x) => x.includes("豁免超 cap：@sigla/foo")),
    );
    expect(
      "红：包根豁免缺理由",
      await run({ exemptions: { "@sigla/foo": [{ name: "legacyValue", reason: " " }] } }),
      (p) => p.some((x) => x.includes("豁免缺理由")),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (failures.length > 0) {
    console.error(
      `✗ arch:root-gate 红绿环 ${failures.length} 处判定错误：\n  - ${failures.join("\n  - ")}`,
    );
    process.exit(1);
  }
  process.stdout.write(
    "✓ arch:root-gate 红绿环：值导出 / export * / 伪 hook / vi.mock 包根与 /shell 门转红，子门不咬，两侧豁免四态命中\n",
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  (process.argv.includes("--self-test") ? selfTest() : main()).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
