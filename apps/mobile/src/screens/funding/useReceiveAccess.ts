// 活跃账户此刻的资金入口硬门（`receiveAccess` 的壳侧装配：已保存账户 + 本地钱包元数据快照）。
import type { ReceiveAccess } from "@sigla/account";
import { activeReceiveAccessOf } from "@sigla/account/shell";

import { useSavedAccounts } from "../../platform/auth/useActiveSavedAccount";
import { useLocalWallets } from "../../platform/key-vault/localWallets";

/** 活跃账户此刻的收款门；没有活跃账户 = `null`（登录态由调用方的 AuthGate 分支处理）。 */
export function useReceiveAccess(): ReceiveAccess | null {
  return activeReceiveAccessOf(useSavedAccounts(), useLocalWallets());
}
