import type { z } from "zod";

/**
 * schema 形态检查（ADR-0319 §4 的机检）：「严格」的客户端输入根是 strict object（描述符构造时查，只看根，零遍历）；「宽进」的
 * schema 里没有 strict object（要遍历整棵树，首次使用 / `contractProblems` 时查，见 `shapes.ts`）。只读 zod 4 的
 * `_zod.def`，不改 schema。
 */

type Def = Readonly<Record<string, unknown>> & { readonly type: string };

function defOf(schema: z.ZodType): Def {
  return schema._zod.def as unknown as Def;
}

function isSchema(value: unknown): value is z.ZodType {
  return typeof value === "object" && value !== null && "_zod" in value;
}

/** `z.strictObject(...)` / `.strict()`：catchall 为 never。 */
export function isStrictObject(schema: z.ZodType): boolean {
  const def = defOf(schema);
  if (def.type !== "object") return false;
  const catchall = def["catchall"];
  return isSchema(catchall) && defOf(catchall).type === "never";
}

/** def 里装子 schema 的字段（wrapper / 集合 / 组合 / 管道）；对象的 `shape` 与联合的 `options` 另算。 */
const CHILD_KEYS = [
  "innerType",
  "element",
  "keyType",
  "valueType",
  "rest",
  "in",
  "out",
  "left",
  "right",
  "catchall",
] as const;

/**
 * 找出 schema 树里第一个 strict object 的位置（`<root>` / `.items[]` / `.query.limit`），没有 → null。
 * 递归进对象字段、数组元素、元组、联合、记录、可选 / 可空 / 默认值包装、管道、`z.lazy`（按 schema 实例去重防环）。
 */
export function findStrictObject(schema: z.ZodType): string | null {
  const seen = new Set<z.ZodType>();
  const visit = (node: z.ZodType, at: string): string | null => {
    if (seen.has(node)) return null;
    seen.add(node);
    if (isStrictObject(node)) return at || "<root>";
    const def = defOf(node);
    const shape = def["shape"];
    if (def.type === "object" && typeof shape === "object" && shape !== null) {
      for (const [key, child] of Object.entries(shape)) {
        if (!isSchema(child)) continue;
        const hit = visit(child, `${at}.${key}`);
        if (hit !== null) return hit;
      }
    }
    for (const key of ["options", "items"] as const) {
      const list = def[key];
      if (!Array.isArray(list)) continue;
      for (const [index, child] of list.entries()) {
        if (!isSchema(child)) continue;
        const hit = visit(child, `${at}[${index}]`);
        if (hit !== null) return hit;
      }
    }
    for (const key of CHILD_KEYS) {
      const child = def[key];
      if (!isSchema(child)) continue;
      const hit = visit(child, key === "element" ? `${at}[]` : at);
      if (hit !== null) return hit;
    }
    const getter = def["getter"];
    if (def.type === "lazy" && typeof getter === "function") {
      const child: unknown = (getter as () => unknown)();
      if (isSchema(child)) return visit(child, at);
    }
    return null;
  };
  return visit(schema, "");
}

/** 契约定义的违约：描述符写错了（不是运行期数据错），在构造期、首次使用或契约单测时就炸。 */
export class ContractDefinitionError extends Error {
  override readonly name = "ContractDefinitionError";
}

export function objectShapeKeys(schema: z.ZodType): readonly string[] | null {
  const def = defOf(schema);
  const shape = def["shape"];
  return def.type === "object" && typeof shape === "object" && shape !== null
    ? Object.keys(shape)
    : null;
}
