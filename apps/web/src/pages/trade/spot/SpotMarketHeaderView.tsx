import type { JSX, ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatOfficialQuote,
  withThousands,
} from "@sigla/shared-kernel";
import {
  useActiveSpotMarket,
  useSpotAssetCtxFreshness,
  useSpotTicker,
  useSpotTokenLinks,
} from "@sigla/spot";
import { MarketStatCell } from "@sigla/widgets";

import { ContractCell } from "@/account/components/account-activity/spot/ContractCell";
import { FreshnessMark } from "@/platform/realtime/FreshnessMark";

import { formatDailyChange } from "../marketHeaderFormat";
import { SpotMoreInfoLinks } from "./SpotMoreInfoLinks";

/** 24h Volume：行情头只读对账 → 镜像权威值门（HALF_UP + 千分位），币名按市场读。 */
function formatSpotVolume(value: BigNumber, quote: string): string {
  return `${formatOfficialQuote(value)} ${quote}`;
}

/** Market Cap 印整数（0dp）：四门固定 2dp 覆盖不到；方向 HALF_UP 与镜像门同源。 */
function formatSpotMarketCap(value: BigNumber, quote: string): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- 0dp 整数金额展示，ADR-0132 四门覆盖不到（已知缺口）
  return `${withThousands(value.toFixed(0, BigNumber.ROUND_HALF_UP))} ${quote}`;
}

export interface SpotMarketHeaderViewProps {
  readonly action?: ReactNode;
  readonly switcher?: ReactNode;
}

export function SpotMarketHeaderView({ action, switcher }: SpotMarketHeaderViewProps): JSX.Element {
  const { t } = useLingui();
  const market = useActiveSpotMarket(ACTIVE_MARKET_DATA_DEMAND);
  const ticker = useSpotTicker(market ?? null, ACTIVE_MARKET_DATA_DEMAND);
  const moreInfoLinks = useSpotTokenLinks(market);
  // Price / 24h Change 同源 activeSpotAssetCtx：该 channel 断流时这两格一起标陈旧（ADR-0324，口径同 perps 头部只标价格类）。
  const ctxFreshness = useSpotAssetCtxFreshness(market?.wsCoin);

  const change = formatDailyChange(market, ticker?.dailyChange, ticker?.markPx);

  return (
    // 稿（09-29）：与 perp 行情条同高 44，Price 与其余统计同为 12px 常规字
    <header className="trade-card text-label flex h-11 w-full max-w-full shrink-0 items-center gap-2 px-2">
      <div className="flex min-w-0 flex-1 items-center gap-4 overflow-x-auto overflow-y-hidden">
        {switcher ?? <span className="text-title font-semibold">{market?.displayName ?? "—"}</span>}

        <MarketStatCell
          label={t`Price`}
          value={
            <FreshnessMark freshness={ctxFreshness}>
              {market && ticker?.midPx ? market.formatOfficialPriceFormatted(ticker.midPx) : "—"}
            </FreshnessMark>
          }
          testid="market-mark-price"
        />

        <MarketStatCell
          label={t`24h Change`}
          value={<FreshnessMark freshness={ctxFreshness}>{change.text}</FreshnessMark>}
          valueClassName={change.className}
          testid="spot-market-24h-change"
        />
        <MarketStatCell
          label={t`24h Volume`}
          value={
            market && ticker ? formatSpotVolume(ticker.dayNtlVlm, market.quoteDisplayName) : "—"
          }
          testid="spot-market-24h-volume"
        />
        <MarketStatCell
          label={t`Market Cap`}
          value={
            market && ticker ? formatSpotMarketCap(ticker.marketCap, market.quoteDisplayName) : "—"
          }
          testid="spot-market-cap"
        />
        <MarketStatCell
          label={t`Contract`}
          value={market?.contractAddress ? <ContractCell contract={market.contractAddress} /> : "—"}
          testid="spot-market-contract"
        />
        {moreInfoLinks && (
          <MarketStatCell
            label={t`More Info`}
            value={<SpotMoreInfoLinks links={moreInfoLinks} />}
            testid="spot-market-more-info"
          />
        )}
      </div>
      {action}
    </header>
  );
}
