import { expoClient } from "@better-auth/expo/client";
import {
  ACCOUNT_AUTH_PATH,
  APPLE_NATIVE_SIGN_IN_PATH,
  APPLE_REVOKE_FAILED_CODE,
  authErrorSchema,
  MOBILE_SCHEME,
  STALE_SESSION_CODE,
  type AccountProvider,
  type AppleNativeSignIn,
} from "@herdbeat/accounts/contract";
import { readRelayOrigin } from "@herdbeat/relay/contract";
import { createAuthClient } from "better-auth/client";
import * as AppleAuthentication from "expo-apple-authentication";
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from "expo-crypto";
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

/**
 * iOS 原生 Sign in with Apple：系统面板授权后，把 identityToken、授权码和原始 nonce 交给服务换会话
 *（Apple 收到的是 nonce 的 SHA-256）。用户取消时返回 false。响应里的会话 Set-Cookie 由 expoClient 存下。
 */
export async function signInWithApple(service: URL): Promise<boolean> {
  const nonce = randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: await digestStringAsync(CryptoDigestAlgorithm.SHA256, nonce),
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ERR_REQUEST_CANCELED")
      return false;
    throw error;
  }
  const { identityToken, authorizationCode, fullName } = credential;
  if (!identityToken || !authorizationCode) return false;
  const body: AppleNativeSignIn = {
    identityToken,
    nonce,
    authorizationCode,
    ...(fullName?.givenName && { givenName: fullName.givenName }),
    ...(fullName?.familyName && { familyName: fullName.familyName }),
  };
  await client(service).$fetch(APPLE_NATIVE_SIGN_IN_PATH, { method: "POST", body });
  return !!(await readBearer(service));
}

/** 会话签发超过一天：服务要求重新登录后才能删号。 */
export class StaleSessionError extends Error {
  override name = "StaleSessionError";
}

/** 服务暂时撤销不了 Apple 登录授权：账号没有删除，稍后重试。 */
export class AppleRevokeError extends Error {
  override name = "AppleRevokeError";
}

/**
 * 删除账号（App Store 审核指南 5.1.1(v)）：服务撤销 Apple token、解除全部电脑链接并删除账号数据；
 * 成功响应会清掉会话 cookie，expoClient 随之把本机会话清空。结果未知时不自动重试。
 */
export async function deleteAccount(service: URL): Promise<void> {
  const { error } = await client(service).$fetch("/delete-user", { method: "POST", body: {} });
  if (!error) return;
  const code = authErrorSchema.safeParse(error);
  if (error.status === 400 && code.success && code.data.code === STALE_SESSION_CODE)
    throw new StaleSessionError("Sign in again before deleting the account.");
  if (error.status === 503 && code.success && code.data.code === APPLE_REVOKE_FAILED_CODE)
    throw new AppleRevokeError("Apple sign-in could not be revoked.");
  throw new Error("Account deletion failed.");
}

/** 退出账号：服务端注销会话，本机清掉 cookie。会话已失效时同样视为已退出。 */
export async function signOut(service: URL): Promise<void> {
  await client(service).signOut();
}
