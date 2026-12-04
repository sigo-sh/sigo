// oxlint JS 插件：仓库专属规则。
// - boundaries：包边界与 React-free 分层，逻辑在 boundaries.mjs，单测在 tooling/tests/boundaries.test.mjs。
// - disable-reason：eslint-/oxlint- 禁用注释必须写 `-- 原因`。
// - shell-visual-literal：web/mobile 壳代码（组件库 ui/ 之外）不写字面色值和写死的字号；
//   web 另不写 px 任意值类名和 px 样式值。范围见规则上方的 SHELL_SCOPES。
// - motion：动效入口与 transition 字面量，逻辑在 motion-rule.mjs。
// - ui-copy: forbid CJK characters in non-test Web and Mobile UI source files (ADR-0029 / SIGO-337),
//   with explicit exemptions for font warmup and legitimate CJK/IME utility modules.
// - blue-in-progress-only / no-unread-dot / no-dim-unfocused-pane / no-emoji-icon：可机检的设计决策
//   0008、0009、0023、0019，逻辑在 design-decision-rules.mjs。
import { relative, sep } from "node:path";

import { boundaryRule } from "./boundaries.mjs";
import { designDecisionRules } from "./design-decision-rules.mjs";
import { motionRule } from "./motion-rule.mjs";

const directive = /^\s*(?:eslint|oxlint)-disable(?:-next-line|-line)?(?=\s|$)/;

/** 返回禁用注释缺少原因时的提示；不是禁用注释或已写原因时返回 null。 */
export function missingDisableReason(comment) {
  if (!directive.test(comment)) return null;
  const reason = comment
    .split(/\s--\s/)
    .slice(1)
    .join(" -- ")
    .trim();
  return reason ? null : "Disable comments must explain why: `-- <reason>`.";
}

const disableReasonRule = {
  meta: { schema: [], messages: { missing: "{{reason}}" } },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const reason = missingDisableReason(comment.value);
          if (reason) context.report({ loc: comment.loc, messageId: "missing", data: { reason } });
        }
      },
    };
  },
};

/**
 * 视觉值回退门（SIGO-91，SIGO-84 review 合并原 shell-hex-color）。一份范围表，组件库 ui/ 与测试都不在内：
 * - web：`apps/web/src` 的 ts/tsx。`apps/web/src/styles.css` 的 px（header、表格、工作台旧样式）留给
 *   Main 工作台主区按画板重构时一起清，CSS 也不经 oxlint。
 * - mobile：`apps/mobile/src` 的 ts/tsx，另除 `platform/theme/` 生成产物。壳里 NativeWind 的 `h-[52px]`
 *   这类布局任意值不在范围内。
 * 只管颜色和字号（web 另管 px）：图标 `size={18}` 这类尺寸不拦。
 */
const SHELL_SCOPES = [
  { shell: "web", path: /^apps\/web\/src\/(?!ui\/).*(?<!\.test)\.tsx?$/ },
  { shell: "mobile", path: /^apps\/mobile\/src\/(?!ui\/|platform\/theme\/).*(?<!\.test)\.tsx?$/ },
];
const pxArbitrary = /\[[^\]\s]*\dpx[^\]\s]*\]/;
const pxLength = /(?:^|[\s(,])-?(?:\d+\.?\d*|\.\d+)px\b/;
const hexArbitrary = /-\[#[0-9a-f]{3,8}\]/i;
const colorFunction = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/i;
const hexColor = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** 样式对象里取字号 token 的键（`fontWeight` 不是 token 值，不拦）。 */
const typeKeys = new Set(["fontSize", "lineHeight", "letterSpacing"]);

/** 返回文件属于哪个壳（`web` / `mobile`），不在本规则范围内返回 null。 */
export function visualShellOf(cwd, filename) {
  const path = relative(cwd, filename).split(sep).join("/");
  return SHELL_SCOPES.find((scope) => scope.path.test(path))?.shell ?? null;
}

/** 字符串是字面色值（`#hex`、`rgb()`、`oklch()` 等，或类名里的 `-[#hex]` 任意值）。 */
export function isColorLiteral(text) {
  const value = text.trim();
  return hexColor.test(value) || colorFunction.test(value) || hexArbitrary.test(value);
}

/** 壳代码字符串里的视觉字面量提示；没有问题或不在范围内返回 null。 */
export function shellVisualLiteral(cwd, filename, text) {
  const shell = visualShellOf(cwd, filename);
  if (shell === null) return null;
  if (shell === "web" && pxArbitrary.test(text)) {
    return "Web shell classes take sizes from design-tokens utilities, not `[…px]` arbitrary values.";
  }
  if (isColorLiteral(text)) {
    return "Shell code takes colors from design-tokens semantic slots, not literal color values.";
  }
  return null;
}

/**
 * 样式对象属性的提示。`value` 是字面量取值（数字或字符串），非字面量传 undefined。
 * web：任何键的 `"12px"` 这类 px 值都拦，字号键再拦写死的数字；mobile：字号键不论取值都拦
 * （字号档由 `text-*` 类名给）。
 */
export function shellVisualProperty(shell, key, value) {
  if (shell === "web" && typeof value === "string" && pxLength.test(value)) {
    return `Web shell styles take \`${key}\` from design-tokens utilities, not a px value.`;
  }
  if (!typeKeys.has(key)) return null;
  if (shell === "mobile") {
    return `Mobile shell styles take type from the type ramp (text-* classes), not \`${key}\`.`;
  }
  if (typeof value === "number") {
    return `Shell styles take \`${key}\` from design-tokens, not a literal number.`;
  }
  return null;
}

/** 属性值的字面量：数字（含负号）或字符串；其他表达式返回 undefined。 */
function literalValue(node) {
  if (node.type === "Literal") return node.value;
  if (
    node.type === "UnaryExpression" &&
    node.operator === "-" &&
    node.argument.type === "Literal"
  ) {
    return typeof node.argument.value === "number" ? -node.argument.value : undefined;
  }
  return undefined;
}

function propertyKey(node) {
  if (node.computed) return undefined;
  if (node.key.type === "Identifier") return node.key.name;
  return typeof node.key.value === "string" ? node.key.value : undefined;
}

const shellVisualLiteralRule = {
  meta: { schema: [], messages: { literal: "{{reason}}" } },
  create(context) {
    const shell = visualShellOf(context.cwd, context.filename);
    if (shell === null) return {};
    function check(node, text) {
      if (typeof text !== "string") return;
      const reason = shellVisualLiteral(context.cwd, context.filename, text);
      if (reason) context.report({ node, messageId: "literal", data: { reason } });
    }
    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value?.cooked),
      Property(node) {
        const key = propertyKey(node);
        if (key === undefined) return;
        const reason = shellVisualProperty(shell, key, literalValue(node.value));
        if (reason) context.report({ node, messageId: "literal", data: { reason } });
      },
    };
  },
};

/**
 * Contract phase (ADR-0029 / SIGO-337): forbid CJK characters in non-test Web and Mobile UI
 * source files (including `ui/**`), while exempting font warmup and legitimate CJK/IME utility
 * modules. Comments and RegExp literals are never checked.
 */
const UI_COPY_SCOPE = /^apps\/(?:web|mobile)\/src\/.*\.tsx?$/;
const UI_COPY_EXCLUDED =
  /(?:\.test\.|\.spec\.|\/test\/|\/testing\/|\.generated\.|^apps\/mobile\/src\/platform\/theme\/)/;
const UI_COPY_EXEMPT_FILES = new Set(["apps/web/src/features/workbench/font-warmup.ts"]);
const cjkCharacter = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;

/** Return whether `filename` is checked by `sigo/ui-copy`. */
export function uiCopyScope(cwd, filename) {
  const path = relative(cwd, filename).split(sep).join("/");
  if (!UI_COPY_SCOPE.test(path)) return false;
  if (UI_COPY_EXCLUDED.test(path)) return false;
  return !UI_COPY_EXEMPT_FILES.has(path);
}

/** Return a violation message when UI copy contains CJK characters, or null when allowed. */
export function uiCopyViolation(cwd, filename, text) {
  if (typeof text !== "string" || text.length === 0) return null;
  if (!uiCopyScope(cwd, filename)) return null;
  if (!cjkCharacter.test(text)) return null;
  return "Product UI copy must be in English (ADR-0029); do not introduce CJK characters in non-test Web/Mobile source files.";
}

const uiCopyRule = {
  meta: {
    schema: [],
    messages: {
      violation: "{{reason}}",
    },
  },
  create(context) {
    if (!uiCopyScope(context.cwd, context.filename)) return {};
    function check(node, text) {
      const reason = uiCopyViolation(context.cwd, context.filename, text);
      if (reason) context.report({ node, messageId: "violation", data: { reason } });
    }
    return {
      JSXText: (node) => check(node, node.value),
      JSXAttribute(node) {
        if (node.value?.type === "Literal" && !node.value.regex) {
          check(node.value, node.value.value);
        }
      },
      Literal(node) {
        if (node.regex || node.parent?.type === "JSXAttribute") return;
        check(node, node.value);
      },
      TemplateElement: (node) => check(node, node.value?.cooked),
    };
  },
};

export default {
  meta: { name: "sigo" },
  rules: {
    boundaries: boundaryRule,
    "disable-reason": disableReasonRule,
    "shell-visual-literal": shellVisualLiteralRule,
    motion: motionRule,
    "ui-copy": uiCopyRule,
    ...designDecisionRules,
  },
};
