import { Platform } from "react-native";

import { platformRuntime } from "../../boot/platformRuntime";

/**
 * 个人资料能力是否在本构建开放（SIGLA-1631 AC1）——**仅 iOS testnet**。
 *
 * 入口行、深链与三条资料路由共用这一条判据：mainnet / Android 不改主流程，
 * 深链进来也安全退回避开资料面，而不是渲染一个不可用的登录入口。
 */
export function isProfileCapabilityAvailable(): boolean {
  return Platform.OS === "ios" && platformRuntime.network.getCurrentNetwork() === "testnet";
}
