import type { CallExpression, Node } from "@babel/types";

import { MAX_INPUT_TITLE_LENGTH, type ParamDeclaration } from "../signal/dsl";
import type { ScriptIssue } from "../signal/scriptError";
import { issueAt, staticString } from "./ast";

// 保存时静态取参数声明（SIGLA-1870，大佬 2026-11-01 裁决）：不执行脚本就知道它声明了哪些参数。代价是写法收紧，和 Pine
//「input 只能在全局作用域」一致——`input.*` 只能作为顶层 `const` 的整个初值出现，参数全是字面量。
// 顶层语句每根 K 线都按顺序执行（不允许顶层 `return`），所以这里的顺序就是运行时登记参数的顺序。
// 合法性与运行时 `InputRegistry` 同口径：标题 1–64 字符、int 的默认值是整数、默认值落在 [minval, maxval] 里、标题不重复。

const INPUT_KINDS = ["int", "float", "bool"] as const;
type InputKind = (typeof INPUT_KINDS)[number];

/** 一个 `input.int / float / bool(…)` 调用。 */
interface InputCall {
  readonly call: CallExpression;
  readonly kind: InputKind;
}

export interface ParamExtraction {
  readonly params: ParamDeclaration[];
  readonly issues: ScriptIssue[];
  /** 被认可的 `input.*` 调用里的 `input` 标识符：校验器据此判断别处的 `input` 是误用。 */
  readonly acceptedInputCallees: ReadonlySet<Node>;
}

function usage(kind: InputKind): string {
  return kind === "bool"
    ? '`input.bool` takes a string literal title and a boolean literal default, e.g. `input.bool("Allow shorts", false)`'
    : `\`input.${kind}\` takes a string literal title, a number literal default and optionally \`{ minval, maxval }\` with number literals, e.g. \`input.${kind}("Length", 14, { minval: 1 })\``;
}

function inputCall(node: Node): InputCall | null {
  if (node.type !== "CallExpression") return null;
  const { callee } = node;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.object.type !== "Identifier" ||
    callee.object.name !== "input" ||
    callee.property.type !== "Identifier"
  ) {
    return null;
  }
  const kind = INPUT_KINDS.find((item) => item === (callee.property as { name: string }).name);
  return kind === undefined ? null : { call: node, kind };
}

function numberLiteral(node: Node | undefined): number | null {
  if (node?.type === "NumericLiteral") return node.value;
  if (
    node?.type === "UnaryExpression" &&
    (node.operator === "-" || node.operator === "+") &&
    node.argument.type === "NumericLiteral"
  ) {
    return node.operator === "-" ? -node.argument.value : node.argument.value;
  }
  return null;
}

interface Bounds {
  readonly minval?: number;
  readonly maxval?: number;
}

/** `{ minval, maxval }` 字面量；不合形状 → null。 */
function boundsLiteral(node: Node | undefined): Bounds | null {
  if (node === undefined) return {};
  if (node.type !== "ObjectExpression") return null;
  const bounds: { minval?: number; maxval?: number } = {};
  for (const property of node.properties) {
    if (property.type !== "ObjectProperty" || property.computed) return null;
    const key = property.key.type === "Identifier" ? property.key.name : staticString(property.key);
    const value = numberLiteral(property.value);
    if ((key !== "minval" && key !== "maxval") || value === null || key in bounds) return null;
    bounds[key] = value;
  }
  return bounds;
}

/** 一个 `input.*` 调用 → 参数声明；写法不对 → 问题描述。 */
function declarationOf(call: CallExpression, kind: InputKind): ParamDeclaration | string {
  const [titleNode, defvalNode, optionsNode, ...extra] = call.arguments;
  const title = staticString(titleNode);
  if (title === null || extra.length > 0 || (kind === "bool" && optionsNode !== undefined)) {
    return usage(kind);
  }
  if (title.length === 0 || title.length > MAX_INPUT_TITLE_LENGTH) {
    return `input titles must be 1–${MAX_INPUT_TITLE_LENGTH} characters`;
  }
  if (kind === "bool") {
    return defvalNode?.type === "BooleanLiteral"
      ? { kind, title, defval: defvalNode.value }
      : usage(kind);
  }
  const defval = numberLiteral(defvalNode);
  const bounds = boundsLiteral(optionsNode);
  if (defval === null || bounds === null) return usage(kind);
  if (kind === "int" && !Number.isInteger(defval)) {
    return `input.int("${title}"): the default must be an integer`;
  }
  const { minval, maxval } = bounds;
  if ((minval !== undefined && defval < minval) || (maxval !== undefined && defval > maxval)) {
    return `input.${kind}("${title}"): the default ${defval} is outside [${minval ?? "-∞"}, ${maxval ?? "∞"}]`;
  }
  return {
    kind,
    title,
    defval,
    ...(minval === undefined ? {} : { minval }),
    ...(maxval === undefined ? {} : { maxval }),
  };
}

/** 顶层 `const x = input.*(…)` 的初值们（按源码顺序）。 */
function topLevelInputCalls(program: Node): InputCall[] {
  if (program.type !== "Program") return [];
  return program.body.flatMap((statement) => {
    if (statement.type !== "VariableDeclaration" || statement.kind !== "const") return [];
    return statement.declarations.flatMap((declarator) => {
      const found = declarator.init ? inputCall(declarator.init) : null;
      return found === null ? [] : [found];
    });
  });
}

export function extractParams(program: Node): ParamExtraction {
  const params: ParamDeclaration[] = [];
  const issues: ScriptIssue[] = [];
  const acceptedInputCallees = new Set<Node>();
  for (const { call, kind } of topLevelInputCalls(program)) {
    if (call.callee.type === "MemberExpression") acceptedInputCallees.add(call.callee.object);
    const declaration = declarationOf(call, kind);
    if (typeof declaration === "string") {
      issues.push(issueAt(call, declaration));
    } else if (params.some((item) => item.title === declaration.title)) {
      issues.push(issueAt(call, `input "${declaration.title}" is declared more than once`));
    } else {
      params.push(declaration);
    }
  }
  return { params, issues, acceptedInputCallees };
}
