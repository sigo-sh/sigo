import { sameEntryReversal, type Direction, type ExitIntent, type StrategyIntent } from "./dsl";

// `strategy.adjust_exits` 的信号层规则（DSL 4，SIG-199）：把「调整当前仓位的离场单」落成同 id、同 from_entry 的普通 `exit` 意图，
// 账本（回测 / 模拟按 id 重挂，追踪极值保留）与实盘（同一份声明重算仓位级止盈止损）都按已有的「同 id 再挂即更新价位」处理，
// 三种运行方式不需要新的成交口径。
// - 作用对象：挂在当前仓位上的离场单（账本给的视图），叠加本根先前发出的 `exit` / `cancel`（例如进出场规则刚重挂的那张）。
// - 止损只收紧：多头只上移、空头只下移，免得分档的「锁利」规则在回落时把止损放回去；离场单原本没有止损就补上。
// - 按本根收盘价会立即触发的价位不动（多头止损 ≥ 收盘、止盈 ≤ 收盘；空头相反）：回测会在下一根开盘就离场，实盘 Bot 会拒掉
//   `price_would_cross` 的仓位级止盈止损，两边对不上，所以三边一律不动。

export interface AdjustExitsRequest {
  readonly stop: number | null;
  readonly limit: number | null;
}

export interface AdjustExitsContext {
  readonly position: { readonly direction: Direction; readonly entryId: string } | null;
  /** 账本视图里挂在当前仓位上的离场单。 */
  readonly exits: readonly ExitIntent[];
  /** 本根求值到这里已发出的意图（按顺序）。 */
  readonly emitted: readonly StrategyIntent[];
  /** 本根收盘价（信号层）。 */
  readonly close: number;
}

/** 返回要发出的 `exit` 意图（只含价位真的变了的离场单）；空仓或没有离场单时为空。 */
export function adjustedExits(
  request: AdjustExitsRequest,
  context: AdjustExitsContext,
): ExitIntent[] {
  const { position, close } = context;
  if (position === null) return [];
  const current = new Map(
    context.exits
      .filter((exit) => exit.fromEntry === position.entryId)
      .map((exit) => [exit.id, exit]),
  );
  const reversal = sameEntryReversal(context.emitted, position);
  for (const intent of context.emitted) {
    if (intent.kind === "cancel") current.delete(intent.id);
    if (intent.kind !== "exit") continue;
    if (
      intent.adjusted !== true &&
      intent.takeProfitTiers !== undefined &&
      intent.fromEntry === reversal?.id
    )
      continue;
    if (intent.fromEntry === position.entryId) current.set(intent.id, intent);
    else current.delete(intent.id);
  }
  const long = position.direction === "long";
  const stopFires = (stop: number) => (long ? stop >= close : stop <= close);
  const limitFires = (limit: number) => (long ? limit <= close : limit >= close);
  const tighter = (stop: number, previous: number | null) =>
    previous === null || (long ? stop > previous : stop < previous);

  const adjusted: ExitIntent[] = [];
  for (const exit of current.values()) {
    const { stop, limit } = request;
    const nextStop =
      stop !== null && !stopFires(stop) && tighter(stop, exit.stop) ? stop : exit.stop;
    const nextLimit =
      limit !== null && exit.takeProfitTiers === undefined && !limitFires(limit)
        ? limit
        : exit.limit;
    if (nextStop === exit.stop && nextLimit === exit.limit) continue;
    adjusted.push({ ...exit, stop: nextStop, limit: nextLimit, adjusted: true });
  }
  return adjusted;
}
