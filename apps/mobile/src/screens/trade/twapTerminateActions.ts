// 活跃 TWAP 行的 Terminate 动作路由：twapStates 是用户级全品类（永续 + 现货母单同一流），
// 但终止的 asset identity 各归各的 context——现货母单必须经 `@sigla/spot` 的 twapCancel
// （`10000 + SpotMarket.assetIndex`），拿永续 market 表去查现货 coin 恒查不到 ⇒ 按钮永久置灰
// （SIGLA-906 mobile QA 实测）。与 web `TwapActiveView` 同口径：现货 coin 按 wsCoin / L1 名 pair 反查（portfolio `indexSpotMarketsByCoin`）。
import type { TradingWriteAction } from "@sigla/account";
import {
  useTerminateTwapActions,
  type PerpMarket,
  type TerminateTwapActionFactory,
} from "@sigla/perps";
import { indexSpotMarketsByCoin } from "@sigla/portfolio/shell";
import {
  useSpotMarkets,
  useTerminateSpotTwapActions,
  type SpotMarket,
  type TerminateSpotTwapActionFactory,
} from "@sigla/spot";

import { useScreenDemand } from "../../platform/navigation/screenDemandContext";

export interface TwapTerminateActionFactory {
  (row: {
    readonly coin: string;
    readonly market: PerpMarket | undefined;
    readonly twapId: number;
  }): TradingWriteAction<unknown, string>;
  readonly pendingTwapId: number | undefined;
}

export function composeTwapTerminateActions(
  perps: TerminateTwapActionFactory,
  spot: TerminateSpotTwapActionFactory,
  /** 现货市场按 coin 索引（wsCoin / L1 名 pair 两种写法，`indexSpotMarketsByCoin`）。 */
  spotByCoin: ReadonlyMap<string, SpotMarket>,
): TwapTerminateActionFactory {
  const actionFor = (row: {
    readonly coin: string;
    readonly market: PerpMarket | undefined;
    readonly twapId: number;
  }) => {
    const spotMarket = spotByCoin.get(row.coin);
    return spotMarket
      ? spot({ market: spotMarket, twapId: row.twapId })
      : perps({ market: row.market, twapId: row.twapId });
  };
  return Object.assign(actionFor, {
    pendingTwapId: perps.pendingTwapId ?? spot.pendingTwapId,
  });
}

export function useTwapTerminateActions(): TwapTerminateActionFactory {
  const perps = useTerminateTwapActions();
  const spot = useTerminateSpotTwapActions();
  const { markets } = useSpotMarkets(useScreenDemand());
  return composeTwapTerminateActions(perps, spot, indexSpotMarketsByCoin(markets));
}
