import { asAddress, type Address } from "@sigla/shared-kernel";

import { vaultCreationUsdUnits } from "../domain/calculators/vaultCreationUsdUnits";
import { assessVaultCreationText, type VaultCreationIntent } from "../domain/vaultCreation";

export interface VaultCreationExchange {
  createVault(params: {
    readonly name: string;
    readonly description: string;
    readonly initialUsd: number;
  }): Promise<{ readonly response: { readonly data: string } }>;
}

export async function executeVaultCreation(
  exchange: VaultCreationExchange,
  intent: VaultCreationIntent,
): Promise<Address> {
  const name = assessVaultCreationText(intent.name, "name");
  const description = assessVaultCreationText(intent.description, "description");
  if (name.issue || description.issue) throw new RangeError("Vault name or description is invalid");
  const initialUsd = Number(vaultCreationUsdUnits(intent.initialDeposit));
  if (!Number.isSafeInteger(initialUsd)) {
    throw new RangeError("Vault initial deposit exceeds the SDK's exact integer range");
  }
  const result = await exchange.createVault({
    name: name.value,
    description: description.value,
    // SDK ACL 只收安全整数 number；金融换算已在 BigNumber/bigint 中完成。
    initialUsd,
  });
  return asAddress(result.response.data);
}
