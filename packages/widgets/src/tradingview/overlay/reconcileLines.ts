/**
 * 声明式叠加层 specs → 命令式增删改 ops 的纯 diff（按 id keying）。
 * widget 内的命令式 applier 消费 ops 调 TradingView vendor（create/setPrice/remove）；
 * 本函数不碰 vendor，可纯测（ADR-0017 Seam②，挂单线切片复用）。
 */

/** 任意带稳定 id 的叠加层 spec。 */
export interface LineSpec {
  readonly id: string;
}

export type LineOp<T extends LineSpec> =
  | { readonly type: "create"; readonly spec: T }
  | { readonly type: "update"; readonly id: string; readonly spec: T }
  | { readonly type: "remove"; readonly id: string };

/** 浅比较两个 spec（扁平的原语字段对象）。 */
function shallowEqual(a: LineSpec, b: LineSpec): boolean {
  const ar = a as unknown as Record<string, unknown>;
  const br = b as unknown as Record<string, unknown>;
  const ak = Object.keys(ar);
  if (ak.length !== Object.keys(br).length) return false;
  return ak.every((k) => ar[k] === br[k]);
}

/** prev → next 的 id-keyed diff。 */
export function reconcileLines<T extends LineSpec>(
  prev: ReadonlyArray<T>,
  next: ReadonlyArray<T>,
): ReadonlyArray<LineOp<T>> {
  const prevById = new Map(prev.map((s) => [s.id, s]));
  const nextIds = new Set(next.map((s) => s.id));
  const ops: LineOp<T>[] = [];

  for (const spec of next) {
    const before = prevById.get(spec.id);
    if (!before) ops.push({ type: "create", spec });
    else if (!shallowEqual(before, spec)) ops.push({ type: "update", id: spec.id, spec });
  }
  for (const spec of prev) {
    if (!nextIds.has(spec.id)) ops.push({ type: "remove", id: spec.id });
  }
  return ops;
}
