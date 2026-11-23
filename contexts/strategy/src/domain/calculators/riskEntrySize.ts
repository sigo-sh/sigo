import BigNumber from "bignumber.js";

import { toLedger } from "../ledger/bridge";
import { entrySide, exitSide } from "../ledger/exitOrders";
import {
  evaluatedExitDeclarations,
  type EntryIntent,
  type ExitIntent,
  type StrategyIntent,
} from "../signal/dsl";

/** 用同方向最先触发的固定止损，并按离场单实际使用的 HL 价位计算距离。 */
function entryRiskDistance(
  entry: Pick<EntryIntent, "id" | "direction">,
  price: BigNumber,
  exits: Iterable<ExitIntent>,
  szDecimals: number,
): BigNumber | null {
  if (!price.isFinite() || price.lte(0)) return null;
  const side = exitSide(entry.direction);
  let nearest: BigNumber | null = null;
  for (const exit of exits) {
    if (exit.fromEntry !== entry.id || exit.stop === null) continue;
    const stop = toLedger(exit.stop, { kind: "price", side, szDecimals });
    const distance = side === "sell" ? price.minus(stop) : stop.minus(price);
    if (stop.lte(0) || distance.lte(0)) return null;
    nearest = nearest === null ? distance : BigNumber.min(nearest, distance);
  }
  return nearest;
}

/**
 * 加仓按风险定仓用的止损（SIG-205）：这笔仓位当前挂着的离场单，按本次求值的意图顺序依次叠上离场单与撤单（含同一次求值里离场单
 * 管理规则挪过的止损；先撤后按同 id 重挂的，留下重挂的那张），口径同 `signal/adjustExits.ts`。
 */
function exitsAfterEvaluation(
  positionExits: readonly ExitIntent[],
  intents: readonly StrategyIntent[],
): ExitIntent[] {
  const exits = new Map(positionExits.map((exit) => [exit.id, exit]));
  for (const intent of intents) {
    if (intent.kind === "cancel") exits.delete(intent.id);
    if (intent.kind === "exit") {
      exits.delete(intent.id);
      exits.set(intent.id, intent);
    }
  }
  return [...exits.values()];
}

/**
 * 固定同根声明与决策价，让盘中、下一根或重试的撮合都使用这一份基准。加仓（SIG-205）是市价，决策价取信号收盘价，止损取
 * `positionExits`（收盘求值时挂在这笔仓位上的离场单）经本次求值之后生效的那些。
 */
export function bindRiskEntries(
  intents: readonly StrategyIntent[],
  close: string,
  szDecimals: number,
  positionExits: readonly ExitIntent[] = [],
  reversingEntryId?: string,
): readonly StrategyIntent[] {
  if (
    !intents.some(
      (intent) => (intent.kind === "entry" || intent.kind === "add") && intent.qtyType === "risk",
    )
  ) {
    return intents;
  }
  const exits = evaluatedExitDeclarations(intents, reversingEntryId);
  return intents.map((intent) => {
    if (intent.kind === "add" && intent.qtyType === "risk") {
      const price = new BigNumber(close);
      const held = exitsAfterEvaluation(positionExits, intents);
      const distance = entryRiskDistance(intent, price, held, szDecimals);
      return distance === null
        ? intent
        : { ...intent, riskBasis: { price: price.toFixed(), distance: distance.toFixed() } };
    }
    if (intent.kind !== "entry" || intent.qtyType !== "risk") return intent;
    const price =
      intent.stop != null
        ? toLedger(intent.stop, { kind: "price", side: entrySide(intent.direction), szDecimals })
        : intent.limit === null
          ? new BigNumber(close)
          : toLedger(intent.limit, {
              kind: "price",
              side: entrySide(intent.direction),
              szDecimals,
            });
    const distance = entryRiskDistance(intent, price, exits.values(), szDecimals);
    return distance === null
      ? intent
      : { ...intent, riskBasis: { price: price.toFixed(), distance: distance.toFixed() } };
  });
}

/** `marginBase` = 购买力上限的基数：开仓是权益；加仓是本仓之外的可用保证金（SIG-205）。 */
export function riskEntrySize(
  intent: Pick<EntryIntent, "qty" | "riskBasis">,
  equity: BigNumber,
  leverage: BigNumber.Value,
  szDecimals: number,
  marginBase: BigNumber = equity,
): BigNumber | null {
  if (intent.riskBasis === undefined) return null;
  const { price, distance } = intent.riskBasis;
  const percent = toLedger(intent.qty, { kind: "amount" });
  // 直接取整数 lot，避免先除到有限小数位时进位、再向下取整多买一个 lot。
  const requestedLots = equity
    .times(percent)
    .shiftedBy(szDecimals - 2)
    .dividedToIntegerBy(distance);
  const affordableLots = BigNumber.max(0, marginBase)
    .times(leverage)
    .shiftedBy(szDecimals)
    .dividedToIntegerBy(price);
  return BigNumber.min(requestedLots, affordableLots).shiftedBy(-szDecimals);
}
