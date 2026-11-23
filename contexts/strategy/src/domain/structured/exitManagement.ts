import type {
  StructuredAction,
  StructuredExitManagementAction,
  StructuredNumericValue,
  StructuredStrategyDefinition,
} from "./definition";

// 离场单管理规则组（SIG-199，spec §14.3 / §14.4）：和进出场规则各自从上往下取第一条成立的执行，互不影响。动作编译成
// `strategy.adjust_exits`（DSL 4），价位相对持仓均价，`profit` / `loss` 按仓位方向落到有利 / 不利一侧；空仓时不调用（持仓均价
// 为 0，没有可调整的离场单）。止损只收紧、会立即触发的价位不动，规则见 `signal/adjustExits.ts`。

type ExitManagementRule = NonNullable<
  StructuredStrategyDefinition["rules"]["exitManagement"]
>[number];

const AVERAGE_PRICE_EXPRESSION = "strategy.position_avg_price";
/** 多头 1、空头 −1。 */
const DIRECTION_EXPRESSION = "Math.sign(strategy.position_size)";

/** 「Gain since entry」观察点：多头按现价相对持仓均价的涨幅、空头按跌幅（%）；空仓为 NaN，引用它的条件为未知。 */
export const GAIN_SINCE_ENTRY_EXPRESSION = `strategy.position_size === 0 ? NaN : (close.at(0) / ${AVERAGE_PRICE_EXPRESSION} - 1) * ${DIRECTION_EXPRESSION} * 100`;

/** 启用的离场单管理规则，按优先级。 */
export function enabledExitManagementRules(
  definition: StructuredStrategyDefinition,
): readonly ExitManagementRule[] {
  return (definition.rules.exitManagement ?? []).filter(({ enabled }) => enabled !== false);
}

/**
 * 有离场单管理规则时，开仓动作在自己开出的同方向仓位还在时什么都不做：V1 的开仓动作每次成立都按持仓均价重挂离场单，会把
 * 管理规则挪过的止损 / 止盈放回原位（例如浮盈回落、「移到保本」不再成立的那一根）。只挡同方向：多空共用一个 entry id 时，
 * 反方向的开仓照常反手。只有开仓动作才包一层，其余动作原样。
 */
export function openOnlyWithoutOwnPosition(
  action: StructuredAction,
  lines: readonly string[],
): string[] {
  if (action.kind !== "open") return [...lines];
  const sameDirection = `strategy.position_size ${action.direction === "long" ? ">" : "<"} 0`;
  return [
    `if (!(strategy.position_entry_id === ${JSON.stringify(action.entryId)} && ${sameDirection})) {`,
    ...lines.map((line) => `  ${line}`),
    "}",
  ];
}

/** 相对持仓均价、向有利（`+1`）或不利（`-1`）一侧偏 `value`% 的价位。 */
function fromAverage(value: string, side: 1 | -1): string {
  return `${AVERAGE_PRICE_EXPRESSION} * (1 ${side === 1 ? "+" : "-"} ${DIRECTION_EXPRESSION} * ${value} / 100)`;
}

export function exitManagementLines(
  action: StructuredExitManagementAction,
  numeric: (value: StructuredNumericValue) => string,
): string[] {
  let target: string;
  if (action.kind === "moveTakeProfit") {
    target = `limit: ${fromAverage(numeric(action.to.value), 1)}`;
  } else if (action.to.kind === "breakeven") {
    target = `stop: ${AVERAGE_PRICE_EXPRESSION}`;
  } else {
    target = `stop: ${fromAverage(numeric(action.to.value), action.to.side === "profit" ? 1 : -1)}`;
  }
  return [`if (strategy.position_size !== 0) strategy.adjust_exits({ ${target} });`];
}
