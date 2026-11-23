/**
 * TWAP 明细活动读 hook（Portfolio 活动下钻）—— mobile History TWAP tab 三子表的视图模型。
 *
 * Active 读 `useTwapStates`（与交易页 TWAP 卡同源，行里带原始 `TwapOrder` 与 perp 市场，壳原样喂
 * `TwapCardRow` + Terminate）；History / Fill History 惰性拉 `useTwapHistory` + `useTwapSliceFills`
 * （点开 TWAP tab 才挂载），复用 portfolioActivityFormat 同一套格式化 helper。
 *
 * 行投影（筛选身份、spot 母单 join、格式化）见 `projectTwapActivityRows`，与 vault 只读视角共用。
 */
import { usePerpMarkets, useTwapHistory, useTwapSliceFills, useTwapStates } from "@sigla/perps";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import { useSpotMarkets } from "@sigla/spot";

import { indexSpotMarketsByCoin } from "../../application/account-activity/accountActivityRows";
import {
  projectTwapActivityRows,
  type PortfolioTwapActiveRow,
} from "../../application/account-activity/accountTwapActivityRows";
import type { TwapMarketMaps } from "../../application/account-activity/accountTwapRows";
import type {
  PortfolioTwapFillActivityRow,
  PortfolioTwapHistoryActivityRow,
} from "../../application/PortfolioActivityData";

/** 自己账户的 History / Fill History 各展示最近 100 行。 */
const MAX_ROWS = 100;

export interface PortfolioTwapActivity {
  readonly active: ReadonlyArray<PortfolioTwapActiveRow>;
  readonly history: ReadonlyArray<PortfolioTwapHistoryActivityRow>;
  readonly fills: ReadonlyArray<PortfolioTwapFillActivityRow>;
  readonly isLoading: boolean;
  readonly isError: boolean;
}

/**
 * TWAP 三子表视图模型。`isLoading` / `isError` 只描述 History / Fill History（Active 纯 WS 驱动，
 * 首帧前为空集，同交易页）。
 */
export function usePortfolioTwapActivity(
  user: Address | undefined,
  locale: string,
  demand: MarketDataDemand,
): PortfolioTwapActivity {
  const active = useTwapStates(user, demand);
  const history = useTwapHistory(user);
  const fills = useTwapSliceFills(user);
  const { markets, isLoading: marketsLoading } = usePerpMarkets();
  const { markets: spotMarkets, isLoading: spotMarketsLoading } = useSpotMarkets(demand);

  const perpByCoin = new Map(markets.map((market) => [market.coin, market]));
  const maps: TwapMarketMaps = {
    perpByCoin,
    spotByCoin: indexSpotMarketsByCoin(spotMarkets),
  };

  return {
    ...projectTwapActivityRows(
      { active: active.data ?? [], history: history.data ?? [], fills: fills.data ?? [] },
      maps,
      locale,
      { limit: MAX_ROWS },
    ),
    isLoading:
      user !== undefined &&
      (history.isLoading || fills.isLoading || marketsLoading || spotMarketsLoading),
    isError: history.isError || fills.isError,
  };
}
