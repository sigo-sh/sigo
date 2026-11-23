import BigNumber from "bignumber.js";

import { toLedger } from "../ledger/bridge";
import type { Direction, ExitIntent } from "../signal/dsl";

interface Tier {
  readonly index: number;
  readonly price: string;
  readonly weight: string;
  readonly size: string;
}

export interface TakeProfitPlan {
  readonly id: string;
  readonly entryTime: number;
  readonly positionSize: string;
  readonly reserve: string;
  readonly tiers: readonly Tier[];
}

/** 同一仓位只挂一组分批止盈，脚本给出多个声明时按声明 ID 选定。 */
export function tieredExitOf(
  exits: readonly ExitIntent[],
  entryId: string,
): ExitIntent | undefined {
  return exits
    .filter((exit) => exit.fromEntry === entryId && exit.takeProfitTiers !== undefined)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
}

export function planTakeProfitTiers(
  position: { readonly size: string; readonly entryTime: number; readonly direction: Direction },
  declaration: ExitIntent | undefined,
  previous: TakeProfitPlan | undefined,
  szDecimals: number,
): TakeProfitPlan | undefined {
  if (declaration?.takeProfitTiers === undefined) return undefined;
  const samePlan = previous?.id === declaration.id && previous.entryTime === position.entryTime;
  if (samePlan && previous.positionSize === position.size) return previous;
  const long = position.direction === "long";
  const tiers = samePlan
    ? previous.tiers
    : declaration.takeProfitTiers
        .map((tier, index) => ({
          index,
          price: toLedger(tier.limit, {
            kind: "price",
            side: long ? "sell" : "buy",
            szDecimals,
          }).toFixed(),
          weight: new BigNumber(tier.qty_percent).toFixed(),
          size: "0",
        }))
        .sort(
          (a, b) =>
            new BigNumber(long ? a.price : b.price).comparedTo(long ? b.price : a.price) ?? 0,
        );
  const reserve = samePlan
    ? previous.reserve
    : new BigNumber(100).minus(BigNumber.sum(...tiers.map((tier) => tier.weight))).toFixed();
  const remaining = tiers.filter((tier) => new BigNumber(tier.weight).gt(0));
  const total = BigNumber.sum(reserve, ...remaining.map((tier) => tier.weight));
  const last = remaining.at(-1);
  const size = new BigNumber(position.size);
  let unallocated = size;
  return {
    id: declaration.id,
    entryTime: position.entryTime,
    positionSize: position.size,
    reserve,
    tiers: tiers.map((tier) => {
      if (new BigNumber(tier.weight).isZero()) return { ...tier, size: "0" };
      const quantity =
        tier === last && reserve === "0"
          ? unallocated
          : size
              .shiftedBy(szDecimals)
              .times(tier.weight)
              .dividedToIntegerBy(total)
              .shiftedBy(-szDecimals);
      unallocated = unallocated.minus(quantity);
      return { ...tier, size: quantity.toFixed() };
    }),
  };
}

/** HL 在 TP 触发时检查最小名义（见 SIG-208 testnet）。低于门槛的档保留在仓位中，加减仓后可重新定量。 */
export function executableTakeProfitTiers(plan: TakeProfitPlan): readonly Tier[] {
  return plan.tiers.filter((tier) => new BigNumber(tier.size).times(tier.price).gte(10));
}

/** 同一档自己的成交只扣该档数量和剩余权重，下一档继续使用原来的挂单量。 */
export function bookTakeProfitTier(
  plan: TakeProfitPlan,
  index: number,
  filled: BigNumber,
): TakeProfitPlan {
  const settled = plan.tiers.find((tier) => tier.index === index);
  if (settled === undefined || settled.size === "0") return plan;
  const size = new BigNumber(settled.size);
  const credited = BigNumber.min(size, filled);
  const remaining = size.minus(credited);
  return {
    ...plan,
    // 撤换旧档时它仍可能按旧数量成交，超出新档量的部分下轮用真实仓位重分。
    positionSize: new BigNumber(plan.positionSize).minus(credited).toFixed(),
    tiers: plan.tiers.map((tier) => {
      if (tier !== settled) return tier;
      return {
        ...tier,
        size: remaining.toFixed(),
        weight: new BigNumber(tier.weight).times(remaining).dividedBy(size).toFixed(),
      };
    }),
  };
}
