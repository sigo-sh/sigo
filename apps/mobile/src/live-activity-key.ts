import { liveActivityKeySchema, type LiveActivityKey } from "@sigo/notifications/contract";
import { AESEncryptionKey, randomUUID } from "expo-crypto";
import { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, getItemAsync, setItemAsync } from "expo-secure-store";
import { Platform } from "react-native";

import { LiveActivityNative } from "../modules/live-activity/index.ts";

// 实时活动的账号层安装号与展示密钥（SIGO-82）。推送凭据（SIGO-83）在支持实时活动的 iPhone 上
// 也用这个安装号，所以单独成模块，免得推送凭据和实时活动同步互相引用。

/** 安装号与展示密钥只在 App 里读写；App Group 文件是给 Widget 的那份。 */
const storage = { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const INSTALLATION_SLOT = "sigo.live-activity.installation";
const KEY_SLOT = "sigo.live-activity.display-key";

export function native(): typeof LiveActivityNative | undefined {
  if (Platform.OS !== "ios" || !LiveActivityNative?.isSupported()) return;
  return LiveActivityNative;
}

let preparing: Promise<LiveActivityKey | undefined> | undefined;

/**
 * 这台手机的实时活动登记：不支持实时活动（Android、iOS 17.2 以下、用户关掉了）时为 undefined。
 * 第一次调用时生成安装号和展示密钥；每次都把密钥重写进 App Group 文件（重装或文件丢失后补回）。
 */
export function liveActivityKey(): Promise<LiveActivityKey | undefined> {
  preparing ??= (async () => {
    const module = native();
    if (!module) return;
    let [installation, displayKey] = await Promise.all([
      getItemAsync(INSTALLATION_SLOT, storage),
      getItemAsync(KEY_SLOT, storage),
    ]);
    const stored = liveActivityKeySchema.safeParse({ installation, displayKey });
    if (!stored.success) {
      installation = randomUUID();
      displayKey = await (await AESEncryptionKey.generate()).encoded("base64");
      await setItemAsync(KEY_SLOT, displayKey, storage);
      await setItemAsync(INSTALLATION_SLOT, installation, storage);
    }
    const key = liveActivityKeySchema.parse({ installation, displayKey });
    await module.writeDisplayKey(key.installation, key.displayKey);
    return key;
  })().catch(() => {
    preparing = undefined;
    return undefined;
  });
  return preparing;
}
