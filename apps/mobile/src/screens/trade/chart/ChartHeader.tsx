// 行情详情屏头部 · perps 容器 —— 只做数据装配，摆放全归共用的 ChartMarketHeader。
// 数据派生全复用 @sigla/perps（Ticker entity / useLastPriceChange / use24hHighLow），本组件只格式化。
// 右侧 24h 统计四格照稿 = High / Low / 币本位量 / USD 量（OI 不在稿的头部，它在 Funding tab）。
import { Trans, useLingui } from "@lingui/react/macro";

import {
  use24hHighLow,
  useCoinFavorites,
  useLastPriceChange,
  useMarkPriceFreshness,
  usePerpTicker,
  useToggleCoinFavorite,
  type PerpMarket,
} from "@sigla/perps";

import { currentPerpAssetLogoIdentity } from "../../../platform/asset-branding/identity";
import { compactAmount } from "../../../platform/format/compactAmount";
import { compactUsd } from "../../../platform/format/compactUsd";
import { projectDailyChangePercent } from "../../../platform/format/dailyChange";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Coin } from "../../../ui";
import { ChartMarketHeader, type ChartHeaderStat } from "./ChartMarketHeader";
import type { ChartPresentation } from "./ChartPresentation";

export function ChartHeader({
  market,
  presentation,
  onPicker,
}: {
  readonly market: PerpMarket;
  readonly presentation: ChartPresentation;
  readonly onPicker: () => void;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const freshness = useMarkPriceFreshness(market.coin);
  const ticker = usePerpTicker(market.coin, demand);
  const { lastPx } = useLastPriceChange(market.coin, demand);

  const { data: highLow } = use24hHighLow(market.coin, useScreenDemand());

  const favorites = useCoinFavorites();
  const toggleFavorite = useToggleCoinFavorite();
  const isFavorite = favorites.includes(market.coin);

  // 大字价格按 24h 涨跌方向染色；百分比与方向的口径与交易页头部同源（`dailyChange` 模块）。
  const { percentText, tone } = projectDailyChangePercent(ticker?.dailyChange);
  const lastText = lastPx === undefined ? "—" : market.formatOfficialPriceFormatted(lastPx);

  // 四格照稿：24h High / Low / 币本位量 / USD 量。OI 不在稿的头部，它在 Funding tab 里。
  // label 走 <Trans>（不用 t`…${x}` 插值：tagged-template 插值会让整个组件掉出 React
  // Compiler 记忆化，见 coding-standards references/react.md 国际化节）。key 用稳定 id，不用译文。
  const coin = market.coin;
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
            id: "vol-base",
            label: <Trans>24h vol ({coin})</Trans>,
            value: ticker.isDayBaseVlmAvailable ? compactAmount(ticker.dayBaseVlm) : "—",
          },
          {
            id: "vol-usd",
            label: <Trans>24h vol (USD)</Trans>,
            value: compactUsd(ticker.dayNtlVlm),
          },
        ];

  return (
    <ChartMarketHeader
      presentation={presentation}
      displayName={market.displayName}
      marketTypeLabel={t`Perp`}
      logo={<Coin sym={coin} size={32} identity={currentPerpAssetLogoIdentity(coin)} />}
      isFavorite={isFavorite}
      onToggleFavorite={() => toggleFavorite(coin)}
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
