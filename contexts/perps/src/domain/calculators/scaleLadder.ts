/**
 * scaleLadder —— Scale 分批单阶梯派生（纯函数，下单面板 LADDER 摘要 + 提交路径共用）。
 *
 * Scale 把「总量在 [Start, End] 价格区间铺 N 个 limit 子单」翻成具体阶梯。
 * **HL 无原生 scale action**——它是前端糖：N 个带 cloid 的真 limit 子单，一次签名走
 * `order({orders:[...N], grouping:"na"})`（见 CONTEXT「Scale 阶梯调度」词条）。
 *
 * 价格分布：步长 = (End − Start)/(N − 1)，第 i 单价 = Start + step·i（i=0..N−1，端点含 Start 与 End）；
 * 步长有符号（End<Start 时阶梯下行，买单常用），不强制方向。
 * **逐腿舍入 side-aware（buy → floor / sell → ceil），首末腿直接锚回 Start / End**——腿价会真挂
 * 上链，属「协议量化」门（ADR-0134 决策 1），故 `side` 是 ladder 的必填输入（见
 * `computeScaleLadderShape` 内注释）。
 *
 * **Size Skew 公式 = 末单/首单的大小比，中间线性插值**：weight_i = 1 + (skew−1)·i/(N−1)，
 * 第 i 单量 = 总量 · weight_i / Σweight。skew=1 即全等分。
 * ✅ 已 testnet 实测核对（2026-06-20，`.scratch/scale-order/SKEW-SPIKE.md` FINDINGS）：
 * 官方 N=3/skew=2/总量 0.06 实挂 openOrders = 0.0133 / 0.02 / 0.0266 @ 2500/2750/3000，
 * 与本函数逐位一致——线性插值、末/首=skew、端点含 Start/End、floor-to-lot 舍入全部吻合。
 *
 * 子单价格 / 数量经 `PerpMarket.format*` 对齐 HL tick/lot（提交就绪），摘要与提交同源一份，
 * 杜绝公式分叉。全程 BigNumber。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";
import { SCALE_MAX_ORDERS, SCALE_MAX_SIZE_SKEW } from "@sigla/trading-kernel";

import { MIN_NOTIONAL_USDC, type PerpMarket } from "../entities/PerpMarket";
import type { Side } from "./marketOrder";

/** 子单数下限：N≥2（N=1 退化成单 limit，不成其为 scale）。 */
export const SCALE_MIN_ORDERS = 2;
/** Size Skew 默认值：1.0（全等分）。 */
export const SCALE_DEFAULT_SKEW = "1";

export interface ScaleLadderInput {
  /** 本条阶梯的下单方向——逐腿价按它 side-aware 规整（ADR-0134 决策 1）。 */
  readonly side: Side;
  /** 区间起价（串型，NaN-prone）。 */
  readonly startPrice: string;
  /** 区间止价。 */
  readonly endPrice: string;
  /** 子单数 N（串型整数，NaN-prone）。 */
  readonly totalOrders: string;
  /** Size Skew（末/首大小比，串型，默认 "1"）。 */
  readonly sizeSkew: string;
  /** 分批总量（base coin 数量，已由调用方经 resolveOrderSize 解析）。 */
  readonly totalSize: string;
}

export type ScaleValueBudgetInput = Omit<ScaleLadderInput, "totalSize"> & {
  /** 整条阶梯的 quote 名义额预算。 */
  readonly totalValue: string;
};

/** 单个子单（价格 / 数量均已对齐 HL tick/lot 的 BigNumber）。 */
export interface ScaleSuborder {
  readonly price: BigNumber;
  readonly size: BigNumber;
}

export interface ScaleLadder {
  /** 结构合法性：N≥2 & start>0 & end>0 & 总量>0 & skew>0。同价端点合法。 */
  readonly valid: boolean;
  /** 子单数 N（非法时 0）。 */
  readonly numberOfOrders: number;
  /** 价格步长 = (End−Start)/(N−1)，有符号（非法时 0）。 */
  readonly priceStep: BigNumber;
  /** N 个子单（price/size 已对齐，非法时空）。 */
  readonly suborders: ReadonlyArray<ScaleSuborder>;
  /** 逐腿合法价 × 逐腿舍入数量之和（非法时 0）。 */
  readonly totalNotional: BigNumber;
  /** 是否有子单量 ≤ 0 或名义价值 < $10（HL 协议最小订单金额）。 */
  readonly belowMinNotional: boolean;
  /** 结构非法字段；草稿评估据此归属 blocker，避免与 ladder 语义分叉。 */
  readonly invalidFields: ReadonlyArray<ScaleLadderInvalidField>;
}

export type ScaleLadderInvalidField = "range" | "orders" | "sizeSkew" | "totalSize";

/** 串型整数 → 正整数（空 / 非数字 / <1 / 超 `SCALE_MAX_ORDERS` 按 0；纵深防御，避免巨型数组）。 */
function toPositiveInt(raw: string): number {
  if (!/^\d+$/.test(raw)) return 0;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 && n <= SCALE_MAX_ORDERS ? n : 0;
}

interface ScaleLadderShape {
  readonly valid: boolean;
  readonly numberOfOrders: number;
  readonly priceStep: BigNumber;
  readonly prices: ReadonlyArray<BigNumber>;
  readonly weights: ReadonlyArray<BigNumber>;
  readonly totalWeight: BigNumber;
  readonly invalidFields: ReadonlyArray<ScaleLadderInvalidField>;
}

function computeScaleLadderShape(
  input: Omit<ScaleLadderInput, "totalSize">,
  market: PerpMarket,
): ScaleLadderShape {
  const numberOfOrders = toPositiveInt(input.totalOrders);
  const start = safeBN(input.startPrice);
  const end = safeBN(input.endPrice);
  const skew = safeBN(input.sizeSkew);
  const invalidFields: ScaleLadderInvalidField[] = [];
  if (numberOfOrders < SCALE_MIN_ORDERS) invalidFields.push("orders");
  if (
    !start.gt(0) ||
    !end.gt(0) ||
    !market.isValidPriceTick(input.startPrice) ||
    !market.isValidPriceTick(input.endPrice)
  ) {
    invalidFields.push("range");
  }
  if (!skew.gt(0) || skew.gt(SCALE_MAX_SIZE_SKEW)) invalidFields.push("sizeSkew");
  if (invalidFields.length > 0) {
    return {
      valid: false,
      numberOfOrders: 0,
      priceStep: new BigNumber(0),
      prices: [],
      weights: [],
      totalWeight: new BigNumber(0),
      invalidFields,
    };
  }

  const lastIndex = numberOfOrders - 1;
  const priceStep = end.minus(start).div(lastIndex);
  const weights = Array.from({ length: numberOfOrders }, (_, index) =>
    skew.minus(1).times(index).div(lastIndex).plus(1),
  );
  const prices = weights.map((_, index) => {
    // 端点锚定：首末腿恒等于用户输入的 Start / End。两者在输入接纳阶段已过 tick 校验，
    // 格式化对它们是恒等变换；显式取用是为了让「端点含 Start 与 End」从巧合变成不变量——
    // 靠 `start + step·(N−1)` 推末腿会吃 BigNumber 20 位小数残差（100/3 × 3 = 99.999…99）。
    const raw =
      index === 0 ? start : index === lastIndex ? end : start.plus(priceStep.times(index));
    // 逐腿按 side 规整到 HL 合法价：腿价会真挂上链 ⇒ 归「协议量化」门，判据是规整本身不得损害
    // 用户（buy 不比意图贵 / sell 不比意图便宜），不是与官方前端逐位对齐——ADR-0134 决策 1 明确
    // 否决「拿官方前端的裁量当写路径方向的判官」。代价已知：中间腿不再等于官方的就近舍入价
    //（HL testnet 2026-09-17，Start 2500 / End 2501 / N 5 / 总量 0.5，官方订单价值 1,250.26），
    // 差额方向恒对用户有利。首末腿锚回 Start / End（已过 tick 校验，规整对它们是恒等变换）。
    return safeBN(market.roundToValidTick(raw, input.side));
  });
  const totalWeight = weights.reduce((total, weight) => total.plus(weight), new BigNumber(0));
  return {
    valid: true,
    numberOfOrders,
    priceStep,
    prices,
    weights,
    totalWeight,
    invalidFields,
  };
}

function scaleWeightedAveragePrice(shape: ScaleLadderShape): BigNumber {
  const weightedPriceTotal = shape.prices.reduce(
    (total, price, index) => total.plus(price.times(shape.weights[index] as BigNumber)),
    new BigNumber(0),
  );
  return weightedPriceTotal.div(shape.totalWeight);
}

/**
 * Scale 参考价 = 逐腿合法价按 Size Skew 加权的均价（Σ legPx·weight / Σweight）。
 * 权重比例与总量无关，故参考价不依赖 size，可直接喂 Max 的被动侧换算而不循环依赖；
 * 阶梯结构非法（N<2 / 端点非法 / skew≤0）时为 null，调用方退回 mark 口径。
 */
export function resolveScaleReferencePrice(
  input: Omit<ScaleLadderInput, "totalSize">,
  market: PerpMarket,
): BigNumber | null {
  const shape = computeScaleLadderShape(input, market);
  return shape.valid ? scaleWeightedAveragePrice(shape) : null;
}

/**
 * 将整条 Scale 的 quote 预算解析为 canonical base 总量。
 * 价格先按市场 tick 格式化，再以 Size Skew 权重求加权均价；最终总量按市场 lot 向下对齐，
 * 保证后续逐腿 floor 后的真实总名义额不会超过预算。
 */
export function resolveScaleTotalSizeFromValue(
  input: ScaleValueBudgetInput,
  market: PerpMarket,
): BigNumber {
  const totalValue = safeBN(input.totalValue);
  const shape = computeScaleLadderShape(input, market);
  if (!shape.valid || !totalValue.gt(0)) {
    return new BigNumber(0);
  }

  return market.roundSizeToLot(totalValue.div(scaleWeightedAveragePrice(shape)));
}

/**
 * 派生 Scale 阶梯（价格均匀步进 + skew 加权数量），价格/数量对齐 HL tick/lot。
 * 结构非法（N<2 / 端点≤0 / 总量≤0 / skew≤0）时 valid=false，下游摘要各行显 —。
 */
export function computeScaleLadder(input: ScaleLadderInput, market: PerpMarket): ScaleLadder {
  const totalSize = safeBN(input.totalSize);
  const shape = computeScaleLadderShape(input, market);
  const invalidFields = [...shape.invalidFields];
  if (!totalSize.gt(0)) invalidFields.push("totalSize");
  const valid = invalidFields.length === 0;

  if (!valid) {
    return {
      valid: false,
      numberOfOrders: 0,
      priceStep: new BigNumber(0),
      suborders: [],
      totalNotional: new BigNumber(0),
      belowMinNotional: false,
      invalidFields,
    };
  }

  // 价格步长 = (End−Start)/(N−1)，有符号（End<Start → 负，阶梯下行）。
  const suborders: ScaleSuborder[] = [];
  let totalNotional = new BigNumber(0);
  let belowMinNotional = false;
  for (let i = 0; i < shape.numberOfOrders; i++) {
    const price = shape.prices[i] as BigNumber;
    // 数量按权重分配后对齐 HL lot（roundSizeToLot 允许 0，不抛——sub-lot 子单为 0）。
    const rawSize = totalSize.times(shape.weights[i] as BigNumber).div(shape.totalWeight);
    const size = market.roundSizeToLot(rawSize);
    suborders.push({ price, size });
    // 名义价值 = price × size；< $10 标记，交由草稿评估统一阻断。
    const notional = price.times(size);
    totalNotional = totalNotional.plus(notional);
    // 0 量腿（被 lot 截成 0）同样判 below-min：否则全 0 阶梯显示 `0.00` 却无 blocker（SIGLA-1127）。
    if (size.lte(0) || notional.lt(MIN_NOTIONAL_USDC)) {
      belowMinNotional = true;
    }
  }

  return {
    valid,
    numberOfOrders: shape.numberOfOrders,
    priceStep: shape.priceStep,
    suborders,
    totalNotional,
    belowMinNotional,
    invalidFields,
  };
}
