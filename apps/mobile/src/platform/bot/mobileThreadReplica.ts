// 本地副本端口的真实接线（SIGLA-1899）：kv-store 存密文、expo-crypto 原生 AES-GCM、Keychain 存钥。逻辑与测试在 `threadReplica.ts`。
import { aesDecryptAsync, aesEncryptAsync, AESEncryptionKey, AESSealedData } from "expo-crypto";
import {
  deleteItemAsync,
  getItemAsync,
  setItemAsync,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY,
} from "expo-secure-store";

import { kvStore } from "../storage/kvStore";
import { createEncryptedBotStoreWith, type EncryptedBotStore } from "./threadReplica";

const SECRET_KEY = "sigla.bot-thread-replica.v1";
const secretOptions = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export function createMobileBotStore(): EncryptedBotStore {
  return createEncryptedBotStoreWith({
    kv: kvStore,
    keys: {
      read: () => getItemAsync(SECRET_KEY, secretOptions),
      write: (value) => setItemAsync(SECRET_KEY, value, secretOptions),
      remove: () => deleteItemAsync(SECRET_KEY, secretOptions),
    },
    cipher: {
      generateKey: async () => (await AESEncryptionKey.generate()).encoded("base64"),
      seal: async (keyBase64, plain, aad) => {
        const key = await AESEncryptionKey.import(keyBase64, "base64");
        const sealed = await aesEncryptAsync(plain, key, { additionalData: aad });
        return sealed.combined("base64");
      },
      open: async (keyBase64, sealed, aad) => {
        const key = await AESEncryptionKey.import(keyBase64, "base64");
        return aesDecryptAsync(AESSealedData.fromCombined(sealed), key, { additionalData: aad });
      },
    },
  });
}

/**
 * 本机唯一的加密副本存储（Bot 线程 + 私信会话 + Bot 首页快照共库共钥、共用一条操作队列）。
 * 两个 context 的装配根（Bot runtime / social runtime）必须拿到同一个实例，否则各生成一把钥、清一处漏一处。
 */
export const mobileEncryptedStore: EncryptedBotStore = createMobileBotStore();
