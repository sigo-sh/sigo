// spot 市场头容器 —— 摆放全归共用的 TradeMarketHeader，本体只做数据装配。
// 涨跌幅口径与 perps 同源（Mark 对 prevDay），格式化共用 formatDailyChange。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useSpotAssetCtxFreshness, useSpotTicker, type SpotMarket } from "@sigla/spot";

import { formatDailyChange } from "../../../platform/format/dailyChange";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { TradeMarketHeader } from "./TradeMarketHeader";

export function SpotMarketHeader({
  market,
  onPicker,
  onChart,
  onSettings,
}: {
  readonly market: SpotMarket;
  readonly onPicker: () => void;
  readonly onChart: () => void;
  readonly onSettings: () => void;
}) {
  const { i18n, t } = useLingui();
  // 24h 涨跌同源 activeSpotAssetCtx：该 channel 断流时标陈旧（ADR-0324）。
  const freshness = useSpotAssetCtxFreshness(market.wsCoin);
  const ticker = useSpotTicker(market, useScreenDemand());
  const change = formatDailyChange(ticker?.dailyChange, (value) =>
    market.formatOfficialPriceFormattedForDisplay(value, ticker?.markPx),
  );

  return (
    <TradeMarketHeader
      displayName={market.displayName}
      marketType={{ label: t`Spot`, tone: "neutral" }}
      change={change}
      freshness={freshness}
      pickerAccessibilityLabel={i18n._(
        msg({
          message: `Select spot market, current ${ph({ market: market.displayName })}`,
        }),
      )}
      pickerTestID="spot-market-picker-trigger"
      onPicker={onPicker}
      onChart={onChart}
      onSettings={onSettings}
    />
  );
}
