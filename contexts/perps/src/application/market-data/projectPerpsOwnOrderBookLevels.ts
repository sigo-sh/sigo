import BigNumber from "bignumber.js";

import type { Order } from "../../domain/entities/Order";

export interface PerpsOwnOrderBookLevel {
  readonly side: "bid" | "ask";
  readonly price: BigNumber;
}

export interface ProjectPerpsOwnOrderBookLevelsInput {
  readonly orders: ReadonlyArray<Order>;
  readonly coin: string;
  readonly groupingStep: BigNumber;
}

/** 把当前市场的普通 resting orders 投影到服务端 grouping 对应的买卖档位。 */
export function projectPerpsOwnOrderBookLevels({
  orders,
  coin,
  groupingStep,
}: ProjectPerpsOwnOrderBookLevelsInput): ReadonlyArray<PerpsOwnOrderBookLevel> {
  if (!groupingStep.isFinite() || !groupingStep.isGreaterThan(0)) return [];

  const seen = new Set<string>();
  const levels: PerpsOwnOrderBookLevel[] = [];
  for (const order of orders) {
    if (order.coin !== coin || order.isTrigger || !order.size.isGreaterThan(0)) continue;

    const side = order.isBuy ? "bid" : "ask";
    const bucketRounding = order.isBuy ? BigNumber.ROUND_FLOOR : BigNumber.ROUND_CEIL;
    const price = order.limitPrice
      .dividedBy(groupingStep)
      .integerValue(bucketRounding)
      .multipliedBy(groupingStep);
    if (!price.isFinite()) continue;

    // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 去重用 Set key，不是展示文本
    const key = `${side}:${price.toFixed()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    levels.push({ side, price });
  }
  return levels;
}

/** 用数值身份命中服务端档位，避免依赖价格字符串的尾零格式。 */
export function hasPerpsOwnOrderAtLevel(
  levels: ReadonlyArray<PerpsOwnOrderBookLevel>,
  side: "bid" | "ask",
  levelPrice: string,
): boolean {
  const price = new BigNumber(levelPrice);
  return (
    price.isFinite() && levels.some((level) => level.side === side && level.price.isEqualTo(price))
  );
}

/**
 * 盘口「自己挂单」标记：当前市场普通 resting orders 投影到服务端 grouping 档位，返回按档位命中的判定。
 * `input` 为 null（盘口未可渲染 / 挂单未就绪）⇒ 恒 false。
 */
export function perpsOwnOrderMarkers(
  input: ProjectPerpsOwnOrderBookLevelsInput | null,
): (side: "bid" | "ask", levelPrice: string) => boolean {
  const levels = input === null ? [] : projectPerpsOwnOrderBookLevels(input);
  return (side, levelPrice) => hasPerpsOwnOrderAtLevel(levels, side, levelPrice);
}
