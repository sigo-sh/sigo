import { activeAccountStore } from "../auth/activeAccountStore";
import { mobileUserSession } from "./mobileUserSession";

/**
 * 活跃账户 → 用户会话的绑定（SIGLA-1631）。
 *
 * 调用即绑定一次（冷启 / 重启恢复），返回订阅取消函数：之后切钱包、隐藏活跃账户触发的切换、
 * 移除 / 重置都走同一条绑定路径，旧身份的状态与在途请求按会话版本作废。
 */
export function bindActiveUserSession(): () => void {
  const bind = () => {
    mobileUserSession.bindWallet(activeAccountStore.read()?.address ?? null);
  };
  bind();
  return activeAccountStore.subscribe(bind);
}
