/**
 * 设备会话（ADR-0207 §6）：列出本人全部设备会话、按 `session_id` 登出。会话结束不删行——
 * 电脑会话的 agent 可能还在链上，列表里以「待撤销」出现，撤销走手机预签 + 串行中继。
 *
 *   GET    /me/sessions                  { items }
 *   POST   /me/sessions/current/renewal  电脑凭已签的 `renew` 待签请求续期 30 天、换上新 agent 地址（ADR-0207 §5）
 *   DELETE /me/sessions/:sessionId       手机结束本人任一会话（幂等）；电脑只能经 DELETE /auth/session 退出本机——
 *                                         登出别的电脑要手机确认（ADR-0207 §6，SIGLA-1705）
 */
import { Hono } from "hono";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  endDeviceSessionEndpoint,
  listDeviceSessionsEndpoint,
  renewComputerSessionEndpoint,
} from "@sigla/users/contract";
import {
  createD1DeviceSessionRepository,
  renewComputerSession,
  UserError,
} from "@sigla/users/server";

import type { ServerEnv } from "../../../bindings";
import { signInbox } from "../sign-requests/signRequestRoutes";
import {
  deviceSessionWire,
  requireUserSession,
  userBearer,
  userDatabase,
  userRuntime,
  verifiedSessionOf,
} from "../userHttp";
import { sessionsEnded } from "./sessionsEnded";

export const deviceSessionRoutes = new Hono<ServerEnv>();

// 契约门（ADR-0319）：形状、方法门与入参校验来自 `@sigla/users/contract` 的描述符，响应出口按契约自检；鉴权挂 `before`。
mountEndpoint(
  deviceSessionRoutes,
  listDeviceSessionsEndpoint,
  async (_input, c) => {
    const deps = userRuntime(c);
    const session = verifiedSessionOf(c);
    const items = await createD1DeviceSessionRepository(userDatabase(c)).list(
      session.userId,
      await deps.credentials.hash(userBearer(c)),
      new Date(c.get("nowMs")).toISOString(),
    );
    return { items: items.map(deviceSessionWire) };
  },
  { base: listDeviceSessionsEndpoint.path, before: requireUserSession() },
);

mountEndpoint(
  deviceSessionRoutes,
  renewComputerSessionEndpoint,
  async ({ requestId }, c) => {
    const session = verifiedSessionOf(c);
    const now = c.get("nowMs");
    const outcome = await signInbox(c.env, session.userId).read(
      requestId,
      { sessionId: session.sessionId, client: session.client },
      now,
    );
    if (!outcome.ok) throw new UserError("RENEWAL_INVALID");
    return renewComputerSession(
      { sessions: createD1DeviceSessionRepository(userDatabase(c)) },
      { actor: session, request: outcome.request, now },
    );
  },
  { base: listDeviceSessionsEndpoint.path, before: requireUserSession(["web", "desktop"]) },
);

mountEndpoint(
  deviceSessionRoutes,
  endDeviceSessionEndpoint,
  async ({ sessionId }, c) => {
    const session = verifiedSessionOf(c);
    const now = c.get("nowMs");
    const found = await createD1DeviceSessionRepository(userDatabase(c)).end(
      session.userId,
      sessionId,
      new Date(now).toISOString(),
    );
    if (!found) throw new UserError("SESSION_NOT_FOUND");
    await sessionsEnded(c.env, session.userId, [sessionId], now);
    return undefined;
  },
  { base: listDeviceSessionsEndpoint.path, before: requireUserSession(["mobile"]) },
);
