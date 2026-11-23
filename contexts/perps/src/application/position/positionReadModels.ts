/**
 * 持仓行投影（ADR-0009）：保证金视图 / 资金费单元格 / 分享卡快照。公式全在 `MarginService` 与
 * `application/position/*`（BigNumber 全程），壳只格式化。纯参数入、纯值出，经 `/shell` 给壳；
 * 其它 context（portfolio 的持仓行）经 `/server` 取同一份 `positionMarginView`（定义在 `./positionMarginView`）。
 */
import type { PositionCumFunding } from "../../domain/entities/Position";
import { fundingCellDisplay, type SignedCellDisplay } from "./positionCellSelectors";
import { positionMarginView, type PositionMarginViewSource } from "./positionMarginView";
import { buildPositionShareSnapshot, type PositionShareSnapshot } from "./positionShareSnapshot";

export { positionMarginView, type PositionMarginViewSource } from "./positionMarginView";

export interface PositionFundingCells {
  /** 开仓以来净资金费（单元格主值）。 */
  readonly sinceOpen: SignedCellDisplay;
  /** 全部历史（悬停明细）。 */
  readonly allTime: SignedCellDisplay;
  /** 上次改仓以来（悬停明细）。 */
  readonly sinceChange: SignedCellDisplay;
}

/** 资金费三窗口单元格（HL `cumFunding` 正值 = 已付 → 付为负、收为正）。 */
export function positionFundingCells(cumFunding: PositionCumFunding): PositionFundingCells {
  return {
    sinceOpen: fundingCellDisplay(cumFunding.sinceOpen),
    allTime: fundingCellDisplay(cumFunding.allTime),
    sinceChange: fundingCellDisplay(cumFunding.sinceChange),
  };
}

/**
 * 分享卡快照（ADR-0099）：调用方在点击那一刻给出 mark（渲染闭包里的值或命令式快照），
 * 就地算保证金视图并坍缩成卡面快照，此后不再更新。
 */
export function positionShareSnapshotOf(source: PositionMarginViewSource): PositionShareSnapshot {
  return buildPositionShareSnapshot({
    position: source.position,
    market: source.market,
    markPrice: source.markPrice,
    view: positionMarginView(source),
  });
}
