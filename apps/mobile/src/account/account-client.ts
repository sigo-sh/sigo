import { expoClient } from "@better-auth/expo/client";
import {
  ACCOUNT_AUTH_PATH,
  MOBILE_SCHEME,
  type AccountProvider,
} from "@herdbeat/accounts/contract";
import { readRelayOrigin } from "@herdbeat/relay/contract";
import { createAuthClient } from "better-auth/client";
import * as SecureStore from "expo-secure-store";

import { sessionBearer } from "./session-bearer.ts";

// 手机账号会话（@better-auth/expo）：App 内发起登录，系统浏览器去第三方授权，服务把会话 Set-Cookie
// 经 `herdbeat://` 深链交回；expoClient 把 cookie 存进系统安全存储。其他接口统一取其中的会话 token 当 Bearer。

/**
 * 账号服务地址，构建时由 EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN 注入；开发构建可用 http://127.0.0.1。
 * 没有配置时 App 只保留终端链接直连。服务切换（自建）另票。
 */
export const serviceOrigin: URL | undefined = readRelayOrigin(
  process.env.EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN,
);

function createClient(service: URL) {
  return createAuthClient({
    baseURL: new URL(ACCOUNT_AUTH_PATH, service).href,
    plugins: [
      expoClient({
        scheme: MOBILE_SCHEME,
        storagePrefix: "herdbeat",
        storage: SecureStore,
        // 只用作取 cookie 的存储，会话状态由 App 自己按 Bearer 读取。
        disableCache: true,
      }),
    ],
  });
}

type Client = ReturnType<typeof createClient>;
const clients = new Map<string, Client>();

function client(service: URL) {
  let existing = clients.get(service.origin);
  if (!existing) {
    existing = createClient(service);
    clients.set(service.origin, existing);
  }
  return existing;
}

/** 本机保存的会话 token；未登录时为 undefined。 */
export async function readBearer(service: URL): Promise<string | undefined> {
  return sessionBearer(await client(service).getCookie());
}

/**
 * 打开系统浏览器登录；用户取消或第三方拒绝时返回 false。
 * 浏览器回到 `herdbeat://auth` 后 expoClient 已把会话存好。
 */
export async function signIn(service: URL, provider: AccountProvider): Promise<boolean> {
  await client(service).signIn.social({ provider, callbackURL: "/auth" });
  return !!(await readBearer(service));
}

/** 退出账号：服务端注销会话，本机清掉 cookie。会话已失效时同样视为已退出。 */
export async function signOut(service: URL): Promise<void> {
  await client(service).signOut();
}
