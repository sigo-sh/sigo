import {
  APNS_ENVIRONMENTS,
  liveActivityInstallationPath,
  type LiveActivityInstallation,
} from "@sigo/notifications/contract";
import { useEffect } from "react";
import { z } from "zod";

import { readBearer } from "./account/account-client.ts";
import { liveActivityKey, native } from "./live-activity-key.ts";
import { registerLiveActivityWithGateway } from "./push-credential.ts";

const apnsTokenSchema = z.string().regex(/^[0-9a-f]{32,512}$/);
const apnsEnvironmentSchema = z.enum(APNS_ENVIRONMENTS);

// 锁屏实时活动（ADR-0007、SIGO-82）：每个账号一个，由服务端网关经 APNs 启动和更新。手机这边：
// 1. 生成账号层的安装号和只给实时活动用的展示密钥，密钥写进 App Group 文件给 Widget 解密；
// 2. 推送登记时把（安装号, 展示密钥）交给每台电脑，电脑用它密封最前一条等你处理；
// 3. 把 push-to-start token、每个实时活动的更新 token 和结束事件登记到服务；登录自建服务时登记到官方网关。

async function register(service: URL, installation: string, body: LiveActivityInstallation) {
  // 登录自建服务：登记到官方网关（SIGO-83）。
  if (await registerLiveActivityWithGateway(service, body)) return;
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
