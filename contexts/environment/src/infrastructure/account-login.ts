import {
  ACCOUNT_AUTH_PATH,
  accountSessionSchema,
  DEVICE_CLIENT_ID,
  DEVICE_GRANT_TYPE,
  deviceCodeSchema,
  deviceTokenErrorSchema,
  deviceTokenSchema,
  type DeviceCode,
} from "@sigo/accounts/contract";
import {
  ACCOUNT_ENVIRONMENTS_PATH,
  environmentLinkErrorSchema,
  environmentLinkMessage,
  environmentLinkedSchema,
} from "@sigo/relay/contract";

import { saveAccountLink } from "./account-link.ts";
import { loadEnvironmentId } from "./environment-identity.ts";
import { loadRelayIdentity } from "./relay-identity.ts";

// `sigo login`：设备码（RFC 8628）换一次账号会话，用环境身份密钥登记 EnvironmentLink，
// 然后退出该会话。环境本机不保留账号凭据，只记下挂在哪个服务的哪个账号上。

export interface LinkedAccount {
  id: string;
  name: string;
  email: string;
}

export type LoginOutcome =
  | { kind: "linked"; account: LinkedAccount }
  | { kind: "denied" }
  | { kind: "expired" }
  | { kind: "quota_reached"; account: LinkedAccount; quota: number }
  | { kind: "environment_taken"; account: LinkedAccount };

export interface LoginOptions {
  service: URL;
  stateDirectory: string;
  /** 「我的电脑」里显示的名字，通常是主机名。 */
  name: string;
  /** 拿到短码后调用一次，由调用方显示给用户。 */
  onCode(code: DeviceCode): void;
  signal?: AbortSignal;
}

/** 服务返回了不认识的响应（版本不符或服务异常）。 */
export class LoginServiceError extends Error {
  override name = "LoginServiceError";
}

const TIMEOUT_MS = 10_000;

interface ServiceRequest {
  /** 有请求体时按 JSON POST，否则 GET。 */
  body?: string;
  bearer?: string;
  signal?: AbortSignal | undefined;
}

function request(service: URL, path: string, { body, bearer, signal }: ServiceRequest = {}) {
  const headers: Record<string, string> = {};
  if (bearer) headers["Authorization"] = `Bearer ${bearer}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return fetch(new URL(path, service), {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    headers,
    ...(body !== undefined && { body }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    // 非 JSON 响应交给调用方的 schema 判定。
    return undefined;
  }
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

async function requestCode(service: URL, signal?: AbortSignal) {
  const response = await request(service, ACCOUNT_AUTH_PATH + "/device/code", {
    body: JSON.stringify({ client_id: DEVICE_CLIENT_ID }),
    signal,
  });
  const code = deviceCodeSchema.safeParse(await readJson(response));
  if (!response.ok || !code.success) throw new LoginServiceError("Device code unavailable.");
  return code.data;
}

/**
 * 限流响应（429）的 `Retry-After` / `X-Retry-After`，单位毫秒。
 * better-auth 只给 `X-Retry-After` 秒数；标准 `Retry-After` 也可能是 HTTP 日期。读不出返回 undefined。
 */
function retryAfterMs(headers: Headers): number | undefined {
  const value = (headers.get("Retry-After") ?? headers.get("X-Retry-After"))?.trim();
  if (value === undefined) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/**
 * 按 RFC 8628 §3.5 轮询：pending 继续等，slow_down 每次加 5 秒。
 * 服务限流（429）也按 slow_down 处理：有 Retry-After 就至少等这么久，没有就加 5 秒；设备码过期后不再轮询。
 */
async function pollToken(
  service: URL,
  code: DeviceCode,
  signal?: AbortSignal,
): Promise<{ kind: "token"; token: string } | { kind: "denied" } | { kind: "expired" }> {
  let interval = code.interval * 1000;
  /** 服务限流时要求至少等待的时长，只作用于下一次轮询。 */
  let retryAfter = 0;
  const expiresAt = Date.now() + code.expires_in * 1000;
  for (;;) {
    const delay = Math.max(interval, retryAfter);
    retryAfter = 0;
    if (Date.now() + delay >= expiresAt) return { kind: "expired" };
    await wait(delay, signal);
    const response = await request(service, ACCOUNT_AUTH_PATH + "/device/token", {
      body: JSON.stringify({
        grant_type: DEVICE_GRANT_TYPE,
        device_code: code.device_code,
        client_id: DEVICE_CLIENT_ID,
      }),
      signal,
    });
    const body = await readJson(response);
    if (response.ok) {
      const token = deviceTokenSchema.safeParse(body);
      if (!token.success) throw new LoginServiceError("Unexpected device token.");
      return { kind: "token", token: token.data.access_token };
    }
    if (response.status === 429) {
      const requested = retryAfterMs(response.headers);
      if (requested === undefined) interval += 5000;
      else retryAfter = requested;
      continue;
    }
    const error = deviceTokenErrorSchema.safeParse(body);
    switch (error.success ? error.data.error : undefined) {
      case "authorization_pending":
        continue;
      case "slow_down":
        interval += 5000;
        continue;
      case "access_denied":
        return { kind: "denied" };
      case "expired_token":
        return { kind: "expired" };
      default:
        throw new LoginServiceError("Device login failed.");
    }
  }
}

async function readLinkedAccount(
  service: URL,
  bearer: string,
  signal?: AbortSignal,
): Promise<LinkedAccount> {
  const response = await request(service, ACCOUNT_AUTH_PATH + "/get-session", { bearer, signal });
  const session = accountSessionSchema.safeParse(await readJson(response));
  if (!response.ok || !session.success || !session.data)
    throw new LoginServiceError("Account session unavailable.");
  const { id, name, email } = session.data.user;
  return { id, name, email };
}

function encodeBase64Url(bytes: ArrayBuffer) {
  return Buffer.from(bytes).toString("base64url");
}

export type LinkOutcome = Extract<
  LoginOutcome,
  { kind: "linked" } | { kind: "quota_reached" } | { kind: "environment_taken" }
>;

export interface LinkOptions {
  service: URL;
  /** 账号 Bearer 会话 token；只用于这次登记，不落盘。 */
  bearer: string;
  stateDirectory: string;
  /** 「我的电脑」里显示的名字，通常是主机名。 */
  name: string;
  signal?: AbortSignal;
}

/**
 * 用环境身份密钥为已登录账号登记 EnvironmentLink，成功后在本机记下挂在哪个服务的哪个账号上。
 * `sigo login` 和桌面登录共用；已挂在同一账号时服务按改名处理，可以重复调用。
 */
export async function linkEnvironmentToAccount(options: LinkOptions): Promise<LinkOutcome> {
  const { service, bearer, signal } = options;
  const account = await readLinkedAccount(service, bearer, signal);
  const environmentId = loadEnvironmentId(options.stateDirectory);
  const identity = await loadRelayIdentity(options.stateDirectory);
  const proof = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    identity.signingKey,
    new TextEncoder().encode(environmentLinkMessage(service.origin, account.id, environmentId)),
  );
  const response = await request(service, ACCOUNT_ENVIRONMENTS_PATH, {
    bearer,
    body: JSON.stringify({
      environmentId,
      publicKey: identity.publicKey,
      name: options.name,
      proof: encodeBase64Url(proof),
    }),
    signal,
  });
  const body = await readJson(response);
  if (response.ok && environmentLinkedSchema.safeParse(body).success) {
    saveAccountLink(options.stateDirectory, { service: service.origin, accountId: account.id });
    return { kind: "linked", account };
  }
  const error = environmentLinkErrorSchema.safeParse(body);
  if (error.success && error.data.error === "quota_reached")
    return { kind: "quota_reached", account, quota: error.data.quota };
  if (error.success && error.data.error === "environment_taken")
    return { kind: "environment_taken", account };
  throw new LoginServiceError("Environment link failed.");
}

async function signOut(service: URL, bearer: string) {
  try {
    await request(service, ACCOUNT_AUTH_PATH + "/sign-out", {
      bearer,
      body: "{}",
    });
  } catch {
    // 退出失败只留下一条会到期的会话，不影响登记结果。
  }
}

/** 完整的 `sigo login`：申请短码、等待 Web 确认、登记 EnvironmentLink、退出临时会话。 */
export async function loginEnvironment(options: LoginOptions): Promise<LoginOutcome> {
  const { service, signal } = options;
  const code = await requestCode(service, signal);
  options.onCode(code);
  const polled = await pollToken(service, code, signal);
  if (polled.kind !== "token") return polled;
  const { token } = polled;
  try {
    return await linkEnvironmentToAccount({
      service,
      bearer: token,
      stateDirectory: options.stateDirectory,
      name: options.name,
      ...(signal && { signal }),
    });
  } finally {
    await signOut(service, token);
  }
}
