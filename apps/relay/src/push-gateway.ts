import type { AccountService, RateLimitRule } from "@sigo/accounts/server";
import type { PushGatewayRoute } from "@sigo/notifications/contract";
import {
  handleLiveActivityReport,
  handlePushGateway,
  MAX_PUSH_GATEWAY_BODY,
  type ApnsClient,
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
