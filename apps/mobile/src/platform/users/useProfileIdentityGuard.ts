import { useState } from "react";

import { useUserSession, useUserWalletScope } from "@sigla/users";

export interface ProfileIdentityGuard {
  /** 钱包 + userId + 会话版本（**不含 token**）；变化 = 新身份，编辑草稿按它重挂。 */
  readonly identityScope: string;
  /** 当前流程所属身份是否仍然有效；false = 正在强制离开。 */
  readonly identityCurrent: boolean;
  /** 钱包是否已经实际切换（A→B→A 也算）。 */
  readonly switched: boolean;
}

/**
 * 资料子流程（设名 / 编辑）的身份守卫（SIGLA-1631 决策 Q20）。
 *
 * - 普通资料页只看 `walletEpoch`：登录成功只改 `revision`，不能误退出；
 * - 子流程还要看会话版本：A→B→A 即使地址相同也是一次新流程，旧草稿 / 旧在途请求作废。
 */
export function useProfileIdentityGuard(): ProfileIdentityGuard {
  const scope = useUserWalletScope();
  const snapshot = useUserSession();
  const [enteredEpoch] = useState(scope.walletEpoch);
  const switched = scope.walletEpoch !== enteredEpoch;
  const sessionCurrent = snapshot.sessionPresent && snapshot.userId !== null;
  return {
    identityScope: `${scope.walletAddress ?? ""}|${scope.userId ?? ""}|${scope.revision}`,
    identityCurrent: !switched && sessionCurrent,
    switched,
  };
}
