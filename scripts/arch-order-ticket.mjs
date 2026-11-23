#!/usr/bin/env node
// 交易 ticket 边界棘轮：壳不得重新拿到旧 draft store 写口；三个 context 的 **ticket / draft
// 公开面**只准收窄。测试若要摆设 draft，只能走 @sigla/<ctx>/testing。
//
// **计数口径 = ticket / draft 来源的具名导出**（ADR-0107 Addendum A1，SIGLA-538）：棘轮只统计
// 从 ticket / draft / assessment 源模块 re-export 出去的名字，即 ADR-0107 决策 1 点名要收敛的那
// 一组下单零件。展示投影 / 读模型派生（`positionCellSelectors`、`useMarketPriceFormatter` 之类）
// 与 ADR-0108 的 `headless/actions/` 成品写动作都不在本棘轮的守备范围内——它们按定义只会长，与
// 「ticket / draft 表面积只准减」正交，各由 `no-restricted-imports` 与读模型 review 另行约束。
//
// 棘轮按**名单**比对而非基数：baseline 存的是每个门当前发布的 ticket/draft 名字集合，diff 逐名
// 打印。目录改名把一批名字挪出口径时，baseline diff 会明写少了哪些，而不是只剩一个数字变化。
//
// 口径收窄换来三道 fail-closed 补偿，都在 --self-test 里有阴性对照：
// 1. `.` 门只准做**具名** re-export——本地声明导出（`export const X = …`）与无源模块的
//    `export { X }` 无法归属来源，判红。
// 2. `export * as ns from "…"` 整包出门、逐名计数看不见它，同样判红。
// 3. ADR-0107 点名的旧零件名（`use*OrderDraft` / `assess*OrderDraft` / `resolve[Max]*OrderSize`
//    / `orderDraftPatchFor*`）无论从哪个路径 re-export、也无论换成什么别名（按原名与导出名双查）
//    都判红，不受计数口径影响。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_PATH = path.join(ROOT, "scripts/arch-order-ticket.baseline.json");
const SOURCE_RE = /\.tsx?$/;
const TEST_PATH_RE = /(?:^|\/)(?:__tests__\/|[^/]+\.(?:test|spec|stories|fixture)\.tsx?$)/;
const LEGACY_DRAFT_EXPORTS = new Map([
  ["@sigla/perps", "useOrderDraft"],
  ["@sigla/spot", "useSpotOrderDraft"],
  ["@sigla/outcome", "useOutcomeOrderDraft"],
  ["@sigla/prediction", "useOrderDraft"],
]);
const CONTEXT_GATES = new Map([
  ["@sigla/perps", "contexts/perps/src/index.ts"],
  ["@sigla/spot", "contexts/spot/src/index.ts"],
  ["@sigla/outcome", "contexts/outcome/src/index.ts"],
]);
const PERPS_ORDER_TICKET_INTERNALS = new Set([
  "acceptsOrderPriceInput",
  "acceptsOrderSizeInput",
  "computeScaleLadder",
  "computeScaleMarginRequired",
  "computeTwapSchedule",
  "needsLimitPrice",
  "needsTriggerPrice",
  "summarizeOrderConfirmation",
  "triggerDirectionValid",
  "triggerSpec",
]);
const PERPS_ORDER_FORM_PATH_RE =
  /^apps\/(?:web\/src\/pages\/trade\/order-form|mobile\/src\/screens\/trade\/order-form)\//;

function sourceFileFor(filename, source) {
  return ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
    filename.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function walkSourceFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkSourceFiles(target));
    else if (entry.isFile() && SOURCE_RE.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      files.push(target);
    }
  }
  return files;
}

function importDetails(node) {
  if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) return [];
  const expected = LEGACY_DRAFT_EXPORTS.get(node.moduleSpecifier.text);
  const bindings = node.importClause?.namedBindings;
  if (!expected || !bindings) return [];
  if (ts.isNamespaceImport(bindings)) {
    return [{ kind: "namespace", localName: bindings.name.text, expected, node: bindings }];
  }
  return bindings.elements
    .filter((element) => (element.propertyName?.text ?? element.name.text) === expected)
    .map((element) => ({ kind: "direct", localName: element.name.text, node: element }));
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

export function scanAppSources(repoRoot = ROOT) {
  const appsRoot = path.join(repoRoot, "apps");
  const sourceFiles = fs.existsSync(appsRoot)
    ? fs
        .readdirSync(appsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .flatMap((entry) => walkSourceFiles(path.join(appsRoot, entry.name, "src")))
    : [];
  const violations = {
    rawDraftReferences: [],
    getStateEscapes: [],
    testingRootDraftImports: [],
    perpsImplementationImports: [],
  };

  for (const filename of sourceFiles) {
    const relative = path.relative(repoRoot, filename).split(path.sep).join("/");
    const isTest = TEST_PATH_RE.test(relative);
    const sourceFile = sourceFileFor(filename, fs.readFileSync(filename, "utf8"));
    const legacyAliases = new Set();
    const legacyNamespaces = new Map();

    for (const statement of sourceFile.statements) {
      if (
        PERPS_ORDER_FORM_PATH_RE.test(relative) &&
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === "@sigla/perps" &&
        statement.importClause?.namedBindings &&
        ts.isNamedImports(statement.importClause.namedBindings)
      ) {
        for (const element of statement.importClause.namedBindings.elements) {
          const imported = element.propertyName?.text ?? element.name.text;
          if (PERPS_ORDER_TICKET_INTERNALS.has(imported)) {
            violations.perpsImplementationImports.push(
              `${relative}:${lineOf(sourceFile, element)}`,
            );
          }
        }
      }
      for (const detail of importDetails(statement)) {
        if (detail.kind === "namespace") {
          legacyNamespaces.set(detail.localName, detail.expected);
          continue;
        }
        legacyAliases.add(detail.localName);
        const location = `${relative}:${lineOf(sourceFile, detail.node)}`;
        if (isTest) violations.testingRootDraftImports.push(location);
        else violations.rawDraftReferences.push(location);
      }
    }

    function isNamespaceDraftAccess(node) {
      return (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        legacyNamespaces.get(node.expression.text) === node.name.text
      );
    }

    function inspect(node) {
      if (isNamespaceDraftAccess(node)) {
        const location = `${relative}:${lineOf(sourceFile, node)}`;
        if (isTest) violations.testingRootDraftImports.push(location);
        else violations.rawDraftReferences.push(location);
      }
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === "getState" &&
        ((ts.isIdentifier(node.expression) && legacyAliases.has(node.expression.text)) ||
          isNamespaceDraftAccess(node.expression))
      ) {
        violations.getStateEscapes.push(`${relative}:${lineOf(sourceFile, node)}`);
      }
      ts.forEachChild(node, inspect);
    }
    inspect(sourceFile);
  }

  return { scannedSourceFiles: sourceFiles.length, violations };
}

function collectBindingNames(name, names) {
  if (ts.isIdentifier(name)) names.add(name.text);
  else
    for (const element of name.elements)
      if (!ts.isOmittedExpression(element)) {
        collectBindingNames(element.name, names);
      }
}

function hasExportModifier(node) {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
  );
}

/** ticket / draft 源模块——本棘轮只统计从这些模块 re-export 的名字（理由见文件头）。 */
const ORDER_TICKET_SOURCE_RE = /(?:^|\/)[^/]*(?:ticket|draft|assessment)[^/]*(?:\/|$)/i;
// ADR-0115 替代整份动态 ticket：只排除已经裁决的成品读接口，原名、导出名和来源同时匹配。
// 不能按整个 runtime / selector 目录豁免，避免 reducer、repository 或金融零件顺带出门。
const FINISHED_TICKET_READ_EXPORTS = new Map([
  ["./headless/hooks/order/useSpotOrderTicketSelection", "useSpotOrderTicketSelection"],
  ["./application/order/ticket/SpotOrderTicketRuntime", "SpotOrderTicketSnapshot"],
  ["./headless/hooks/order/useOrderTicketSelection", "useOrderTicketSelection"],
  ["./application/order/ticket/PerpsOrderTicketRuntime", "PerpsOrderTicketSnapshot"],
  ["./headless/hooks/order/useOutcomeOrderTicketSelection", "useOutcomeOrderTicketSelection"],
  ["./application/order/ticket/OutcomeOrderTicketRuntime", "OutcomeOrderTicketSnapshot"],
]);
// ADR-0361：chase 距离边界的输入状态 / 偏好 hook 是两壳收敛（ADR-0331）从两壳下沉进 perps 的成品 hook，
// draft 面总量不增（原来两壳各一份）。按 ADR-0115 同款口径豁免：原名、导出名和来源三者同时精确匹配；
// 同来源的其它名字（如 `bindChaseBoundaryDraft`）、改名或换来源仍计入棘轮。
const CONVERGED_CHASE_BOUNDARY_EXPORTS = new Map([
  [
    "./headless/hooks/chase/useChaseBoundaryDraft",
    new Set(["useChaseBoundaryDraft", "useChaseBoundaryPreference"]),
  ],
  [
    "./headless/hooks/chase/chaseBoundaryDraft",
    new Set([
      "ChaseBoundaryDraft",
      "ChaseBoundaryDraftContext",
      "ChaseBoundaryPlatform",
      "ChaseBoundaryPreference",
      "ChaseBoundarySurface",
      "StoredChaseBoundaryPreference",
      "UseChaseBoundaryPreferenceState",
    ]),
  ],
]);
/** ADR-0107 决策 1 点名不得回到 `.` 门的旧下单零件名——与计数口径无关，恒判红。 */
const LEGACY_TICKET_PART_RE =
  /^(?:use\w*OrderDraft|assess\w*OrderDraft|resolve(?:Max)?\w*OrderSize|orderDraftPatchFor\w*)$/;

/**
 * 逐个 `.` 门解析：ticket / draft 面的具名导出**名单**、本地声明逃逸口、命名空间
 * re-export 逃逸口、旧零件名。
 */
export function scanGateExports(filename) {
  if (!fs.existsSync(filename)) throw new Error(`公开门不存在：${filename}`);
  const sourceFile = sourceFileFor(filename, fs.readFileSync(filename, "utf8"));
  const ticketNames = new Set();
  const localDeclarations = [];
  const namespaceReExports = [];
  const legacyParts = [];
  const record = (list, node, name) => {
    list.push(`${lineOf(sourceFile, node)}:${name}`);
  };

  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (!statement.exportClause)
        throw new Error(`${filename} 含 export *，无法 fail-closed 计数`);
      // `export * as ns from "…"`：整包命名空间出门，逐名计数看不见它，按逃逸口处理。
      if (!ts.isNamedExports(statement.exportClause)) {
        record(namespaceReExports, statement.exportClause, statement.exportClause.name.text);
        continue;
      }
      const specifier = statement.moduleSpecifier;
      // 无源模块的 `export { X }`：来源不可判定，等同本地声明，按逃逸口处理。
      if (specifier === undefined || !ts.isStringLiteral(specifier)) {
        for (const element of statement.exportClause.elements) {
          record(localDeclarations, element, element.name.text);
        }
        continue;
      }
      const fromTicketSource = ORDER_TICKET_SOURCE_RE.test(specifier.text);
      for (const element of statement.exportClause.elements) {
        const exported = element.name.text;
        // 别名也要按**原名**判旧零件：`export { useOrderDraft as useX }` 同样是回归。
        const original = element.propertyName?.text ?? exported;
        if (LEGACY_TICKET_PART_RE.test(exported) || LEGACY_TICKET_PART_RE.test(original)) {
          record(
            legacyParts,
            element,
            exported === original ? exported : `${original}→${exported}`,
          );
        }
        const finishedRead =
          exported === original &&
          (FINISHED_TICKET_READ_EXPORTS.get(specifier.text) === original ||
            CONVERGED_CHASE_BOUNDARY_EXPORTS.get(specifier.text)?.has(original) === true);
        if (fromTicketSource && !finishedRead) ticketNames.add(exported);
      }
      continue;
    }
    if (!hasExportModifier(statement)) continue;
    const declared = new Set();
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        collectBindingNames(declaration.name, declared);
      }
    } else if ("name" in statement && statement.name && ts.isIdentifier(statement.name)) {
      declared.add(statement.name.text);
    }
    for (const name of declared) record(localDeclarations, statement, name);
  }

  return {
    ticketNames: [...ticketNames].sort(),
    localDeclarations,
    namespaceReExports,
    legacyParts,
  };
}

export function countNamedExports(filename) {
  return scanGateExports(filename).ticketNames.length;
}

/** 三个 `.` 门当前发布的 ticket / draft 面名单（baseline 就是它的快照）。 */
export function scanTicketExports(repoRoot = ROOT) {
  return Object.fromEntries(
    [...CONTEXT_GATES].map(([packageName, relative]) => [
      packageName,
      scanGateExports(path.join(repoRoot, relative)).ticketNames,
    ]),
  );
}

/** 三个 `.` 门的 re-export 纪律：两类逃逸口 + ADR-0107 旧零件名。 */
export function scanGateDiscipline(repoRoot = ROOT) {
  const violations = {
    gateLocalExports: [],
    gateNamespaceReExports: [],
    legacyTicketPartExports: [],
  };
  for (const relative of CONTEXT_GATES.values()) {
    const gate = scanGateExports(path.join(repoRoot, relative));
    for (const entry of gate.localDeclarations)
      violations.gateLocalExports.push(`${relative}:${entry}`);
    for (const entry of gate.namespaceReExports)
      violations.gateNamespaceReExports.push(`${relative}:${entry}`);
    for (const entry of gate.legacyParts)
      violations.legacyTicketPartExports.push(`${relative}:${entry}`);
  }
  return violations;
}

/** 口径失活探针：ticket/draft 面为空的 `.` 门（源模块被改名而口径没跟上）。 */
export function findDeactivatedGates(ticketExports) {
  return Object.entries(ticketExports)
    .filter(([, names]) => names.length === 0)
    .map(([packageName]) => packageName);
}

/**
 * 棘轮按**名单**比对，不按基数：目录改名把一批名字挪出口径时，baseline diff 会逐名显示
 * 少了哪些，而不是只剩一个 43 → 35 的数字（那种收缩看起来与真正的收敛无异）。
 */
export function compareTicketExports(current, baseline) {
  const added = [];
  const removed = [];
  for (const [packageName, names] of Object.entries(current)) {
    const before = new Set(baseline[packageName] ?? []);
    const after = new Set(names);
    const grew = names.filter((name) => !before.has(name));
    const shrank = [...before].filter((name) => !after.has(name));
    if (grew.length) added.push([packageName, grew]);
    if (shrank.length) removed.push([packageName, shrank]);
  }
  return { added, removed };
}

function violationCounts(violations) {
  return Object.fromEntries(
    Object.entries(violations).map(([name, entries]) => [name, entries.length]),
  );
}

function writeFixture(filename, source) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
}

function runSelfTest() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sigla-order-ticket-"));
  try {
    writeFixture(
      path.join(fixtureRoot, "apps/web/src/pages/trade/order-form/leak.ts"),
      'import { computeScaleLadder } from "@sigla/perps";\nvoid computeScaleLadder;\n',
    );
    writeFixture(
      path.join(fixtureRoot, "apps/web/src/raw.ts"),
      'import { useOrderDraft as legacy } from "@sigla/perps";\nlegacy.getState();\n',
    );
    writeFixture(
      path.join(fixtureRoot, "apps/web/src/raw.test.ts"),
      'import { useSpotOrderDraft } from "@sigla/spot";\nvoid useSpotOrderDraft;\n',
    );
    writeFixture(
      path.join(fixtureRoot, "apps/web/src/safe.test.ts"),
      'import { spotOrderDraftTestDriver } from "@sigla/spot/testing";\nvoid spotOrderDraftTestDriver;\n',
    );
    writeFixture(
      path.join(fixtureRoot, "apps/web/src/prediction.ts"),
      'import { useOrderDraft } from "@sigla/prediction";\nvoid useOrderDraft;\n',
    );
    writeFixture(
      path.join(fixtureRoot, "apps/web/src/namespace.ts"),
      'import * as spot from "@sigla/spot";\nspot.useSpotOrderDraft.getState();\n',
    );
    // 基准门：2 个 ticket 来源导出 + 2 个不计入口径的读模型 / 成品动作导出。
    const BASELINE_GATE = [
      'export { resolveOrderTicket } from "./application/order/ticket/resolveOrderTicket";',
      'export type { OrderTicketFields } from "./application/order/ticket/resolveOrderTicket";',
      'export { pnlCellDisplay } from "./application/position/positionCellSelectors";',
      'export { usePlaceOrderAction } from "./headless/actions/usePlaceOrderAction";',
      "",
    ].join("\n");
    for (const relative of CONTEXT_GATES.values()) {
      writeFixture(path.join(fixtureRoot, relative), BASELINE_GATE);
    }

    const scan = scanAppSources(fixtureRoot);
    const counts = violationCounts(scan.violations);
    const BASE_NAMES = ["OrderTicketFields", "resolveOrderTicket"];
    const stable = compareTicketExports({ a: BASE_NAMES }, { a: BASE_NAMES });
    const growth = compareTicketExports({ a: [...BASE_NAMES, "extra"] }, { a: BASE_NAMES });
    const shrink = compareTicketExports({ a: ["resolveOrderTicket"] }, { a: BASE_NAMES });
    if (
      scan.scannedSourceFiles !== 6 ||
      counts.rawDraftReferences !== 3 ||
      counts.getStateEscapes !== 2 ||
      counts.testingRootDraftImports !== 1 ||
      counts.perpsImplementationImports !== 1 ||
      Object.values(scanTicketExports(fixtureRoot)).some(
        (names) => names.join() !== BASE_NAMES.join(),
      ) ||
      Object.values(violationCounts(scanGateDiscipline(fixtureRoot))).some(
        (count) => count !== 0,
      ) ||
      stable.added.length ||
      stable.removed.length ||
      growth.added.length !== 1 ||
      shrink.removed.length !== 1 ||
      scanAppSources(path.join(fixtureRoot, "empty")).scannedSourceFiles !== 0
    ) {
      throw new Error("order-ticket 扫描 / 来源判定 / 导出棘轮 / 空集 fixture 判定错误");
    }

    // —— 口径阴性对照（SIGLA-538）：证明收窄后的棘轮没被改哑 ——
    const gatePath = path.join(fixtureRoot, CONTEXT_GATES.get("@sigla/perps"));
    const CLEAN = { gateLocalExports: 0, gateNamespaceReExports: 0, legacyTicketPartExports: 0 };
    const variants = [
      {
        label: "ADR-0115 成品读接口",
        source: `${BASELINE_GATE}export { useOrderTicketSelection } from "./headless/hooks/order/useOrderTicketSelection";\nexport type { PerpsOrderTicketSnapshot } from "./application/order/ticket/PerpsOrderTicketRuntime";\n`,
        expect: { count: 2, ...CLEAN },
      },
      {
        label: "成品读接口来源不能附带内部零件或改名逃逸",
        source: `${BASELINE_GATE}export { reducer, useOrderTicketSelection as useAnotherTicket } from "./headless/hooks/order/useOrderTicketSelection";\nexport type { PerpsOrderTicketSnapshot } from "./application/order/ticket/otherRuntime";\n`,
        expect: { count: 5, ...CLEAN },
      },
      {
        label: "ADR-0115 现货成品读接口",
        source: `${BASELINE_GATE}export { useSpotOrderTicketSelection } from "./headless/hooks/order/useSpotOrderTicketSelection";\nexport type { SpotOrderTicketSnapshot } from "./application/order/ticket/SpotOrderTicketRuntime";\n`,
        expect: { count: 2, ...CLEAN },
      },
      {
        label: "现货成品读接口不能改名或使用错误来源",
        source: `${BASELINE_GATE}export { reducer, useSpotOrderTicketSelection as useAnotherTicket } from "./headless/hooks/order/useSpotOrderTicketSelection";\nexport type { SpotOrderTicketSnapshot } from "./application/order/ticket/otherRuntime";\n`,
        expect: { count: 5, ...CLEAN },
      },
      {
        label: "ADR-0361 两壳收敛 chase 边界 hook",
        source: `${BASELINE_GATE}export { useChaseBoundaryDraft, useChaseBoundaryPreference } from "./headless/hooks/chase/useChaseBoundaryDraft";\nexport type { ChaseBoundaryDraft, ChaseBoundaryDraftContext, ChaseBoundaryPlatform, ChaseBoundaryPreference, ChaseBoundarySurface, StoredChaseBoundaryPreference, UseChaseBoundaryPreferenceState } from "./headless/hooks/chase/chaseBoundaryDraft";\n`,
        expect: { count: 2, ...CLEAN },
      },
      {
        label: "chase 边界 hook 不能改名、换来源或附带同来源零件",
        source: `${BASELINE_GATE}export { bindChaseBoundaryDraft, useChaseBoundaryDraft as useChaseDraft } from "./headless/hooks/chase/useChaseBoundaryDraft";\nexport { useChaseBoundaryPreference } from "./headless/hooks/chase/chaseBoundaryDraft";\nexport type { ChaseBoundaryDraft } from "./headless/hooks/chase/otherDraft";\n`,
        expect: { count: 6, ...CLEAN },
      },
      // 1. 真正的 ticket / draft 表面积增长——必须被算进来（2 → 3）。
      {
        label: "ticket 表面积增长",
        source: `${BASELINE_GATE}export { useOrderTicket } from "./headless/hooks/order/useOrderTicket";\n`,
        expect: { count: 3, ...CLEAN },
      },
      // 2. draft 源模块同样在口径内（2 → 3）。
      {
        label: "draft 源模块增长",
        source: `${BASELINE_GATE}export type { OrderSide } from "./domain/value-objects/orderDraftTypes";\n`,
        expect: { count: 3, ...CLEAN },
      },
      // 3. 展示投影 / 读模型派生——新豁免只放行它，计数不动（恒 2）。
      {
        label: "展示投影新增",
        source: `${BASELINE_GATE}export type { SignedCellTone } from "./application/position/positionCellSelectors";\n`,
        expect: { count: 2, ...CLEAN },
      },
      // 4. 本地声明导出——绕过 re-export 归属的逃逸口，判红。
      {
        label: "本地声明逃逸口",
        source: `${BASELINE_GATE}export const orderTicketVersion = 1;\n`,
        expect: { count: 2, ...CLEAN, gateLocalExports: 1 },
      },
      // 5. 无源模块的 `export { X }`——同样无法归属来源，判红。
      {
        label: "无源模块 re-export",
        source: `${BASELINE_GATE}declare const legacy: number;\nexport { legacy };\n`,
        expect: { count: 2, ...CLEAN, gateLocalExports: 1 },
      },
      // 6. `export * as ns`——整包出门而逐名计数看不见，判红。
      {
        label: "命名空间 re-export",
        source: `${BASELINE_GATE}export * as orderTicket from "./application/order/ticket/quickOrder";\n`,
        expect: { count: 2, ...CLEAN, gateNamespaceReExports: 1 },
      },
      // 7. ADR-0107 旧零件名——从任意路径 re-export 都判红，且不因不在口径内而漏网。
      {
        label: "旧零件名回归",
        source: `${BASELINE_GATE}export { useOrderDraft } from "./headless/stores/legacyStore";\nexport { resolveMaxOrderSize } from "./application/order/sizing";\n`,
        expect: { count: 2, ...CLEAN, legacyTicketPartExports: 2 },
      },
      // 8. 旧零件名换个别名出门——按**原名**判，别名骗不过。
      {
        label: "旧零件名改别名",
        source: `${BASELINE_GATE}export { useOrderDraft as usePerpsDraftStore } from "./headless/stores/legacyStore";\n`,
        expect: { count: 2, ...CLEAN, legacyTicketPartExports: 1 },
      },
      // 9. 口径失活（ticket/draft 面为空）——探针必须判红，不能静默放行。
      {
        label: "口径失活探针",
        source: 'export { pnlCellDisplay } from "./application/position/positionCellSelectors";\n',
        expect: { count: 0, ...CLEAN },
      },
    ];
    for (const variant of variants) {
      writeFixture(gatePath, variant.source);
      const gate = scanGateExports(gatePath);
      const discipline = violationCounts(scanGateDiscipline(fixtureRoot));
      const added = compareTicketExports(
        { "@sigla/perps": gate.ticketNames },
        { "@sigla/perps": BASE_NAMES },
      ).added;
      const deactivated = findDeactivatedGates(scanTicketExports(fixtureRoot));
      if (
        deactivated.length !== (variant.expect.count === 0 ? 1 : 0) ||
        gate.ticketNames.length !== variant.expect.count ||
        discipline.gateLocalExports !== variant.expect.gateLocalExports ||
        discipline.gateNamespaceReExports !== variant.expect.gateNamespaceReExports ||
        discipline.legacyTicketPartExports !== variant.expect.legacyTicketPartExports ||
        added.length !== (variant.expect.count > 2 ? 1 : 0)
      ) {
        throw new Error(`order-ticket 口径阴性对照失败：${variant.label}`);
      }
    }
    writeFixture(gatePath, BASELINE_GATE);
    if (scanGateExports(gatePath).ticketNames.join() !== BASE_NAMES.join()) {
      throw new Error("order-ticket 口径阴性对照失败：基准门未复位");
    }
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
  process.stdout.write(
    "✓ order-ticket 自测：四类违规、来源阴性对照、空集，以及 ticket/draft 名单棘轮 15 组对照（ADR-0115 成品读门与 ADR-0361 两壳收敛 hook 精确匹配 / 增长被拦 / 展示投影放行 / 三类逃逸口与旧零件名（含别名）判红 / 失活探针判红）均命中\n",
  );
}

function printViolations(violations) {
  for (const [name, entries] of Object.entries(violations)) {
    if (entries.length) console.error(`- ${name} (${entries.length})：\n  ${entries.join("\n  ")}`);
  }
}

if (process.argv.includes("--self-test")) {
  runSelfTest();
} else {
  const appScan = scanAppSources();
  if (appScan.scannedSourceFiles === 0) {
    console.error("apps/*/src 扫描为空：order-ticket 闸已失活");
    process.exit(1);
  }
  const counts = violationCounts(appScan.violations);
  if (Object.values(counts).some((count) => count !== 0)) {
    console.error("order-ticket 边界审计失败：");
    printViolations(appScan.violations);
    process.exit(1);
  }

  const gateDiscipline = scanGateDiscipline();
  const gateCounts = violationCounts(gateDiscipline);
  if (Object.values(gateCounts).some((count) => count !== 0)) {
    console.error("order-ticket 公开门 re-export 纪律失败：");
    printViolations(gateDiscipline);
    process.exit(1);
  }

  const ticketExports = scanTicketExports();
  const emptyGates = findDeactivatedGates(ticketExports);
  if (emptyGates.length) {
    console.error("order-ticket 计数口径已失活（ticket/draft 面为空）：");
    for (const name of emptyGates) console.error(`- ${name}`);
    process.exit(1);
  }

  if (process.argv.includes("--update")) {
    if (fs.existsSync(BASELINE_PATH)) {
      const previous = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
      const diff = compareTicketExports(ticketExports, previous.ticketExports ?? {});
      if (diff.added.length) {
        console.error("公开门 ticket/draft 面新增，拒绝放宽 baseline：");
        for (const [name, names] of diff.added) console.error(`- ${name}: +${names.join("、")}`);
        process.exit(1);
      }
    }
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify({ ...counts, ticketExports }, null, 2)}\n`);
    process.stdout.write("✓ order-ticket baseline 已更新：四类违规均为 0，公开门名单已收缩\n");
    process.exit(0);
  }

  if (!fs.existsSync(BASELINE_PATH)) {
    console.error(`baseline 不存在：${path.relative(ROOT, BASELINE_PATH)}`);
    process.exit(1);
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
  for (const name of Object.keys(counts)) {
    if (baseline[name] !== 0) {
      console.error(`baseline.${name} 必须恒为 0，当前为 ${String(baseline[name])}`);
      process.exit(1);
    }
  }
  const diff = compareTicketExports(ticketExports, baseline.ticketExports ?? {});
  if (diff.added.length || diff.removed.length) {
    console.error("order-ticket 公开门 ticket/draft 面棘轮失败：");
    for (const [name, names] of diff.added)
      console.error(`- ${name}: +${names.join("、")}，只准减不准增`);
    for (const [name, names] of diff.removed)
      console.error(`- ${name}: -${names.join("、")}，请同步收缩 baseline`);
    process.exit(1);
  }
  process.stdout.write(
    `✓ order-ticket：扫描 ${appScan.scannedSourceFiles} 个壳源码；四类违规均为 0；公开门 ticket/draft 面 ${Object.entries(
      ticketExports,
    )
      .map(([name, names]) => `${name}=${names.length}`)
      .join("、")}\n`,
  );
}
