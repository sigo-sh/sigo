import {
  pushCredentialIssuedSchema,
  pushInstallationPath,
  pushInstallationSecretSchema,
  type GatewayCredential,
  type LiveActivityInstallation,
  type PushCredentialRequest,
} from "@sigo/notifications/contract";
import { getRandomBytesAsync, randomUUID } from "expo-crypto";
import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  deleteItemAsync,
  getItemAsync,
  setItemAsync,
} from "expo-secure-store";

import { isOfficial, officialService } from "./account/service-choice.ts";
import { liveActivityKey } from "./live-activity-key.ts";

// 自建服务经官方网关（ADR-0007、SIGO-83）：只有官方持有 sh.sigo.app 的 APNs key，登录自建服务时，
// 官方 App 在官方网关登记一个推送安装，为每台电脑领一份推送凭据，随推送登记交给电脑。
// 安装号在支持实时活动的 iPhone 上就是实时活动的安装号（Widget 按它找展示密钥），其他设备单独生成；
// 安装密钥只在本机，网关只存它的哈希。

const storage = { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const INSTALLATION_SLOT = "sigo.push-installation";
const secretSlot = (installation: string) => `sigo.push-installation-secret.${installation}`;

/** 此刻该经官方网关推送的服务：登录的是自建服务、构建里有官方服务时为官方服务。 */
function gatewayFor(service: URL): URL | undefined {
  if (!officialService || isOfficial(service)) return;
  return officialService;
}

async function installationId(): Promise<string> {
  const live = await liveActivityKey();
  if (live) return live.installation;
  const stored = await getItemAsync(INSTALLATION_SLOT, storage);
  if (stored) return stored;
  const installation = randomUUID();
  await setItemAsync(INSTALLATION_SLOT, installation, storage);
  return installation;
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

async function installation(create: boolean) {
  const id = await installationId();
  let secret = await getItemAsync(secretSlot(id), storage);
  if (!pushInstallationSecretSchema.safeParse(secret).success) {
    if (!create) return;
    secret = base64url(await getRandomBytesAsync(32));
    await setItemAsync(secretSlot(id), secret, storage);
  }
  return secret ? { id, secret } : undefined;
}

async function call(
  gateway: URL,
  path: string,
  method: "POST" | "PUT" | "DELETE",
  secret: string,
  body: object | undefined,
  signal?: AbortSignal,
) {
  return fetch(new URL(path, gateway), {
    method,
    headers: {
      Authorization: `Bearer ${secret}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    ...(body && { body: JSON.stringify(body) }),
    ...(signal && { signal }),
  });
}

/**
 * 给一份推送登记（一台电脑）领官方网关凭据。登录官方服务、构建里没有官方服务或领取失败时为 undefined：
 * 推送照常登记，电脑按原来的路发（自建服务的网关或直连 Expo）。
 */
export async function gatewayCredentialFor(
  service: URL,
  request: PushCredentialRequest,
  signal: AbortSignal,
): Promise<GatewayCredential | undefined> {
  const gateway = gatewayFor(service);
  if (!gateway) return;
  try {
    const own = await installation(true);
    if (!own) return;
    const response = await call(
      gateway,
      pushInstallationPath(own.id, "credentials"),
      "POST",
      own.secret,
      request,
      signal,
    );
    if (!response.ok) {
      await response.body?.cancel();
      return;
    }
    const issued = pushCredentialIssuedSchema.safeParse(await response.json());
    return issued.success
      ? { gateway: gateway.origin, credential: issued.data.credential }
      : undefined;
  } catch (error) {
    if (signal.aborted) throw error;
    return;
  }
}

/**
 * 登录自建服务时，实时活动 token 登记到官方网关（用安装密钥，不要账号会话）。返回 false 表示这个服务
 * 不走官方网关，调用方按原来的账号会话登记到服务本身。
 */
export async function registerLiveActivityWithGateway(
  service: URL,
  body: LiveActivityInstallation,
): Promise<boolean> {
  const gateway = gatewayFor(service);
  if (!gateway) return false;
  const own = await installation(true);
  if (!own) return true;
  const response = await call(
    gateway,
    pushInstallationPath(own.id, "live-activity"),
    "PUT",
    own.secret,
    body,
  );
  await response.body?.cancel();
  return true;
}

/**
 * 退出自建服务的账号：删除官方网关上的推送安装，所有电脑手里的凭据随之失效；本机换一把新的安装密钥。
 * 失败不挡退出（凭据只能把密封提醒发到这台手机，下次登记时会换新）。
 */
export async function forgetGatewayInstallation(service: URL): Promise<void> {
  const gateway = gatewayFor(service);
  if (!gateway) return;
  try {
    const own = await installation(false);
    if (!own) return;
    const response = await call(
      gateway,
      pushInstallationPath(own.id),
      "DELETE",
      own.secret,
      undefined,
    );
    await response.body?.cancel();
    if (response.ok) await deleteItemAsync(secretSlot(own.id), storage);
  } catch {
    // 官方网关暂时连不上：凭据留到下次登记时由新凭据替换。
  }
}
