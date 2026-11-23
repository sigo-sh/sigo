/**
 * HL info `userNonFundingLedgerUpdates`（`[{ time, hash, delta: { type, … } }]`）→ vault 账本记录的解码
 * （vaults 自己的 ACL）。只收 vault 类 delta（`vaultCreate` / `vaultDeposit` / `vaultWithdraw` /
 * `vaultDistribution`）；其它类型与缺字段的条目跳过（不抛错，不拿 0 顶替）；整份不成形返回 null。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
 */
import { isValidAddress, type Address } from "@sigla/shared-kernel";

import type { VaultLedgerUpdate } from "../domain/VaultLedgerUpdate";
import { isRecord, wireDecimal } from "./vaultAccountWire";

function wireAddress(value: unknown): Address | null {
  return typeof value === "string" && isValidAddress(value) ? value : null;
}

function decodeLedgerUpdate(address: Address, raw: unknown): VaultLedgerUpdate | null {
  if (!isRecord(raw) || !isRecord(raw["delta"])) return null;
  const { time, hash, delta } = raw;
  if (typeof time !== "number" || typeof hash !== "string") return null;
  const vault = wireAddress(delta["vault"]);
  if (vault === null) return null;
  const base = { address, time, hash, vault };
  switch (delta["type"]) {
    case "vaultCreate": {
      const usdc = wireDecimal(delta["usdc"]);
      return usdc === null ? null : { ...base, kind: "vaultCreate", usdc };
    }
    case "vaultDeposit":
    case "vaultDistribution": {
      const usdc = wireDecimal(delta["usdc"]);
      return usdc === null ? null : { ...base, kind: delta["type"], usdc };
    }
    case "vaultWithdraw": {
      const user = wireAddress(delta["user"]);
      const requestedUsd = wireDecimal(delta["requestedUsd"]);
      const commission = wireDecimal(delta["commission"]);
      const closingCost = wireDecimal(delta["closingCost"]);
      const basis = wireDecimal(delta["basis"]);
      const netWithdrawnUsd = wireDecimal(delta["netWithdrawnUsd"]);
      if (
        user === null ||
        requestedUsd === null ||
        commission === null ||
        closingCost === null ||
        basis === null ||
        netWithdrawnUsd === null
      ) {
        return null;
      }
      return {
        ...base,
        kind: "vaultWithdraw",
        user,
        requestedUsd,
        commission,
        closingCost,
        basis,
        netWithdrawnUsd,
      };
    }
    default:
      return null;
  }
}

/** 解码一个地址的一页账本（顺序同 wire：按时间升序）。 */
export function decodeVaultLedgerUpdates(
  address: Address,
  raw: unknown,
): readonly VaultLedgerUpdate[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.flatMap((entry: unknown) => {
    const transfer = decodeLedgerUpdate(address, entry);
    return transfer === null ? [] : [transfer];
  });
}
