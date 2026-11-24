import {
  ACCOUNT_AUTH_PATH,
  accountSessionSchema,
  accountTokenSchema,
  authErrorSchema,
  DEVICE_USER_CODE_PARAM,
  deviceReviewSchema,
  checkServiceMetadata,
  normalizeUserCode,
  readWebHandoff,
  SERVICE_METADATA_PATH,
  STALE_SESSION_CODE,
  APPLE_REVOKE_FAILED_CODE,
  WEB_SIGN_IN_PATH,
  type AccountProvider,
  type AccountSession,
  type DeviceReview,
  type ServiceCheck,
} from "@herdbeat/accounts/contract";
import {
  ACCOUNT_ENVIRONMENTS_PATH,
  accountEnvironmentsSchema,
  bootstrapGrantPath,
  bootstrapGrantResponseSchema,
  readRelayOrigin,
  type AccountEnvironments,
  type DeviceKey,
} from "@herdbeat/relay/contract";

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

// `herdbeat login` 的确认链接带 `&user_code=`。先存进本标签页的 sessionStorage 再从地址栏抹掉：
// 未登录时要先跳去第三方登录，回来后仍能接着确认；刷新确认页也不丢。
const DEVICE_CODE_KEY = "herdbeat-device-code:";
const linkedUserCode = serviceOrigin
  ? normalizeUserCode(location.searchParams.get(DEVICE_USER_CODE_PARAM) ?? "")
  : undefined;
if (serviceOrigin && location.searchParams.has(DEVICE_USER_CODE_PARAM)) {
  if (linkedUserCode) writeSession(DEVICE_CODE_KEY + serviceOrigin.origin, linkedUserCode);
  location.searchParams.delete(DEVICE_USER_CODE_PARAM);
  history.replaceState(null, "", location.pathname + location.search);
}

function writeSession(key: string, value: string | undefined) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // 存储被禁用：本页仍可确认，只是跳转登录后需要重新打开链接。
  }
}

/** 等待确认的短码；没有时返回 undefined。 */
export function pendingUserCode(service: URL): string | undefined {
  try {
    return normalizeUserCode(sessionStorage.getItem(DEVICE_CODE_KEY + service.origin) ?? "");
  } catch {
    return linkedUserCode;
  }
}

/** 短码已处理（确认、拒绝或失效）后清掉，回到「我的电脑」。 */
export function clearPendingUserCode(service: URL) {
  writeSession(DEVICE_CODE_KEY + service.origin, undefined);
}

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

/** 切换或打开服务时的判定：在元数据判定之外，还有填错格式和连不上两种情况。 */
export type ServiceProbe =
  | ServiceCheck
  | { ok: false; reason: "invalid_address" }
  | { ok: false; reason: "unreachable" };

/**
 * 读 `/.well-known/herdbeat` 判断服务能否给本网页用。网络失败（含 CORS、重定向、超时）都算连不上；
 * 调用方取消时照常抛出。
 */
export async function probeService(service: URL, signal?: AbortSignal): Promise<ServiceProbe> {
  let response: Response;
  try {
    response = await request(new URL(SERVICE_METADATA_PATH, service), { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ok: false, reason: "unreachable" };
  }
  if (!response.ok) return { ok: false, reason: "not_herdbeat" };
  const body: unknown = await response.json().catch(() => undefined);
  return checkServiceMetadata(service, body, window.location.origin);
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
  /** 刚在本页删除了账号，登录页显示「账号已删除」。 */
  accountDeleted?: boolean;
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

function bearer(service: URL) {
  const token = loadToken(service);
  if (!token) throw new Error("Account session required.");
  return { Authorization: `Bearer ${token}` };
}

/** 账号的电脑配额与已挂的环境（「我的电脑」）。 */
export async function readAccountEnvironments(
  service: URL,
  signal?: AbortSignal,
): Promise<AccountEnvironments> {
  const response = await request(new URL(ACCOUNT_ENVIRONMENTS_PATH, service), {
    headers: bearer(service),
    signal,
  });
  if (!response.ok) throw new Error("Environments unavailable.");
  return accountEnvironmentsSchema.parse(await response.json());
}

/** 账号 JWT（15 分钟）：中继凭它放行浏览器隧道，只证明账号，不能当 AccessSession 用。 */
export async function readAccountToken(service: URL, signal?: AbortSignal): Promise<string> {
  const response = await request(authUrl(service, "/token"), { headers: bearer(service), signal });
  if (!response.ok) throw new Error("Account token unavailable.");
  return accountTokenSchema.parse(await response.json()).token;
}

/** 中继拒绝代签：账号里没有这台电脑（或属于别的账号）、会话失效。 */
export class GrantRefusedError extends Error {
  override name = "GrantRefusedError";
}

/** 为本设备公钥申请一次性 BootstrapGrant（60 秒、只对这台电脑有效）。 */
export async function requestBootstrapGrant(
  service: URL,
  environmentId: string,
  key: DeviceKey,
  signal?: AbortSignal,
): Promise<string> {
  const response = await request(new URL(bootstrapGrantPath(environmentId), service), {
    method: "POST",
    headers: { ...bearer(service), "Content-Type": "application/json" },
    body: JSON.stringify({ key }),
    signal,
  });
  if (response.status === 401 || response.status === 404)
    throw new GrantRefusedError("The service refused to sign a grant.");
  if (!response.ok) throw new Error("Grant unavailable.");
  return bootstrapGrantResponseSchema.parse(await response.json()).grant;
}

/** 短码的当前状态；读取时服务把短码认领到当前账号。短码过期或无效时返回 undefined。 */
export async function readDeviceReview(
  service: URL,
  userCode: string,
  signal?: AbortSignal,
): Promise<DeviceReview | undefined> {
  const url = authUrl(service, "/device");
  url.searchParams.set(DEVICE_USER_CODE_PARAM, userCode);
  const response = await request(url, { headers: bearer(service), signal });
  if (response.status === 400) return undefined;
  if (!response.ok) throw new Error("Device code unavailable.");
  return deviceReviewSchema.parse(await response.json());
}

/** 批准或拒绝短码。结果未知时不自动重试，由用户在页面上重新操作。 */
export async function decideDevice(
  service: URL,
  userCode: string,
  decision: "approve" | "deny",
): Promise<void> {
  const response = await request(authUrl(service, `/device/${decision}`), {
    method: "POST",
    headers: { ...bearer(service), "Content-Type": "application/json" },
    body: JSON.stringify({ userCode }),
  });
  if (!response.ok) throw new Error("Device decision failed.");
}

/** 服务暂时撤销不了 Apple 登录授权：账号没有删除，稍后重试。 */
export class AppleRevokeError extends Error {
  override name = "AppleRevokeError";
}

/** 会话签发超过一天：服务要求重新登录后才能删号。 */
export class StaleSessionError extends Error {
  override name = "StaleSessionError";
}

/**
 * 删除账号：服务解除账号下全部电脑的链接，删除会话与登录身份，然后清掉本地 token。
 * 结果未知时不自动重试，由用户在页面上重新操作。
 */
export async function deleteAccount(service: URL): Promise<void> {
  const response = await request(authUrl(service, "/delete-user"), {
    method: "POST",
    headers: { ...bearer(service), "Content-Type": "application/json" },
    body: "{}",
  });
  if (!response.ok) {
    const error = authErrorSchema.safeParse(await response.json().catch(() => undefined));
    if (response.status === 400 && error.success && error.data.code === STALE_SESSION_CODE)
      throw new StaleSessionError("Sign in again before deleting the account.");
    if (response.status === 503 && error.success && error.data.code === APPLE_REVOKE_FAILED_CODE)
      throw new AppleRevokeError("Apple sign-in could not be revoked.");
    throw new Error("Account deletion failed.");
  }
  saveToken(service, undefined);
}
