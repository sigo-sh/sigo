import { useUserSession } from "@sigla/users";

import { isProfileCapabilityAvailable } from "./profileCapability";

/**
 * 个人资料入口是否出现（SIGLA-1631 AC1）：**仅 iOS testnet**，且这个构建真的能做点什么。
 *
 * 「能做点什么」= 有可用于查看的会话，或受限原生登录能力已接线。两者都没有时入口保持关闭——
 * 不把用户带到一个点了没反应的页面（原生签名归 SIGLA-1630，controller 的 `loginAvailable` 随签名器是否接线）。
 * mainnet 与 Android 本轮不开放；首页钱包切换与本机备注不受影响。
 */
export function useUserProfileEntryAvailable(): boolean {
  const session = useUserSession();
  if (!isProfileCapabilityAvailable()) return false;
  if (session.sessionPresent) return true;
  return session.loginAvailable && session.status !== "idle" && session.status !== "unavailable";
}
