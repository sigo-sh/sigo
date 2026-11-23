import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  enrollLoginDeviceEndpoint,
  listLoginDevicesEndpoint,
  loginDeviceRevocationEndpoint,
  revokeLoginDeviceEndpoint,
} from "@sigla/users/contract";
import { createD1LoginDeviceRepository } from "@sigla/users/server";

import type { ServerEnv } from "../../../bindings";
import { notificationsRuntime } from "../../notifications/notificationsServer";
import { sessionsEnded } from "../sessions/sessionsEnded";
import {
  requireUserActor,
  userBearer,
  userDatabase,
  userRuntime,
  verifiedActorOf,
} from "../userHttp";

/** `/me/devices`：登录设备（手机安装）。契约门（ADR-0319，SIG-228）——形状与方法门来自描述符，鉴权挂 `before`。 */
export const userDeviceRoutes = new Hono<ServerEnv>();
const base = listLoginDevicesEndpoint.path;

mountEndpoint(
  userDeviceRoutes,
  enrollLoginDeviceEndpoint,
  async (installation, c) =>
    createD1LoginDeviceRepository(userDatabase(c)).enroll(
      verifiedActorOf(c),
      await userRuntime(c).credentials.hash(userBearer(c)),
      installation,
      new Date(c.get("nowMs")).toISOString(),
    ),
  { base, before: requireUserActor() },
);

mountEndpoint(
  userDeviceRoutes,
  listLoginDevicesEndpoint,
  async ({ cursor }, c) =>
    createD1LoginDeviceRepository(userDatabase(c)).list(
      verifiedActorOf(c),
      await userRuntime(c).credentials.hash(userBearer(c)),
      new Date(c.get("nowMs")).toISOString(),
      cursor ?? "",
    ),
  { base, before: requireUserActor() },
);

mountEndpoint(
  userDeviceRoutes,
  revokeLoginDeviceEndpoint,
  async ({ deviceId, generation }, c) => {
    const actor = verifiedActorOf(c);
    const nowMs = c.get("nowMs");
    const devices = createD1LoginDeviceRepository(userDatabase(c));
    const revoked = await devices.revoke(
      actor,
      deviceId,
      generation,
      new Date(nowMs).toISOString(),
    );
    if (!revoked) throw new HTTPException(404, { message: "DEVICE_NOT_FOUND" });
    // 被结束的会话立即推给 bot 断连（ADR-0310）；推送失败不挡撤销，bot 下一条消息兜底复验。
    await sessionsEnded(c.env, actor, revoked.endedSessionIds, nowMs);
    await notificationsRuntime(c.env).subscriptions.revokeUserDevice(
      actor,
      revoked.installationId,
      generation,
      revoked.revokedAt,
    );
    await devices.acknowledgeNotifications(actor, deviceId, generation);
    // 推送撤订已收口（上一步写下）；`revoking` 只剩「撤订未收口」一种含义，由 `/revocation` 呈现（ADR-0310）。
    return { status: "revoked" as const };
  },
  { base, before: requireUserActor() },
);

mountEndpoint(
  userDeviceRoutes,
  loginDeviceRevocationEndpoint,
  async ({ deviceId, generation }, c) => {
    const revoked = await createD1LoginDeviceRepository(userDatabase(c)).revocation(
      verifiedActorOf(c),
      deviceId,
      generation,
    );
    if (!revoked) throw new HTTPException(404, { message: "DEVICE_NOT_FOUND" });
    return { status: revoked.notificationsRevoked ? ("revoked" as const) : ("revoking" as const) };
  },
  { base, before: requireUserActor() },
);
