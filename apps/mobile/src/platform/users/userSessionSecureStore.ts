import {
  deleteItemAsync,
  getItemAsync,
  setItemAsync,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY,
} from "expo-secure-store";

import { knownApiOrigins } from "../api/siglaOrigins";
import { removeLegacyUserSessionTokens } from "./legacyUserSessionKeys";
import { createSecureUserSessionStore } from "./userSessionStore";

/**
 * 生产用的会话安全存储实例（SIGLA-1631）。
 *
 * `WHEN_UNLOCKED_THIS_DEVICE_ONLY`：锁屏后不可读、不随 iCloud 钥匙串同步到其他设备——
 * 会话只属于本机，跨设备要靠同一钱包重新登录。
 *
 * 旧「网络 × 地址」键（SIGLA-1654）的删除也收在这个 adapter 里：显式退出 / 移除 / 重置会等到
 * 它，401 与本地过期由本机清理尽力调用；删除失败一律从这里向上抛，是否反馈由调用方决定
 * （显式退出 = `local-failed` 可重试，移除 / 重置 = 聚合错误）。
 */
const options = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const userSessionSecureStore = createSecureUserSessionStore(
  {
    readItem: (key) => getItemAsync(key, options),
    writeItem: (key, value) => setItemAsync(key, value, options),
    deleteItem: (key) => deleteItemAsync(key, options),
  },
  knownApiOrigins(),
  { deleteForWallet: removeLegacyUserSessionTokens },
);
