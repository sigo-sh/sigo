import { and, eq, inArray, lt } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  pushGatewayReceiptsSchema,
  pushGatewayRegistrationSchema,
  pushGatewaySendSchema,
  type PushGatewayRoute,
} from "../contract.ts";
import {
  expo,
  failure,
  json,
  parse,
  receiptsResponseSchema,
  sendResponseSchema,
  type ExpoTicket,
} from "./expo.ts";
import { pushForwards, pushRegistrations } from "./schema.ts";

// 推送网关：环境（已由调用方按 EnvironmentLink 验过签）登记设备 token、提交密封投递、查回执。
// 网关把 token 换进消息转给 Expo Push；只保存 token 和转发记录，消息本身不落库。

export type PushGatewayDatabase = DrizzleD1Database<Record<string, unknown>>;

export interface PushGatewayOptions {
  db: PushGatewayDatabase;
  /** Expo 项目开启增强推送安全时需要的 access token。 */
  expoAccessToken?: string | undefined;
  now?: () => number;
}

/** 网关请求体上限：一条密封提醒不超过 4 KB，留出 JSON 外壳。 */
export const MAX_PUSH_GATEWAY_BODY = 8192;
/** 转发记录保留时长：覆盖 Expo 回执可查的时间（约一天）并留余量。 */
export const PUSH_FORWARD_RETENTION_MS: number = 7 * 24 * 60 * 60 * 1000;
/**
 * 处理一条已验签的网关请求。`body` 是调用方读出并参与验签的请求体原文。
 */
export async function handlePushGateway(
  request: Request,
  route: PushGatewayRoute,
  body: string,
  options: PushGatewayOptions,
): Promise<Response> {
  const { db } = options;
  const now = options.now?.() ?? Date.now();
  const { environmentId } = route;

  if (route.action === "registration") {
    const owned = and(
      eq(pushRegistrations.environmentId, environmentId),
      eq(pushRegistrations.device, route.device),
    );
    if (request.method === "DELETE") {
      await db.delete(pushRegistrations).where(owned);
      return json({ revoked: true });
    }
    if (request.method !== "PUT") return new Response(null, { status: 405 });
    const registration = parse(pushGatewayRegistrationSchema, body);
    if (!registration) return failure("invalid_request", 400);
    await db
      .insert(pushRegistrations)
      .values({ environmentId, device: route.device, ...registration, registeredAt: new Date(now) })
      .onConflictDoUpdate({
        target: [pushRegistrations.environmentId, pushRegistrations.device],
        set: registration,
      });
    return json({ registered: true });
  }

  if (request.method !== "POST") return new Response(null, { status: 405 });

  if (route.action === "send") {
    const send = parse(pushGatewaySendSchema, body);
    if (!send) return failure("invalid_request", 400);
    const [registration] = await db
      .select({ token: pushRegistrations.token })
      .from(pushRegistrations)
      .where(
        and(
          eq(pushRegistrations.environmentId, environmentId),
          eq(pushRegistrations.device, send.device),
        ),
      )
      .limit(1);
    if (!registration) return failure("device_not_registered", 404);
    const [, reserved] = await db.batch([
      db
        .delete(pushForwards)
        .where(lt(pushForwards.forwardedAt, new Date(now - PUSH_FORWARD_RETENTION_MS))),
      db
        .insert(pushForwards)
        .values({
          environmentId,
          id: send.id,
          device: send.device,
          token: registration.token,
          forwardedAt: new Date(now),
        })
        .onConflictDoNothing()
        .returning({ id: pushForwards.id }),
    ]);
    if (!reserved.length) return failure("duplicate", 409);
    const forward = and(
      eq(pushForwards.environmentId, environmentId),
      eq(pushForwards.id, send.id),
    );
    let ticket: ExpoTicket;
    try {
      ({ data: ticket } = sendResponseSchema.parse(
        await expo("send", { ...send.message, to: registration.token }, options.expoAccessToken),
      ));
    } catch {
      // 没转发出去：放掉占下的 id，同一 id 可以重试。
      await db.delete(pushForwards).where(forward);
      return failure("provider_unavailable", 502);
    }
    await db
      .update(pushForwards)
      .set({ ticket: ticket.id ?? null })
      .where(forward);
    // token 已失效：网关不再为这台设备持有它，环境下次登记时换上新 token。
    if (ticket.details?.error === "DeviceNotRegistered")
      await removeToken(db, environmentId, send.device, registration.token);
    return json({ data: ticket });
  }

  const receipts = parse(pushGatewayReceiptsSchema, body);
  if (!receipts) return failure("invalid_request", 400);
  const forwards = await db
    .select({ ticket: pushForwards.ticket, device: pushForwards.device, token: pushForwards.token })
    .from(pushForwards)
    .where(
      and(
        eq(pushForwards.environmentId, environmentId),
        inArray(pushForwards.ticket, receipts.ids),
      ),
    );
  const owned = new Map(
    forwards.flatMap(({ ticket, ...sent }) => (ticket ? [[ticket, sent]] : [])),
  );
  if (!owned.size) return json({ data: {} });
  let data: Record<string, ExpoTicket>;
  try {
    ({ data } = receiptsResponseSchema.parse(
      await expo("getReceipts", { ids: [...owned.keys()] }, options.expoAccessToken),
    ));
  } catch {
    return failure("provider_unavailable", 502);
  }
  const visible: Record<string, ExpoTicket> = {};
  for (const [ticket, { device, token }] of owned) {
    const receipt = data[ticket];
    if (!receipt) continue;
    visible[ticket] = receipt;
    // 只删发这条时的 token：环境此后重新登记的新 token 不受旧回执影响。
    if (receipt.details?.error === "DeviceNotRegistered" && token)
      await removeToken(db, environmentId, device, token);
  }
  return json({ data: visible });
}

async function removeToken(
  db: PushGatewayDatabase,
  environmentId: string,
  device: string,
  token: string,
) {
  await db
    .delete(pushRegistrations)
    .where(
      and(
        eq(pushRegistrations.environmentId, environmentId),
        eq(pushRegistrations.device, device),
        eq(pushRegistrations.token, token),
      ),
    );
}
