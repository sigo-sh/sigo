import type { AccountService } from "@sigo/accounts/server";
import {
  ApnsClient,
  handleLiveActivityInstallation,
  MAX_LIVE_ACTIVITY_BODY,
  type LiveActivityGatewayOptions,
} from "@sigo/notifications/gateway";

import type { Database } from "./database.ts";

// 锁屏实时活动入口：手机用账号会话（Bearer）登记安装；网关的 APNs 配置也在这里从 Worker 变量读出。
// 手机不是浏览器，不开 CORS。

export interface ApnsBindings {
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  /** .p8 原文（PEM），用 `wrangler secret put` 设置，不进仓库。 */
  APNS_PRIVATE_KEY?: string;
  /** 默认 sh.sigo.app。 */
  APNS_BUNDLE_ID?: string;
  /** 只给本地验收：本机 HTTP/2 转发器（workerd 本地只有 HTTP/1.1）。 */
  APNS_ORIGIN?: string;
}

/** 缺 key 时为 undefined：网关照常记账，不发实时活动推送。 */
export function readApns(env: ApnsBindings): ApnsClient | undefined {
  if (!env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_PRIVATE_KEY) return;
  return new ApnsClient({
    keyId: env.APNS_KEY_ID,
    teamId: env.APNS_TEAM_ID,
    privateKey: env.APNS_PRIVATE_KEY,
    bundleId: env.APNS_BUNDLE_ID ?? "sh.sigo.app",
    origin: env.APNS_ORIGIN,
  });
}

export async function handleLiveActivityInstallationRequest(
  request: Request,
  installation: string,
  accounts: AccountService,
  options: LiveActivityGatewayOptions,
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "PUT" && request.method !== "DELETE")
    return new Response(null, { status: 405, headers });
  const accountId = await accounts.authenticate(request);
  if (!accountId) return Response.json({ error: "session_required" }, { status: 401, headers });
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_LIVE_ACTIVITY_BODY)
    return Response.json({ error: "invalid_request" }, { status: 413, headers });
  const body = await request.text();
  if (body.length > MAX_LIVE_ACTIVITY_BODY)
    return Response.json({ error: "invalid_request" }, { status: 413, headers });
  return handleLiveActivityInstallation(request, accountId, installation, body, options);
}

export type { Database };
