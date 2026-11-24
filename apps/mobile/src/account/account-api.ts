import {
  ACCOUNT_AUTH_PATH,
  accountSessionSchema,
  accountTokenSchema,
  checkServiceMetadata,
  DEVICE_USER_CODE_PARAM,
  deviceReviewSchema,
  SERVICE_METADATA_PATH,
  type AccountSession,
  type DeviceReview,
  type ServiceCheck,
} from "@herdbeat/accounts/contract";
import {
  ACCOUNT_ENVIRONMENTS_PATH,
  accountEnvironmentsSchema,
  bootstrapGrantPath,
  bootstrapGrantResponseSchema,
  type AccountEnvironments,
  type DeviceKey,
} from "@herdbeat/relay/contract";

import { GrantRefused } from "../environment/join.ts";

// 账号服务的 HTTP 接口（与中继同一个 Worker）。App 统一用 Bearer 会话；没有浏览器 Origin，不涉及 CORS。

const TIMEOUT_MS = 10_000;

/** 会话已失效（过期、被撤销或账号已删除）：回到登录页。 */
export class AccountSessionExpired extends Error {
  override name = "AccountSessionExpired";
}

type RequestOptions = Omit<RequestInit, "signal"> & { signal?: AbortSignal | undefined };

function request(url: URL, init: RequestOptions) {
  const { signal, ...rest } = init;
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return fetch(url.href, {
    ...rest,
    credentials: "omit",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}

function authorized(bearer: string, json = false): Record<string, string> {
  return {
    Authorization: `Bearer ${bearer}`,
    ...(json && { "Content-Type": "application/json" }),
  };
}

/** 切换或打开服务时的判定：元数据判定之外，还有连不上一种情况。 */
export type ServiceProbe = ServiceCheck | { ok: false; reason: "unreachable" };

/** 读 `/.well-known/herdbeat` 判断服务能否用。网络失败、超时都算连不上；调用方取消时照常抛出。 */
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
  // App 不走浏览器 CORS，不检查服务允许的 Web origin。
  return checkServiceMetadata(service, body);
}

/** 当前会话的账号；会话失效时返回 null。 */
export async function readAccountSession(
  service: URL,
  bearer: string,
  signal?: AbortSignal,
): Promise<AccountSession> {
  const response = await request(new URL(ACCOUNT_AUTH_PATH + "/get-session", service), {
    headers: authorized(bearer),
    signal,
  });
  if (!response.ok) throw new Error("Account service unavailable.");
  return accountSessionSchema.parse(await response.json());
}

/** 「我的电脑」：账号下的环境、在线状态与环境公钥（端到端握手的 pin）。 */
export async function readAccountEnvironments(
  service: URL,
  bearer: string,
  signal?: AbortSignal,
): Promise<AccountEnvironments> {
  const response = await request(new URL(ACCOUNT_ENVIRONMENTS_PATH, service), {
    headers: authorized(bearer),
    signal,
  });
  if (response.status === 401) throw new AccountSessionExpired("Account session expired.");
  if (!response.ok) throw new Error("Environments unavailable.");
  return accountEnvironmentsSchema.parse(await response.json());
}

/** 账号 JWT（15 分钟）：中继凭它放行隧道，只证明账号，不能当 AccessSession 用。 */
export async function readAccountToken(
  service: URL,
  bearer: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await request(new URL(ACCOUNT_AUTH_PATH + "/token", service), {
    headers: authorized(bearer),
    signal,
  });
  if (response.status === 401) throw new AccountSessionExpired("Account session expired.");
  if (!response.ok) throw new Error("Account token unavailable.");
  return accountTokenSchema.parse(await response.json()).token;
}

/** 为本设备公钥申请一次性 BootstrapGrant（60 秒、只对这台电脑和这把设备钥有效）。 */
export async function requestBootstrapGrant(
  service: URL,
  bearer: string,
  environmentId: string,
  key: DeviceKey,
  signal?: AbortSignal,
): Promise<string> {
  const response = await request(new URL(bootstrapGrantPath(environmentId), service), {
    method: "POST",
    headers: authorized(bearer, true),
    body: JSON.stringify({ key }),
    signal,
  });
  if (response.status === 401 || response.status === 404)
    throw new GrantRefused("The service refused to sign a grant.");
  if (!response.ok) throw new Error("Grant unavailable.");
  return bootstrapGrantResponseSchema.parse(await response.json()).grant;
}

/** `herdbeat login` 短码的当前状态；读取即把短码认领到当前账号。短码过期或无效时返回 undefined。 */
export async function readDeviceReview(
  service: URL,
  bearer: string,
  userCode: string,
  signal?: AbortSignal,
): Promise<DeviceReview | undefined> {
  const url = new URL(ACCOUNT_AUTH_PATH + "/device", service);
  url.searchParams.set(DEVICE_USER_CODE_PARAM, userCode);
  const response = await request(url, { headers: authorized(bearer), signal });
  if (response.status === 400) return undefined;
  if (response.status === 401) throw new AccountSessionExpired("Account session expired.");
  if (!response.ok) throw new Error("Device code unavailable.");
  return deviceReviewSchema.parse(await response.json());
}

/** 批准或拒绝短码。结果未知时不自动重试，由用户重新操作。 */
export async function decideDevice(
  service: URL,
  bearer: string,
  userCode: string,
  decision: "approve" | "deny",
): Promise<void> {
  const response = await request(new URL(`${ACCOUNT_AUTH_PATH}/device/${decision}`, service), {
    method: "POST",
    headers: authorized(bearer, true),
    body: JSON.stringify({ userCode }),
  });
  if (!response.ok) throw new Error("Device decision failed.");
}
