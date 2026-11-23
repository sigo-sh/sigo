import BigNumber from "bignumber.js";

import { ObservationRef, Operand } from "./definition";
import {
  array,
  MAX_ADDS,
  PERCENT_PARAMETER,
  POSITIVE,
  record,
  REDUCE_PERCENT,
  REDUCE_PERCENT_PARAMETER,
  RISK_PERCENT,
  SUBTRACTIVE_PERCENT,
  SUBTRACTIVE_PERCENT_PARAMETER,
  type Path,
  type ValidationScope,
} from "./validationScope";

// 结构化定义里规则的检查：ID 不重复、条件引用的观察点与参数、动作的价位与仓位取值。形状问题已由 zod 记下，这里只查仍可定位的。

function level(scope: ValidationScope, input: unknown, path: Path, subtractive = false): void {
  const value = record(input);
  const kind = value["kind"];
  const valuePath = [...path, "value"];
  if (kind === "price") scope.numeric(value["value"], valuePath, POSITIVE);
  if (kind === "percent") {
    scope.numeric(
      value["value"],
      valuePath,
      subtractive ? SUBTRACTIVE_PERCENT : POSITIVE,
      subtractive ? SUBTRACTIVE_PERCENT_PARAMETER : PERCENT_PARAMETER,
    );
  }
}

/** 开仓动作的 entry ID → 有没有带止损：加仓 / 减仓（SIG-205）按它认仓位，按风险加仓要这笔仓位有止损。 */
type OpenedWithStopLoss = ReadonlyMap<string, boolean>;

function openedWithStopLoss(rows: readonly unknown[]): OpenedWithStopLoss {
  const opened = new Map<string, boolean>();
  for (const row of rows) {
    const opening = record(record(row)["action"]);
    const entryId = opening["entryId"];
    if (opening["kind"] !== "open" || typeof entryId !== "string") continue;
    const stopped = record(opening["exit"])["stopLoss"] !== undefined;
    opened.set(entryId, (opened.get(entryId) ?? false) || stopped);
  }
  return opened;
}

/** 加仓 / 减仓（SIG-205）：指向某个开仓动作的 entry ID；加仓数量同开仓，减仓百分比在 (0, 100]。 */
function scaling(
  scope: ValidationScope,
  value: Record<string, unknown>,
  path: Path,
  opened: OpenedWithStopLoss,
): void {
  const entryId = value["entryId"];
  if (typeof entryId === "string" && !opened.has(entryId)) {
    scope.report(
      "unknown_entry",
      [...path, "entryId"],
      `No open action uses entry ID "${entryId}"`,
    );
  }
  if (value["kind"] === "reduce") {
    scope.numeric(value["percent"], [...path, "percent"], REDUCE_PERCENT, REDUCE_PERCENT_PARAMETER);
    return;
  }
  const size = record(value["size"]);
  scope.numeric(
    size["value"],
    [...path, "size", "value"],
    size["kind"] === "risk" ? RISK_PERCENT : POSITIVE,
  );
  scope.numeric(value["maxAdds"], [...path, "maxAdds"], MAX_ADDS);
  if (size["kind"] === "risk" && typeof entryId === "string" && opened.get(entryId) === false) {
    scope.report(
      "risk_requires_stop_loss",
      [...path, "size", "kind"],
      `Risk sizing adds against the position's stop loss; give the open action for "${entryId}" an exit.stopLoss`,
    );
  }
}

function action(
  scope: ValidationScope,
  input: unknown,
  path: Path,
  opened: OpenedWithStopLoss,
): void {
  const value = record(input);
  if (value["kind"] === "add" || value["kind"] === "reduce") {
    scaling(scope, value, path, opened);
    return;
  }
  if (value["kind"] !== "open") return;
  const long = value["direction"] === "long";
  const short = value["direction"] === "short";
  const size = record(value["size"]);
  scope.numeric(
    size["value"],
    [...path, "size", "value"],
    size["kind"] === "risk" ? RISK_PERCENT : POSITIVE,
  );
  level(scope, value["limitPrice"], [...path, "limitPrice"], long);
  level(scope, value["triggerPrice"], [...path, "triggerPrice"], short);
  const exit = record(value["exit"]);
  const stopLoss = record(exit["stopLoss"]);
  if (
    stopLoss["kind"] === "percent" &&
    stopLoss["reference"] === "signalClose" &&
    (value["limitPrice"] !== undefined || value["triggerPrice"] !== undefined)
  ) {
    scope.report(
      "incompatible_stop_reference",
      [...path, "exit", "stopLoss", "reference"],
      'Stop loss reference "signalClose" requires a market entry. Remove limitPrice and triggerPrice, or omit reference.',
    );
  }
  if (size["kind"] === "risk" && exit["stopLoss"] === undefined) {
    scope.report(
      "risk_requires_stop_loss",
      [...path, "exit", "stopLoss"],
      "Risk sizing requires a stop loss",
    );
  }
  // 形状不合格的离场单已经有错误，只有确实给了离场单对象才检查有无价位。
  if (
    typeof exit["id"] === "string" &&
    exit["stopLoss"] === undefined &&
    exit["takeProfit"] === undefined &&
    exit["takeProfitTiers"] === undefined &&
    exit["trailingStop"] === undefined
  ) {
    scope.report(
      "empty_exit",
      [...path, "exit"],
      "Give a stop loss, take profit, or trailing stop",
    );
  }
  level(scope, exit["stopLoss"], [...path, "exit", "stopLoss"], long);
  level(scope, exit["takeProfit"], [...path, "exit", "takeProfit"], short);
  const tiers = array(exit["takeProfitTiers"]);
  const tierPath = [...path, "exit", "takeProfitTiers"];
  if (tiers.length > 0 && exit["takeProfit"] !== undefined)
    scope.report("conflicting_take_profit", tierPath, "Choose takeProfit or takeProfitTiers");
  let total = new BigNumber(0);
  tiers.forEach((item, index) => {
    const tier = record(item);
    level(scope, tier["level"], [...tierPath, index, "level"], short);
    if (typeof tier["qtyPercent"] === "number") total = total.plus(tier["qtyPercent"]);
  });
  if (total.gt(100))
    scope.report(
      "take_profit_tier_total",
      tierPath,
      "Take profit tiers cannot exceed 100% in total",
    );
  const trailing = record(exit["trailingStop"]);
  level(scope, trailing["distance"], [...path, "exit", "trailingStop", "distance"]);
  level(
    scope,
    trailing["activationPrice"],
    [...path, "exit", "trailingStop", "activationPrice"],
    short,
  );
}

function condition(scope: ValidationScope, value: unknown, path: Path, used: boolean): void {
  const raw = record(value);
  switch (raw["kind"]) {
    case "and":
    case "or":
      array(raw["conditions"]).forEach((child, index) =>
        condition(scope, child, [...path, "conditions", index], used),
      );
      return;
    case "not":
      condition(scope, raw["condition"], [...path, "condition"], used);
      return;
    case "true": {
      const ref = ObservationRef.safeParse(raw["observation"]);
      if (ref.success) scope.observationRef(ref.data, [...path, "observation"], "boolean", used);
      return;
    }
    case "compare":
    case "cross": {
      const left = ObservationRef.safeParse(raw["left"]);
      if (left.success) scope.observationRef(left.data, [...path, "left"], "number", used);
      const right = Operand.safeParse(raw["right"]);
      if (!right.success) return;
      if (right.data.kind === "observation") {
        scope.observationRef(right.data, [...path, "right"], "number", used);
      } else {
        scope.numeric(right.data, [...path, "right"]);
      }
    }
  }
}

/**
 * 两组规则逐条检查（进出场、离场单管理，SIG-199）：规则 ID 在两组之间也不能重复（问题只带 `ruleId`，两壳按它定位规则）。
 * 禁用的规则照样校验，但其中的跨币读数不计入上限（`used`）。
 */
export function checkRuleRows(scope: ValidationScope, rules: Record<string, unknown>): void {
  const ruleIds = new Set<string>();
  const entryRows = array(rules["entryExit"]);
  const opened = openedWithStopLoss(entryRows);
  const hasTieredExit = entryRows.some((row) => {
    const entry = record(record(row)["action"]);
    return entry["kind"] === "open" && array(record(entry["exit"])["takeProfitTiers"]).length > 0;
  });
  for (const group of ["entryExit", "exitManagement"] as const) {
    array(rules[group]).forEach((row, index) => {
      const path = ["rules", group, index];
      const rule = record(row);
      const id = rule["id"];
      if (typeof id === "string") {
        if (ruleIds.has(id))
          scope.report("duplicate_id", [...path, "id"], `Rule ID "${id}" is already used`);
        ruleIds.add(id);
      }
      condition(scope, rule["condition"], [...path, "condition"], rule["enabled"] !== false);
      // 离场单管理动作的百分比相对持仓均价、方向随仓位定，按「可能从均价扣减」限在 100% 以内
      if (group === "entryExit") action(scope, rule["action"], [...path, "action"], opened);
      else {
        const management = record(rule["action"]);
        if (hasTieredExit && management["kind"] === "moveTakeProfit")
          scope.report(
            "tiered_take_profit_not_adjustable",
            [...path, "action"],
            "Take profit tiers cannot be adjusted with moveTakeProfit",
          );
        level(scope, management["to"], [...path, "action", "to"], true);
      }
    });
  }
}
