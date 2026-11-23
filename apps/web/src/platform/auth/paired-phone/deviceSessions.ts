import { createUserApi } from "@sigla/users/shell";

import { platformRuntime } from "@/boot/platformRuntime";
import { apiBaseUrl } from "@/platform/shell/env";
import { getDevLoginSigner } from "@/platform/wallet/devWalletSources";

import { createDevSiweLogin, withDevUserSessionLogin } from "../dev/devUserSessionLogin";
import {
  createDeviceSessionStore,
  indexedDbDeviceSessionPersistence,
  type DeviceSessionPersistence,
} from "./deviceSessionStore";

/**
 * 本机设备会话的模块级单例（ADR-0207 §6）。单独成模块：users 会话 controller（`webUserSession`）以它为存储，
 * 配对运行时（`pairedPhoneRuntime`）又要经 controller 现取 access token（ADR-0249）——放在任一方里都会成环。
 */

// 生产构建未配 apiBaseUrl 即同源；模块求值不碰浏览器全局（prerender 也会 import 到这里）。
export const DEVICE_API_ORIGIN = apiBaseUrl ?? "";

/** DEV_AUTO_AUTH 时首读缺会话即用 dev 私钥 SIWE 登录本地 server（SIGLA-1840）；生产构建整段移除。 */
function devAutoLoginPersistence(): DeviceSessionPersistence | null {
  const signer = getDevLoginSigner();
  if (!signer) return null;
  return withDevUserSessionLogin(indexedDbDeviceSessionPersistence, {
    walletAddress: signer.address,
    login: createDevSiweLogin({
      api: () => createUserApi({}).forOrigin(DEVICE_API_ORIGIN),
      signMessage: signer.signMessage,
    }),
    network: () => platformRuntime.network.getCurrentNetwork(),
    apiOrigin: DEVICE_API_ORIGIN,
    now: Date.now,
  });
}

export const deviceSessions = createDeviceSessionStore({
  persistence:
    (import.meta.env.DEV ? devAutoLoginPersistence() : null) ?? indexedDbDeviceSessionPersistence,
  // 本模块早于 AppRoot 求值；首次使用时才选择已由壳播种的网络槽位。
  network: () => platformRuntime.network.getCurrentNetwork(),
  apiOrigin: DEVICE_API_ORIGIN,
  now: Date.now,
});
