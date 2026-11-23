import type { Address } from "@sigla/shared-kernel";
import { MAINNET_SITE_ORIGIN, TESTNET_SITE_ORIGIN, traderProfileLink } from "@sigla/users/shell";

import { platformRuntime } from "../../boot/platformRuntime";

/** 交易员页分享链接按当前网络选站点（mainnet → sigla.pro，testnet → testnet.sigla.pro）。 */
export function traderLinkForCurrentNetwork(address: Address): string {
  return traderProfileLink(
    address,
    platformRuntime.network.getCurrentNetwork() === "mainnet"
      ? MAINNET_SITE_ORIGIN
      : TESTNET_SITE_ORIGIN,
  );
}
