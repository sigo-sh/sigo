import type { Address } from "@sigla/shared-kernel";

import { useLinkSharing } from "../../../platform/sharing/useLinkSharing";
import { traderLinkForCurrentNetwork } from "../../../platform/users/traderProfileLink";

/** 匿名地址交易员页的复制 / 系统分享：链接是稳定的 `/traders/<address>`。 */
export function useTraderSharing(address: Address) {
  return useLinkSharing(() => traderLinkForCurrentNetwork(address));
}
