import {
  APNS_ENVIRONMENTS,
  liveActivityInstallationPath,
  liveActivityRegisteredSchema,
  type LiveActivityInstallation,
} from "@sigo/notifications/contract";
import { useEffect } from "react";
import { AppState } from "react-native";
import { z } from "zod";

import { readBearer } from "./account/account-client.ts";
import { liveActivityKey, native } from "./live-activity-key.ts";
import { registerLiveActivityWithGateway } from "./push-credential.ts";

const apnsTokenSchema = z.string().regex(/^[0-9a-f]{32,512}$/);
const apnsEnvironmentSchema = z.enum(APNS_ENVIRONMENTS);

// 锁屏实时活动（ADR-0007、SIGO-82）：每个账号一个，由服务端网关经 APNs 启动和更新。手机这边：
// 1. 生成账号层的安装号和只给实时活动用的展示密钥，密钥写进 App Group 文件给 Widget 解密；
// 2. 推送登记时把（安装号, 展示密钥）交给每台电脑，电脑用它密封最前一条等你处理；
// 3. 把 push-to-start token、每个实时活动的更新 token 和结束事件登记到服务；登录自建服务时登记到官方网关；
// 4. 回到前台时再登记一次：网关那边已结束或计数已归零，就在本地结束实时活动（App 没来得及上报更新 token 时
//    网关发不了 end，锁屏会一直挂着旧计数）。

async function register(
  service: URL,
  installation: string,
  body: LiveActivityInstallation,
): Promise<Response | undefined> {
  // 登录自建服务：登记到官方网关（SIGO-83）。
  const viaGateway = await registerLiveActivityWithGateway(service, body);
  if (viaGateway !== undefined) return viaGateway ?? undefined;
  const bearer = await readBearer(service);
  if (!bearer) return;
  return fetch(new URL(liveActivityInstallationPath(installation), service), {
    method: "PUT",
    headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * 读登记回应：网关明确说这台安装已没有进行中的实时活动（已结束或计数已归零）时为 true。
 * 请求失败、回应不认得、旧版服务不回 `active` 都当作不知道，不动本地的实时活动。
 */
export async function endedOnGateway(response: Response): Promise<boolean> {
  if (!response.ok) {
    await response.body?.cancel();
    return false;
  }
  const parsed = liveActivityRegisteredSchema.safeParse(await response.json().catch(() => null));
  return parsed.success && parsed.data.active === false;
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
    const send = (body: Omit<LiveActivityInstallation, "apnsEnvironment">, reconcile = false) =>
      void liveActivityKey()
        .then(async (key) => {
          if (!current || !key) return;
          const response = await register(service, key.installation, { apnsEnvironment, ...body });
          if (!response) return;
          if (!reconcile) return response.body?.cancel();
          if ((await endedOnGateway(response)) && current) await module.endActivities();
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
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") send({}, true);
    });
    try {
      module.observeTokens();
      const token = apnsTokenSchema.safeParse(module.pushToStartToken());
      send(token.success ? { startToken: token.data } : {}, true);
    } catch {
      // 原生侧出错不影响 App：只是这次拿不到实时活动 token。
    }
    return () => {
      current = false;
      foreground.remove();
      for (const subscription of subscriptions) subscription.remove();
    };
  }, [service]);
}
