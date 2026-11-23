/**
 * 当前市场未成交挂单 → 图表挂单线 / TP-SL 线（中立 shape）。
 *
 * 来源 useOpenOrders（HL frontendOpenOrders 读投影 Order[]）；映射含 Order Value / 方向 /
 * TP-SL 分类（见 chartOverlaySelectors）。无挂单 / 未就绪时返回空数组（图上无挂单叠加层）。
 *
 * platform-bound（绑 @sigla/widgets/tradingview 覆盖物 shape）→ 随 K 线图回壳 apps/web（ADR-0049 issue 07）。
 */
import { useMasterAddress } from "@sigla/account";
import { useAccountSummary, useOpenOrders, type PerpMarket } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import type { ChartOrderLine } from "@sigla/widgets/tradingview";

import { toChartOrderLines } from "./chartOverlaySelectors";

const EMPTY: readonly ChartOrderLine[] = [];

export interface OrderLineInteractivity {
  readonly canAttempt: boolean;
  readonly pendingModifyOid?: number;
  readonly pendingCancelOid?: number;
}

export function useOrderLines(
  coin: string,
  market: PerpMarket | undefined,
  referencePrice: string | undefined,
  interactivity?: OrderLineInteractivity,
): readonly ChartOrderLine[] {
  const master = useMasterAddress();
  const orders = useOpenOrders(master, ACTIVE_MARKET_DATA_DEMAND).data;
  // 持仓 size 用于回填整仓 TP/SL（HL sz="0"）的数量徽章（见 toChartOrderLines）。
  const summary = useAccountSummary(master, ACTIVE_MARKET_DATA_DEMAND).data;

  if (!market || !orders) return EMPTY;

  const position = summary?.positions.find((p) => p.coin === coin);
  const positionSize = position && !position.isFlat ? position.absSize : undefined;

  // exactOptionalPropertyTypes：positionSize 可选，缺省时条件展开而非显式传 undefined。
  return toChartOrderLines({
    orders,
    coin,
    market,
    ...(referencePrice !== undefined ? { referencePrice } : {}),
    ...(positionSize !== undefined ? { positionSize } : {}),
    ...(interactivity !== undefined ? { interactivity } : {}),
  });
}
