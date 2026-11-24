import {
  pushAssociatedData,
  pushEnvelopeSchema,
  pushTargetSchema,
} from "@herdbeat/notifications/contract";
import {
  AESEncryptionKey,
  AESSealedData,
  CryptoDigestAlgorithm,
  aesDecryptAsync,
  digestStringAsync,
  randomUUID,
} from "expo-crypto";
import {
  AndroidImportance,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
} from "expo-notifications";
import { WHEN_UNLOCKED_THIS_DEVICE_ONLY, getItemAsync, setItemAsync } from "expo-secure-store";
import { Platform } from "react-native";

import { registerPush } from "./environment-api.ts";
import { directConnection } from "./environment/direct.ts";

const privateStorage = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const keySlot = (id: string) => `herdbeat.push-key.${id}`;
const originSlot = (id: string) => `herdbeat.push-origin.${id}`;

export async function enablePush(origin: string, signal: AbortSignal) {
  if (Platform.OS === "android") {
    await setNotificationChannelAsync("inbox", {
      name: "待处理事项",
      importance: AndroidImportance.DEFAULT,
    });
  }

  const permissions = await getPermissionsAsync();
  if (!permissions.granted && !(await requestPermissionsAsync()).granted) return "denied";

  if (signal.aborted) throw new Error("已取消登记。");
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  const { data: token } = await getExpoPushTokenAsync(projectId ? { projectId } : {});
  if (signal.aborted) throw new Error("已取消登记。");
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, origin);
  const idSlot = `herdbeat.push-registration.${digest}`;
  let registration = await getItemAsync(idSlot);
  let key = registration ? await getItemAsync(keySlot(registration)) : null;
  if (!registration || !key) {
    registration = randomUUID();
    key = await (await AESEncryptionKey.generate()).encoded("base64");
    // 先保存定位和解密信息，避免服务器登记成功后回执丢失。
    await setItemAsync(keySlot(registration), key, privateStorage);
    await setItemAsync(originSlot(registration), origin, privateStorage);
    await setItemAsync(idSlot, registration, privateStorage);
  }
  // 推送登记暂只走直连环境；经中继的电脑登记推送另票（HERD-47）。
  await registerPush(directConnection(origin), { registration, encryptionKey: key, token }, signal);
  return "enabled";
}

export async function decodePush(data: unknown) {
  const { registration, sealed } = pushEnvelopeSchema.parse(data);
  const [origin, key] = await Promise.all([
    getItemAsync(originSlot(registration)),
    getItemAsync(keySlot(registration)),
  ]);
  if (!origin || !key) throw new Error("找不到此通知的设备密钥。");
  const plaintext = await aesDecryptAsync(
    AESSealedData.fromCombined(sealed),
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- import() 是 expo-crypto 的官方静态工厂，返回真实实例。
    await AESEncryptionKey.import(key, "base64"),
    {
      additionalData: new TextEncoder().encode(pushAssociatedData(registration)),
    },
  );
  const target = pushTargetSchema.parse(JSON.parse(new TextDecoder().decode(plaintext)));
  return { origin, target };
}
