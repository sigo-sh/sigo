/**
 * coreTokenSendDestination —— Core Token Send 的目的地守卫（纯函数）。
 *
 * 三条各自独立、任一不满足即禁用提交：
 *   1. 必须是合法 EVM 地址（20 bytes hex；大小写混排须与 EIP-55 校验和一致）且不是零地址——
 *      与提现目的地共用 `isWellFormedAddress` / `ZERO_ADDRESS`，不另写一份（SIGLA-1398 包 K1）；
 *   2. 不能是自己（自转白烧一次签名）；
 *   3. 若目的地是某个 token 的 HyperEVM system address，必须与当前 asset 的 system address
 *      一致——把 A 币打到 B 币的 system 地址会永久丢币。Perps 腿的 `systemAddress` 为 null
 *      （桥只认 spot 余额），此时任何 system address 目的地都不放行——**我方守卫、无官方
 *      对应实现**，取舍见 `CoreTokenSendAsset.createCoreTokenSendPerpsAsset` 的注释。
 *
 * system address 判别式见 `isHyperCoreSystemAddress`。
 */
import type { Address } from "@sigla/shared-kernel";

import { isHyperCoreSystemAddress } from "../hyperCoreSystemAddress";
import { isWellFormedAddress, ZERO_ADDRESS } from "../withdraw/withdrawDestination";
import type { CoreTokenSendAsset } from "./CoreTokenSendAsset";

export type CoreTokenSendDestinationIssue =
  "empty" | "invalid-address" | "self-transfer" | "system-address-mismatch";

export function validateCoreTokenSendDestination({
  destination,
  sender,
  asset,
}: {
  readonly destination: string;
  readonly sender: Address | null;
  readonly asset: CoreTokenSendAsset;
}): CoreTokenSendDestinationIssue | null {
  const trimmed = destination.trim();
  if (trimmed.length === 0) return "empty";
  if (!isWellFormedAddress(trimmed)) return "invalid-address";
  const normalized = trimmed.toLowerCase();
  // 零地址不在 system address 名单里，但发过去就是销毁。
  if (normalized === ZERO_ADDRESS) return "invalid-address";
  if (sender !== null && normalized === sender.toLowerCase()) return "self-transfer";
  if (isHyperCoreSystemAddress(normalized) && normalized !== asset.systemAddress?.toLowerCase()) {
    return "system-address-mismatch";
  }
  return null;
}
