/**
 * CoreTokenSendExecutor —— Core Token Send 的 `sendAsset` 装配点。
 *
 * 官方两条腿都发 `sendAsset`（不是 `spotSend` / `usdSend`），腿的差异全部落在 asset 上：
 * `sourceDex` / `destinationDex` 同取 `asset.dex`（Spot 腿 `"spot"`，Perps 腿空串 = 默认
 * USDC perp DEX），`token` 取 `asset.hyperliquidToken`（Spot 腿 `<l1Name>:<tokenId>`，
 * Perps 腿逐字 `"USDC"`）；`fromSubAccount` 恒空串（我方无 sub-account 能力）。
 * EIP-712 primaryType `HyperliquidTransaction:SendAsset`，user-signed ⇒ 必须 master 钱包签。
 */
import type BigNumber from "bignumber.js";

import { dispatchUserSignedWrite, type Address } from "@sigla/shared-kernel";

import {
  normalizeCoreTokenSendAmount,
  type CoreTokenSendAsset,
} from "../../domain/core-token-send/CoreTokenSendAsset";
import { validateCoreTokenSendDestination } from "../../domain/core-token-send/coreTokenSendDestination";
import { isFundingPreDispatchFailure } from "../withdraw/withdrawDispatch";

export interface CoreTokenSendExchange {
  sendAsset(params: {
    destination: Address;
    sourceDex: "spot" | "";
    destinationDex: "spot" | "";
    token: string;
    amount: string;
    fromSubAccount: "";
  }): Promise<unknown>;
}

export interface ExecuteCoreTokenSendParams {
  readonly exchange: CoreTokenSendExchange;
  readonly asset: CoreTokenSendAsset;
  readonly sender: Address;
  readonly destination: string;
  readonly amount: string;
  /** 已量化的可用额度上限（`coreTokenSendMaximum` 的产物）。 */
  readonly maximum: BigNumber;
}

export interface CoreTokenSendResult {
  readonly amount: string;
  readonly destination: Address;
}

export async function executeCoreTokenSend({
  exchange,
  asset,
  sender,
  destination,
  amount,
  maximum,
}: ExecuteCoreTokenSendParams): Promise<CoreTokenSendResult> {
  const destinationIssue = validateCoreTokenSendDestination({ destination, sender, asset });
  if (destinationIssue !== null) {
    throw new RangeError(`CoreTokenSendExecutor: ${destinationIssue}`);
  }
  const normalizedAmount = normalizeCoreTokenSendAmount(asset, amount, maximum);
  const normalizedDestination = destination.trim() as Address;

  // 超时 / 断线 = 结果未知：标三档，壳据此禁一键重发，避免重新签名成第二笔转账（SIGLA-1398 包 A）。
  await dispatchUserSignedWrite(
    () =>
      exchange.sendAsset({
        destination: normalizedDestination,
        sourceDex: asset.dex,
        destinationDex: asset.dex,
        token: asset.hyperliquidToken,
        amount: normalizedAmount,
        fromSubAccount: "",
      }),
    { isPreDispatchFailure: isFundingPreDispatchFailure },
  );

  return { amount: normalizedAmount, destination: normalizedDestination };
}
