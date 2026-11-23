/**
 * 动作表单里的数值字段（SIG-210 / SIG-212）：字段名 ↔ 动作里的路径。编辑（`setActionNumber`）、问题挂回（`issues.ts`）与投影
 * 共用这一张表。分批止盈的两个字段按档位下标定位。
 */

export type ActionNumberField =
  | "size"
  | "limitPrice"
  | "triggerPrice"
  | "stopLoss"
  | "takeProfit"
  | "tierLevel"
  | "tierQty"
  | "trailingDistance"
  | "trailingActivation"
  | "maxAdds"
  | "reducePercent"
  | "moveStop"
  | "moveTakeProfit";

/** 问题能挂到的动作字段：数值字段之外还有方向、仓位、离场单整体、分批止盈整体等。 */
export type ActionField =
  | ActionNumberField
  | "kind"
  | "direction"
  | "entryId"
  | "sizeKind"
  | "exit"
  | "stopReference"
  | "takeProfitTiers"
  | "trailingStop"
  | "notify";

type Segment = string | number;

/** 数值字段在动作里的路径（到 `value` / `qtyPercent` / `maxAdds` / `percent` 本身）。 */
export function actionNumberPath(field: ActionNumberField, tier = 0): readonly Segment[] {
  switch (field) {
    case "size":
      return ["size", "value"];
    case "limitPrice":
    case "triggerPrice":
      return [field, "value"];
    case "stopLoss":
    case "takeProfit":
      return ["exit", field, "value"];
    case "tierLevel":
      return ["exit", "takeProfitTiers", tier, "level", "value"];
    case "tierQty":
      return ["exit", "takeProfitTiers", tier, "qtyPercent"];
    case "trailingDistance":
      return ["exit", "trailingStop", "distance", "value"];
    case "trailingActivation":
      return ["exit", "trailingStop", "activationPrice", "value"];
    case "maxAdds":
      return ["maxAdds"];
    case "reducePercent":
      return ["percent"];
    case "moveStop":
    case "moveTakeProfit":
      return ["to", "value"];
  }
}

/** 动作里的路径（问题的 `path` 去掉规则前缀之后）→ 表单字段与档位。认不出的给 null。 */
export function actionFieldOf(
  kind: unknown,
  path: readonly Segment[],
): { readonly field: ActionField; readonly tier?: number } | null {
  const [first, second, third, fourth] = path;
  switch (first) {
    case undefined:
      return null;
    case "kind":
    case "direction":
    case "entryId":
    case "notify":
    case "limitPrice":
    case "triggerPrice":
    case "maxAdds":
      return { field: first };
    case "size":
      return { field: second === "kind" ? "sizeKind" : "size" };
    case "percent":
      return { field: "reducePercent" };
    case "to":
      return { field: kind === "moveTakeProfit" ? "moveTakeProfit" : "moveStop" };
    case "exit":
      break;
    default:
      return null;
  }
  switch (second) {
    case "stopLoss":
      return { field: third === "reference" ? "stopReference" : "stopLoss" };
    case "takeProfit":
      return { field: "takeProfit" };
    case "takeProfitTiers":
      return typeof third === "number"
        ? { field: fourth === "qtyPercent" ? "tierQty" : "tierLevel", tier: third }
        : { field: "takeProfitTiers" };
    case "trailingStop":
      return third === "distance"
        ? { field: "trailingDistance" }
        : third === "activationPrice"
          ? { field: "trailingActivation" }
          : { field: "trailingStop" };
    default:
      return { field: "exit" };
  }
}

export function getIn(value: unknown, path: readonly Segment[]): unknown {
  let node = value;
  for (const segment of path) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<Segment, unknown>)[segment];
  }
  return node;
}

/** 按路径改一个值；路径上缺对象时原样返回（不凭空造出离场单之类的结构）。 */
export function setIn<T>(value: T, path: readonly Segment[], next: unknown): T {
  const [head, ...rest] = path;
  if (head === undefined) return next as T;
  if (Array.isArray(value)) {
    if (typeof head !== "number" || head >= value.length) return value;
    return value.map((item: unknown, index) =>
      index === head ? setIn(item, rest, next) : item,
    ) as T;
  }
  if (typeof value !== "object" || value === null) return value;
  const record = value as Record<Segment, unknown>;
  if (rest.length > 0 && (typeof record[head] !== "object" || record[head] === null)) return value;
  return { ...record, [head]: setIn(record[head], rest, next) } as T;
}
