// 群页访客的懒登录（SIGLA-2297）：与 Bot tab 的「Continue with current wallet」同一条路。
//
// 两种访客要分开：
//  * 本机**已有可签钱包**但没有 users 会话（浏览器侧退出 / 会话过期）⇒ 直接 `userSession.signIn()` 一次签名登录；
//    **不能**走 `useAccountGate().requestLogin()`——那张 `SetupWalletSheet` 是「本机无账户」的起步面，
//    `useAuthGateBranch()` 为 authed 时它会立刻 `onExit` 自动收起，用户点了等于没反应。
//  * 本机**没有账户** ⇒ 账户门 sheet（建 / 导入 / 恢复）。
import { useLingui } from "@lingui/react/macro";

import { useAuthGateBranch } from "../auth/AuthGate";
import { useActiveSavedAccount } from "../auth/useActiveSavedAccount";
import { notify } from "../feedback/feedback";
import { useAccountGate } from "../trading-write-intent/accountGate";
import { useUserSession } from "../user-session/useUserSession";

/** 返回群页访客「Log in」按钮的动作。 */
export function useGroupGuestLogin(): () => void {
  const { t } = useLingui();
  const branch = useAuthGateBranch();
  const account = useActiveSavedAccount();
  const userSession = useUserSession(account);
  const { requestLogin } = useAccountGate();

  return () => {
    if (branch.kind === "authed" && account !== undefined) {
      userSession.signIn().catch(() => {
        notify(t`Couldn’t sign in. Please try again.`, "error");
      });
      return;
    }
    void requestLogin();
  };
}
