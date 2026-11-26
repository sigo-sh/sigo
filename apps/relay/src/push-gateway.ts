import type { AccountService, RateLimitRule } from "@sigo/accounts/server";
import type {
  PushCredentialAction,
  PushGatewayRoute,
  PushInstallationRoute,
} from "@sigo/notifications/contract";
import {
  handleLiveActivityReport,
  handlePushCredential,
  handlePushGateway,
  handlePushInstallation,
  MAX_PUSH_GATEWAY_BODY,
  type ApnsClient,
  type PushCredentialOptions,
} from "@sigo/notifications/gateway";
import { findEnvironmentLink, verifyEnvironmentRequest } from "@sigo/relay/server";

import type { Database } from "./database.ts";

// 推送网关入口：Companion 直接调用（不经中继、不开 CORS），用 EnvironmentLink 登记的环境公钥验签后
// 交给 notifications 网关。环境没挂在账号上或签名不对一律 401，不区分原因。

/** 每个出口 IP 每分钟的网关请求数；一台电脑的提醒远低于此。 */
const PUSH_RATE_LIMIT: RateLimitRule = { bucket: "push", max: 600, windowSeconds: 60 };

function reject(error: "invalid_request" | "invalid_signature" | "rate_limited", status: number) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handlePushGatewayRequest(
  request: Request,
  route: PushGatewayRoute,
  db: Database,
  accounts: AccountService | undefined,
  expoAccessToken: string | undefined,
  apns: ApnsClient | undefined,
): Promise<Response> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_PUSH_GATEWAY_BODY)
    return reject("invalid_request", 413);
  const body = await request.text();
  if (body.length > MAX_PUSH_GATEWAY_BODY) return reject("invalid_request", 413);
  const link = await findEnvironmentLink(db, route.environmentId);
  const verified =
    link &&
    (await verifyEnvironmentRequest({
      publicKey: link.publicKey,
      method: request.method,
      path: new URL(request.url).pathname,
      authorization: request.headers.get("Authorization"),
      body,
    }));
  if (!link || !verified) return reject("invalid_signature", 401);
  if (accounts && !(await accounts.consumeRateLimit(request, PUSH_RATE_LIMIT)))
    return reject("rate_limited", 429);
  if (route.action === "live-activity")
    return handleLiveActivityReport(request, route.environmentId, link.accountId, body, {
      db,
      apns,
    });
  return handlePushGateway(request, route, body, { db, expoAccessToken });
}

/** 手机为推送凭据调用的路由每个 IP 每分钟的次数：开 App、登记电脑时才调用。 */
const PUSH_INSTALLATION_RATE_LIMIT: RateLimitRule = {
  bucket: "push-installation",
  max: 60,
  windowSeconds: 60,
};

async function readBody(request: Request): Promise<string | undefined> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_PUSH_GATEWAY_BODY) return;
  const body = await request.text();
  return body.length > MAX_PUSH_GATEWAY_BODY ? undefined : body;
}

/**
 * 官方 App 用安装密钥管理推送安装：领推送凭据、登记实时活动 token、退出时删除（SIGO-83）。
 * 不要账号会话：登录自建服务的手机在官方服务上没有账号。
 */
export async function handlePushInstallationRequest(
  request: Request,
  route: PushInstallationRoute,
  options: PushCredentialOptions,
  accounts: AccountService | undefined,
): Promise<Response> {
  if (accounts && !(await accounts.consumeRateLimit(request, PUSH_INSTALLATION_RATE_LIMIT)))
    return reject("rate_limited", 429);
  const body = await readBody(request);
  if (body === undefined) return reject("invalid_request", 413);
  return handlePushInstallation(request, route, body, options);
}

/**
 * 凭据路由每个 IP 每分钟的次数：在查凭据之前先挡住拿伪造凭据刷库的请求。一个出口后面可能有多台
 * 自建服务的电脑，取得比单份凭据的上限（每分钟 120 次）宽得多。
 */
const PUSH_CREDENTIAL_IP_RATE_LIMIT: RateLimitRule = {
  bucket: "push-credential",
  max: 600,
  windowSeconds: 60,
};

/** 自建服务的 Companion 拿推送凭据转发：网关只认凭据、按凭据限流，不看来源服务器（SIGO-83）。 */
export async function handlePushCredentialRequest(
  request: Request,
  action: PushCredentialAction,
  options: PushCredentialOptions,
  accounts: AccountService | undefined,
): Promise<Response> {
  if (accounts && !(await accounts.consumeRateLimit(request, PUSH_CREDENTIAL_IP_RATE_LIMIT)))
    return reject("rate_limited", 429);
  const body = await readBody(request);
  if (body === undefined) return reject("invalid_request", 413);
  return handlePushCredential(request, action, body, options);
}
