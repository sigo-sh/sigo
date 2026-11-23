/**
 * Sigla 系统通知通道（SIGLA-2329）：申诉结果 / 举报结果只走这里，不挂在群里。挂在 `/api/social/v1/notifications`：
 *
 *   GET  /?cursor=     新 → 旧，每页 50；首页带未读数
 *   POST /read         { notificationIds?: string[] } 标已读；不带 = 全部标已读
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  markSocialSystemNotificationsReadEndpoint,
  SOCIAL_NOTIFICATIONS_API_BASE,
  socialSystemNotificationsEndpoint,
} from "@sigla/social/contract";
import { createD1SystemNotifications } from "@sigla/social/server";

import type { ServerEnv } from "../../bindings";
import { actorOf, requireActor } from "./socialAuth";
import { socialDb } from "./socialServer";

export const systemNotificationRoutes = new Hono<ServerEnv>();

const mount = { base: SOCIAL_NOTIFICATIONS_API_BASE } as const;
const authed = { ...mount, before: requireActor } as const;

mountEndpoint(
  systemNotificationRoutes,
  socialSystemNotificationsEndpoint,
  async ({ cursor }, c) => {
    const actor = actorOf(c);
    const page = await createD1SystemNotifications(socialDb(c)).page(actor, cursor ?? null);
    if (page === null) throw new HTTPException(400, { message: "BAD_REQUEST" });
    return page;
  },
  authed,
);

mountEndpoint(
  systemNotificationRoutes,
  markSocialSystemNotificationsReadEndpoint,
  async ({ notificationIds }, c) => {
    const actor = actorOf(c);
    await createD1SystemNotifications(socialDb(c)).markRead(
      actor,
      notificationIds ?? [],
      new Date(c.get("nowMs")).toISOString(),
    );
    return { ok: true } as const;
  },
  authed,
);
