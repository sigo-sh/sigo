// sigo/motion：动效基建的守门规则（ADR-0010），单测在 tooling/tests/boundaries.test.mjs。
// - 入口：motion 系列包只能在 apps/web/src/ui/motion/ 里 import，别处一律经那个入口；mobile 用 reanimated。
// - 字面量：web 壳和组件库在 `transition` 里不写时长、缓动、弹簧字面量，改用 transitions / presence 预设。
//   位移、缩放这类目标值（`y: 4`）不拦。`useAnimate` 的 `animate(el, keyframes, options)` 第三参不在范围内。
import { relative, sep } from "node:path";

const motionPackage = /^(?:motion|framer-motion|motion-dom|motion-utils)(?:\/|$)/;
const motionEntry = /^apps\/web\/src\/ui\/motion\//;
const literalScope = /^apps\/web\/src\/(?!ui\/motion\/).*(?<!\.test)\.tsx?$/;
const timingKeys = new Set([
  "duration",
  "delay",
  "ease",
  "stiffness",
  "damping",
  "mass",
  "bounce",
  "visualDuration",
]);

function repoPath(cwd, filename) {
  return relative(cwd, filename).split(sep).join("/");
}

/** import 来源违反 motion 入口约定时返回提示，否则 null。 */
export function motionImportViolation(cwd, filename, source) {
  if (typeof source !== "string" || !motionPackage.test(source)) return null;
  const path = repoPath(cwd, filename);
  if (motionEntry.test(path)) return null;
  if (path.startsWith("apps/mobile/")) {
    return "Mobile animates with react-native-reanimated and ui/foundation/motionTokens, not motion.";
  }
  return "Import motion through apps/web/src/ui/motion/index.ts, not the motion packages directly.";
}

/** 文件是否在 transition 字面量检查范围内（web 壳与组件库，除动效入口和测试）。 */
export function motionLiteralScope(cwd, filename) {
  return literalScope.test(repoPath(cwd, filename));
}

/** `transition` 里的时序键取了字面量（数字、字符串或纯数字数组）。 */
export function isTimingLiteral(key, value) {
  if (!timingKeys.has(key)) return false;
  if (value.type === "Literal")
    return typeof value.value === "number" || typeof value.value === "string";
  if (value.type === "UnaryExpression") return value.argument.type === "Literal";
  if (value.type === "ArrayExpression") {
    return (
      value.elements.length > 0 && value.elements.every((element) => element?.type === "Literal")
    );
  }
  return false;
}

function keyName(node) {
  if (node.computed) return undefined;
  if (node.key.type === "Identifier") return node.key.name;
  return typeof node.key.value === "string" ? node.key.value : undefined;
}

/** 对象字面量是否挂在 `transition` 下：`transition={{…}}`、`transition: {…}`，含逐值过渡的嵌套层。 */
function insideTransition(objectNode) {
  let current = objectNode;
  while (current?.type === "ObjectExpression") {
    const parent = current.parent;
    if (parent?.type === "Property") {
      if (keyName(parent) === "transition") return true;
      current = parent.parent;
      continue;
    }
    if (parent?.type === "JSXExpressionContainer" && parent.parent?.type === "JSXAttribute") {
      return parent.parent.name?.name === "transition";
    }
    return false;
  }
  return false;
}

export const motionRule = {
  meta: { schema: [], messages: { motion: "{{reason}}" } },
  create(context) {
    const report = (node, reason) =>
      context.report({ node, messageId: "motion", data: { reason } });
    function checkSource(node, source) {
      const reason = motionImportViolation(context.cwd, context.filename, source?.value);
      if (reason) report(node, reason);
    }
    const visitors = {
      ImportDeclaration: (node) => checkSource(node, node.source),
      ExportNamedDeclaration: (node) => node.source && checkSource(node, node.source),
      ExportAllDeclaration: (node) => checkSource(node, node.source),
      ImportExpression: (node) => node.source.type === "Literal" && checkSource(node, node.source),
    };
    if (!motionLiteralScope(context.cwd, context.filename)) return visitors;
    return {
      ...visitors,
      Property(node) {
        const key = keyName(node);
        if (key === undefined || !isTimingLiteral(key, node.value)) return;
        if (!insideTransition(node.parent)) return;
        report(
          node,
          `Motion \`${key}\` comes from transitions / presence presets or motion tokens, not a literal.`,
        );
      },
    };
  },
};
