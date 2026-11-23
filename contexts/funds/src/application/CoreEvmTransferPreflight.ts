import BigNumber from "bignumber.js";

import type { CoreEvmTransferDirection } from "../domain/core-evm-transfer-flow/CoreEvmTransferFlow";
import {
  getCoreEvmTransferMax,
  validateCoreEvmGas,
  validateCoreEvmTransferAmount,
  type CoreEvmGasValidation,
  type CoreEvmTransferAmountValidation,
  type CoreEvmTransferAsset,
} from "../domain/CoreEvmTransferAsset";

export interface CoreEvmTransferBalances {
  readonly coreToken: BigNumber;
  readonly coreHype: BigNumber;
  readonly evmToken: BigNumber | null;
  readonly evmHype: BigNumber | null;
}

export interface CoreEvmTransferValidation {
  readonly amount: CoreEvmTransferAmountValidation;
  readonly gas: CoreEvmGasValidation | null;
}

export interface CoreEvmTransferPreflight {
  readonly sourceBalance: BigNumber | null;
  readonly sourceHypeBalance: BigNumber | null;
  readonly canQuoteGas: (amount: string) => boolean;
  readonly maximum: BigNumber | null;
  readonly validate: (amount: string) => CoreEvmTransferValidation;
}

export function createCoreEvmTransferPreflight(
  asset: CoreEvmTransferAsset,
  direction: CoreEvmTransferDirection,
  balances: CoreEvmTransferBalances,
  gasCostHype: BigNumber | undefined,
): CoreEvmTransferPreflight {
  const sourceBalance = direction === "coreToEvm" ? balances.coreToken : balances.evmToken;
  const sourceHypeBalance = direction === "coreToEvm" ? balances.coreHype : balances.evmHype;

  const validate = (amount: string): CoreEvmTransferValidation => {
    const amountValidation = validateCoreEvmTransferAmount(
      asset,
      amount,
      sourceBalance ?? new BigNumber(0),
    );
    const gas =
      amountValidation.valid && gasCostHype !== undefined && sourceHypeBalance !== null
        ? validateCoreEvmGas(asset, amount, gasCostHype, sourceHypeBalance)
        : null;
    return { amount: amountValidation, gas };
  };

  return {
    sourceBalance,
    sourceHypeBalance,
    canQuoteGas: (amount) =>
      validateCoreEvmTransferAmount(asset, amount, sourceBalance ?? new BigNumber(0)).valid,
    maximum:
      sourceBalance !== null && gasCostHype !== undefined
        ? getCoreEvmTransferMax(asset, sourceBalance, gasCostHype)
        : null,
    validate,
  };
}
