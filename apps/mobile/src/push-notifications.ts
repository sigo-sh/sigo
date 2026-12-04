import {
  PUSH_REQUEST_CATEGORY,
  PUSH_UNREADABLE,
  pushAlertText,
  pushAssociatedData,
  pushContentSchema,
  pushEnvelopeSchema,
} from "@sigo/notifications/contract";
import { readRelayOrigin } from "@sigo/relay/contract";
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
  AndroidNotificationVisibility,
  dismissNotificationAsync,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  getPresentedNotificationsAsync,
  registerTaskAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationCategoryAsync,
  setNotificationChannelAsync,
} from "expo-notifications";
import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  getItemAsync,
  setItemAsync,
} from "expo-secure-store";
import { defineTask } from "expo-task-manager";
import { Platform } from "react-native";
import { z } from "zod";

import { registerPush } from "./environment-api.ts";
import { relayConnectionFor } from "./environment/relay.ts";
import type { ComputerInbox } from "./inbox/account-inbox-feed.ts";
import { liveActivityKey } from "./live-activity-key.ts";
import { pushActions, stalePresented } from "./push-actions.ts";
import { gatewayCredentialFor } from "./push-credential.ts";
import { loadPreferences } from "./settings/preferences.ts";

const privateStorage = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY };
/**
 * 推送密钥放进与 Notification Service Extension 共享的钥匙串（App Group 即访问组），
 * 锁屏时扩展也要能读，所以用「首次解锁后」可读。service、account 与
 * `plugins/notification-service/NotificationService.swift` 里的查询一致，改动要两边同步。
 */
const pushKeyStorage = {
  keychainService: "sigo.push",
  keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  ...(Platform.OS === "ios" && { accessGroup: "group.sh.sigo.app" }),
};
const keySlot = (id: string) => `sigo.push-key.${id}`;
/** Android 收到 data 消息后在后台解密并显示的任务名。 */
const PUSH_TASK = "sigo.push-decrypt";
const computerSlot = (id: string) => `sigo.push-computer.${id}`;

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

/**
 * Android 12（API 31）以下系统不支持「解锁才执行」的通知动作：按键和回复改为打开 App，
 * 在快速回复页确认后再发（ADR-0007 的设计偏差）。
 */
export const CONFIRM_ACTIONS_IN_APP = Platform.OS === "android" && Platform.Version < 31;

/** 登记等你处理提醒的通知类别（按键、回复、已读、稍后提醒）；重复登记是覆盖，可安全重跑。 */
export async function registerPushCategories(): Promise<void> {
  await setNotificationCategoryAsync(PUSH_REQUEST_CATEGORY, pushActions(CONFIRM_ACTIONS_IN_APP));
}

/** 向账号下的一台电脑登记加密提醒（经中继，与查看终端同一条连接）。 */
export async function enablePush(service: URL, environmentId: string, signal: AbortSignal) {
  if (Platform.OS === "android") {
    await setNotificationChannelAsync("inbox", {
      name: "Inbox",
      importance: AndroidImportance.HIGH,
      // Show only "Sigo" and placeholder on lock screen; reveal prompt text after unlock.
      lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
    });
    await registerTaskAsync(PUSH_TASK);
  }

  const permissions = await getPermissionsAsync();
  if (!permissions.granted && !(await requestPermissionsAsync()).granted) return "denied";
  await registerPushCategories();

  if (signal.aborted) throw new Error("Registration canceled.");
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  const { data: token } = await getExpoPushTokenAsync(projectId ? { projectId } : {});
  if (signal.aborted) throw new Error("Registration canceled.");
  const computer: PushComputer = { service: service.origin, environmentId };
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify(computer));
  const idSlot = `sigo.push-registration.${digest}`;
  let registration = await getItemAsync(idSlot);
  let key = registration ? await getItemAsync(keySlot(registration), pushKeyStorage) : null;
  if (!registration || !key) {
    registration = randomUUID();
    key = await (await AESEncryptionKey.generate()).encoded("base64");
    // 先保存定位和解密信息，避免服务器登记成功后回执丢失。
    await setItemAsync(keySlot(registration), key, pushKeyStorage);
    await setItemAsync(computerSlot(registration), JSON.stringify(computer), privateStorage);
    await setItemAsync(idSlot, registration, privateStorage);
  }
  // 支持实时活动的 iOS 顺带交出展示密钥：电脑用它密封实时活动里的最前一条等你处理。
  const liveActivity = await liveActivityKey();
  const platform = Platform.OS === "ios" ? "ios" : "android";
  // 登录自建服务时附上官方网关凭据：电脑经官方网关发锁屏通知和实时活动（SIGO-83）。
  const gatewayCredential = await gatewayCredentialFor(
    service,
    { registration, token, platform },
    signal,
  );
  const { doneOnlyWhenAway } = await loadPreferences();
  await registerPush(
    relayConnectionFor(service, environmentId),
    {
      registration,
      encryptionKey: key,
      token,
      platform,
      doneOnlyWhenAway,
      ...(liveActivity && { liveActivity }),
      ...(gatewayCredential && { gatewayCredential }),
    },
    signal,
  );
  return "enabled";
}

/** 依次为每台电脑登记；系统不允许通知时停下并返回 false。 */
export async function registerPushAll(
  service: URL,
  environmentIds: readonly string[],
  signal: AbortSignal,
): Promise<boolean> {
  for (const environmentId of environmentIds)
    if ((await enablePush(service, environmentId, signal)) !== "enabled") return false;
  return true;
}

/**
 * 推送偏好改了：系统已允许通知时，为这些电脑各重新登记一次（偏好随登记存在电脑上），返回 true。
 * 还没允许通知时不弹系统授权，只留本机偏好，等用户登记提醒时一并带上，返回 false。
 */
export async function syncPushPreference(
  service: URL,
  environmentIds: readonly string[],
  signal: AbortSignal,
): Promise<boolean> {
  if (!(await getPermissionsAsync()).granted) return false;
  return registerPushAll(service, environmentIds, signal);
}

/** 解开一条推送的密封内容，并找回它属于哪台电脑。密钥或登记找不到、内容被篡改时抛错。 */
export async function decryptPush(data: unknown) {
  const { registration, sealed } = pushEnvelopeSchema.parse(data);
  const [stored, key] = await Promise.all([
    getItemAsync(computerSlot(registration)),
    getItemAsync(keySlot(registration), pushKeyStorage),
  ]);
  const computer = readComputer(stored);
  if (!computer || !key) throw new Error("Device key for this notification was not found.");
  const plaintext = await aesDecryptAsync(
    AESSealedData.fromCombined(sealed),
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- import() 是 expo-crypto 的官方静态工厂，返回真实实例。
    await AESEncryptionKey.import(key, "base64"),
    {
      additionalData: new TextEncoder().encode(pushAssociatedData(registration)),
    },
  );
  const content = pushContentSchema.parse(JSON.parse(new TextDecoder().decode(plaintext)));
  return { computer, content };
}

export async function decodePush(data: unknown) {
  const { computer, content } = await decryptPush(findEnvelope(data) ?? data);
  return {
    ...computer,
    target: { deliveryId: content.deliveryId },
    request: content.state === "blocked" ? content.request : null,
  };
}

/** 在系统交来的通知负载里找密封信封：Expo 把 data 放在 `body` 或 `data`，可能是 JSON 字符串。 */
export function findEnvelope(payload: unknown, depth = 0): unknown {
  let value = payload;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return;
    }
  }
  if (pushEnvelopeSchema.safeParse(value).success) return value;
  if (depth > 2 || typeof value !== "object" || value === null) return;
  for (const field of ["data", "body", "dataString"]) {
    if (field in value) {
      const found = findEnvelope((value as Record<string, unknown>)[field], depth + 1);
      if (found) return found;
    }
  }
}

/**
 * Android：服务端只发 data 消息，这里在显示前解密，再以解密后的标题和正文发一条本地通知；
 * 通知的 data 仍是密封信封，点开时与 iOS 走同一条 `decodePush` 核对路径。解不开就显示明确提示。
 */
defineTask(PUSH_TASK, async ({ data, error }) => {
  if (Platform.OS !== "android" || error) return;
  const envelope = findEnvelope(data);
  if (!envelope) return;
  let text: { title: string; body: string } = PUSH_UNREADABLE;
  let collapse: string | null = null;
  let blocked = false;
  try {
    const { content } = await decryptPush(envelope);
    text = pushAlertText(content);
    collapse = content.collapse;
    blocked = content.state === "blocked";
  } catch {
    // 密钥丢失或内容被篡改：保留提示，让用户打开 App 重新登记。
  }
  // 同一请求的提醒用替换键作 tag：「已在别处处理」到达时替换原通知。只有等你处理带按键。
  await scheduleNotificationAsync({
    ...(collapse && { identifier: collapse }),
    content: {
      ...text,
      data: envelope as Record<string, unknown>,
      ...(blocked && { categoryIdentifier: PUSH_REQUEST_CATEGORY }),
    },
    trigger: { channelId: "inbox" },
  });
});

/**
 * 打开 App 时把已显示的通知和 Inbox 对一遍（撤回推送只是尽力而为）：只看属于当前服务的 Sigo 提醒，
 * 已在别处处理、或电脑的 Inbox 里已经没有这项请求的，从通知中心清掉。解不开的不动。
 */
export async function clearStalePresented(
  service: URL,
  inboxes: readonly ComputerInbox[],
): Promise<void> {
  const decoded = [];
  for (const notification of await getPresentedNotificationsAsync()) {
    const envelope = findEnvelope(notification.request.content.data);
    if (!envelope) continue;
    try {
      const { computer, content } = await decryptPush(envelope);
      if (computer.service.origin !== service.origin) continue;
      decoded.push({
        identifier: notification.request.identifier,
        environmentId: computer.environmentId,
        content,
      });
    } catch {
      // 解不开的提醒留给用户。
    }
  }
  const stale = stalePresented(decoded, inboxes);
  await Promise.all(
    decoded
      .filter((_, index) => stale[index])
      .map(({ identifier }) => dismissNotificationAsync(identifier)),
  );
}
