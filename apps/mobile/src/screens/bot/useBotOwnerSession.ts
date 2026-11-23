// Bot 的 overlay 屏（模型设置 / Bot 设置 / 画像）取所有者会话的同一口（SIGLA-1655 起，SIGLA-1658 上提到 bot/ 供各面共用）。
import { useAuthGateBranch } from "../../platform/auth/AuthGate";
import { useActiveSavedAccount } from "../../platform/auth/useActiveSavedAccount";
import { useUserSession } from "../../platform/user-session/useUserSession";
import type { UserSessionMetadata } from "../../platform/users/userSessionAccess";

/** 当前活跃可签账户的用户会话（未登录恒 null）。 */
export function useBotOwnerSession(): UserSessionMetadata | null | undefined {
  const branch = useAuthGateBranch();
  const account = useActiveSavedAccount();
  const signable = branch.kind === "authed" && account !== undefined;
  return useUserSession(signable ? account : undefined).session;
}
