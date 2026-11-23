import type { Node } from "@babel/types";

import type { ScriptIssue } from "../signal/scriptError";

// 脚本 AST 的通用工具（Babel AST，带 TypeScript 节点）：遍历子节点、取位置。校验 / 参数提取 / 类型擦除共用。

export type { Node };

/** 不是子节点的键（位置、注释、解析器附加信息）。 */
const NON_CHILD_KEYS = new Set([
  "loc",
  "start",
  "end",
  "range",
  "extra",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);

/** 类型位置的键：里面只有类型，转译时整段抹掉，校验时不进去（`let t: Date` 不算用到 `Date`）。 */
export const TYPE_KEYS = new Set([
  "typeAnnotation",
  "returnType",
  "typeParameters",
  "typeArguments",
  "superTypeParameters",
]);

export function isNode(value: unknown): value is Node {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

/** 逐个子节点回调（含数组里的），`key` 是它在父节点上的键。 */
export function forEachChild(node: Node, visit: (child: Node, key: string) => void): void {
  for (const [key, value] of Object.entries(node)) {
    if (NON_CHILD_KEYS.has(key)) continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) visit(item, key);
    } else if (isNode(value)) {
      visit(value, key);
    }
  }
}

/** 字面量字符串（`"x"`、不带插值的模板字符串）的值；别的节点 → null。 */
export function staticString(node: Node | undefined): string | null {
  if (node?.type === "StringLiteral") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

/** 节点起点 → 1 起的行列号。 */
export function issueAt(node: Node, message: string): ScriptIssue {
  const start = node.loc?.start;
  return { line: start?.line ?? 1, column: (start?.column ?? 0) + 1, message };
}

export function startOf(node: Node): number {
  return node.start ?? 0;
}

export function endOf(node: Node): number {
  return node.end ?? 0;
}
