/**
 * marginAddLimit —— 逐仓「加保证金」上限，按账户 abstraction × dex 抵押币分支（SIGLA-1311）。
 *
 * 官方口径（app.hyperliquid-testnet.xyz bundle `config-*.js` 的 adjust isolated margin modal，
 * 2026-10-09 抓取，逐字还原，见 SIGLA-1311 agent brief）：
 * ```
 * add 上限 =
 *   abstraction ∈ {unifiedAccount, portfolioMargin} → spot 余额(collateral).total - hold
 *   abstraction === dexAbstraction → collateral === "USDC" ? 主 DEX clearinghouse.withdrawable
 *                                                           : spot 余额(collateral).total - hold
 *   否则（standard）            → 该 dex 自己的 clearinghouse.withdrawable
 * 最终 floor 到 2 位小数。
 * ```
 * 「collateral === USDC」不查 token 名——USDC 的 spot token index 全网恒为 0（`accountMappers.ts`
 * `USDC_SPOT_TOKEN_ID` 同一常量，`spotMeta.tokens[0]` 实测钉死），避免为这一个判断给 perps 新增
 * `@sigla/spot` 依赖（spot 余额本身仍由壳层 join，见 `usePerpCollateralSymbol` 同一先例）。
 */
import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import { isUnifiedBalanceMode } from "@sigla/account/server";

/** USDC 的 spot token index（mainnet / testnet 均为 0，创世 token）。 */
export const USDC_SPOT_TOKEN_INDEX = 0;

export interface MaxAddableMarginInput {
  readonly abstraction: AccountAbstractionMode;
  /** 该 dex 的抵押币 token index；未知（名单不完整 / 未就绪）传 `undefined`。 */
  readonly collateralTokenIndex: number | undefined;
  /** spot 余额(collateral).total − hold；查不到该余额行按 0（官方口径）。 */
  readonly collateralAvailable: BigNumber;
  /** 主 DEX `clearinghouseState.withdrawable`。 */
  readonly mainDexWithdrawable: BigNumber;
  /** 该市场所属 dex 自己的 `clearinghouseState.withdrawable`（主 DEX 市场与 mainDexWithdrawable 同值）。 */
  readonly dexWithdrawable: BigNumber;
}

/**
 * 展示上限舍位：2 位小数，`Math.floor` 语义（向 −∞ 舍，`ROUND_FLOOR`）——与 `ROUND_DOWN`
 * （向 0 截断）只在负值上分叉：portfolio margin 借贷导致 spot 余额为负时，floor 应更负
 * （不得高估负向可用额），官方「floor」字面义正是前者。
 */
function floorToDisplayPrecision(value: BigNumber): BigNumber {
  return value.decimalPlaces(2, BigNumber.ROUND_FLOOR);
}

/**
 * 计算逐仓加保证金上限（SIGLA-1311 四分支，纯函数）。
 * `collateralTokenIndex` 未知时无法判断 USDC 分支，交回 `undefined`——caller 据此判「数据未齐」，
 * 不得猜一个值（与 `marginAdjustTicket` 的「缺省时 max=0」是两层：那层是金额缺省，这层是输入未齐）。
 */
export function calcMaxAddableMargin(input: MaxAddableMarginInput): BigNumber | undefined {
  if (input.collateralTokenIndex === undefined) return undefined;
  const isCollateralUsdc = input.collateralTokenIndex === USDC_SPOT_TOKEN_INDEX;

  const raw = isUnifiedBalanceMode(input.abstraction)
    ? input.collateralAvailable
    : input.abstraction === "dexAbstraction"
      ? isCollateralUsdc
        ? input.mainDexWithdrawable
        : input.collateralAvailable
      : input.dexWithdrawable;

  return floorToDisplayPrecision(raw);
}
