import { createUserSessionController, userProfileQueryKey } from "@sigla/users/shell";

import { platformRuntime } from "../../boot/platformRuntime";
import { forgetApproverKey } from "../desktop-approval/approvalKeyNative";
import { mobileQueryClient } from "../query/mobileQueryClient";
import { userApiProvider } from "./userApiClient";
import { userLoginSigner } from "./userLoginSigner";
import { userSessionSecureStore } from "./userSessionSecureStore";

/**
 * mobile 壳唯一的用户会话状态机（SIGLA-1631）。
 *
 * 模块单例而不是 hook 内创建：账户移除 / 重置要同步清内存状态，而那条路径在 React 树之外。
 * 会话恢复由 `UserSessionBridge` 跟随活跃账户触发；token 只在本 controller 与 Keychain 之间流动，
 * 本人资料由 React Query 读取（不在 controller 里缓存第二份）。
 */
export const mobileUserSession = createUserSessionController({
  apiForOrigin: (apiOrigin) => userApiProvider.forOrigin(apiOrigin),
  store: userSessionSecureStore,
  signer: userLoginSigner,
  resolveApiOrigin: () => platformRuntime.api.getBaseUrl() ?? null,
  now: () => Date.now(),
  // 明确结束一条身份（含「退出过程中已切到 B」与「移除非活跃钱包」）时，按精确身份清缓存。
  // 旧「网络 × 地址」键不在这里删：它归安全存储 adapter 的同一次本机清理（失败可 await / 上报），
  // 这里再发一次 fire-and-forget 只会让失败静默、且和真正的退出边界分叉。
  onSessionCleared: (identity) => {
    mobileQueryClient.removeQueries({ queryKey: userProfileQueryKey(identity), exact: true });
    // 审批密钥随这条会话失效（SIGLA-2252，规格 §4.4）。
    forgetApproverKey(identity);
  },
});
