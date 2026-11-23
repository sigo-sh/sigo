/**
 * 当前市场持仓 → 图表持仓线/强平线（中立 shape）。
 *
 * 数值口径沿用 CONTEXT「持仓行数值口径」：PnL 随 mark price 逐 tick 经
 * 保证金视图投影（`positionMarginView`）重算，liq 采信 HL 权威快照。无持仓 / flat / 数据未就绪
 * 时返回 null（图上无持仓叠加层）。
 *
 * platform-bound（绑 @sigla/widgets/tradingview 覆盖物 shape）→ 随 K 线图回壳 apps/web（ADR-0049 issue 07）。
 */
import { useMasterAddress } from "@sigla/account";
import { useAccountSummary, useMarkPrice, type PerpMarket } from "@sigla/perps";
import { positionMarginView } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import type { ChartPositionLine } from "@sigla/widgets/tradingview";

import { toChartPositionLine } from "./chartOverlaySelectors";

export function usePositionLine(
  coin: string,
  market: PerpMarket | undefined,
): ChartPositionLine | null {
  const summary = useAccountSummary(useMasterAddress(), ACTIVE_MARKET_DATA_DEMAND).data;
  const markPrice = useMarkPrice(coin, ACTIVE_MARKET_DATA_DEMAND);
  const position = summary?.positions.find((p) => p.coin === coin);
  // 平仓位不算保证金视图（标记价每跳都会重算，结果用不上）：传 undefined 让投影直接短路。
  const view = positionMarginView({
    position: position?.isFlat ? undefined : position,
    market,
    account: summary,
    markPrice,
  });

  if (!market || !markPrice || !position || position.isFlat || !view) return null;
  return toChartPositionLine({ position, view, market, referencePrice: markPrice });
}
