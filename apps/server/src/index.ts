/**
 * Sigla API Worker 入口（ADR-0083）——本仓第一方模块化后端/BFF，独立于 web 壳部署。
 *
 * 承载面：不能进浏览器的密钥（`/api/builder/v1/sign`）与公开读聚合（`/api/prediction/v1/*`）。
 * 🔒 **永不成为订单、资产、仓位、成交等金融状态的权威源**（宪法原句）——那些的权威源是
 * Hyperliquid / Polymarket 基础设施。
 *
 * 防滥用：公开/签名端点经 CORS 与 per-isolate best-effort 限流；Builder 能力由 #124 继续收窄。
 */
import { reportError } from "@sigla/observability/cloudflare";
import { maintainUserData } from "@sigla/users/server";

import { createServerApp } from "./app";
import type { Env } from "./bindings";
import { runAutoGroupReconcile } from "./ops/autoGroupReconcile";
import { runUserGroupRetention } from "./ops/groupRetention";
import {
  observeServer,
  observeServerDurableObject,
  observeServerEntrypoint,
} from "./platform/observability";
import { runCryptoPrepay } from "./routes/billing/cryptoPrepay";
import { consumeNotificationBatch, maintainNotifications } from "./routes/notifications/consumer";
import { NotificationStream as NotificationStreamDurableObject } from "./routes/notifications/NotificationStream";
import { SocialInbox as SocialInboxDurableObject } from "./routes/social/SocialInbox";
import { SessionRpc as SessionRpcEntrypoint } from "./routes/users/sessionRpc";
import { PhoneSignInbox as PhoneSignInboxDurableObject } from "./routes/users/sign-requests/PhoneSignInbox";

// 推送生产方 DO 经 Sentry 包裹（SIG-56）：投进推送车道的 outbox 信封带得上 trace。
export const NotificationStream = observeServerDurableObject(NotificationStreamDurableObject);
// 同名类型：`wrangler types` 生成的 `DurableObjectNamespace<import("./index").X>` 要的是实例类型。
export type NotificationStream = NotificationStreamDurableObject;
export { PairingSession } from "./routes/users/pairing/PairingSession";
export const PhoneSignInbox = observeServerDurableObject(PhoneSignInboxDurableObject);
export type PhoneSignInbox = PhoneSignInboxDurableObject;
export { SocialDirectConversation } from "./routes/social/SocialDirectConversation";
export const SocialInbox = observeServerDurableObject(SocialInboxDurableObject);
export type SocialInbox = SocialInboxDurableObject;
export { SocialGroup } from "./routes/social/SocialGroup";
export { SocialGroupFanout } from "./routes/social/SocialGroupFanout";
// service binding RPC 命名入口：apps/bot 经它验 users 会话（ADR-0188）。经 Sentry 包裹（ADR-0317 §4）：错误上报 + flush。
export const SessionRpc = observeServerEntrypoint(SessionRpcEntrypoint);
const app = createServerApp();

/**
 * 定时任务失败：只记事件名与错误类（ADR-0317 §5），不记 `error.message` 原文（可能带地址 / SQL 等内部细节），
 * 原错误交给 Sentry（出境前白名单脱敏）。
 */
function reportScheduledFailure(event: string) {
  return (error: unknown): void => {
    console.error(
      JSON.stringify({ event, errorClass: error instanceof Error ? error.name : typeof error }),
    );
    reportError(error);
  };
}

// Cloudflare 模块 Worker 契约：入口必须 default export（Hono app 自带 `fetch`）。
// 该 default export 在 eslint 白名单第 7 条（`no-default-export` 例外）里。
// 外层由 `observeServer` 包裹（ADR-0317）：配了 `SENTRY_DSN` 才初始化 Sentry，否则原样走 handler。
export default observeServer({
  fetch: app.fetch,
  queue: consumeNotificationBatch,
  scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): void {
    const now = Date.now();
    ctx.waitUntil(
      maintainNotifications(env, now).catch(
        reportScheduledFailure("maintain_notifications_failed"),
      ),
    );
    if (env.USER_DB) {
      ctx.waitUntil(
        maintainUserData(env.USER_DB.withSession("first-primary"), now).catch(
          reportScheduledFailure("maintain_user_data_failed"),
        ),
      );
    }
    // 自动群对账（ADR-0280 §5，SIGLA-2300）：时间按计划时刻，不用执行时刻。
    ctx.waitUntil(
      runAutoGroupReconcile(env, event.scheduledTime).catch(
        reportScheduledFailure("auto_group_reconcile_failed"),
      ),
    );
    // 自建群解散满 30 天删除（ADR-0278 §9，SIGLA-2308）：与自动群的 1 年保留期分开跑。
    ctx.waitUntil(
      runUserGroupRetention(env, event.scheduledTime).catch(
        reportScheduledFailure("user_group_retention_failed"),
      ),
    );
    // 加密预付（ADR-0236 决策 24，SIGLA-1932）：收款地址账本入账 + pending 过期 + 90 天清理。
    ctx.waitUntil(runCryptoPrepay(env).catch(reportScheduledFailure("crypto_prepay_failed")));
  },
});
