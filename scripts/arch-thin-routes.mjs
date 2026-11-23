#!/usr/bin/env node
// 薄路由闸，两段（ADR-0102 / ADR-0330 §5）：
//
// 1. 两壳文件路由：mobile route 只准短 default re-export（可附 ErrorBoundary）；web lazy route
//    只准把 imported page component 接到生成器可见的 Route；非 lazy route 只准
//    server-safe 路由元数据/加载逻辑，禁止页面组件、JSX 与顶层副作用回流。
// 2. Worker 路由只留装配：`apps/{server,bot,strategy,execution}/src/**` 里禁原始 SQL、禁 Queue 直投。
//    「路由只留装配」本身无法机检，但「壳里没有 SQL、不直投 Queue」可以，且正好覆盖推送域的两个症状：
//    SQL 只许住 `contexts/*/src/infrastructure/**` 与 `apps/*/migrations/**`；伴随 DO 状态变更的外发
//    一律经 `@sigla/durable-work` 的 outbox，Queue 直投只许住 `@sigla/durable-work` 的 queueSink 与各壳
//    唯一的 `src/platform/outboxSinks.ts`（消费端的 message.retry / ack 不受限）。
//
// Worker 段零容忍（ADR-0330 §5）：落闸时的棘轮基线已随存量清零删除（SIG-138），出现任何一处即红。`--self-test` 跑红绿环。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOBILE_ROUTES = "apps/mobile/app";
const WEB_ROUTES = "apps/web/src/routes";
const MAX_MOBILE_LINES = 10;
// Expo Router 按导出名读取的 route 级约定：ErrorBoundary（https://docs.expo.dev/router/error-handling/）、
// unstable_settings（https://docs.expo.dev/router/advanced/router-settings/，SIGLA-1220 补）。
// 只准随 default 一起从 src/ re-export，实现本体不得写在 route 文件里。
const EXPO_ROUTE_CONVENTION_EXPORTS = new Set(["ErrorBoundary", "unstable_settings"]);

/** Worker 壳的扫描面（ADR-0330 §5）。`apps/execution` 还没落地，缺失即跳过。 */
const WORKER_ROOTS = ["apps/server/src", "apps/bot/src", "apps/strategy/src", "apps/execution/src"];
/** 目录名命中的一律不看：测试摆设与夹具不是生产装配面。 */
const EXCLUDED_SEGMENTS = new Set(["tests", "testing", "__fixtures__"]);
/** Queue 直投唯一允许的位置（各壳一个）。 */
const OUTBOX_SINKS = /^apps\/[^/]+\/src\/platform\/outboxSinks\.ts$/;

/**
 * Worker 段四条规则。id 进基线，label 进报错。
 * queue-send 按**属性名**判（`env.PUSH_QUEUE.send` / `const q = env.NOTIFICATION_QUEUE; q.send(...)`），
 * 不看类型——WS 的 `socket.send` / `connection.send` 遍地都是，按类型判要先建 Program。
 */
const WORKER_RULES = {
  "raw-sql": "原始 SQL 字面量",
  "db-prepare": "`.prepare(` 直连 SQL",
  "sql-exec": "`.sql.exec(` 直连 SQL",
  "queue-send": "Queue 直投",
};

function walk(relativeRoot) {
  const absoluteRoot = path.join(ROOT, relativeRoot);
  if (!fs.existsSync(absoluteRoot)) return [];
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.name.endsWith(".tsx")) files.push(path.relative(ROOT, absolute));
    }
  };
  visit(absoluteRoot);
  return files.sort();
}

function walkWorker(relativeRoot) {
  const absoluteRoot = path.join(ROOT, relativeRoot);
  if (!fs.existsSync(absoluteRoot)) return [];
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!EXCLUDED_SEGMENTS.has(entry.name)) visit(absolute);
        continue;
      }
      // `.d.ts` 是生成产物（worker-configuration.d.ts 上万行）且没有运行时语句，零信息量。
      if (!entry.name.endsWith(".ts") || entry.name.endsWith(".d.ts")) continue;
      if (entry.name.endsWith(".test.ts")) continue;
      files.push(path.relative(ROOT, absolute));
    }
  };
  visit(absoluteRoot);
  return files.sort();
}

function parse(file, source) {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function isMobileReExport(file, sourceFile) {
  if (sourceFile.statements.length !== 1) return false;
  const statement = sourceFile.statements[0];
  if (
    !ts.isExportDeclaration(statement) ||
    statement.moduleSpecifier === undefined ||
    !statement.exportClause ||
    !ts.isNamedExports(statement.exportClause)
  ) {
    return false;
  }
  const names = statement.exportClause.elements.map((element) => element.name.text);
  // +native-intent 是 Expo Router 的原生链接入口，没有 default 屏组件（SIGLA-1733）。
  // https://docs.expo.dev/router/advanced/native-intent/
  if (file === "apps/mobile/app/+native-intent.tsx")
    return names.length === 1 && names[0] === "redirectSystemPath";
  return (
    names.filter((name) => name === "default").length === 1 &&
    names.every((name) => name === "default" || EXPO_ROUTE_CONVENTION_EXPORTS.has(name))
  );
}

function exportedRouteDeclaration(sourceFile, factoryName) {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
      continue;
    if (statement.declarationList.declarations.length !== 1) continue;
    const declaration = statement.declarationList.declarations[0];
    if (!declaration || !ts.isIdentifier(declaration.name) || declaration.name.text !== "Route")
      continue;
    const outer = declaration.initializer;
    if (!outer || !ts.isCallExpression(outer)) continue;
    const routeIdCall = ts.isCallExpression(outer.expression) ? outer.expression : null;
    const factory = routeIdCall ? routeIdCall.expression : outer.expression;
    if (
      routeIdCall &&
      (routeIdCall.arguments.length !== 1 ||
        (!ts.isStringLiteral(routeIdCall.arguments[0]) &&
          !ts.isNoSubstitutionTemplateLiteral(routeIdCall.arguments[0])))
    ) {
      continue;
    }
    if (ts.isIdentifier(factory) && factory.text === factoryName) return { statement, outer };
  }
  return null;
}

function isThinLazyRoute(sourceFile) {
  const route = exportedRouteDeclaration(sourceFile, "createLazyFileRoute");
  if (!route) return false;
  const imports = sourceFile.statements.filter(ts.isImportDeclaration);
  if (sourceFile.statements.length !== imports.length + 1) return false;
  if (imports.some((statement) => statement.importClause === undefined)) return false;
  const options = route.outer.arguments[0];
  if (!options || !ts.isObjectLiteralExpression(options) || options.properties.length !== 1)
    return false;
  const component = options.properties[0];
  if (
    ts.isPropertyAssignment(component) &&
    ts.isIdentifier(component.name) &&
    component.name.text === "component" &&
    ts.isIdentifier(component.initializer)
  ) {
    const componentName = component.initializer.text;
    const importsComponent = imports.some((statement) => {
      const clause = statement.importClause;
      if (!clause) return false;
      if (clause.name?.text === componentName) return true;
      return (
        clause.namedBindings !== undefined &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.some((element) => element.name.text === componentName)
      );
    });
    const importsFactory = imports.some(
      (statement) =>
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === "@tanstack/react-router" &&
        statement.importClause?.namedBindings !== undefined &&
        ts.isNamedImports(statement.importClause.namedBindings) &&
        statement.importClause.namedBindings.elements.some(
          (element) => element.name.text === "createLazyFileRoute",
        ),
    );
    return importsComponent && importsFactory;
  }
  return false;
}

function containsJsx(node) {
  let found = false;
  const visit = (child) => {
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxFragment(child)) {
      found = true;
      return;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

function containsEagerExecution(node) {
  let found = false;
  const visit = (child) => {
    if (found) return;
    if (
      ts.isArrowFunction(child) ||
      ts.isFunctionExpression(child) ||
      ts.isMethodDeclaration(child) ||
      ts.isConstructorDeclaration(child) ||
      ts.isGetAccessorDeclaration(child) ||
      ts.isSetAccessorDeclaration(child)
    ) {
      return;
    }
    if (
      ts.isCallExpression(child) ||
      ts.isTaggedTemplateExpression(child) ||
      ts.isAwaitExpression(child) ||
      ts.isYieldExpression(child) ||
      ts.isDeleteExpression(child) ||
      (ts.isBinaryExpression(child) &&
        child.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        child.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
      ((ts.isPrefixUnaryExpression(child) || ts.isPostfixUnaryExpression(child)) &&
        (child.operator === ts.SyntaxKind.PlusPlusToken ||
          child.operator === ts.SyntaxKind.MinusMinusToken))
    ) {
      found = true;
      return;
    }
    if (ts.isNewExpression(child)) {
      found = true;
      return;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

function routeOptionNames(sourceFile) {
  const names = [];
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      node.arguments.length === 1 &&
      ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      const factory = ts.isCallExpression(node.expression)
        ? node.expression.expression
        : node.expression;
      if (
        ts.isIdentifier(factory) &&
        (factory.text === "createFileRoute" || factory.text === "createRootRoute")
      ) {
        for (const property of node.arguments[0].properties) {
          if (property.name && ts.isIdentifier(property.name)) names.push(property.name.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

export function auditMobileRoute(file, source) {
  const failures = [];
  const lines = source.split(/\r?\n/).length - (source.endsWith("\n") ? 1 : 0);
  if (lines > MAX_MOBILE_LINES) failures.push(`超过 ${MAX_MOBILE_LINES} 行（实际 ${lines}）`);
  if (!isMobileReExport(file, parse(file, source)))
    failures.push(
      "不是 Expo Router 约定的单条 re-export（屏为 default，+native-intent 为 redirectSystemPath）",
    );
  return failures;
}

export function auditWebRoute(file, source) {
  const sourceFile = parse(file, source);
  if (file.endsWith(".lazy.tsx")) {
    return isThinLazyRoute(sourceFile)
      ? []
      : ["lazy route 必须只把 imported page component 接到 createLazyFileRoute"];
  }
  const failures = [];
  const routeFactory =
    file === "apps/web/src/routes/__root.tsx" ? "createRootRoute" : "createFileRoute";
  const route = exportedRouteDeclaration(sourceFile, routeFactory);
  if (route) {
    const options = route.outer.arguments[0];
    if (!options || containsEagerExecution(options)) failures.push("Route options 含立即执行");
  }
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && statement.importClause === undefined) {
      const cssRootImport =
        file === "apps/web/src/routes/__root.tsx" &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text.endsWith(".css");
      if (!cssRootImport) failures.push("含非 root-CSS side-effect import");
    } else if (ts.isExpressionStatement(statement)) {
      failures.push("含顶层执行语句");
    } else if (ts.isVariableStatement(statement) && statement !== route?.statement) {
      for (const declaration of statement.declarationList.declarations) {
        if (declaration.initializer && containsEagerExecution(declaration.initializer)) {
          failures.push("含顶层变量初始化执行");
        }
      }
    } else if (
      !ts.isImportDeclaration(statement) &&
      !ts.isVariableStatement(statement) &&
      !ts.isFunctionDeclaration(statement) &&
      !ts.isTypeAliasDeclaration(statement) &&
      !ts.isInterfaceDeclaration(statement) &&
      !(ts.isExportDeclaration(statement) && statement.isTypeOnly)
    ) {
      failures.push(`含不允许的顶层 ${ts.SyntaxKind[statement.kind]}`);
    }
  }
  if (!route) {
    failures.push("TanStack 生成器看不到直接导出的 Route 声明");
  }
  if (containsJsx(sourceFile)) failures.push("server-safe route 含 JSX");
  const allowed = new Set([
    "beforeLoad",
    "head",
    "loader",
    "loaderDeps",
    "parseParams",
    "staticData",
    "stringifyParams",
    "validateSearch",
  ]);
  // 根 route 的 document shell 是 TanStack 强制入口；实现仍必须从 boot/ import，route 本身不得含 JSX。
  if (file === "apps/web/src/routes/__root.tsx") allowed.add("shellComponent");
  for (const option of routeOptionNames(sourceFile)) {
    if (!allowed.has(option)) failures.push(`route option \`${option}\` 不属于 head/loader 边界`);
  }
  return failures;
}

// ── Worker 段 ───────────────────────────────────────────────────────────────────────────────

/** SQL 语句的首个非空白 token。要求后面还有第二个 token：`"DELETE"` 这类 HTTP 方法/枚举值不误报。 */
const SQL_LEADING = /^\s*(?:SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|REPLACE)\s+\S/;
/** 类型名 / 属性名以 `_QUEUE` 结尾即视为 Queue 绑定（`PUSH_QUEUE` / `NOTIFICATION_QUEUE` / `EXECUTION_EVENTS` 除外）。 */
const QUEUE_BINDING = /_QUEUE$/;
const QUEUE_SEND_METHODS = new Set(["send", "sendBatch"]);

function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  // 模板字面量的 `${…}` 拼成占位符再判首 token：`SELECT ${columns} FROM t` 也算 SQL。
  if (ts.isTemplateExpression(node)) return `${node.head.text}?`;
  return null;
}

function isSqlLiteral(node) {
  const text = literalText(node);
  return text !== null && SQL_LEADING.test(text);
}

/** 属性访问链的末端名字：`this.env.PUSH_QUEUE` → `PUSH_QUEUE`。 */
function lastPropertyName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isIdentifier(node)) return node.text;
  return null;
}

/** 从 `this.env.NOTIFICATION_QUEUE` 取的本地别名，`.send` 一样是直投。 */
function queueAliases(sourceFile) {
  const aliases = new Set();
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isPropertyAccessExpression(node.initializer)
    ) {
      const name = node.initializer.name.text;
      if (QUEUE_BINDING.test(name)) aliases.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return aliases;
}

function isQueueReceiver(node, aliases) {
  const name = lastPropertyName(node);
  if (name === null) return false;
  if (QUEUE_BINDING.test(name)) return true;
  return ts.isIdentifier(node) && aliases.has(name);
}

/**
 * Worker 段审计：返回该文件的违规条目 `[{ rule, line }]`。
 * 注释里的 SQL 天然不误报——JSDoc / 行注释不在 AST 的字符串字面量里。
 */
export function auditWorkerFile(file, source) {
  const sourceFile = parse(file, source);
  const aliases = queueAliases(sourceFile);
  const sinkFile = OUTBOX_SINKS.test(file);
  const violations = [];
  const record = (rule, node) => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    violations.push({ rule, line: line + 1 });
  };

  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateExpression(node)
    ) {
      if (isSqlLiteral(node)) record("raw-sql", node);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee)) {
        const method = callee.name.text;
        // `.prepare()` 无参调用是 Workflow step / 测试替身的 API（如 `recall.prepare()`），不是 SQL。
        if (method === "prepare" && node.arguments.length > 0) record("db-prepare", node);
        else if (
          method === "exec" &&
          ts.isPropertyAccessExpression(callee.expression) &&
          callee.expression.name.text === "sql"
        )
          record("sql-exec", node);
        else if (
          !sinkFile &&
          node.arguments.length > 0 &&
          QUEUE_SEND_METHODS.has(method) &&
          isQueueReceiver(callee.expression, aliases)
        )
          record("queue-send", node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

/** 扫全部分 Worker 壳，返回 `{ entries: [{file, rule, count}], fileCount, violationCount }`。 */
function collectWorkerViolations() {
  const counters = new Map();
  const files = WORKER_ROOTS.flatMap((root) => walkWorker(root));
  for (const file of files) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const { rule } of auditWorkerFile(file, source)) {
      const key = `${file}\u0000${rule}`;
      counters.set(key, (counters.get(key) ?? 0) + 1);
    }
  }
  const entries = [...counters]
    .map(([key, count]) => {
      const [file, rule] = key.split("\u0000");
      return { file, rule, count };
    })
    .sort((a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule));
  const violationCount = entries.reduce((sum, entry) => sum + entry.count, 0);
  return { entries, fileCount: files.length, violationCount };
}

function printRuleGuide() {
  console.error(
    [
      "",
      "规则（ADR-0330 §5：Worker 路由只留装配）：",
      "  1. 原始 SQL：以 SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|REPLACE 开头的字符串 / 模板字面量；`.prepare(`；`.sql.exec(`。注释不算。",
      "  2. Queue 直投：对 `*_QUEUE` 绑定的 `.send(` / `.sendBatch(`（消费端的 message.retry / ack 不受限）。",
      "修法：SQL 移到 `contexts/<ctx>/src/infrastructure/`（壳里经该 context 的 `/server` 门调用）；",
      "      伴随 DO 状态变更的外发改成 `@sigla/durable-work` 的 outbox（壳里只留 `src/platform/outboxSinks.ts` 注册 sink）。",
      "为什么：路由层承载 SQL 与投递就没有单一装配点，事务边界与重投口径散在壳里。见 ADR-0330 §3 §5。",
    ].join("\n"),
  );
}

function runWorkerAudit() {
  const current = collectWorkerViolations();
  if (current.fileCount === 0) {
    console.error("薄路由闸已失活：apps/{server,bot,strategy,execution}/src 一个文件都没扫到");
    process.exitCode = 1;
    return;
  }
  if (current.entries.length > 0) {
    const lines = current.entries.map(
      (entry) => `- ${entry.file} [${entry.rule}] ${WORKER_RULES[entry.rule]} × ${entry.count}`,
    );
    console.error(`Worker 薄路由审计失败：\n${lines.join("\n")}`);
    printRuleGuide();
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`✓ Worker 薄路由：${current.fileCount} 文件，零违规\n`);
}

function runAudit() {
  const mobile = walk(MOBILE_ROUTES);
  const web = walk(WEB_ROUTES);
  const failures = [];
  if (mobile.length === 0) failures.push(`${MOBILE_ROUTES} 空集：薄路由闸已失活`);
  if (web.length === 0) failures.push(`${WEB_ROUTES} 空集：薄路由闸已失活`);
  if (!web.some((file) => file.endsWith(".lazy.tsx"))) failures.push("web lazy route 空集");
  for (const file of mobile) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    failures.push(...auditMobileRoute(file, source).map((message) => `${file}：${message}`));
  }
  for (const file of web) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    failures.push(...auditWebRoute(file, source).map((message) => `${file}：${message}`));
  }
  return { failures, mobileCount: mobile.length, webCount: web.length };
}

function runSelfTest() {
  const cases = [
    [
      "mobile 原生链接入口仅转出 redirectSystemPath",
      auditMobileRoute(
        "apps/mobile/app/+native-intent.tsx",
        'export { redirectSystemPath } from "../src/platform/deeplink/publicUserIntent";\n',
      ),
      false,
    ],
    [
      "mobile 普通屏不能冒充原生链接入口",
      auditMobileRoute("apps/mobile/app/x.tsx", 'export { redirectSystemPath } from "../src/X";\n'),
      true,
    ],
    [
      "mobile 原生链接入口不附额外导出",
      auditMobileRoute(
        "apps/mobile/app/+native-intent.tsx",
        'export { redirectSystemPath, useLeak } from "../src/X";\n',
      ),
      true,
    ],
    [
      "mobile 合法",
      auditMobileRoute("apps/mobile/app/x.tsx", 'export { X as default } from "../src/X";\n'),
      false,
    ],
    [
      "mobile 附 ErrorBoundary 约定导出",
      auditMobileRoute(
        "apps/mobile/app/_layout.tsx",
        'export { RootLayout as default, ErrorBoundary } from "../src/boot/RootLayout";\n',
      ),
      false,
    ],
    [
      "mobile 附 ErrorBoundary + unstable_settings 约定导出（SIGLA-1220）",
      auditMobileRoute(
        "apps/mobile/app/_layout.tsx",
        'export { RootLayout as default, ErrorBoundary, unstable_settings } from "../src/boot/RootLayout";\n',
      ),
      false,
    ],
    [
      "mobile 附非约定导出",
      auditMobileRoute(
        "apps/mobile/app/x.tsx",
        'export { X as default, useLeak } from "../src/X";\n',
      ),
      true,
    ],
    [
      "mobile 只有约定导出",
      auditMobileRoute("apps/mobile/app/x.tsx", 'export { ErrorBoundary } from "../src/X";\n'),
      true,
    ],
    [
      "mobile 厚 wrapper",
      auditMobileRoute(
        "apps/mobile/app/x.tsx",
        'import { X } from "x";\nexport default () => <X />;\n',
      ),
      true,
    ],
    [
      "mobile export-star",
      auditMobileRoute("apps/mobile/app/x.tsx", 'export * from "../src/X";\n'),
      true,
    ],
    [
      "web lazy 合法",
      auditWebRoute(
        "apps/web/src/routes/x.lazy.tsx",
        'import { createLazyFileRoute } from "@tanstack/react-router";\nimport { X } from "@/pages/x/X";\nexport const Route = createLazyFileRoute("/x")({ component: X });\n',
      ),
      false,
    ],
    [
      "web lazy 回流",
      auditWebRoute(
        "apps/web/src/routes/x.lazy.tsx",
        'export const Route = createLazyFileRoute("/x")({ component: X });\nfunction X() { return <div />; }\n',
      ),
      true,
    ],
    [
      "web head 合法",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'export const Route = createFileRoute("/x")({ head: () => ({}) });\n',
      ),
      false,
    ],
    [
      "web component 回流",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'export const Route = createFileRoute("/x")({ component: X });\n',
      ),
      true,
    ],
    [
      "web 顶层副作用",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'submitOrder();\nexport const Route = createFileRoute("/x")({ head: () => ({}) });\n',
      ),
      true,
    ],
    [
      "web initializer 副作用",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'const leak = submitOrder();\nexport const Route = createFileRoute("/x")({ head: () => ({}) });\n',
      ),
      true,
    ],
    [
      "web Route 同语句附加声明",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'export const Route = createFileRoute("/x")({ head: () => ({}) }), leak = submitOrder();\n',
      ),
      true,
    ],
    [
      "web Route option 立即执行",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'export const Route = createFileRoute("/x")({ staticData: loadData() });\n',
      ),
      true,
    ],
    [
      "web tagged template 副作用",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'const leak = run`trade`;\nexport const Route = createFileRoute("/x")({ head: () => ({}) });\n',
      ),
      true,
    ],
    [
      "web class static 副作用",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'const leak = class { static value = submitOrder(); };\nexport const Route = createFileRoute("/x")({ head: () => ({}) });\n',
      ),
      true,
    ],
    [
      "web 构造器执行",
      auditWebRoute(
        "apps/web/src/routes/x.tsx",
        'const leak = new Set();\nexport const Route = createFileRoute("/x")({ head: () => ({}) });\n',
      ),
      true,
    ],
  ];
  const mismatches = cases.filter(([, failures, shouldFail]) => failures.length > 0 !== shouldFail);
  if (mismatches.length > 0)
    throw new Error(mismatches.map(([label]) => `${label} 判定错误`).join("\n"));
  process.stdout.write("✓ 薄路由自测：两壳阳性 / 阴性均命中\n");
}

function runWorkerSelfTest() {
  const cases = [
    ["真 SQL 字面量", "apps/bot/src/routes/bots.ts", 'const sql = "SELECT 1";\n', ["raw-sql"]],
    [
      "模板字面量里的 SQL",
      "apps/server/src/routes/x.ts",
      "const sql = `INSERT INTO users (id) VALUES (${id})`;\n",
      ["raw-sql"],
    ],
    [
      "注释里的 SQL 不算（JSDoc / 行注释）",
      "apps/bot/src/routes/bots.ts",
      "/** `DELETE /bots/:botId`：先经 Think 硬删线程。 */\n// UPDATE bots SET gone = 1\nexport const x = 1;\n",
      [],
    ],
    [
      "HTTP 方法枚举值不算 SQL",
      "apps/server/src/middleware/cors.ts",
      'const ALLOWED = ["GET", "POST", "DELETE"];\n',
      [],
    ],
    [
      ".prepare( 直连 SQL",
      "apps/bot/src/owner/BotOwner.ts",
      "const stmt = this.sql.prepare(query);\n",
      ["db-prepare"],
    ],
    [
      ".sql.exec( 直连 SQL",
      "apps/bot/src/owner/BotOwner.ts",
      "this.sql.exec(migration);\n",
      ["sql-exec"],
    ],
    [
      "白名单文件内的 Queue 直投放行",
      "apps/bot/src/platform/outboxSinks.ts",
      "export const sinks = { topic: queueSink(env.PUSH_QUEUE) };\nconst drain = () => env.PUSH_QUEUE.sendBatch([], {});\n",
      [],
    ],
    [
      "白名单外的 Queue 直投",
      "apps/bot/src/routes/bots.ts",
      "await env.PUSH_QUEUE.send(intent);\n",
      ["queue-send"],
    ],
    [
      "白名单外的 sendBatch",
      "apps/server/src/routes/notifications/delivery.ts",
      "await this.env.NOTIFICATION_QUEUE.sendBatch(batch);\n",
      ["queue-send"],
    ],
    [
      "别名变量的 Queue 直投",
      "apps/server/src/routes/social/SocialInbox.ts",
      'const queue = this.env.NOTIFICATION_QUEUE;\nawait queue.send(intent, { contentType: "json" });\n',
      ["queue-send"],
    ],
    [
      "WS / 通道连接的 send 不算 Queue 直投",
      "apps/bot/src/owner/chatGate.ts",
      "connection.send(JSON.stringify(frame));\nawait this.outbox.send(chatId, null, text);\n",
      [],
    ],
    [
      "消费端 retry / ack 不拦",
      "apps/server/src/routes/notifications/consumer.ts",
      "batch.messages.forEach((message) => message.retry({ delaySeconds: 5 }));\n",
      [],
    ],
  ];
  const mismatches = [];
  for (const [label, file, source, expected] of cases) {
    const actual = [...new Set(auditWorkerFile(file, source).map(({ rule }) => rule))].sort();
    if (actual.join(",") !== [...expected].sort().join(","))
      mismatches.push(
        `${label}：期望 ${expected.join(",") || "无"}，实际 ${actual.join(",") || "无"}`,
      );
  }
  if (mismatches.length > 0) throw new Error(mismatches.join("\n"));
  process.stdout.write("✓ Worker 薄路由自测：原始 SQL / prepare / exec / Queue 直投红绿环均命中\n");
}

if (process.argv.includes("--self-test")) {
  runSelfTest();
  runWorkerSelfTest();
} else {
  const result = runAudit();
  if (result.failures.length > 0) {
    console.error(`薄路由审计失败：\n${result.failures.map((item) => `- ${item}`).join("\n")}`);
    console.error(
      [
        "",
        "规则：routes/ 只放路由声明，零业务。web 的 X.tsx 只放 server-safe route lifecycle，X.lazy.tsx 只把 import 进来的 page component 接到本文件直接声明的 createLazyFileRoute（TanStack 生成器不追踪 Route 的 re-export）；mobile 的 route 只做短 default re-export（可附 Expo Router 约定导出 ErrorBoundary）。",
        "修法：把渲染与业务移进 pages/ 对应区块，route 文件只留接线。",
        "为什么：路由层一旦承载业务，页面就没有单一装配点。见 ADR-0102 与 apps/web/AGENTS.md「目录结构」。",
      ].join("\n"),
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(`✓ 薄路由：mobile ${result.mobileCount} / web ${result.webCount} 文件\n`);
  }
  runWorkerAudit();
}
