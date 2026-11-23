// 行情详情屏头部 · spot 容器 —— 只做数据装配，摆放全归共用的 ChartMarketHeader。
// 数据派生全复用 @sigla/spot（SpotTicker entity / useSpotLastPriceChange / useSpot24hHighLow）。
// 右侧四格与 perps 同位但字段按 HL spot ctx 的实有项取：High / Low / 24h USD 量 / 市值——
// 币本位量（dayBaseVlm）spot ctx 不发，格子换成 spot 独有的 marketCap，不留空壳（ADR-0117）。
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useSpot24hHighLow,
  useSpotAssetCtxFreshness,
  useSpotFavorites,
  useSpotLastPriceChange,
  useSpotTicker,
  useToggleSpotFavorite,
  type SpotMarket,
} from "@sigla/spot";

import { currentSpotAssetLogoIdentity } from "../../../../platform/asset-branding/identity";
import { compactUsd } from "../../../../platform/format/compactUsd";
import { projectDailyChangePercent } from "../../../../platform/format/dailyChange";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { Coin } from "../../../../ui";
import { ChartMarketHeader, type ChartHeaderStat } from "../ChartMarketHeader";
import type { ChartPresentation } from "../ChartPresentation";

export function SpotChartHeader({
  market,
  presentation,
  onPicker,
}: {
  readonly market: SpotMarket;
  readonly presentation: ChartPresentation;
  readonly onPicker: () => void;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  // 价格 / 涨跌 / Mark 同源 activeSpotAssetCtx：该 channel 断流时标陈旧（ADR-0324）。
  const freshness = useSpotAssetCtxFreshness(market.wsCoin);
  const ticker = useSpotTicker(market, demand);
  const { lastPx } = useSpotLastPriceChange(market.wsCoin, demand);

  const { data: highLow } = useSpot24hHighLow(market.wsCoin, useScreenDemand());

  const favorites = useSpotFavorites();
  const toggleFavorite = useToggleSpotFavorite();
  const isFavorite = favorites.includes(market.wsCoin);

  // 大字价格按 24h 涨跌方向染色；百分比与方向的口径与交易页头部同源（`dailyChange` 模块）。
  const { percentText, tone } = projectDailyChangePercent(ticker?.dailyChange);
  const lastText = lastPx === undefined ? "—" : market.formatOfficialPriceFormatted(lastPx);

  // label 走 <Trans>（不用 t`…${x}` 插值：tagged-template 插值会让整个组件掉出 React
  // Compiler 记忆化，见 coding-standards references/react.md 国际化节）。
  const stats: ReadonlyArray<ChartHeaderStat> =
    ticker === undefined
      ? []
      : [
          {
            id: "high",
            label: <Trans>24h high</Trans>,
            value: highLow ? market.formatOfficialPriceFormatted(highLow.high) : "—",
          },
          {
            id: "low",
            label: <Trans>24h low</Trans>,
            value: highLow ? market.formatOfficialPriceFormatted(highLow.low) : "—",
          },
          {
            id: "vol-usd",
            label: <Trans>24h vol (USD)</Trans>,
            value: compactUsd(ticker.dayNtlVlm),
          },
          {
            id: "market-cap",
            label: <Trans>Market cap</Trans>,
            value: compactUsd(ticker.marketCap),
          },
        ];

  return (
    <ChartMarketHeader
      presentation={presentation}
      displayName={market.displayName}
      marketTypeLabel={t`Spot`}
      logo={
        <Coin
          sym={market.baseDisplayName}
          size={32}
          identity={currentSpotAssetLogoIdentity(market.tokenId)}
        />
      }
      isFavorite={isFavorite}
      onToggleFavorite={() => toggleFavorite(market.wsCoin)}
      onPicker={onPicker}
      price={{
        lastText,
        hasLastPrice: lastPx !== undefined,
        changeText: percentText,
        tone,
        freshness,
        markText: ticker === undefined ? "—" : market.formatOfficialPriceFormatted(ticker.markPx),
      }}
      stats={stats}
    />
  );
}
