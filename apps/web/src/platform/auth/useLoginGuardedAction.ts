/**
 * `useLoginGuardedAction` —— 把「登录了才有意义的动作」包一道登录门。
 *
 * 未登录：先开扫码登录弹窗，登录成功才执行动作，用户取消则什么都不做。
 * 已登录（含 Resolving / NeedsApproval 等未就绪态）直接执行——不在此处判「就绪」，那是各弹窗自己
 * 的分支职责（等 Ready 会让「还没 Enable Trading 的新用户」永远打不开面板）。
 *
 * 返回 `(...args) => void` 而非 async：调用点全是 onClick，保持 void 签名才不用在每处包 `void`
 * （登录结果在此消费完，不外泄）。泛型转发调用参数（SIGLA-1282）：登录后补执行的动作要带上
 * 调用时的参数（如划转方向预设），不只是零参回调。
 */
import { useOpenLoginDialog } from "./loginDialogStore";
import { useHyperliquidAuth } from "./useHyperliquidAuth";

export function useLoginGuardedAction<Args extends readonly unknown[]>(
  action: (...args: Args) => void,
): (...args: Args) => void {
  const { state } = useHyperliquidAuth();
  const openLoginDialog = useOpenLoginDialog();

  return (...args: Args) => {
    // Initializing = 设备会话还在从 IndexedDB 读，身份未知：按未登录处理（开登录弹窗），不让动作落在无身份的面板上。
    if (state.kind !== "SignedOut" && state.kind !== "Initializing") {
      action(...args);
      return;
    }
    openLoginDialog(() => {
      action(...args);
    });
  };
}
