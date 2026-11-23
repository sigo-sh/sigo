/**
 * 单行保证金视图投影（ADR-0009）：公式在 `MarginService`（BigNumber 全程）。单列一个模块，
 * 让 `/server` 门（portfolio 的持仓行）只拖保证金计算，不拖单元格展示选择器与它们的 kernel 格式化依赖。
 */
import type { AccountSummary } from "../../domain/entities/AccountSummary";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import { MarginService, type PositionMarginView } from "../margin/MarginService";

/** 算一行保证金视图要的上下文；`markPrice` 缺 / 空串 ⇒ 视图缺席（PnL / Value 印 `—`）。 */
export interface PositionMarginViewSource {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly account: AccountSummary;
  readonly markPrice: string | undefined;
}

/**
 * 单行保证金视图（notional / uPnL / ROE …，liq 采信 HL 权威）；任一输入未到 / mark 缺或空串 ⇒ undefined。
 * 列表逐行（排序值 / 表格）与单行（图表持仓线）同一个入口。
 */
export function positionMarginView(source: {
  readonly position: Position | undefined;
  readonly market: PerpMarket | undefined;
  readonly account: AccountSummary | undefined;
  readonly markPrice: string | undefined;
}): PositionMarginView | undefined {
  const { position, market, account, markPrice } = source;
  return position && market && account && markPrice
    ? MarginService.viewForPosition({ position, market, account, markPrice })
    : undefined;
}
