// contract-boundary.mjs — 契约门的依赖闸（ADR-0319 §1，SIG-73）。
//
// `contexts/<ctx>/src/contract/**` 是线上形状：调用方（两壳 / 其它 Worker）与实现方（Worker 路由）共用，兼容测试（SIG-79）
// 要能把这一棵树单独取出来跨版本比较。它一旦 import 了领域、用例、仓储或别的 context 的实现门，就把实现拖进了形状，
// 调用方的依赖面跟着变大，兼容测试也取不干净。故只准三类来源：
//   - `zod`（含子路径）；
//   - `@sigla/contract-kit`（只准 `.` 门：`/hono`、`/client` 是两端适配，不进形状）；
//   - 其它 context 的 `@sigla/<ctx>/contract`；
//   - 同一棵 contract 树内的相对路径（不许 `..` 走出 `src/contract/`）。
// 静态 / 类型 / 动态 import、export-from、require 一律咬。
//
// SIG-73 以 warn 落地，SIG-77 全部 context 迁完后转 error。为什么是本地插件而不是 `no-restricted-imports`：同
// no-direct-id-lib.mjs 顶注——flat config 同 rule key 后者整体替换前者，独立 ruleId 也让红绿环（scripts/arch-rule-fixtures.mjs）
// 能精确断言是这条规则咬的。
import path from "node:path";

const toPosix = (p) => p.split(path.sep).join("/");

/** 文件所在 contract 树的根（`…/contexts/<ctx>/src/contract`），不在 contract 树里 → null。 */
function contractRootOf(filename) {
  const posix = toPosix(filename);
  const match = /^(.*\/contexts\/[^/]+\/src\/contract)(?:\/|$)/.exec(posix);
  return match ? match[1] : null;
}

const CONTRACT_GATE = /^@sigla\/[^/]+\/contract$/;

/** 模块说明符是否合规；相对路径须解析后仍在同一棵 contract 树里。 */
export function isAllowedContractSource(source, filename) {
  if (typeof source !== "string") return true;
  if (source === "zod" || source.startsWith("zod/")) return true;
  if (source === "@sigla/contract-kit") return true;
  if (CONTRACT_GATE.test(source)) return true;
  if (source.startsWith(".")) {
    const root = contractRootOf(filename);
    if (root === null) return false;
    const resolved = toPosix(
      path.posix.normalize(path.posix.join(path.posix.dirname(toPosix(filename)), source)),
    );
    return resolved === root || resolved.startsWith(`${root}/`);
  }
  return false;
}

function literalSource(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0 && node.quasis.length === 1)
    return node.quasis[0].value.cooked;
  return null;
}

const contractBoundary = {
  meta: {
    type: "problem",
    docs: {
      description:
        "contexts/<ctx>/src/contract/** 只许 import zod、@sigla/contract-kit 与其它 context 的 /contract（ADR-0319 §1）",
    },
    schema: [],
    messages: {
      outside:
        "契约门只放线上形状（ADR-0319 §1）：`src/contract/**` 只许 import `zod`、`@sigla/contract-kit`（`.` 门）、" +
        "其它 context 的 `@sigla/<ctx>/contract` 与本 contract 树内的相对路径，不许 `{{source}}`。领域类型要和契约对齐，" +
        "让实现方（server 的 `RpcContract` / `mountEndpoint` handler）与调用方适配器在 tsc 层面对上，别把领域拖进契约。",
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (contractRootOf(filename) === null) return {};
    const check = (node) => {
      const source = literalSource(node);
      if (source !== null && !isAllowedContractSource(source, filename))
        context.report({ node, messageId: "outside", data: { source } });
    };
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => node.source && check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments[0]
        )
          check(node.arguments[0]);
      },
    };
  },
};

export const contractBoundaryPlugin = { rules: { "contract-boundary": contractBoundary } };
