import {
  AccountApi,
  AccountSessionExpired,
  type ServiceProbe as AccountServiceProbe,
} from "@herdbeat/accounts/client";
import {
  normalizeUserCode,
  WEB_SIGN_IN_PATH,
  type AccountProvider,
  type AccountSession,
  type DeviceReview,
  type WebHandoff,
} from "@herdbeat/accounts/contract";
import type { AccountEnvironments, DeviceKey } from "@herdbeat/relay/contract";

export {
  AccountSessionExpired,
  AppleRevokeError,
  GrantRefused,
  StaleSessionError,
} from "@herdbeat/accounts/client";

// 账号路径：Web 与服务跨源，统一用 Bearer 会话；token 存在本浏览器的 localStorage，按服务 origin 分开。
// 请求走共用的 AccountApi；服务说会话已失效（AccountSessionExpired）时丢掉本地 token，下次读账号回到登录页。

const DEVICE_CODE_KEY = "herdbeat-device-code:";

function writeSession(key: string, value: string | undefined) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // 存储被禁用：本页仍可确认，只是跳转登录后需要重新打开链接。
  }
}

/** 记下确认链接带的短码（启动入口调用）。 */
export function savePendingUserCode(service: URL, userCode: string): void {
  writeSession(DEVICE_CODE_KEY + service.origin, userCode);
}

/** 等待确认的短码；存储不可用时退回本次打开链接带的短码。没有时返回 undefined。 */
export function pendingUserCode(service: URL, launched?: string): string | undefined {
  try {
    return normalizeUserCode(sessionStorage.getItem(DEVICE_CODE_KEY + service.origin) ?? "");
  } catch {
    return launched;
  }
}

/** 短码已处理（确认、拒绝或失效）后清掉，回到「我的电脑」。 */
export function clearPendingUserCode(service: URL) {
  writeSession(DEVICE_CODE_KEY + service.origin, undefined);
}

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

function api(service: URL) {
  return new AccountApi(service, {
    bearer: () => loadToken(service),
    webOrigin: window.location.origin,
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

export function signInHref(service: URL, provider: AccountProvider) {
  return new URL(`${WEB_SIGN_IN_PATH}/${provider}`, service).href;
}

/** 切换或打开服务时的判定：在元数据判定之外，还有填错格式和连不上两种情况。 */
export type ServiceProbe = AccountServiceProbe | { ok: false; reason: "invalid_address" };

/** 读 `/.well-known/herdbeat` 判断服务能否给本网页用；调用方取消时照常抛出。 */
export function probeService(service: URL, signal?: AbortSignal): Promise<ServiceProbe> {
  return api(service).probe(signal);
}

const handoffResults = new WeakMap<WebHandoff, Promise<boolean>>();

/** 片段里的登录结果只处理一次：成功则保存 Bearer，返回是否失败。 */
function takeHandoff(service: URL, handoff: WebHandoff | undefined) {
  if (!handoff) return Promise.resolve(false);
  let result = handoffResults.get(handoff);
  if (!result) {
    result = (async () => {
      if (handoff.kind === "error") return true;
      const token = await api(service).redeemWebHandoff(handoff.token);
      if (token) saveToken(service, token);
      return !token;
    })();
    handoffResults.set(handoff, result);
  }
  return result;
}

export interface AccountState {
  account: AccountSession;
  /** 刚从服务回来但登录没有完成（第三方拒绝、写库失败或 token 失效）。 */
  signInFailed: boolean;
  /** 刚在本页删除了账号，登录页显示「账号已删除」。 */
  accountDeleted?: boolean;
}

/** 读当前账号；`handoff` 是启动时从地址片段读到的登录结果。 */
export async function readAccount(
  service: URL,
  handoff: WebHandoff | undefined,
  signal?: AbortSignal,
): Promise<AccountState> {
  const signInFailed = await takeHandoff(service, handoff);
  const account: AccountSession = await api(service).readSession(signal);
  // 会话已过期或被撤销：丢掉本地 token，回到登录页。
  if (!account) saveToken(service, undefined);
  return { account, signInFailed };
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
