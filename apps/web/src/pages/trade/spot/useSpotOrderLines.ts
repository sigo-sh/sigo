import { useMasterAddress } from "@sigla/account";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useCancelSpotOrderActions,
  useSpotChartOrderLineWriteEnabled,
  useSpotOpenOrders,
  type SpotMarket,
} from "@sigla/spot";
import type { ChartOrderLine } from "@sigla/widgets/tradingview";

import { useCancelOrderFeedback } from "@/account/components/account-activity/cancelModifyFeedback";

import { toSpotChartOrderLines } from "./spotChartOrderLines";

const EMPTY: readonly ChartOrderLine[] = [];

/** 读身份始终取 master；签名门与逐行 pending 只控制 ✕，撤单反馈与订单表同源。 */
export function useSpotOrderLines(
  market: SpotMarket | undefined,
  referencePrice: string | null | undefined,
) {
  const orders = useSpotOpenOrders(useMasterAddress(), ACTIVE_MARKET_DATA_DEMAND);
  const writeEnabled = useSpotChartOrderLineWriteEnabled();
  const cancelFor = useCancelSpotOrderActions();
  const { submitCancelOrder } = useCancelOrderFeedback();
  const canCancel = (oid: number) => writeEnabled && !cancelFor({ market, oid }).disabled;
  const orderLines = market
    ? toSpotChartOrderLines(orders, market, referencePrice, canCancel)
    : EMPTY;

  const onOrderLineCancel = ({ lineId }: { readonly lineId: string }): void => {
    if (!market) return;
    const order = orders.find((item) => item.coin === market.hlCoin && String(item.oid) === lineId);
    if (!order || !canCancel(order.oid)) return;
    void submitCancelOrder(cancelFor({ market, oid: order.oid }));
  };

  return { orderLines, onOrderLineCancel };
}
