import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { FundingRoute } from "@sigla/funds";

import { getFundingNetworkTitleChainLabel } from "./FundingNetwork";

/** 网络行 / 下拉项文案：链名带环境（`Arbitrum` / `Arbitrum Sepolia`）；仅 Legacy 作为非默认兼容项时加 `(Legacy Bridge)` 后缀。 */
export function fundingRouteNetworkLabel(i18n: I18n, route: FundingRoute): string {
  if (route.labelKey === "hyperevm") return i18n._(msg`HyperEVM`);
  const chain = getFundingNetworkTitleChainLabel(route.network);
  return route.labelKey === "arbitrum" ? chain : i18n._(msg`${chain} (Legacy Bridge)`);
}

export function fundingRouteWarning(i18n: I18n, route: FundingRoute): string | null {
  switch (route.warning) {
    case null:
      return null;
    case "cctp-fee-deducted":
      return i18n._(msg`Circle CCTP forwarding fee is deducted from the transfer amount.`);
    case "legacy-usdc2":
      return i18n._(msg`Legacy Bridge uses USDC2, not Circle-native USDC.`);
    case "hyperevm-same-address":
      return i18n._(
        msg`This route moves USDC directly between HyperCore and your wallet's HyperEVM balance — the gas fee is paid in HYPE.`,
      );
  }
}
