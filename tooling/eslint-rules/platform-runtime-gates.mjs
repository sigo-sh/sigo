// platform-runtime-gates.mjs — 平台运行时收口的三道闸（ADR-0323 §3，SIG-108）。
//
// 背景：`networkConfig` / `transactionExpiry` 曾是 shared-kernel 的模块级单例，任何包都能 import 并改写，
// 「谁持有、谁能写」只能靠 review。SIG-103..108 把实例收归壳（`apps/{web,mobile}/src/boot/platformRuntime.ts`），
// context headless 经 `usePlatformRuntime()` 读、infrastructure / application 构造注入。三道闸让它不长回来：
//
//   ① `number-format-set-in-boot`：`numberFormatConfig.set` 只准在 `apps/*/src/boot/**` 调。
//      `numberFormatConfig` 刻意留作模块级环境态（显示偏好，同 Lingui active locale），但写口只能在壳 boot；
//      context / package 只读不写（trade-settings 的桥接改为收壳传入的写口）。测试文件放行（复位全局档位）。
//   ② `no-registry-in-server`：Worker 可达面（`contexts/*/src/server.ts` 与 `packages/shared-kernel/src/server.ts`
//      经相对 import 可达的文件）不得 import `@sigla/runtime-registry`。registry 是浏览器 / RN 壳的装配机制，
//      Worker 一律显式 `new NetworkConfig(...)`。可达集由 `serverReachableFiles()` 在 config 加载时现算。
//   ③ `no-module-instance-export`：`packages/shared-kernel/src/**` 禁 `export const X = new …` /
//      `export const X = create…()` 的模块级实例导出——kernel 只出类与工厂，实例归壳。白名单逐条理由。
//
// 为什么是本地插件而不是 `no-restricted-syntax` / `no-restricted-imports` / `no-restricted-properties`：
// 三个 key 在本仓都被多块按路径覆写（flat config 同 key 后者整体替换前者），新块必顶掉某份禁列；
// 独立 ruleId 还让捕获率红绿环（scripts/arch-rule-fixtures.mjs）能精确断言是哪条咬的。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const toPosix = (p) => p.split(path.sep).join("/");

// 仓库根由本文件位置推出，不用 `context.cwd`（turbo 逐包跑时 cwd 是包目录）。
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function repoRel(filename) {
  const rel = toPosix(path.relative(REPO_ROOT, filename));
  return rel.startsWith("..") || path.isAbsolute(rel) ? null : rel;
}

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

// ── ① numberFormatConfig.set 只在壳 boot ─────────────────────────────────────────────

const BOOT_DIR = /^apps\/[^/]+\/src\/boot\//;

/**
 * 壳 boot 以外准写的位置（相对仓库根，精确文件）。逐条理由：
 * - `apps/mobile/webview-src/datafeed.ts`：K 线 WebView 是独立 JS 上下文（自己的 bundle 与模块实例），
 *   宿主把档位经 host document 传进来、由这里写进 WebView 内那份 `numberFormatConfig`——它就是该上下文的 boot。
 * - `packages/shared-kernel/src/number/numberFormat.ts`：门面自身的定义处。
 */
export const NUMBER_FORMAT_SET_ALLOW = [
  "apps/mobile/webview-src/datafeed.ts",
  "packages/shared-kernel/src/number/numberFormat.ts",
];

function numberFormatSetAllowed(filename) {
  const rel = repoRel(filename);
  if (rel === null) return false;
  if (TEST_FILE.test(rel)) return true;
  if (BOOT_DIR.test(rel)) return true;
  return NUMBER_FORMAT_SET_ALLOW.includes(rel);
}

const numberFormatSetInBoot = {
  meta: {
    type: "problem",
    docs: { description: "`numberFormatConfig.set` 只准在 apps/*/src/boot/** 调（ADR-0323 §3）" },
    schema: [],
    messages: {
      outsideBoot:
        "`numberFormatConfig.set` 只准在壳 boot（apps/*/src/boot/**）调（ADR-0323 §3）：context / package 只读不写。要跟随偏好，暴露一个收写口的桥（如 trade-settings 的 `startNumberFormatBridge(apply)`），由壳 boot 传 `numberFormatConfig.set`。",
    },
  },
  create(context) {
    if (numberFormatSetAllowed(context.filename)) return {};
    // 门面的本地名：缺省同名，`import { numberFormatConfig as nf }` 时追加别名。
    const facadeNames = new Set(["numberFormatConfig"]);
    const isSetKey = (node) =>
      node.computed
        ? node.property.type === "Literal" && node.property.value === "set"
        : node.property.type === "Identifier" && node.property.name === "set";
    return {
      ImportSpecifier(node) {
        if (node.imported.type === "Identifier" && node.imported.name === "numberFormatConfig") {
          facadeNames.add(node.local.name);
        }
      },
      MemberExpression(node) {
        if (
          node.object.type === "Identifier" &&
          facadeNames.has(node.object.name) &&
          isSetKey(node)
        ) {
          context.report({ node, messageId: "outsideBoot" });
        }
      },
      // `const { set } = numberFormatConfig` 解构取写口
      VariableDeclarator(node) {
        if (
          node.init?.type === "Identifier" &&
          facadeNames.has(node.init.name) &&
          node.id.type === "ObjectPattern" &&
          node.id.properties.some(
            (p) => p.type === "Property" && p.key.type === "Identifier" && p.key.name === "set",
          )
        ) {
          context.report({ node, messageId: "outsideBoot" });
        }
      },
    };
  },
};

// ── ② Worker 可达面不碰 runtime-registry ──────────────────────────────────────────────

const REGISTRY = "@sigla/runtime-registry";

function isRegistrySource(source) {
  return typeof source === "string" && (source === REGISTRY || source.startsWith(`${REGISTRY}/`));
}

const RESOLVE_SUFFIXES = ["", ".ts", ".tsx", ".mts", "/index.ts", "/index.tsx"];
const RELATIVE_SPECIFIER =
  /(?:^|[\s;])(?:import|export)\s[^'"]*?from\s*["'](\.{1,2}\/[^"']+)["']|import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)|^\s*import\s*["'](\.{1,2}\/[^"']+)["']/gm;

function resolveRelative(fromFile, specifier) {
  const base = path.resolve(path.dirname(fromFile), specifier.replace(/\.[cm]?js$/, ""));
  for (const suffix of RESOLVE_SUFFIXES) {
    const candidate = base + suffix;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Worker 门入口：每个 context 的 `src/server.ts` + shared-kernel 的 `src/server.ts`。 */
export function serverGateEntries() {
  const contextsDir = path.join(REPO_ROOT, "contexts");
  const entries = fs
    .readdirSync(contextsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(contextsDir, d.name, "src/server.ts"));
  entries.push(path.join(REPO_ROOT, "packages/shared-kernel/src/server.ts"));
  return entries.filter((file) => fs.existsSync(file));
}

/**
 * 从 Worker 门入口沿**相对** import / export-from / 动态 import 走出的可达文件（仓库根相对路径）。
 * 跨包的 `@sigla/<ctx>/server` 不跟：那些包的 `server.ts` 本身就是入口。
 */
export function serverReachableFiles(entries = serverGateEntries()) {
  const seen = new Set();
  const stack = [...entries];
  while (stack.length > 0) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const code = fs.readFileSync(file, "utf8");
    for (const m of code.matchAll(RELATIVE_SPECIFIER)) {
      const resolved = resolveRelative(file, m[1] ?? m[2] ?? m[3]);
      if (resolved && !seen.has(resolved)) stack.push(resolved);
    }
  }
  return [...seen].map((file) => toPosix(path.relative(REPO_ROOT, file))).sort();
}

const noRegistryInServer = {
  meta: {
    type: "problem",
    docs: {
      description: "Worker 可达面（`/server` 门）禁 import @sigla/runtime-registry（ADR-0323 §3）",
    },
    schema: [],
    messages: {
      registryInServer:
        "Worker 可达面（contexts/*/src/server.ts 与 shared-kernel/src/server.ts 可达的文件）禁 import `@sigla/runtime-registry`（ADR-0323 §3）：registry 是浏览器 / RN 壳的装配机制，Worker 显式 `new NetworkConfig(...)` 并构造注入。把读 registry 的代码挪进 `headless/`，或改成由调用方传入。",
    },
  },
  create(context) {
    const check = (node, source) => {
      if (isRegistrySource(source)) context.report({ node, messageId: "registryInServer" });
    };
    return {
      ImportDeclaration: (node) => check(node, node.source.value),
      ExportNamedDeclaration: (node) => node.source && check(node, node.source.value),
      ExportAllDeclaration: (node) => check(node, node.source.value),
      ImportExpression: (node) => node.source.type === "Literal" && check(node, node.source.value),
    };
  },
};

// ── ③ shared-kernel 禁模块级实例导出 ─────────────────────────────────────────────────

/**
 * 准留的模块级实例导出（导出名 → 理由）。新增须写清它为什么不是「该归壳的平台实例」。
 */
export const KERNEL_INSTANCE_EXPORT_ALLOW = {
  // 不可变 BigNumber 值（builder 费率常量），不是有状态实例。
  BUILDER_FEE_RATE: "不可变值常量",
  // DEV 调试用 WS 帧环形缓冲（`window.__hlTap`），与单条 HyperliquidTransport 一一对应，不参与业务。
  wsTap: "调试 tap，不参与业务",
};

const CREATE_CALL = /^create[A-Z0-9_]/;

function isInstanceInit(init) {
  if (!init) return false;
  const expr =
    init.type === "TSAsExpression" || init.type === "TSSatisfiesExpression"
      ? init.expression
      : init;
  if (expr.type === "NewExpression") return true;
  return (
    expr.type === "CallExpression" &&
    expr.callee.type === "Identifier" &&
    CREATE_CALL.test(expr.callee.name)
  );
}

const noModuleInstanceExport = {
  meta: {
    type: "problem",
    docs: {
      description:
        "shared-kernel 禁导出模块级实例（`new …` / `create…()`），只出类与工厂（ADR-0323 §3）",
    },
    schema: [],
    messages: {
      instanceExport:
        "shared-kernel 禁导出模块级实例 `{{name}}`（ADR-0323 §3）：kernel 只出类 / 工厂，实例归壳（`apps/*/src/boot/platformRuntime.ts`）并经 `platformRuntimeSlot` 或构造注入分发。确属无状态常量 / 环境态，在 tooling/eslint-rules/platform-runtime-gates.mjs 的 KERNEL_INSTANCE_EXPORT_ALLOW 逐条写理由。",
    },
  },
  create(context) {
    const rel = repoRel(context.filename);
    if (rel === null || TEST_FILE.test(rel)) return {};
    const report = (node, name) => {
      if (Object.hasOwn(KERNEL_INSTANCE_EXPORT_ALLOW, name)) return;
      context.report({ node, messageId: "instanceExport", data: { name } });
    };
    // 模块顶层 `const x = new …` / `create…()`：供 `export { x }` 形态回查。
    const moduleInstances = new Map();
    const pendingSpecifiers = [];
    return {
      "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator"(node) {
        if (node.id.type === "Identifier" && isInstanceInit(node.init)) report(node, node.id.name);
      },
      "Program > VariableDeclaration > VariableDeclarator"(node) {
        if (node.id.type === "Identifier" && isInstanceInit(node.init)) {
          moduleInstances.set(node.id.name, node);
        }
      },
      // `const x = new X(); export { x }` / `export { x as y }`（本地导出，无 source）
      "ExportNamedDeclaration[source=null] > ExportSpecifier"(node) {
        pendingSpecifiers.push(node);
      },
      ExportDefaultDeclaration(node) {
        if (isInstanceInit(node.declaration)) report(node, "default");
      },
      "Program:exit"() {
        for (const spec of pendingSpecifiers) {
          if (spec.local.type !== "Identifier" || !moduleInstances.has(spec.local.name)) continue;
          const exported =
            spec.exported.type === "Identifier" ? spec.exported.name : spec.local.name;
          report(spec, exported);
        }
      },
    };
  },
};

export const platformRuntimeGates = {
  meta: { name: "platform-runtime-gates" },
  rules: {
    "number-format-set-in-boot": numberFormatSetInBoot,
    "no-registry-in-server": noRegistryInServer,
    "no-module-instance-export": noModuleInstanceExport,
  },
};
