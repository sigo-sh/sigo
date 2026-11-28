import {
  AccountApi,
  AccountSessionExpired,
  type ServiceProbe as AccountServiceProbe,
} from "@sigo/accounts/client";
import {
  isLoopbackOrigin,
  WEB_SIGN_IN_ORIGIN_PARAM,
  WEB_SIGN_IN_PATH,
  type AccountProvider,
  type AccountSession,
  type AddDeviceLogin,
  type DeviceReview,
  type WebHandoff,
} from "@sigo/accounts/contract";
import type { AccountEnvironments, DeviceKey } from "@sigo/relay/contract";

import { pageOrigin } from "./page-location.ts";

export {
  AccountSessionExpired,
  AppleRevokeError,
  GrantRefused,
  StaleSessionError,
} from "@sigo/accounts/client";

// 账号路径：Web 与服务跨源，统一用 Bearer 会话；token 存在本浏览器的 localStorage，按服务 origin 分开。
// 请求走共用的 AccountApi；服务说会话已失效（AccountSessionExpired）时丢掉本地 token，下次读账号回到登录页。

function tokenKey(service: URL) {
  return "sigo-account:" + service.origin;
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

function api(service: URL) {
  return new AccountApi(service, {
    bearer: () => loadToken(service),
    webOrigin: pageOrigin(),
    redirect: "error",
  });
}

/** 会话已失效时丢掉本地 token 再抛出，其他错误原样抛出。 */
async function withSession<T>(service: URL, run: (api: AccountApi) => Promise<T>): Promise<T> {
  try {
    return await run(api(service));
  } catch (error) {
    if (error instanceof AccountSessionExpired) saveToken(service, undefined);
    throw error;
  }
}

/**
 * 顶层跳去第三方登录的地址。本机工作台页面（回环来源）带上自己的 origin，服务登录完成后落回本页；
 * 托管 Web 不带，落回服务配置的 Web。
 */
export function signInHref(service: URL, provider: AccountProvider) {
  const url = new URL(`${WEB_SIGN_IN_PATH}/${provider}`, service);
  const page = pageOrigin();
  if (isLoopbackOrigin(page)) url.searchParams.set(WEB_SIGN_IN_ORIGIN_PARAM, page);
  return url.href;
}

/** 切换或打开服务时的判定：在元数据判定之外，还有填错格式和连不上两种情况。 */
export type ServiceProbe = AccountServiceProbe | { ok: false; reason: "invalid_address" };

/** 读 `/.well-known/sigo` 判断服务能否给本网页用；调用方取消时照常抛出。 */
export function probeService(service: URL, signal?: AbortSignal): Promise<ServiceProbe> {
  return api(service).probe(signal);
}

const handoffResults = new Map<string, Promise<boolean>>();

/**
 * 地址片段里的登录结果只处理一次：成功则保存 Bearer，返回登录是否失败。
 * 同一 token 重复调用（路由守卫重跑）拿到同一个结果，一次性 token 不会被兑换两次。
 */
export function redeemHandoff(service: URL, handoff: WebHandoff): Promise<boolean> {
  if (handoff.kind === "error") return Promise.resolve(true);
  let result = handoffResults.get(handoff.token);
  if (!result) {
    result = (async () => {
      const token = await api(service).redeemWebHandoff(handoff.token);
      if (token) saveToken(service, token);
      return !token;
    })();
    handoffResults.set(handoff.token, result);
  }
  return result;
}

/** 读当前账号会话；未登录、过期或被撤销时丢掉本地 token 并返回 null。 */
export async function readAccountSession(
  service: URL,
  signal?: AbortSignal,
): Promise<AccountSession> {
  const account: AccountSession = await api(service).readSession(signal);
  if (!account) saveToken(service, undefined);
  return account;
}

export async function signOut(service: URL): Promise<void> {
  await api(service).signOut();
  saveToken(service, undefined);
}

/** 账号的电脑配额与已挂的环境（「我的电脑」）。 */
export function readAccountEnvironments(
  service: URL,
  signal?: AbortSignal,
): Promise<AccountEnvironments> {
  return withSession(service, (account) => account.readEnvironments(signal));
}

/** 账号 JWT（15 分钟）：中继凭它放行浏览器隧道，只证明账号，不能当 AccessSession 用。 */
export function readAccountToken(service: URL, signal?: AbortSignal): Promise<string> {
  return withSession(service, (account) => account.readAccountToken(signal));
}

/** 为本设备公钥申请一次性 BootstrapGrant（60 秒、只对这台电脑有效）。 */
export function requestBootstrapGrant(
  service: URL,
  environmentId: string,
  key: DeviceKey,
  signal?: AbortSignal,
): Promise<string> {
  return withSession(service, (account) =>
    account.requestBootstrapGrant(environmentId, key, signal),
  );
}

/** 短码的当前状态；读取时服务把短码认领到当前账号。短码过期或无效时返回 undefined。 */
export function readDeviceReview(
  service: URL,
  userCode: string,
  signal?: AbortSignal,
): Promise<DeviceReview | undefined> {
  return withSession(service, (account) => account.readDeviceReview(userCode, signal));
}

/** 批准或拒绝短码。结果未知时不自动重试，由用户在页面上重新操作。 */
export function decideDevice(
  service: URL,
  userCode: string,
  decision: "approve" | "deny",
): Promise<void> {
  return withSession(service, (account) => account.decideDevice(userCode, decision));
}

/**
 * 删除账号：服务解除账号下全部电脑的链接，删除会话与登录身份，然后清掉本地 token。
 * 结果未知时不自动重试，由用户在页面上重新操作。
 */
export async function deleteAccount(service: URL): Promise<void> {
  await withSession(service, (account) => account.deleteAccount());
  saveToken(service, undefined);
}

/** 「添加手机」：凭本页的账号会话签一张一次性登录交接凭据（5 分钟），放进二维码。 */
export function issueAddDeviceLogin(service: URL, signal?: AbortSignal): Promise<AddDeviceLogin> {
  return withSession(service, (account) => account.issueAddDeviceLogin(signal));
}

/** 关掉二维码或换新码时作废没用上的登录交接凭据。 */
export function cancelAddDeviceLogin(service: URL, token: string): Promise<void> {
  return withSession(service, (account) => account.cancelAddDeviceLogin(token));
}
