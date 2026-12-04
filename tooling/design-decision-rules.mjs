// 可机检的设计决策（SIGO-147），单测在 tooling/tests/design-decision-rules.test.mjs：
// - blue-in-progress-only（决策 0008）：蓝色只表示「进行中」。`status-active*` 只在状态映射表里出现，
//   渲染层不写 Tailwind 蓝系调色板类（blue / sky / cyan）。靛蓝品牌色（0017）不是蓝色状态，不拦。
// - no-unread-dot（决策 0009）：未读只用标题加粗，不由未读条件渲染彩色小圆点或 Dot / Badge 件。
// - no-dim-unfocused-pane（决策 0023）：不按焦点 / 非焦点条件降不透明度。`disabled:`、hover、
//   `focus-visible:` 这类交互态不在范围内。
// - no-emoji-icon（决策 0019）：渲染层字符串不写 emoji 或 ✓✕✔✖ 这类当图标用的符号字形；
//   注释不查，键帽字形（⏎ ⌘ ⇧ ⌄）不算图标，`emoji` / `reaction` 命名下的用户内容数据豁免。
// 范围：web / mobile / desktop 渲染层 ts/tsx（含组件库 ui/），除测试、测试替身和生成产物。
import { relative, sep } from "node:path";

const RENDER_SCOPE = /^apps\/(?:web|mobile|desktop)\/src\/.*\.(?:ts|tsx|cts|mts)$/;
const RENDER_EXCLUDED =
  /(?:\.test\.|\.spec\.|\/test\/|\/testing\/|^apps\/mobile\/src\/platform\/theme\/)/;

function repoPath(cwd, filename) {
  return relative(cwd, filename).split(sep).join("/");
}

/** 文件是否在设计决策规则范围内（渲染层源码，除测试和生成产物）。 */
export function designRuleScope(cwd, filename) {
  const path = repoPath(cwd, filename);
  return RENDER_SCOPE.test(path) && !RENDER_EXCLUDED.test(path);
}

/** 遍历子节点（跳过 parent 回指与位置信息）。 */
function children(node) {
  const result = [];
  for (const key of Object.keys(node)) {
    if (key === "parent" || key === "loc" || key === "range") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === "string") result.push(item);
    } else if (value && typeof value.type === "string") {
      result.push(value);
    }
  }
  return result;
}

function some(node, predicate) {
  if (!node) return false;
  if (predicate(node)) return true;
  return children(node).some((child) => some(child, predicate));
}

/** 子树里的全部字符串字面量与模板片段。 */
function strings(node) {
  const result = [];
  some(node, (current) => {
    if (current.type === "Literal" && typeof current.value === "string") result.push(current.value);
    if (current.type === "TemplateElement") result.push(current.value?.cooked ?? "");
    return false;
  });
  return result;
}

function nameOf(node) {
  if (node?.type === "Identifier" || node?.type === "JSXIdentifier") return node.name;
  if (node?.type === "MemberExpression" || node?.type === "JSXMemberExpression") {
    return node.computed ? undefined : nameOf(node.property);
  }
  return undefined;
}

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

/** `node` 在 `ancestor` 的哪个直接子位置（找条件分支用）。 */
function within(ancestor, node) {
  let current = node;
  while (current && current.parent !== ancestor) current = current.parent;
  return current;
}

/** 从 `node` 向外找条件：`test && …` 的右侧、`test ? … : …` 的分支；止于函数边界。 */
function guardingTests(node) {
  const tests = [];
  let current = node.parent;
  while (current && !FUNCTION_TYPES.has(current.type)) {
    const branch = within(current, node);
    if (current.type === "LogicalExpression" && branch === current.right) tests.push(current.left);
    if (current.type === "ConditionalExpression" && branch !== current.test) {
      tests.push(current.test);
    }
    current = current.parent;
  }
  return tests;
}

// ---------------------------------------------------------------- blue-in-progress-only

/** 唯一允许引用 `status-active*` 的状态映射表。 */
const STATUS_MAP_FILES = new Set([
  "apps/web/src/ui/status-badge.tsx",
  "apps/mobile/src/ui/primitives/status-badge/StatusBadge.tsx",
]);
const blueUtility = /(?:^|[^a-z0-9])(?:[a-z]+-)+(?:blue|sky|cyan)-(?:50|[1-9]00|950)(?![0-9])/;
const statusActiveClass = /\bstatus-active(?:-dim)?\b(?!-)/;
const statusActiveKey = /^statusActive(?:Dim)?$/;

/** 字符串里的蓝色违规提示；`statusMap` 为 true 时放行 `status-active*`。 */
export function blueStringViolation(text, statusMap) {
  if (blueUtility.test(text)) {
    return "Blue only means in progress (0008): take colors from semantic tokens, not blue / sky / cyan palette classes.";
  }
  if (!statusMap && statusActiveClass.test(text)) {
    return "Blue only means in progress (0008): `status-active` comes from the status badge map (statusTone / StatusDot), not used directly.";
  }
  return null;
}

/** 标识符里的蓝色违规提示（mobile 调色板键 `statusActive`）。 */
export function blueIdentifierViolation(name, statusMap) {
  if (statusMap || !statusActiveKey.test(name)) return null;
  return "Blue only means in progress (0008): `statusActive` comes from statusColor(status), not read directly.";
}

const blueRule = {
  meta: { schema: [], messages: { blue: "{{reason}}" } },
  create(context) {
    if (!designRuleScope(context.cwd, context.filename)) return {};
    const statusMap = STATUS_MAP_FILES.has(repoPath(context.cwd, context.filename));
    const report = (node, reason) => {
      if (reason) context.report({ node, messageId: "blue", data: { reason } });
    };
    return {
      Literal(node) {
        if (typeof node.value !== "string") return;
        if (node.parent?.type === "ImportDeclaration") return;
        report(node, blueStringViolation(node.value, statusMap));
        report(node, blueIdentifierViolation(node.value, statusMap));
      },
      TemplateElement: (node) =>
        report(node, blueStringViolation(node.value?.cooked ?? "", statusMap)),
      Identifier: (node) => report(node, blueIdentifierViolation(node.name, statusMap)),
    };
  },
};

// ---------------------------------------------------------------- no-unread-dot

const smallSize = /(?:^|\s)(?:size|h|w)-(?:0\.5|1|1\.5|2|2\.5|3|\[(?:[1-9]|10)px\])(?=\s|$)/;
const filled = /(?:^|\s)bg-(?!transparent\b|none\b)[a-z]/;

/** 类名是彩色小圆点：`rounded-capsule` + 填充色 + 小尺寸（≤12px）。 */
export function isDotClass(text) {
  return /(?:^|\s)rounded-capsule(?=\s|$)/.test(text) && filled.test(text) && smallSize.test(text);
}

/** 条件表达式在说「未读」：`unread*` 标识符、`!x.read` / `!isRead`、`unreadCount > 0` 等。 */
export function mentionsUnread(node) {
  return some(node, (current) => {
    const name = nameOf(current);
    if (name !== undefined && /unread/i.test(name)) return true;
    if (current.type === "UnaryExpression" && current.operator === "!") {
      const target = nameOf(current.argument);
      return target !== undefined && /^(?:read|isRead|seen|isSeen)$/.test(target);
    }
    return false;
  });
}

function jsxAttribute(element, name) {
  return element.openingElement.attributes.find(
    (attribute) => attribute.type === "JSXAttribute" && attribute.name?.name === name,
  );
}

/** JSX 元素是圆点：小圆点类名，或 `*Dot` / `*Badge` 组件。 */
function isDotElement(element) {
  const name = nameOf(element.openingElement.name) ?? "";
  if (/(?:Dot|Badge)$/.test(name)) return true;
  const className = jsxAttribute(element, "className");
  return className !== undefined && strings(className.value).some(isDotClass);
}

const unreadDotRule = {
  meta: {
    schema: [],
    messages: {
      dot: "Unread is shown by a bold title (0009), not a colored dot or badge.",
    },
  },
  create(context) {
    if (!designRuleScope(context.cwd, context.filename)) return {};
    return {
      JSXElement(node) {
        if (!isDotElement(node)) return;
        const ownCondition = node.openingElement.attributes.some(
          (attribute) => attribute.type === "JSXAttribute" && mentionsUnread(attribute.value),
        );
        if (ownCondition || guardingTests(node).some(mentionsUnread)) {
          context.report({ node: node.openingElement, messageId: "dot" });
        }
      },
    };
  },
};

// ---------------------------------------------------------------- no-dim-unfocused-pane

const opacityClass = /(?:^|\s)opacity-(?:\d+|\[[^\]]+\])(?=\s|$)/;
const focusVariantOpacity = /(?:^|\s)[^\s]*(?:data|aria)-\[[^\]]*focus[^\]]*\][^\s]*:opacity-/;

/** 类名用焦点数据属性变体降不透明度（`data-[focused=false]:opacity-60`）。 */
export function focusVariantDim(text) {
  return focusVariantOpacity.test(text);
}

/** 条件在说焦点：`focused`、`isFocused`、`pane.focus` 等（`focusVisible` 这类交互态除外）。 */
export function mentionsFocus(node) {
  return some(node, (current) => {
    const name = nameOf(current);
    return name !== undefined && /focus/i.test(name) && !/visible|within|ring/i.test(name);
  });
}

function propertyName(property) {
  if (property.computed) return undefined;
  if (property.key.type === "Identifier") return property.key.name;
  return typeof property.key.value === "string" ? property.key.value : undefined;
}

/** 分支里施加了不透明度：`opacity-*` 类名或样式对象的 `opacity` 键。 */
function appliesOpacity(node) {
  if (strings(node).some((text) => opacityClass.test(text))) return true;
  return some(
    node,
    (current) => current.type === "Property" && propertyName(current) === "opacity",
  );
}

const dimUnfocusedRule = {
  meta: {
    schema: [],
    messages: {
      dim: "Unfocused pane content keeps full opacity (0023); focus is shown by surface and elevation.",
    },
  },
  create(context) {
    if (!designRuleScope(context.cwd, context.filename)) return {};
    const report = (node) => context.report({ node, messageId: "dim" });
    function checkBranch(test, branch, node) {
      if (mentionsFocus(test) && appliesOpacity(branch)) report(node);
    }
    return {
      Literal(node) {
        if (typeof node.value === "string" && focusVariantDim(node.value)) report(node);
      },
      TemplateElement(node) {
        if (focusVariantDim(node.value?.cooked ?? "")) report(node);
      },
      LogicalExpression(node) {
        if (node.operator === "&&") checkBranch(node.left, node.right, node);
      },
      ConditionalExpression(node) {
        if (!mentionsFocus(node.test)) return;
        if (appliesOpacity(node.consequent) || appliesOpacity(node.alternate)) report(node);
      },
      Property(node) {
        // style 的 `opacity: focused ? 1 : 0.6`，以及 cn({ "opacity-60": !focused })。
        const key = propertyName(node);
        if (key === "opacity") {
          if (mentionsFocus(node.value)) report(node);
          return;
        }
        if (key !== undefined && opacityClass.test(key)) checkBranch(node.value, node.key, node);
      },
    };
  },
};

// ---------------------------------------------------------------- no-emoji-icon

/** 当图标用的符号字形；键帽字形（⏎ ⌘ ⇧ ⌥ ⇥ ⌄）不算。 */
const ICON_SYMBOLS = /[✓✕✗✘]/u;
const pictographic = /\p{Extended_Pictographic}/u;
/** 排版符号 © ® ™ 属于 Extended_Pictographic，但不是图标。 */
const typographic = /[©®™]/gu;
/** 用户内容数据（reaction 表、表情选择）的命名：这些位置的 emoji 是内容，不是图标。 */
const USER_CONTENT_NAME = /emoji|reaction/i;

/** 字符串含 emoji 或图标符号字形。 */
export function hasIconGlyph(text) {
  const value = String(text).replace(typographic, "");
  return pictographic.test(value) || ICON_SYMBOLS.test(value);
}

function ownerName(node) {
  if (node.type === "Property") return propertyName(node);
  if (node.type === "VariableDeclarator") return nameOf(node.id);
  if (node.type === "JSXAttribute") return node.name?.name;
  if (node.type === "PropertyDefinition") return nameOf(node.key);
  // `namedReactions["👍"]`：按被索引的对象名判断。
  if (node.type === "MemberExpression" && node.computed) return nameOf(node.object);
  return undefined;
}

/** 字面量挂在 `emoji` / `reaction` 命名的属性、变量、JSX 属性或索引对象下（逐层向外看，止于函数边界）。 */
export function isUserContent(node) {
  let current = node.parent;
  while (current && !FUNCTION_TYPES.has(current.type)) {
    const name = ownerName(current);
    if (name !== undefined && USER_CONTENT_NAME.test(name)) return true;
    current = current.parent;
  }
  return false;
}

const emojiIconRule = {
  meta: {
    schema: [],
    messages: {
      glyph:
        "Icons are inline stroke SVGs (0019), not emoji or symbol glyphs; user content goes under an `emoji` / `reaction` name.",
    },
  },
  create(context) {
    if (!designRuleScope(context.cwd, context.filename)) return {};
    function check(node, text) {
      if (hasIconGlyph(text) && !isUserContent(node)) {
        context.report({ node, messageId: "glyph" });
      }
    }
    return {
      JSXText: (node) => check(node, node.value),
      Literal(node) {
        if (typeof node.value !== "string") return;
        if (node.parent?.type === "Property" && node.parent.key === node) {
          // 键是 reaction 表的 emoji（`{ "👍": "赞" }`）时按所在对象判断。
          check(node.parent, node.value);
          return;
        }
        check(node, node.value);
      },
      TemplateElement: (node) => check(node, node.value?.cooked ?? ""),
    };
  },
};

export const designDecisionRules = {
  "blue-in-progress-only": blueRule,
  "no-unread-dot": unreadDotRule,
  "no-dim-unfocused-pane": dimUnfocusedRule,
  "no-emoji-icon": emojiIconRule,
};
