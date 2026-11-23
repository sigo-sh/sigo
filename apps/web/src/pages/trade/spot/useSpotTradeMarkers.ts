import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { useQueryClient } from "@tanstack/react-query";

import { useMasterAddress } from "@sigla/account";
import { useSpotUserFillsByTime, type SpotMarket } from "@sigla/spot";
import { useShowBuysAndSellsOnChart } from "@sigla/trade-settings";

import { toChartTradeMarkers } from "../chartTradeMarkers";

const tradeMarkerText = msg`{dir}: {size} at {price}`;

export function useSpotTradeMarkers(market: SpotMarket | undefined) {
  const address = useMasterAddress();
  const show = useShowBuysAndSellsOnChart();
  const { i18n } = useLingui();
  const queryClient = useQueryClient();
  const { query, version, project } = useSpotUserFillsByTime(
    address,
    market?.hlCoin,
    show && !!market,
  );
  return {
    tradeMarkersVersion: `${address}:${market?.hlCoin}:${show}:${i18n.locale}:${version}`,
    onRequestTradeMarkers: async (from: number, to: number) => {
      if (!show || !address || !market) return [];
      const fills = await queryClient.fetchQuery(query(from, to));
      return toChartTradeMarkers(project(fills), (dir, size, price) => {
        // descriptor 先在外面组好再传：`i18n._({ ...descriptor, values })` 的对象展开会让 lingui extract 崩溃。
        const descriptor = { ...tradeMarkerText, values: { dir, size, price } };
        return i18n._(descriptor);
      });
    },
  };
}
