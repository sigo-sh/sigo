import { and, eq, inArray, lt } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { z } from "zod";

import {
  pushGatewayReceiptsSchema,
  pushGatewayRegistrationSchema,
  pushGatewaySendSchema,
  type PushGatewayError,
  type PushGatewayRoute,
} from "../contract.ts";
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
const EXPO_PUSH = "https://exp.host/--/api/v2/push/";
const EXPO_TIMEOUT_MS = 5000;

const ticketSchema = z.object({
  status: z.enum(["ok", "error"]),
  id: z.string().optional(),
  details: z.object({ error: z.string().optional() }).optional(),
});
const sendResponseSchema = z.object({ data: ticketSchema });
const receiptsResponseSchema = z.object({ data: z.record(z.string(), ticketSchema) });

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function failure(error: PushGatewayError["error"], status: number) {
  return json({ error }, status);
}

function parse<T>(schema: z.ZodType<T>, body: string): T | undefined {
  try {
    const parsed = schema.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

async function expo(path: "send" | "getReceipts", body: object, accessToken?: string) {
  const response = await fetch(EXPO_PUSH + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
    },
    body: JSON.stringify(body),
    // Workers 不支持 redirect: "error"；manual 下 3xx 不是 ok，按失败处理。
    redirect: "manual",
    signal: AbortSignal.timeout(EXPO_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Expo Push request failed.");
  }
  return response.json();
}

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
        .values({ environmentId, id: send.id, device: send.device, forwardedAt: new Date(now) })
        .onConflictDoNothing()
        .returning({ id: pushForwards.id }),
    ]);
    if (!reserved.length) return failure("duplicate", 409);
    let ticket: z.infer<typeof ticketSchema>;
    try {
      ({ data: ticket } = sendResponseSchema.parse(
        await expo("send", { ...send.message, to: registration.token }, options.expoAccessToken),
      ));
    } catch {
      return failure("provider_unavailable", 502);
    }
    await db
      .update(pushForwards)
      .set({ ticket: ticket.id ?? null })
      .where(and(eq(pushForwards.environmentId, environmentId), eq(pushForwards.id, send.id)));
    // token 已失效：网关不再为这台设备持有它，环境下次登记时换上新 token。
    if (ticket.details?.error === "DeviceNotRegistered")
      await removeToken(db, environmentId, send.device, registration.token);
    return json({ data: ticket });
  }

  const receipts = parse(pushGatewayReceiptsSchema, body);
  if (!receipts) return failure("invalid_request", 400);
  const forwards = await db
    .select({ ticket: pushForwards.ticket, device: pushForwards.device })
    .from(pushForwards)
    .where(
      and(
        eq(pushForwards.environmentId, environmentId),
        inArray(pushForwards.ticket, receipts.ids),
      ),
    );
  const owned = new Map(
    forwards.flatMap(({ ticket, device }) => (ticket ? [[ticket, device]] : [])),
  );
  if (!owned.size) return json({ data: {} });
  let data: Record<string, z.infer<typeof ticketSchema>>;
  try {
    ({ data } = receiptsResponseSchema.parse(
      await expo("getReceipts", { ids: [...owned.keys()] }, options.expoAccessToken),
    ));
  } catch {
    return failure("provider_unavailable", 502);
  }
  const visible: Record<string, z.infer<typeof ticketSchema>> = {};
  for (const [ticket, device] of owned) {
    const receipt = data[ticket];
    if (!receipt) continue;
    visible[ticket] = receipt;
    if (receipt.details?.error === "DeviceNotRegistered")
      await db
        .delete(pushRegistrations)
        .where(
          and(
            eq(pushRegistrations.environmentId, environmentId),
            eq(pushRegistrations.device, device),
          ),
        );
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
