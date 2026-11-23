/**
 * PreTransferCheckReader —— Destination Pre-Transfer Check 的 `/info` reader。
 *
 * `{ type: "preTransferCheck", user: <destination>, source: <sender> }`
 * → `{ fee, isSanctioned, userExists, userHasSentTx }`。费用一律读返回值，绝不写死常量。
 */
import type { Address } from "@sigla/shared-kernel";

import {
  toDestinationPreTransferCheck,
  type DestinationPreTransferCheck,
} from "../../domain/core-token-send/coreTokenSendGate";

/** 只依赖 SDK InfoClient 的这一个方法，测试注入 fake。 */
export interface PreTransferCheckClient {
  preTransferCheck(params: { user: Address; source: Address }): Promise<{
    fee: string;
    isSanctioned: boolean;
    userExists: boolean;
    userHasSentTx: boolean;
  }>;
}

export async function readDestinationPreTransferCheck(
  client: PreTransferCheckClient,
  params: { readonly destination: Address; readonly sender: Address },
): Promise<DestinationPreTransferCheck> {
  const raw = await client.preTransferCheck({
    user: params.destination,
    source: params.sender,
  });
  return toDestinationPreTransferCheck(raw);
}
