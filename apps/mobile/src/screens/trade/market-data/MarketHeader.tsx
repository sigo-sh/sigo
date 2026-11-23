// perps 市场头容器 —— 只做数据装配，摆放全归共用的 TradeMarketHeader。
// 统计行（Mark / Oracle / Funding / 24h volume / Open interest）已按设计稿
// https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/screen-trade.jsx 去掉：Mark 与 24h 量归 K 线页头、
// OI 归 K 线页 Funding tab、funding 费率与结算倒计时归订单簿列顶部的 TradeFundingStrip。
// 最新价同样按稿去掉（迁到订单簿中缝）；头部只留 24h 涨跌。
// 数据派生仍全复用 @sigla/perps：Ticker entity 的 24h 涨跌。
import { useLingui } from "@lingui/react/macro";

import { useMarkPriceFreshness, usePerpTicker, type PerpMarket } from "@sigla/perps";
import { marketTickerCardFields } from "@sigla/perps/shell";
import { usePerpCollateralSymbol } from "@sigla/portfolio";
import { marketDmCardOf, shareDmCard } from "@sigla/social/shell";

import { formatDailyChange } from "../../../platform/format/dailyChange";
import { DexBadge, MarketListTag } from "../../../platform/market-picker/DexBadge";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { TradeMarketHeader, type TradeMarketTypeTag } from "./TradeMarketHeader";

export function MarketHeader({
  market,
  onPicker,
  onChart,
  onSettings,
}: {
  market: PerpMarket;
  onPicker: () => void;
  onChart: () => void;
  onSettings: () => void;
}) {
  const { t } = useLingui();
  const name = market.headerName(usePerpCollateralSymbol(market, useScreenDemand()));
  // 24h 涨跌同源 activeAssetCtx：该 channel 断流时标陈旧（ADR-0324）。
  const freshness = useMarkPriceFreshness(market.coin);
  const ticker = usePerpTicker(market.coin, useScreenDemand());

  // 24h Change 的 current 固定为 Mark，不跟随最新成交价抖动。
  const change = formatDailyChange(ticker?.dailyChange, (value) =>
    market.formatOfficialPriceFormattedForDisplay(value, ticker?.markPx),
  );

  // 稿 screen-trade.jsx:586-588 的第三档：builder-deployed（HIP-3）DEX 的市场印 `HIP-3` 走 accent。
  // 判据取实体自己的 `isMainDex`（= `perpDex === null`），与 picker 的 `isHip3`
  // （`marketDiscovery.ts`）同一条判据——不照任何 dex 集合判：assetCtx 取数集合（可发现 Perp Dex，
  // ADR-0142）只是 `perpDexs` 的子集（mainnet 实测 10 个、testnet 266 个），拿它当分类器会漏标
  // （SIGLA-690）。
  const marketType: TradeMarketTypeTag = market.isMainDex
    ? { label: t`Perps`, tone: "neutral" }
    : { label: t`HIP-3`, tone: "accent" };

  return (
    <TradeMarketHeader
      displayName={name}
      marketType={marketType}
      deploymentBadge={
        market.perpDex === null ? undefined : (
          <>
            <DexBadge dex={market.perpDex} testID="market-dex-badge" />
            <MarketListTag testID="market-max-leverage">{market.maxLeverage}x</MarketListTag>
          </>
        )
      }
      change={change}
      freshness={freshness}
      pickerAccessibilityLabel={name}
      pickerTestID="market-picker-trigger"
      onPicker={onPicker}
      onChart={onChart}
      onSettings={onSettings}
      onShare={() => {
        const fields = marketTickerCardFields(ticker);
        if (fields === null) return;
        shareDmCard(
          marketDmCardOf({
            coin: market.coin,
            displayName: name,
            ...fields,
            now: new Date().toISOString(),
          }),
        );
      }}
    />
  );
}
