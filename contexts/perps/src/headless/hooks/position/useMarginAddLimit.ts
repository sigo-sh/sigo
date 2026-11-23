/**
 * useMarginAddLimit —— 逐仓「加保证金」上限的 headless 读（SIGLA-1311，两壳弹窗共用）。
 *
 * 纯核见 `calcMaxAddableMargin`（domain/calculators/marginAddLimit）。本 hook 只负责接齐三路输入：
 * - abstraction：SIGLA-1016 既有读（`useAccountMode`）
 * - 主 DEX / 该市场所属 dex 的 `clearinghouseState.withdrawable`：SIGLA-1076 全 DEX 帧
 *   （`usePerpsAccountRisk`，一条 `allDexsClearinghouseState` 订阅两用）
 * - spot 余额(collateral).total − hold：perps 不持有 `@sigla/spot` 依赖（同 `usePerpCollateralSymbol`
 *   先例），由壳层 join 后以 `collateralAvailable` 传入。
 */
import type BigNumber from "bignumber.js";

import { useAccountMode } from "@sigla/account";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { calcMaxAddableMargin } from "../../../domain/calculators/marginAddLimit";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { usePerpsAccountRisk } from "./usePerpsAccountRisk";

/** 主 DEX 在 `allDexsClearinghouseState` 里的 key（空串）。 */
const MAIN_DEX_KEY = "";

export interface MarginAddLimitInput {
  readonly user: Address | undefined;
  /** 待调整持仓的市场；弹窗未开 / 尚无 target 时传 `undefined`（上限按未齐返回 undefined）。 */
  readonly market: PerpMarket | undefined;
  readonly demand: MarketDataDemand;
  /** 该市场所属 dex 的抵押币 spot 可用余额（total − hold）；壳层 join spot 查不到传 0。 */
  readonly collateralAvailable: BigNumber;
}

export interface MarginAddLimitRead {
  /** 四分支裁决后的加保证金上限；输入未齐（abstraction / 风险帧 / 该 dex 的 collateral token 未知）→ undefined。 */
  readonly maxAddable: BigNumber | undefined;
  readonly isLoading: boolean;
}

export function useMarginAddLimit(input: MarginAddLimitInput): MarginAddLimitRead {
  const { user, market, demand, collateralAvailable } = input;
  const accountMode = useAccountMode(user, demand);
  const risk = usePerpsAccountRisk(user, demand);

  const dexKey = market === undefined ? undefined : (market.perpDex ?? MAIN_DEX_KEY);
  const dexSlice = dexKey === undefined ? undefined : risk.data?.find((d) => d.dex === dexKey);
  const mainSlice = risk.data?.find((d) => d.dex === MAIN_DEX_KEY);

  const maxAddable =
    accountMode.data === undefined || dexSlice === undefined || mainSlice === undefined
      ? undefined
      : calcMaxAddableMargin({
          abstraction: accountMode.data,
          collateralTokenIndex: dexSlice.collateralToken,
          collateralAvailable,
          mainDexWithdrawable: mainSlice.withdrawable,
          dexWithdrawable: dexSlice.withdrawable,
        });

  return {
    maxAddable,
    isLoading: accountMode.isLoading || risk.isLoading,
  };
}
