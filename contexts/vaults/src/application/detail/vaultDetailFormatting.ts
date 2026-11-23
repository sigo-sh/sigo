import { formatPercent, withThousands } from "@sigla/shared-kernel";

import { formatVaultUsd } from "../vaultDiscovery";

export function formatVaultIntegerUsd(value: string): string {
  return formatVaultUsd(value, 0);
}

/** aprPct 已在ACL转为百分数，详情头卡不再乘100。 */
export function formatVaultPastMonthReturn(aprPct: string): string {
  return `${withThousands(formatPercent(aprPct, 0))}%`;
}
