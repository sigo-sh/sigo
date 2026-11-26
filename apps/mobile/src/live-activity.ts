import {
  APNS_ENVIRONMENTS,
  liveActivityInstallationPath,
  liveActivityKeySchema,
  type LiveActivityInstallation,
  type LiveActivityKey,
} from "@sigo/notifications/contract";
import { AESEncryptionKey, randomUUID } from "expo-crypto";
import { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, getItemAsync, setItemAsync } from "expo-secure-store";
import { useEffect } from "react";
import { Platform } from "react-native";
import { z } from "zod";

import { LiveActivityNative } from "../modules/live-activity/index.ts";
import { readBearer } from "./account/account-client.ts";

// 锁屏实时活动（ADR-0007、SIGO-82）：每个账号一个，由服务端网关经 APNs 启动和更新。手机这边：
// 1. 生成账号层的安装号和只给实时活动用的展示密钥，密钥写进 App Group 文件给 Widget 解密；
// 2. 推送登记时把（安装号, 展示密钥）交给每台电脑，电脑用它密封最前一条等你处理；
// 3. 把 push-to-start token、每个实时活动的更新 token 和结束事件登记到服务。

/** 安装号与展示密钥只在 App 里读写；App Group 文件是给 Widget 的那份。 */
const storage = { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const INSTALLATION_SLOT = "sigo.live-activity.installation";
const KEY_SLOT = "sigo.live-activity.display-key";

const apnsTokenSchema = z.string().regex(/^[0-9a-f]{32,512}$/);
const apnsEnvironmentSchema = z.enum(APNS_ENVIRONMENTS);

function native() {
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

async function register(service: URL, installation: string, body: LiveActivityInstallation) {
  const bearer = await readBearer(service);
  if (!bearer) return;
  const response = await fetch(new URL(liveActivityInstallationPath(installation), service), {
    method: "PUT",
    headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  await response.body?.cancel();
}

/**
 * 登录后把这台手机的实时活动 token 同步到当前服务：启动时登记现有的 push-to-start token，
 * 之后跟着系统签发的新 token、新实时活动的更新 token 和结束事件。失败只丢这一次，下次事件或打开 App 时补上。
 */
export function useLiveActivitySync(service: URL | undefined): void {
  useEffect(() => {
    const module = native();
    if (!service || !module) return;
    const environment = apnsEnvironmentSchema.safeParse(module.apnsEnvironment());
    if (!environment.success) return;
    const apnsEnvironment = environment.data;
    let current = true;
    const send = (body: Omit<LiveActivityInstallation, "apnsEnvironment">) =>
      void liveActivityKey()
        .then((key) => {
          if (current && key)
            return register(service, key.installation, { apnsEnvironment, ...body });
        })
        .catch(() => undefined);
    const startToken = (token: unknown) => {
      const parsed = apnsTokenSchema.safeParse(token);
      if (parsed.success) send({ startToken: parsed.data });
    };
    const subscriptions = [
      module.addListener("onPushToStartToken", ({ token }) => startToken(token)),
      module.addListener("onActivityToken", ({ token }) => {
        const parsed = apnsTokenSchema.safeParse(token);
        if (parsed.success) send({ activity: { token: parsed.data } });
      }),
      module.addListener("onActivityEnded", () => send({ activity: null })),
    ];
    try {
      module.observeTokens();
      startToken(module.pushToStartToken());
    } catch {
      // 原生侧出错不影响 App：只是这次拿不到实时活动 token。
    }
    return () => {
      current = false;
      for (const subscription of subscriptions) subscription.remove();
    };
  }, [service]);
}
