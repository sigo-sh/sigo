/**
 * vault 详情 Deposits and Withdrawals 的取数（两壳共用）：vault **自身**账本里最近的 vault 类变动。
 * Parent Vault 也只读自身、不并 Component Vault（SIGLA-983 编排决策 5）；按需（`enabled`）HTTP（账本满页的 vault 走反向回看，HLP 约 5 次请求）。
 */
import { useQuery } from "@tanstack/react-query";

import { isValidAddress } from "@sigla/shared-kernel";

import {
  projectVaultLedgerUpdates,
  type VaultLedgerUpdateRow,
} from "../../application/vaultLedgerUpdates";
import { useVaultsRuntime } from "../providers/vaultsRuntimeSlot";
import {
  activityRead,
  type VaultActivityDetail,
  type VaultActivityRead,
} from "./useVaultAccountActivity";

/** 出入金首帧 1 分钟内复用（与 vault 详情其它非实时读同节奏）；来回切 tab 不重拉 HLP 的多页回看。 */
const LEDGER_UPDATES_STALE_MS = 60_000;

/** 按时间倒序、账户价值变动以 vault 为视角的行（计数与行同源）。`enabled` = 该表正被展示。 */
export function useVaultLedgerUpdates(
  detail: VaultActivityDetail,
  options: { readonly enabled: boolean },
): VaultActivityRead<VaultLedgerUpdateRow> {
  const runtime = useVaultsRuntime();
  const address = detail && isValidAddress(detail.id) ? detail.id : undefined;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；vault 地址才是查询身份
  const query = useQuery({
    queryKey: ["vaults", "accountActivity", "ledgerUpdates", address],
    queryFn: () => {
      if (address === undefined) throw new Error("useVaultLedgerUpdates: no vault address");
      return runtime.accountActivity.readLedgerUpdates(address);
    },
    select: projectVaultLedgerUpdates,
    enabled: options.enabled && address !== undefined,
    staleTime: LEDGER_UPDATES_STALE_MS,
  });
  return activityRead(query);
}
