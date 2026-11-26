// oxlint JS 插件：仓库专属规则。
// - boundaries：包边界与 React-free 分层，逻辑在 boundaries.mjs，单测在 tooling/tests/boundaries.test.mjs。
// - disable-reason：eslint-/oxlint- 禁用注释必须写 `-- 原因`。
// - shell-hex-color：web/mobile 壳代码（组件库 ui/ 之外）的 class 不写十六进制颜色任意值，颜色走 design-tokens。
// - shell-visual-literal：web 壳 tsx 不写任意 px 类名与字面色值；mobile 壳的样式对象不写字面色值与 fontSize。
import { relative, sep } from "node:path";

import { boundaryRule } from "./boundaries.mjs";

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

const shellRoot = /^apps\/(?:web|mobile)\/src\//;
const hexArbitrary = /-\[#[0-9a-f]{3,8}\]/i;

/** 壳代码字符串里出现 `bg-[#…]` 这类十六进制颜色任意值时返回提示；组件库 ui/ 和壳以外的文件返回 null。 */
export function shellHexColor(cwd, filename, text) {
  const path = relative(cwd, filename).split(sep).join("/");
  if (!shellRoot.test(path) || path.includes("/ui/")) return null;
  return hexArbitrary.test(text)
    ? "Shell classes take colors from design-tokens semantic classes, not `-[#hex]` arbitrary values."
    : null;
}

const shellHexColorRule = {
  meta: { schema: [], messages: { hex: "{{reason}}" } },
  create(context) {
    function check(node, text) {
      if (typeof text !== "string") return;
      const reason = shellHexColor(context.cwd, context.filename, text);
      if (reason) context.report({ node, messageId: "hex", data: { reason } });
    }
    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value?.cooked),
    };
  },
};

/**
 * 视觉值回退门（SIGO-91）。范围刻意收窄：
 * - web 只管 `apps/web/src` 下的 `.tsx`（ui/ 与测试除外）。`apps/web/src/styles.css` 的 px（header、表格、
 *   工作台旧样式）留给 Main 工作台主区按画板重构时一起清，CSS 也不经 oxlint；web 的 `.ts`（终端配色等）
 *   不在本规则内。
 * - mobile 管 `apps/mobile/src` 的 ts/tsx（ui/、platform/theme/ 生成产物与测试除外），只拦样式值：
 *   字面色值与 `fontSize`。壳里 NativeWind 的 `h-[52px]` 这类布局任意值不在票面范围内。
 */
const webShellTsx = /^apps\/web\/src\/(?!ui\/).*(?<!\.test)\.tsx$/;
const mobileShell = /^apps\/mobile\/src\/(?!ui\/|platform\/theme\/).*(?<!\.test)\.tsx?$/;
const pxArbitrary = /\[[^\]\s]*\dpx[^\]\s]*\]/;
const colorFunction = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/i;
const hexColor = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** 返回文件属于哪个壳（`web` / `mobile`），不在本规则范围内返回 null。 */
export function visualShellOf(cwd, filename) {
  const path = relative(cwd, filename).split(sep).join("/");
  if (webShellTsx.test(path)) return "web";
  if (mobileShell.test(path)) return "mobile";
  return null;
}

/** 字符串是字面色值（`#hex`、`rgb()`、`oklch()` 等，或类名里的这类任意值）。 */
export function isColorLiteral(text) {
  const value = text.trim();
  return hexColor.test(value) || colorFunction.test(value);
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

const shellVisualLiteralRule = {
  meta: { schema: [], messages: { literal: "{{reason}}" } },
  create(context) {
    function check(node, text) {
      if (typeof text !== "string") return;
      const reason = shellVisualLiteral(context.cwd, context.filename, text);
      if (reason) context.report({ node, messageId: "literal", data: { reason } });
    }
    const mobile = visualShellOf(context.cwd, context.filename) === "mobile";
    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value?.cooked),
      Property(node) {
        if (!mobile || node.computed) return;
        const key = node.key.type === "Identifier" ? node.key.name : node.key.value;
        if (key !== "fontSize") return;
        context.report({
          node,
          messageId: "literal",
          data: {
            reason:
              "Mobile shell styles take font sizes from the type ramp (text-* classes), not `fontSize`.",
          },
        });
      },
    };
  },
};

export default {
  meta: { name: "sigo" },
  rules: {
    boundaries: boundaryRule,
    "disable-reason": disableReasonRule,
    "shell-hex-color": shellHexColorRule,
    "shell-visual-literal": shellVisualLiteralRule,
  },
};
