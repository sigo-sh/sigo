import { dispatchUserSignedWrite, type Numeric } from "@sigla/shared-kernel";

import { assertInternalTransferAmount } from "../domain/internalTransferAmount";
import { isFundingPreDispatchFailure } from "./withdraw/withdrawDispatch";

export type InternalTransferDirection = "spot-to-perps" | "perps-to-spot";

export interface InternalTransferExchange {
  usdClassTransfer(params: { amount: string; toPerp: boolean }): Promise<unknown>;
}

export interface InternalTransferBalances {
  readonly spotAvailableUsdc: Numeric;
  readonly perpsWithdrawableUsdc: Numeric;
}

export interface ExecuteInternalTransferParams {
  readonly exchange: InternalTransferExchange;
  readonly direction: InternalTransferDirection;
  readonly amountUsdc: string;
  readonly balances: InternalTransferBalances;
}

export interface InternalTransferResult {
  readonly amountUsdc: string;
  readonly direction: InternalTransferDirection;
}

export async function executeInternalTransfer({
  exchange,
  direction,
  amountUsdc,
  balances,
}: ExecuteInternalTransferParams): Promise<InternalTransferResult> {
  const availableBalance =
    direction === "spot-to-perps" ? balances.spotAvailableUsdc : balances.perpsWithdrawableUsdc;
  const amount = assertInternalTransferAmount(amountUsdc, availableBalance);
  const normalizedAmount = amount.toFixed();

  // 超时 / 断线 = 结果未知：标三档，壳据此禁一键重发（SIGLA-1398 包 A）。
  await dispatchUserSignedWrite(
    () =>
      exchange.usdClassTransfer({
        amount: normalizedAmount,
        toPerp: direction === "spot-to-perps",
      }),
    { isPreDispatchFailure: isFundingPreDispatchFailure },
  );

  return { amountUsdc: normalizedAmount, direction };
}
