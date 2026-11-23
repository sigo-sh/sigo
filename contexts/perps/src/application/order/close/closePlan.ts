/**
 * closePlan —— 平仓草稿的纯算核（市价/限价平仓共用，CONTEXT.md「市价平仓」）。
 *
 * 收编原 MarketCloseDialog / LimitCloseDialog 逐字复制的 pct↔size 双向换算 + estPnl 预览：
 * - `computeClosePlan`：pct → lotSize（经 roundSizeToLot 对齐 HL lot）+ 给定成交价的 estPnl。
 *   成交价由 caller 决定：市价平仓传 mark/mid、限价平仓传委托价（无效时传 undefined）。
 * - `pctFromSize`：反向，编辑数量串 → 官方整数 pct 投影（四舍五入并收敛 0~100）。
 * 全程 BigNumber；纯函数，不碰 React。
 */
import BigNumber from "bignumber.js";

import { calcRealizedPnLFromReducingFill } from "../../../domain/calculators";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import { closeSizeFromPct } from "../submit/OrderSubmission";

export interface ClosePlan {
  /** pct 经 closeSizeFromPct + roundSizeToLot 对齐 HL lot 后的平仓数量。 */
  readonly lotSize: BigNumber;
  /**
   * `lotSize.toFixed()` 原样串——**刻意不走 `market.formatSize`**：sub-lot（pct 太小、截断后
   * < 1 lot）floor 到 0 时，formatSize 会抛 RangeError 崩渲染；这里显示 "0"，由 caller 的
   * ready 闸（lotSize.gt(0)）禁用提交。
   */
  readonly sizeStr: string;
  /** 以 fillPrice 作成交价的减仓 realized PnL；fillPrice 缺省或 sub-lot 时为 null。 */
  readonly estPnl: BigNumber | null;
  /**
   * **部分**平仓且名义价值 < $10（`MIN_NOTIONAL_USDC`）→ true：HL 会拒（testnet 实测），
   * 弹窗据此置灰 Confirm + 提示。**全平（lotSize ≥ 持仓）即便 dust 也恒 false**——否则 <$10
   * 的 dust 仓会被前端锁死无法平；全平放行交 HL 裁决（被拒由 toast 中文化兜底）。
   * fillPrice 缺省 / sub-lot 0 时为 false（无判据，由 ready 闸的 lotSize/价格条件先拦）。
   */
  readonly belowMinNotional: boolean;
  /**
   * lot 对齐后的数量**超过**持仓 → true（reduce-only 减不动这么多）。数量不再静默夹到全平：
   * 计划如实反映用户输入，由裁决给 `reduceOnlyTooLarge`（对齐官方 `Reduce Only Too Large`）。
   * 此时 estPnl 为 null、belowMinNotional 为 false（无意义的预览不展示）。
   */
  readonly exceedsPosition: boolean;
}

export function computeClosePlan(
  position: Position,
  market: PerpMarket,
  pct: number,
  fillPrice: string | undefined,
): ClosePlan {
  return buildClosePlan(position, market, closeSizeFromPct(position, pct), fillPrice);
}

/**
 * 编辑数量 → 平仓计划。数量是 selected close amount 的金融真值；百分比仅作整数投影，不能
 * 反向覆盖用户输入的合法 lot。超过持仓的输入**不夹取**（由 `exceedsPosition` + 裁决挡住），
 * 负数 / NaN 收敛为 0。
 */
export function computeClosePlanFromSize(
  position: Position,
  market: PerpMarket,
  rawSize: string,
  fillPrice: string | undefined,
): ClosePlan {
  const parsedSize = new BigNumber(rawSize);
  const selectedSize = parsedSize.isNaN() ? new BigNumber(0) : BigNumber.max(0, parsedSize);
  return buildClosePlan(position, market, selectedSize, fillPrice);
}

function buildClosePlan(
  position: Position,
  market: PerpMarket,
  selectedSize: BigNumber,
  fillPrice: string | undefined,
): ClosePlan {
  const lotSize = market.roundSizeToLot(selectedSize);
  const exceedsPosition = lotSize.gt(position.absSize);
  const estPnl =
    fillPrice !== undefined && lotSize.gt(0) && !exceedsPosition
      ? calcRealizedPnLFromReducingFill({
          side: position.isLong ? "sell" : "buy",
          fillPrice,
          fillSize: lotSize,
          entryPrice: position.entryPrice,
        })
      : null;
  // 全平短路（不调 isAboveMinNotional）：dust 仓全平不该被前端拦死。仅部分平仓才判 min-notional。
  const isFullClose = lotSize.gte(position.absSize);
  const belowMinNotional =
    fillPrice !== undefined &&
    lotSize.gt(0) &&
    !isFullClose &&
    !market.isAboveMinNotional(fillPrice, lotSize);
  return { lotSize, sizeStr: lotSize.toFixed(), estPnl, belowMinNotional, exceedsPosition };
}

/** 编辑数量 → 整数 pct 投影（size/|持仓|×100，四舍五入并收敛 0~100；NaN / 空仓 → 0）。 */
export function pctFromSize(absSize: BigNumber, raw: string): number {
  const n = new BigNumber(raw);
  if (n.isNaN() || absSize.lte(0)) return 0;
  const next = n.dividedBy(absSize).multipliedBy(100);
  return BigNumber.min(100, BigNumber.max(0, next))
    .integerValue(BigNumber.ROUND_HALF_UP)
    .toNumber();
}
