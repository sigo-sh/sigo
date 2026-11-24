import {
  pushAssociatedData,
  pushEnvelopeSchema,
  pushTargetSchema,
} from "@herdbeat/notifications/contract";
import { readRelayOrigin } from "@herdbeat/relay/contract";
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
import { z } from "zod";

import { registerPush } from "./environment-api.ts";
import { relayConnectionFor } from "./environment/relay.ts";

const privateStorage = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const keySlot = (id: string) => `herdbeat.push-key.${id}`;
const computerSlot = (id: string) => `herdbeat.push-computer.${id}`;

/** 推送登记属于哪台电脑（SecureStore 里的 JSON）：点开提醒时据此经中继连回去。 */
const pushComputerSchema = z.object({ service: z.string(), environmentId: z.string().min(1) });
type PushComputer = z.infer<typeof pushComputerSchema>;

function readComputer(stored: string | null) {
  if (!stored) return;
  let json: unknown;
  try {
    json = JSON.parse(stored);
  } catch {
    // 存储内容损坏：按找不到这条登记处理。
    return;
  }
  const parsed = pushComputerSchema.safeParse(json);
  const origin = parsed.success ? readRelayOrigin(parsed.data.service) : undefined;
  if (!parsed.success || !origin) return;
  return { service: origin, environmentId: parsed.data.environmentId };
}

/** 向账号下的一台电脑登记加密提醒（经中继，与查看终端同一条连接）。 */
export async function enablePush(service: URL, environmentId: string, signal: AbortSignal) {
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
  const computer: PushComputer = { service: service.origin, environmentId };
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify(computer));
  const idSlot = `herdbeat.push-registration.${digest}`;
  let registration = await getItemAsync(idSlot);
  let key = registration ? await getItemAsync(keySlot(registration)) : null;
  if (!registration || !key) {
    registration = randomUUID();
    key = await (await AESEncryptionKey.generate()).encoded("base64");
    // 先保存定位和解密信息，避免服务器登记成功后回执丢失。
    await setItemAsync(keySlot(registration), key, privateStorage);
    await setItemAsync(computerSlot(registration), JSON.stringify(computer), privateStorage);
    await setItemAsync(idSlot, registration, privateStorage);
  }
  await registerPush(
    relayConnectionFor(service, environmentId),
    { registration, encryptionKey: key, token },
    signal,
  );
  return "enabled";
}

export async function decodePush(data: unknown) {
  const { registration, sealed } = pushEnvelopeSchema.parse(data);
  const [stored, key] = await Promise.all([
    getItemAsync(computerSlot(registration)),
    getItemAsync(keySlot(registration)),
  ]);
  const computer = readComputer(stored);
  if (!computer || !key) throw new Error("找不到此通知的设备密钥。");
  const plaintext = await aesDecryptAsync(
    AESSealedData.fromCombined(sealed),
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- import() 是 expo-crypto 的官方静态工厂，返回真实实例。
    await AESEncryptionKey.import(key, "base64"),
    {
      additionalData: new TextEncoder().encode(pushAssociatedData(registration)),
    },
  );
  const target = pushTargetSchema.parse(JSON.parse(new TextDecoder().decode(plaintext)));
  return { ...computer, target };
}
