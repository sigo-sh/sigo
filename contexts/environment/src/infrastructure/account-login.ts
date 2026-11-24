import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  ACCOUNT_AUTH_PATH,
  accountSessionSchema,
  DEVICE_CLIENT_ID,
  DEVICE_GRANT_TYPE,
  deviceCodeSchema,
  deviceTokenErrorSchema,
  deviceTokenSchema,
  type DeviceCode,
} from "@herdbeat/accounts/contract";
import {
  ACCOUNT_ENVIRONMENTS_PATH,
  environmentLinkErrorSchema,
  environmentLinkMessage,
  environmentLinkedSchema,
} from "@herdbeat/relay/contract";

import { loadEnvironmentId } from "./environment-identity.ts";
import { loadRelayIdentity } from "./relay-identity.ts";

// `herdbeat login`：设备码（RFC 8628）换一次账号会话，用环境身份密钥登记 EnvironmentLink，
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

/** 按 RFC 8628 §3.5 轮询：pending 继续等，slow_down 每次加 5 秒。 */
async function pollToken(
  service: URL,
  code: DeviceCode,
  signal?: AbortSignal,
): Promise<{ kind: "token"; token: string } | { kind: "denied" } | { kind: "expired" }> {
  let interval = code.interval * 1000;
  for (;;) {
    await wait(interval, signal);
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

async function readLinkedAccount(service: URL, bearer: string): Promise<LinkedAccount> {
  const response = await request(service, ACCOUNT_AUTH_PATH + "/get-session", { bearer });
  const session = accountSessionSchema.safeParse(await readJson(response));
  if (!response.ok || !session.success || !session.data)
    throw new LoginServiceError("Account session unavailable.");
  const { id, name, email } = session.data.user;
  return { id, name, email };
}

function encodeBase64Url(bytes: ArrayBuffer) {
  return Buffer.from(bytes).toString("base64url");
}

async function linkEnvironment(
  service: URL,
  bearer: string,
  account: LinkedAccount,
  options: LoginOptions,
): Promise<LoginOutcome> {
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

/** 完整的 `herdbeat login`：申请短码、等待 Web 确认、登记 EnvironmentLink、退出临时会话。 */
export async function loginEnvironment(options: LoginOptions): Promise<LoginOutcome> {
  const { service, signal } = options;
  const code = await requestCode(service, signal);
  options.onCode(code);
  const polled = await pollToken(service, code, signal);
  if (polled.kind !== "token") return polled;
  const { token } = polled;
  try {
    const account = await readLinkedAccount(service, token);
    return await linkEnvironment(service, token, account, options);
  } finally {
    await signOut(service, token);
  }
}

export interface AccountLink {
  /** 环境挂在哪个 Herdbeat 服务上（origin）。 */
  service: string;
  accountId: string;
  linkedAt: Date;
}

function openLinkDatabase(directory: string) {
  const database = new DatabaseSync(join(directory, "environment.sqlite"));
  database.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS account_link (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      service TEXT NOT NULL, account_id TEXT NOT NULL, linked_at INTEGER NOT NULL
    );
  `);
  return database;
}

function saveAccountLink(directory: string, link: { service: string; accountId: string }) {
  const database = openLinkDatabase(directory);
  try {
    database
      .prepare("INSERT OR REPLACE INTO account_link VALUES (1, ?, ?, ?)")
      .run(link.service, link.accountId, Date.now());
  } finally {
    database.close();
  }
}

/** 环境当前挂在哪个服务的哪个账号上；没有 `herdbeat login` 过时返回 undefined。 */
export function loadAccountLink(directory: string): AccountLink | undefined {
  loadEnvironmentId(directory);
  const database = openLinkDatabase(directory);
  try {
    const row = database
      .prepare("SELECT service, account_id, linked_at FROM account_link WHERE singleton = 1")
      .get();
    if (
      !row ||
      typeof row.service !== "string" ||
      typeof row.account_id !== "string" ||
      typeof row.linked_at !== "number"
    )
      return undefined;
    return { service: row.service, accountId: row.account_id, linkedAt: new Date(row.linked_at) };
  } finally {
    database.close();
  }
}
