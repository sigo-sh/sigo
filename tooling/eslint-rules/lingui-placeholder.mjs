// Lingui 宏的 AST 判定（SIGLA-1533）：一个对象表达式是不是 Lingui message 槽里的具名占位。
//
// 写法：`msg({ message: \`Hello ${{ name }}\` })` / `t({ message: \`… ${{ count: n }}\` })`。
// Lingui macro 在构建期把「单键、键为 identifier」的对象表达式抽成 ICU 占位，运行时不会走
// Object#toString。descriptor 形式（不打 tag）是为了避开 React Compiler 对 tagged template 插值的
// bailout（ADR-0136）。
//
// 唯一消费方：lingui-ph-placeholder.mjs（要求这类占位改写成 `${ph({ name })}`，ph() 返回 string，
// restrict-template-expressions / no-base-to-string 在类型层就不误报）。此前这里 monkeypatch ESLint
// 内部 FileContext 吞掉两条规则的报告，那种钩子 oxlint / tsgolint 没有，已删除。

const MESSAGE_MACROS = new Set(["msg", "t", "defineMessage"]);
const CHOICE_MACROS = new Set(["plural", "select", "selectOrdinal"]);
const CHOICE_NON_MESSAGE_KEYS = new Set(["value", "offset", "exact"]);

function lookupVariable(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const found = current.set?.get(name);
    if (found) return found;
  }
  return null;
}

function linguiSpecifier(identifier, context) {
  const variable = lookupVariable(context.sourceCode.getScope(identifier), identifier.name);
  if (!variable) return null;
  for (const def of variable.defs) {
    if (def.type !== "ImportBinding") continue;
    const decl = def.parent?.type === "ImportDeclaration" ? def.parent : def.node?.parent;
    const source = decl?.type === "ImportDeclaration" ? decl.source?.value : null;
    if (typeof source !== "string" || !source.startsWith("@lingui/")) continue;
    return def.node;
  }
  return null;
}

/** 调用点解析成 Lingui macro 的导出名（含 `import { msg as describe }` 与 namespace）。 */
function resolvedMacroName(callee, context) {
  if (callee?.type === "Identifier") {
    const specifier = linguiSpecifier(callee, context);
    if (specifier?.type !== "ImportSpecifier") return null;
    return specifier.imported?.type === "Identifier" ? specifier.imported.name : null;
  }
  if (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    callee.object?.type === "Identifier" &&
    callee.property?.type === "Identifier"
  ) {
    const specifier = linguiSpecifier(callee.object, context);
    if (specifier?.type !== "ImportNamespaceSpecifier") return null;
    return callee.property.name;
  }
  return null;
}

function isTransparent(parent, child) {
  switch (parent.type) {
    case "ConditionalExpression":
      return parent.consequent === child || parent.alternate === child;
    case "LogicalExpression":
      return parent.left === child || parent.right === child;
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
    case "ChainExpression":
    case "ParenthesizedExpression":
      return parent.expression === child;
    default:
      return false;
  }
}

function callWhoseArgument(node) {
  let current = node;
  while (current.parent && isTransparent(current.parent, current)) current = current.parent;
  const parent = current.parent;
  if (parent?.type === "CallExpression" && parent.arguments.includes(current)) return parent;
  return null;
}

function isLinguiMessageTemplate(template, context) {
  if (template.parent?.type === "TaggedTemplateExpression") {
    const name = resolvedMacroName(template.parent.tag, context);
    return name != null && (MESSAGE_MACROS.has(name) || CHOICE_MACROS.has(name));
  }

  let current = template;
  while (current.parent && isTransparent(current.parent, current)) current = current.parent;
  const property = current.parent;
  if (property?.type !== "Property" || property.value !== current) return false;
  if (property.computed || property.key?.type !== "Identifier") return false;

  const object = property.parent;
  if (object?.type !== "ObjectExpression") return false;
  const call = callWhoseArgument(object);
  if (!call) return false;

  const name = resolvedMacroName(call.callee, context);
  if (!name) return false;
  if (MESSAGE_MACROS.has(name)) return property.key.name === "message";
  if (CHOICE_MACROS.has(name)) return !CHOICE_NON_MESSAGE_KEYS.has(property.key.name);
  return false;
}

/** Lingui 只接受「恰好一个、键为 identifier」的对象占位；多键 / 展开 / 计算键仍会真的 stringify。 */
function isSingleKeyPlaceholder(node) {
  if (node.type !== "ObjectExpression" || node.properties.length !== 1) return false;
  const prop = node.properties[0];
  if (prop.type !== "Property") return false;
  if (prop.computed || prop.method || prop.kind !== "init") return false;
  return prop.key?.type === "Identifier";
}

export function isLinguiObjectPlaceholder(node, context) {
  if (!isSingleKeyPlaceholder(node)) return false;
  if (node.parent?.type !== "TemplateLiteral") return false;
  if (!node.parent.expressions.includes(node)) return false;
  return isLinguiMessageTemplate(node.parent, context);
}
