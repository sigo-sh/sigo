#!/usr/bin/env node
// shared-kernel / trading-kernel 准入闸（ADR-0323 §2，承 ADR-0113 推荐项 B；交易集成员表经 ADR-0360 修订）。
//
// 正向：对 `packages/shared-kernel/src/<子目录>`，经 `index.ts` / `server.ts` 的导出反查符号归属，
// 统计 `contexts/*` + `packages/*`（不含 shared-kernel 自身）**非测试文件的值导入**——
// `import type` / `type` 修饰的具名导入与测试文件不计，`apps/*` 壳不计（壳装配一切，算进去判据失效）。
// 值消费方集合非空且 ⊆ TRADING ⇒ 红：该子目录是交易面专用机制，归 `@sigla/trading-kernel`。
//
// 反向：交易集以外的包在 `package.json` `dependencies` 里声明 `@sigla/trading-kernel`，或非测试文件
// 值导入 `@sigla/trading-kernel*` ⇒ 红。类型导入放行（portfolio 的 `ChaseSession` 排序表即此例），
// 类型依赖走 `devDependencies` 声明。
//
// 用法：node scripts/arch-kernel-admission.mjs              审计仓库现状（arch-audit 清单内）
//       node scripts/arch-kernel-admission.mjs --self-test  红绿环（ci-fixtures 自动发现）
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** 交易集（ADR-0323 §2）：按 `contexts/<名>` / `packages/<名>` 的目录名认包。 */
export const TRADING = new Set([
  "perps",
  "spot",
  "outcome",
  "bot",
  "strategy",
  "trade-settings",
  "trade-execution",
]);

const SHARED = "@sigla/shared-kernel";
const TRADING_KERNEL = "@sigla/trading-kernel";
/** 正向只看这两个门：`/testing` 是测试替身，`/app-scheme` 是构建期常量表，都不是运行时机制面。 */
const SHARED_GATES = new Set([SHARED, `${SHARED}/server`]);
const SOURCE_RE = /\.(?:ts|tsx|mts|cts)$/;
const TEST_FILE_RE = /\.(?:test|spec|type-test)\.(?:ts|tsx|mts|cts)$|\.d\.ts$/;
const TEST_DIR_RE = /\/(?:testing|test|__tests__|__mocks__|e2e)\//;

/**
 * 豁免白名单：逐条理由，cap = EXEMPTION_CAP。
 * `kind: "admission"` 放行 shared-kernel 某子目录（正向）；`kind: "reverse"` 放行交易集外某包依赖 trading-kernel（反向）。
 * 条目失效（不再命中）也报红——豁免清单不许过期。
 */
export const EXEMPTIONS = [
  {
    kind: "admission",
    subdir: "cloid",
    reason:
      "Cloid 是 HL `/exchange` 下单的协议 VO：值面只有 perps / spot 用 `createCryptoCloidGenerator`，" +
      "但 shared-kernel 自身 `feeds/wireOpenOrdersReconcile` 依赖 `Cloid` 类型（迁出即 shared-kernel → " +
      "trading-kernel 反向依赖，ADR-0323 §1 禁止），account / bot / strategy 亦类型依赖。",
  },
];
export const EXEMPTION_CAP = 3;

const listDirectories = (directory) =>
  fs.existsSync(directory)
    ? fs
        .readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : [];

function walkSources(directory, out = []) {
  if (!fs.existsSync(directory)) return out;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walkSources(full, out);
    else if (SOURCE_RE.test(entry.name)) out.push(full);
  }
  return out;
}

const parse = (file) =>
  ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

/** shared-kernel 门文件导出名 → 子目录（`./money` / `./hl-acl/foo` → `money` / `hl-acl`）。 */
export function sharedKernelOwnership(root) {
  const owner = new Map();
  for (const gate of ["index.ts", "server.ts"]) {
    const file = path.join(root, "packages/shared-kernel/src", gate);
    if (!fs.existsSync(file)) continue;
    parse(file).forEachChild((node) => {
      if (!ts.isExportDeclaration(node) || !node.moduleSpecifier) return;
      const specifier = node.moduleSpecifier.text;
      if (!specifier.startsWith("./")) return;
      const subdir = specifier.slice(2).split("/")[0].replace(SOURCE_RE, "");
      if (!node.exportClause) {
        // `export *` 无法逐名归属：记下，由 scan 判红（fail-closed，不让子目录从闸下溜走）。
        owner.set(`*${subdir}`, subdir);
        return;
      }
      if (!ts.isNamedExports(node.exportClause)) return;
      for (const element of node.exportClause.elements) owner.set(element.name.text, subdir);
    });
  }
  return owner;
}

/** 一个文件里对 `matches(specifier)` 模块的值导入 / 值再导出名（类型导入一律不计）。 */
export function valueImports(file, matches) {
  const found = [];
  parse(file).forEachChild((node) => {
    const isImport = ts.isImportDeclaration(node);
    if (!isImport && !ts.isExportDeclaration(node)) return;
    if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) return;
    const specifier = node.moduleSpecifier.text;
    if (!matches(specifier)) return;
    if (isImport) {
      const clause = node.importClause;
      if (!clause) return found.push({ specifier, name: "<side-effect>" });
      if (clause.isTypeOnly) return;
      if (clause.name) found.push({ specifier, name: "default" });
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) found.push({ specifier, name: "*" });
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (!element.isTypeOnly)
            found.push({ specifier, name: (element.propertyName ?? element.name).text });
        }
      }
      return;
    }
    if (node.isTypeOnly) return;
    if (!node.exportClause) return found.push({ specifier, name: "*" });
    if (ts.isNamedExports(node.exportClause)) {
      for (const element of node.exportClause.elements) {
        if (!element.isTypeOnly)
          found.push({ specifier, name: (element.propertyName ?? element.name).text });
      }
    }
  });
  return found;
}

/** `contexts/*` + `packages/*` 的包（目录名 → 绝对路径），不含两个 kernel 自身。 */
function consumerPackages(root) {
  const packages = [];
  for (const bucket of ["contexts", "packages"]) {
    for (const name of listDirectories(path.join(root, bucket))) {
      if (bucket === "packages" && (name === "shared-kernel" || name === "trading-kernel"))
        continue;
      packages.push({ name, rel: `${bucket}/${name}`, dir: path.join(root, bucket, name) });
    }
  }
  return packages;
}

const productionSources = (pkg) =>
  walkSources(path.join(pkg.dir, "src")).filter((file) => {
    const rel = file.split(path.sep).join("/");
    return !TEST_FILE_RE.test(rel) && !TEST_DIR_RE.test(rel);
  });

/** 运行时依赖字段：`devDependencies` 只服务类型检查与测试，不计。 */
const RUNTIME_DEPENDENCY_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];

const declaredRuntimeFields = (manifest) => {
  if (!fs.existsSync(manifest)) return [];
  const json = JSON.parse(fs.readFileSync(manifest, "utf8"));
  return RUNTIME_DEPENDENCY_FIELDS.filter((field) => TRADING_KERNEL in (json[field] ?? {}));
};

const isTradingKernel = (s) => s === TRADING_KERNEL || s.startsWith(`${TRADING_KERNEL}/`);

/** 任意（含类型）导入 / 再导出了 `matches` 模块的说明符。 */
function anyImports(file, matches) {
  const found = [];
  parse(file).forEachChild((node) => {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return;
    if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) return;
    if (matches(node.moduleSpecifier.text)) found.push(node.moduleSpecifier.text);
  });
  return found;
}

export function scan(root = ROOT) {
  const owner = sharedKernelOwnership(root);
  const consumersBySubdir = new Map();
  const reverse = [];
  // 无法逐名归属的口子（门文件 `export *`、消费方整包值导入）：fail-closed 判红。
  const opaque = [...owner.keys()]
    .filter((key) => key.startsWith("*"))
    .map((key) => ({
      where: `packages/shared-kernel/src 门文件 \`export * from "./${owner.get(key)}"\``,
    }));
  // shared-kernel → trading-kernel 反向依赖（ADR-0323 §1 禁止，类型也不行）。
  const backflow = [];
  const sharedDir = path.join(root, "packages/shared-kernel");
  for (const file of walkSources(path.join(sharedDir, "src"))) {
    if (anyImports(file, isTradingKernel).length > 0)
      backflow.push(path.relative(root, file).split(path.sep).join("/"));
  }
  const sharedManifest = path.join(sharedDir, "package.json");
  if (fs.existsSync(sharedManifest)) {
    const json = JSON.parse(fs.readFileSync(sharedManifest, "utf8"));
    for (const field of [...RUNTIME_DEPENDENCY_FIELDS, "devDependencies"]) {
      if (TRADING_KERNEL in (json[field] ?? {}))
        backflow.push(`packages/shared-kernel/package.json ${field}`);
    }
  }
  let filesScanned = 0;

  for (const pkg of consumerPackages(root)) {
    for (const file of productionSources(pkg)) {
      filesScanned++;
      const rel = path.relative(root, file).split(path.sep).join("/");
      for (const { name } of valueImports(file, (s) => SHARED_GATES.has(s))) {
        if (name === "*") opaque.push({ where: `${rel} 整包值导入 / 再导出 @sigla/shared-kernel` });
        const subdir = owner.get(name);
        if (subdir === undefined) continue;
        const consumers = consumersBySubdir.get(subdir) ?? new Map();
        const files = consumers.get(pkg.name) ?? new Set();
        files.add(rel);
        consumers.set(pkg.name, files);
        consumersBySubdir.set(subdir, consumers);
      }
      if (TRADING.has(pkg.name)) continue;
      const tradingValues = valueImports(file, isTradingKernel);
      if (tradingValues.length > 0)
        reverse.push({ pkg: pkg.name, where: rel, names: tradingValues.map((v) => v.name) });
    }
    if (TRADING.has(pkg.name)) continue;
    const fields = declaredRuntimeFields(path.join(pkg.dir, "package.json"));
    if (fields.length > 0)
      reverse.push({ pkg: pkg.name, where: `${pkg.rel}/package.json`, names: fields });
  }

  const admission = [];
  for (const [subdir, consumers] of [...consumersBySubdir].sort(([a], [b]) => a.localeCompare(b))) {
    const names = [...consumers.keys()].sort();
    if (names.every((name) => TRADING.has(name))) admission.push({ subdir, consumers });
  }
  return { filesScanned, subdirs: consumersBySubdir.size, admission, reverse, opaque, backflow };
}

/** 套豁免：返回仍红的违规与失效的豁免条目。 */
export function judge(result, exemptions = EXEMPTIONS) {
  const hit = new Set();
  const admission = result.admission.filter(({ subdir }) => {
    const index = exemptions.findIndex((e) => e.kind === "admission" && e.subdir === subdir);
    if (index === -1) return true;
    hit.add(index);
    return false;
  });
  const reverse = result.reverse.filter(({ pkg }) => {
    const index = exemptions.findIndex((e) => e.kind === "reverse" && e.pkg === pkg);
    if (index === -1) return true;
    hit.add(index);
    return false;
  });
  const stale = exemptions.filter((_, index) => !hit.has(index));
  const overCap = exemptions.length > EXEMPTION_CAP ? exemptions.length : 0;
  return { admission, reverse, stale, overCap, opaque: result.opaque, backflow: result.backflow };
}

function report(verdict) {
  const lines = [];
  for (const { subdir, consumers } of verdict.admission) {
    lines.push(
      `  ✗ shared-kernel/src/${subdir}/ 的值消费方只有交易集：${[...consumers.keys()].sort().join(", ")}`,
    );
    for (const [pkg, files] of [...consumers].sort(([a], [b]) => a.localeCompare(b))) {
      for (const file of [...files].sort()) lines.push(`      ${pkg}: ${file}`);
    }
  }
  for (const { pkg, where, names } of verdict.reverse) {
    lines.push(`  ✗ 交易集外的 ${pkg} 依赖 @sigla/trading-kernel：${where}（${names.join(", ")}）`);
  }
  for (const exemption of verdict.stale) {
    lines.push(
      `  ✗ 豁免已失效（不再命中）：${exemption.kind} ${exemption.subdir ?? exemption.pkg}——从 EXEMPTIONS 删掉`,
    );
  }
  if (verdict.overCap) lines.push(`  ✗ 豁免 ${verdict.overCap} 条超过上限 ${EXEMPTION_CAP}`);
  for (const { where } of verdict.opaque)
    lines.push(`  ✗ 无法逐名归属（改成具名导出 / 具名导入）：${where}`);
  for (const where of verdict.backflow)
    lines.push(`  ✗ shared-kernel 反向依赖 @sigla/trading-kernel（ADR-0323 §1 禁止）：${where}`);
  return lines;
}

const FIX = [
  "",
  "规则（ADR-0323 §2 / ADR-0113）：shared-kernel 只收跨出交易面的机制；值消费方 ⊆ {perps, spot, outcome, bot, strategy, trade-settings} 的子目录归 @sigla/trading-kernel。",
  "修法：",
  "  · 正向红：把该子目录整体迁进 packages/trading-kernel/src/，从 trading-kernel 的 `.` / `/server` 门导出，消费方改 import；",
  "    若它其实是通用机制，只是交易面先用上，给出第二个非交易值消费方的落地计划后再进 EXEMPTIONS（逐条理由，cap 3）。",
  "  · 反向红：交易集外的包只能 `import type` trading-kernel，并在 devDependencies 声明；要值依赖说明这包本就属交易面，先改 ADR。",
  "  · 豁免失效：删掉 scripts/arch-kernel-admission.mjs 里对应的 EXEMPTIONS 条目。",
];

function runSelfTest() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sigla-kernel-admission-"));
  const write = (rel, content) => {
    const file = path.join(fixtureRoot, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const failures = [];
  const expect = (label, condition) => {
    if (!condition) failures.push(label);
  };
  try {
    write(
      "packages/shared-kernel/src/index.ts",
      [
        'export { onlyPerps } from "./perps-only/onlyPerps";',
        'export { everywhere } from "./money";',
        'export type { PerpsOnlyShape } from "./perps-only/onlyPerps";',
        'export { typedOnly } from "./typed-only/typedOnly";',
      ].join("\n"),
    );
    write(
      "packages/shared-kernel/src/server.ts",
      'export { serverLeaf } from "./server-leaf/leaf";\n',
    );
    write(
      "contexts/perps/src/domain/a.ts",
      'import { onlyPerps, everywhere } from "@sigla/shared-kernel";\n',
    );
    write(
      "contexts/social/src/domain/b.ts",
      'import { everywhere } from "@sigla/shared-kernel";\n',
    );
    // 测试文件 / 类型导入 / 壳都不计：typed-only 与 server-leaf 不该被判
    write(
      "contexts/social/src/domain/b.test.ts",
      'import { onlyPerps } from "@sigla/shared-kernel";\n',
    );
    write(
      "contexts/social/src/domain/c.ts",
      'import { type typedOnly } from "@sigla/shared-kernel";\n',
    );
    write("contexts/perps/src/domain/d.ts", 'import { typedOnly } from "@sigla/shared-kernel";\n');
    write("apps/web/src/e.ts", 'import { serverLeaf } from "@sigla/shared-kernel/server";\n');
    write(
      "contexts/bot/src/domain/f.ts",
      'import { serverLeaf } from "@sigla/shared-kernel/server";\n',
    );
    // 反向：portfolio 只 import type → 绿；social 值导入 + dependencies 声明 → 红
    write(
      "contexts/portfolio/src/application/g.ts",
      'import type { ChaseSession } from "@sigla/trading-kernel";\n',
    );
    write(
      "contexts/portfolio/package.json",
      JSON.stringify({ devDependencies: { "@sigla/trading-kernel": "workspace:*" } }),
    );
    write(
      "contexts/social/src/headless/h.ts",
      'import { ChaseRunner } from "@sigla/trading-kernel";\n',
    );
    write(
      "contexts/social/package.json",
      JSON.stringify({ dependencies: { "@sigla/trading-kernel": "workspace:*" } }),
    );
    write(
      "contexts/perps/src/headless/i.ts",
      'import { ChaseRunner } from "@sigla/trading-kernel";\n',
    );

    const result = scan(fixtureRoot);
    const red = judge(result, []);
    const redSubdirs = red.admission.map((v) => v.subdir).sort();
    expect(
      `正向：只被交易集值导入的子目录判红（期望 perps-only / server-leaf / typed-only，实得 ${redSubdirs.join(",")}）`,
      JSON.stringify(redSubdirs) === '["perps-only","server-leaf","typed-only"]',
    );
    expect("正向：被交易集外值导入的 money 不红", !redSubdirs.includes("money"));
    expect(
      "正向：壳（apps/web）的值导入不计入消费方",
      red.admission.find((v) => v.subdir === "server-leaf")?.consumers.size === 1,
    );
    expect(
      "正向：测试文件与 `type` 修饰导入不计入消费方",
      [...(red.admission.find((v) => v.subdir === "typed-only")?.consumers.keys() ?? [])].join() ===
        "perps" &&
        [
          ...(red.admission.find((v) => v.subdir === "perps-only")?.consumers.keys() ?? []),
        ].join() === "perps",
    );
    const reversePkgs = red.reverse
      .map((v) => `${v.pkg}:${v.where.endsWith("package.json")}`)
      .sort();
    expect(
      `反向：social 值导入与 dependencies 声明都红，portfolio import type 与 perps 不红（实得 ${reversePkgs.join(",")}）`,
      JSON.stringify(reversePkgs) === '["social:false","social:true"]',
    );

    const exempted = judge(result, [
      { kind: "admission", subdir: "perps-only", reason: "fixture" },
      { kind: "reverse", pkg: "social", reason: "fixture" },
      { kind: "reverse", pkg: "nobody", reason: "fixture：失效条目" },
    ]);
    expect(
      "豁免：命中条目放行",
      !exempted.admission.some((v) => v.subdir === "perps-only") && exempted.reverse.length === 0,
    );
    expect("豁免：失效条目报红", exempted.stale.length === 1 && exempted.stale[0].pkg === "nobody");

    // 绿面：把只被交易集用的子目录挪走、social 改 import type 之后整体绿
    fs.rmSync(path.join(fixtureRoot, "contexts/perps/src/domain/a.ts"));
    fs.rmSync(path.join(fixtureRoot, "contexts/perps/src/domain/d.ts"));
    fs.rmSync(path.join(fixtureRoot, "contexts/bot/src/domain/f.ts"));
    write(
      "contexts/social/src/headless/h.ts",
      'import type { ChaseRunner } from "@sigla/trading-kernel";\n',
    );
    write(
      "contexts/social/package.json",
      JSON.stringify({ devDependencies: { "@sigla/trading-kernel": "workspace:*" } }),
    );
    const green = judge(scan(fixtureRoot), []);
    expect(
      "绿面：迁走后零违规",
      green.admission.length === 0 &&
        green.reverse.length === 0 &&
        green.stale.length === 0 &&
        green.opaque.length === 0 &&
        green.backflow.length === 0 &&
        green.overCap === 0,
    );

    // 失守口子：门文件 `export *`、消费方整包值导入、shared-kernel 反向依赖、peerDependencies、豁免超 cap 都红
    write(
      "packages/shared-kernel/src/server.ts",
      'export { serverLeaf } from "./server-leaf/leaf";\nexport * from "./blanket";\n',
    );
    write("contexts/social/src/domain/j.ts", 'import * as SK from "@sigla/shared-kernel";\n');
    write(
      "packages/shared-kernel/src/money/k.ts",
      'import type { X } from "@sigla/trading-kernel";\n',
    );
    write(
      "contexts/social/package.json",
      JSON.stringify({ peerDependencies: { "@sigla/trading-kernel": "workspace:*" } }),
    );
    const leaky = judge(
      scan(fixtureRoot),
      Array.from({ length: EXEMPTION_CAP + 1 }, () => ({
        kind: "reverse",
        pkg: "social",
        reason: "x",
      })),
    );
    expect("失守：`export *` 与整包值导入判红", leaky.opaque.length === 2);
    expect(
      "失守：shared-kernel 类型导入 trading-kernel 判红",
      leaky.backflow.length === 1 && leaky.backflow[0].endsWith("money/k.ts"),
    );
    expect("失守：豁免超 cap 判红", leaky.overCap === EXEMPTION_CAP + 1);
    const peer = judge(scan(fixtureRoot), []);
    expect(
      "失守：peerDependencies 声明判红",
      peer.reverse.some((v) => v.names.includes("peerDependencies")),
    );

    const empty = scan(path.join(fixtureRoot, "nowhere"));
    expect("空树：零扫描（审计入口据此判失活）", empty.filesScanned === 0);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
  if (failures.length > 0) {
    console.error("✗ kernel-admission 自测失败：");
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  process.stdout.write(
    "✓ kernel-admission 自测：只被交易集值导入判红 / 交易集外值导入与 dependencies 判红 / import type、测试、壳不计 / 豁免命中与失效 / export * 与整包导入 / shared-kernel 反向依赖 / peerDependencies / 超 cap 均命中\n",
  );
}

function main() {
  if (process.argv.includes("--self-test")) return runSelfTest();
  const result = scan(ROOT);
  if (result.filesScanned === 0 || result.subdirs === 0) {
    console.error(
      "✗ kernel-admission：扫描为空（contexts/* + packages/* 无源码或 shared-kernel 门无导出），闸已失活",
    );
    process.exit(1);
  }
  const verdict = judge(result);
  const lines = report(verdict);
  if (lines.length > 0) {
    console.error("✗ kernel-admission 红：");
    for (const line of [...lines, ...FIX]) console.error(line);
    process.exit(1);
  }
  process.stdout.write(
    `✓ kernel-admission：${result.filesScanned} 个非测试源文件，shared-kernel ${result.subdirs} 个被值导入的子目录均跨出交易面；` +
      `交易集外零值依赖 trading-kernel（豁免 ${EXEMPTIONS.length}/${EXEMPTION_CAP}）\n`,
  );
}

main();
