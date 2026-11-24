import {
  ACCOUNT_AUTH_PATH,
  accountSessionSchema,
  readWebHandoff,
  serviceMetadataSchema,
  WEB_SIGN_IN_PATH,
  type AccountProvider,
  type AccountSession,
  type ServiceMetadata,
} from "@herdbeat/accounts/contract";
import { readRelayOrigin } from "@herdbeat/relay/contract";

import { desktopWorkbench } from "./desktop-workbench.ts";

// 账号路径：`?service=<服务 origin>` 指向 Herdbeat 服务（账号 + 中继同一个 Worker）。
// Web 与服务跨源，统一用 Bearer 会话；token 存在本浏览器的 localStorage，按服务 origin 分开。

const location = new URL(window.location.href);
export const serviceOrigin: URL | undefined = desktopWorkbench
  ? undefined
  : readRelayOrigin(location.searchParams.get("service"));

// 登录完成后服务把一次性 token 放在片段里交回；读到后立刻从地址栏抹掉，避免留在历史和截图里。
const handoff = serviceOrigin ? readWebHandoff(location.hash) : undefined;
if (handoff) history.replaceState(null, "", location.pathname + location.search);

const TIMEOUT_MS = 10_000;

function tokenKey(service: URL) {
  return "herdbeat-account:" + service.origin;
}

function loadToken(service: URL) {
  try {
    return localStorage.getItem(tokenKey(service)) ?? undefined;
  } catch {
    // 隐私模式等禁用存储时按未登录处理。
    return undefined;
  }
}

function saveToken(service: URL, token: string | undefined) {
  try {
    if (token) localStorage.setItem(tokenKey(service), token);
    else localStorage.removeItem(tokenKey(service));
  } catch {
    // 存不下时本页仍可用，刷新后需要重新登录。
  }
}

function authUrl(service: URL, path: string) {
  return new URL(ACCOUNT_AUTH_PATH + path, service);
}

type RequestOptions = Omit<RequestInit, "signal"> & { signal?: AbortSignal | undefined };

function request(url: URL, init: RequestOptions) {
  const { signal, ...rest } = init;
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return fetch(url, {
    ...rest,
    credentials: "omit",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}

export function signInHref(service: URL, provider: AccountProvider) {
  return new URL(`${WEB_SIGN_IN_PATH}/${provider}`, service).href;
}

export async function readServiceMetadata(
  service: URL,
  signal?: AbortSignal,
): Promise<ServiceMetadata> {
  const response = await request(new URL("/.well-known/herdbeat", service), { signal });
  if (!response.ok) throw new Error("Service metadata unavailable.");
  return serviceMetadataSchema.parse(await response.json());
}

/** 用一次性 token 换 Bearer 会话 token；token 失效或已用过时返回 undefined。 */
async function redeemHandoff(service: URL, token: string) {
  const response = await request(authUrl(service, "/one-time-token/verify"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) return;
  return response.headers.get("set-auth-token") ?? undefined;
}

let handoffResult: Promise<boolean> | undefined;

/** 片段里的登录结果只处理一次：成功则保存 Bearer，返回是否失败。 */
function takeHandoff(service: URL) {
  handoffResult ??= (async () => {
    if (!handoff) return false;
    if (handoff.kind === "error") return true;
    const token = await redeemHandoff(service, handoff.token);
    if (token) saveToken(service, token);
    return !token;
  })();
  return handoffResult;
}

export interface AccountState {
  account: AccountSession;
  /** 刚从服务回来但登录没有完成（第三方拒绝、写库失败或 token 失效）。 */
  signInFailed: boolean;
}

export async function readAccount(service: URL, signal?: AbortSignal): Promise<AccountState> {
  const signInFailed = await takeHandoff(service);
  const token = loadToken(service);
  if (!token) return { account: null, signInFailed };
  const response = await request(authUrl(service, "/get-session"), {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (!response.ok) throw new Error("Account service unavailable.");
  const account = accountSessionSchema.parse(await response.json());
  // 会话已过期或被撤销：丢掉本地 token，回到登录页。
  if (!account) saveToken(service, undefined);
  return { account, signInFailed };
}

export async function signOut(service: URL) {
  const token = loadToken(service);
  if (token) {
    const response = await request(authUrl(service, "/sign-out"), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    // 401 表示会话已失效，同样视为已退出。
    if (!response.ok && response.status !== 401) throw new Error("Sign out failed.");
  }
  saveToken(service, undefined);
}
