import { dispatchUserSignedWrite, type Address } from "@sigla/shared-kernel";

import type { VaultTransferIntent } from "../domain/Vault";
import { vaultTransferUsdUnits } from "../domain/vaultTransferAmount";

export interface VaultTransferExchange {
  vaultTransfer(params: {
    readonly vaultAddress: Address;
    readonly isDeposit: boolean;
    readonly usd: number;
  }): Promise<unknown>;
}

export async function executeVaultTransfer(
  exchange: VaultTransferExchange,
  intent: VaultTransferIntent,
): Promise<void> {
  const units = vaultTransferUsdUnits(intent.usd);
  const usd = Number(units);
  if (!Number.isSafeInteger(usd)) {
    throw new RangeError("Vault transfer amount exceeds the SDK's exact integer range");
  }
  // 超时 / 断线 = 结果未知：经 dispatchUserSignedWrite 标三档，壳据此禁一键重发（SIGLA-1398 包 A）。
  await dispatchUserSignedWrite(() =>
    exchange.vaultTransfer({
      vaultAddress: intent.vaultAddress,
      isDeposit: intent.isDeposit,
      // SDK 的 ACL 边界要求 6 位整数 number；所有金融换算已在 BigNumber/bigint 中完成。
      usd,
    }),
  );
}
