import { expoClient } from "@better-auth/expo/client";
import {
  ACCOUNT_AUTH_PATH,
  ADD_DEVICE_LOGIN_PATH,
  APPLE_NATIVE_SIGN_IN_PATH,
  APPLE_REVOKE_FAILED_CODE,
  authErrorSchema,
  MOBILE_SCHEME,
  STALE_SESSION_CODE,
  type AccountProvider,
  type AppleNativeSignIn,
} from "@herdbeat/accounts/contract";
import { createAuthClient } from "better-auth/client";
import * as AppleAuthentication from "expo-apple-authentication";
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";

import { officialService } from "./service-choice.ts";
import { sessionStoragePrefix } from "./service-storage.ts";
import { sessionBearer } from "./session-bearer.ts";

// 手机账号会话（@better-auth/expo）：App 内发起登录，系统浏览器去第三方授权，服务把会话 Set-Cookie
// 经 `herdbeat://` 深链交回；expoClient 把 cookie 存进系统安全存储。其他接口统一取其中的会话 token 当 Bearer。

function createClient(service: URL) {
  return createAuthClient({
    baseURL: new URL(ACCOUNT_AUTH_PATH, service).href,
    plugins: [
      expoClient({
        scheme: MOBILE_SCHEME,
        // 每台服务的会话分开存，切换服务后切回来仍保持登录。
        storagePrefix: sessionStoragePrefix(service, officialService),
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

/**
 * 扫码登录：兑换「添加手机」二维码里的一次性登录交接凭据，得到同一账号的一条新会话；
 * 响应里的会话 Set-Cookie 由 expoClient 存下。凭据无效、已用过或已过期时返回 false。
 */
export async function signInWithAddDeviceLogin(service: URL, token: string): Promise<boolean> {
  const { error } = await client(service).$fetch(`${ADD_DEVICE_LOGIN_PATH}/redeem`, {
    method: "POST",
    body: { token },
  });
  return !error && !!(await readBearer(service));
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
