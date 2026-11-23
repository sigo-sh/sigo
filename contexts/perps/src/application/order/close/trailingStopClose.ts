/**
 * trailingStopClose —— 持仓行「Trailing」平仓单派生（SIGLA-541）。
 *
 * 与下单面的 Trailing Stop **共用同一个内核能力**：同一条 HL 原生 `trailingStop` action，
 * 只差两点——`reduceOnly` 由入口隐含恒 `true`（官方持仓弹窗没有 Reduce Only 勾选框）、
 * 方向由持仓派生（多仓 → 卖出平、空仓 → 买入平）。契约判官
 * `.scratch/hl-trailing-stop/FINDINGS.md`（SIGLA-540 实测变体 3：SOL **-0.1** 上点 Trailing
 * 发的是 `{isBuy:true, reduceOnly:true}`）。**不得另起一套 wire 映射**。
 *
 * 数量解析复用 `resolveCloseSize`（与弹窗展示、市价/限价平仓同源，天然把 Size 夹到当前可平
 * 持仓）；回撤解析复用 `resolveTrailingRetracement`（`%` 档 4 位小数上限、`USDC` 档裸价差）。
 * 全程 BigNumber / string，不经 number 中转。任一不变量不成立 → null，交 caller 守卫。
 */
import { safeBNNullable } from "@sigla/shared-kernel";

import { resolveTrailingRetracement } from "../../../domain/calculators/trailingStop";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import type { TrailingRetracementUnit } from "../../../domain/value-objects/trailingStop";
import { resolveCloseSize, type CloseAmount } from "../submit/OrderSubmission";

/**
 * 平仓命令那半（仓位 + 数量）——回撤 / 激活价属**草稿**，由写动作从同一份 draft 派生，
 * 免得壳同时传两套表示（勾没勾 vs 价是不是 null）而两者可以互相打架。
 */
export type TrailingStopCloseCommand = CloseAmount & {
  readonly position: Position;
  readonly market: PerpMarket;
};

export type TrailingStopClosePlan = TrailingStopCloseCommand & {
  /** 回撤数值（用户手填串，NaN-prone）。 */
  readonly retracement: string;
  /** 回撤单位档：`%` / `USDC`（→ wire 的 `retracement.pct` / `.px`）。 */
  readonly retracementUnit: TrailingRetracementUnit;
  /** 激活价；未勾 Activation Price 时为 null（→ wire `activationPx: null`）。 */
  readonly activationPrice: string | null;
};

/**
 * 持仓行 Trailing 平仓单参数 —— 反向 reduceOnly 的 HL `trailingStop` action。
 *
 * 勾了激活价却填空 / 超 tick 精度时返回 null 而**不是**静默丢弃激活价：静默丢弃会把
 * 「等价格到 X 再开始追踪」变成「立刻开始追踪」，是两笔不同的策略。
 */
export function buildTrailingStopCloseVars(plan: TrailingStopClosePlan): PlaceOrderVars | null {
  const { position, market, activationPrice } = plan;
  if (position.isFlat) return null;

  const retracement = resolveTrailingRetracement({
    value: plan.retracement,
    unit: plan.retracementUnit,
  });
  if (retracement === null) return null;

  // 🔴 `isValidPriceTick` **挡不住** 空串 / `0` / 负数 / NaN：它内部走 `safeBN`（不可解析 → 0）
  // 且「整数一律合法」（shared-kernel 那边写明「协议层不允许 0 价格…调用方需自行检查 > 0」）。
  // 故先自己拦非正，再判 tick。
  if (activationPrice !== null) {
    const activationBN = safeBNNullable(activationPrice);
    if (activationBN === null || !activationBN.gt(0)) return null;
    if (!market.isValidPriceTick(activationPrice)) return null;
  }

  // 夹到 lot 再判：sub-lot 截断后是 0 lot，裸 `sizeBN.lte(0)` 会放行，紧接的 `formatSize`
  // 对 0 抛 RangeError（同 `buildMarketCloseVars` 的 lot 闸）。
  const sizeBN = market.roundSizeToLot(resolveCloseSize(position, plan));
  if (sizeBN.lte(0)) return null;

  // 激活价按**平仓方向**规整（ADR-0134 决策 1）。
  const side = position.exitSide;
  return {
    kind: "trailingStop",
    market,
    side,
    size: market.formatSize(sizeBN),
    retracement,
    activationPrice:
      activationPrice === null ? null : market.roundToValidTick(activationPrice, side),
    reduceOnly: true,
  };
}
