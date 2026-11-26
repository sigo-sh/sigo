import { and, count, eq, inArray, lt, sql } from "drizzle-orm";

import {
  pushCredentialRequestSchema,
  pushCredentialSchema,
  pushCredentialSendSchema,
  pushGatewayReceiptsSchema,
  pushInstallationSecretSchema,
  type PushCredentialAction,
  type PushInstallationRoute,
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
import { PUSH_FORWARD_RETENTION_MS, type PushGatewayOptions } from "./handler.ts";
import {
  forgetPushInstallation,
  handleLiveActivityInstallation,
  readLiveActivityReport,
  refreshInstallationLiveActivity,
  type LiveActivityGatewayOptions,
} from "./live-activity.ts";
import {
  pushCredentialForwards,
  pushCredentialReports,
  pushCredentials,
  pushInstallations,
} from "./schema.ts";

// 自建服务经官方网关（ADR-0007、SIGO-83）。两类调用方：
// - 官方 App 用安装密钥管理自己的安装：为每台电脑领推送凭据、登记实时活动 token、退出时整个删除；
// - 自建服务的 Companion 只拿得出凭据：网关不认来源服务器，凭据对上哪份登记，就只能发给那台手机。
// 安装密钥和凭据都只存 SHA-256；每份凭据按固定窗口限流。

export type PushCredentialOptions = PushGatewayOptions & LiveActivityGatewayOptions;

/** 每份凭据每分钟能调用几次网关：一台电脑对一台手机的提醒、回执和实时活动上报远低于此。 */
export const PUSH_CREDENTIAL_RATE_LIMIT = { max: 120, windowMs: 60_000 } as const;
/** 一台安装最多领几份凭据（几台电脑）：挡住拿一个安装无限签凭据。 */
export const MAX_PUSH_CREDENTIALS_PER_INSTALLATION = 64;

async function digest(secret: string): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)),
  );
  return btoa(String.fromCharCode(...hash))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** `Authorization: Bearer <密钥>`，形状不对时 undefined。 */
function bearer(request: Request, schema: typeof pushCredentialSchema): string | undefined {
  const match = /^Bearer (\S+)$/.exec(request.headers.get("Authorization") ?? "");
  const parsed = schema.safeParse(match?.[1]);
  return parsed.success ? parsed.data : undefined;
}

/**
 * 安装密钥对得上就返回 true。安装还不存在时以这把密钥建立（首次使用即绑定）：
 * 安装号是手机生成的随机 UUID，别人猜不到；建立后换密钥只能先删除整个安装。
 */
async function ownInstallation(
  db: PushGatewayOptions["db"],
  installation: string,
  secret: string,
  now: number,
  create: boolean,
): Promise<boolean | "missing"> {
  const secretHash = await digest(secret);
  if (create)
    await db
      .insert(pushInstallations)
      .values({ installation, secretHash, createdAt: new Date(now) })
      .onConflictDoNothing();
  const [row] = await db
    .select({ secretHash: pushInstallations.secretHash })
    .from(pushInstallations)
    .where(eq(pushInstallations.installation, installation))
    .limit(1);
  if (!row) return "missing";
  return row.secretHash === secretHash;
}

/** 手机用安装密钥调用的路由（调用方已按 IP 限流）。 */
export async function handlePushInstallation(
  request: Request,
  route: PushInstallationRoute,
  body: string,
  options: PushCredentialOptions,
): Promise<Response> {
  const { db } = options;
  const now = options.now?.() ?? Date.now();
  const secret = bearer(request, pushInstallationSecretSchema);
  if (!secret) return failure("invalid_credential", 401);
  const { installation } = route;

  if (route.action === "installation") {
    if (request.method !== "DELETE") return new Response(null, { status: 405 });
    const owned = await ownInstallation(db, installation, secret, now, false);
    if (owned === false) return failure("invalid_credential", 401);
    if (owned === true) await forgetPushInstallation(db, installation);
    return json({ revoked: true });
  }

  if (route.action === "live-activity") {
    if (request.method !== "PUT" && request.method !== "DELETE")
      return new Response(null, { status: 405 });
    const owned = await ownInstallation(db, installation, secret, now, request.method === "PUT");
    if (owned === "missing") return json({ revoked: true });
    if (!owned) return failure("invalid_credential", 401);
    return handleLiveActivityInstallation(request, null, installation, body, options);
  }

  if (request.method !== "POST") return new Response(null, { status: 405 });
  const issue = parse(pushCredentialRequestSchema, body);
  if (!issue) return failure("invalid_request", 400);
  if ((await ownInstallation(db, installation, secret, now, true)) !== true)
    return failure("invalid_credential", 401);
  const [held] = await db
    .select({ count: count() })
    .from(pushCredentials)
    .where(
      and(
        eq(pushCredentials.installation, installation),
        sql`${pushCredentials.registration} <> ${issue.registration}`,
      ),
    );
  if ((held?.count ?? 0) >= MAX_PUSH_CREDENTIALS_PER_INSTALLATION)
    return failure("rate_limited", 429);
  const credential = randomSecret();
  const values = {
    secretHash: await digest(credential),
    token: issue.token,
    platform: issue.platform,
    issuedAt: new Date(now),
    windowStart: now,
    windowCount: 0,
  };
  // 同一登记再领一次：换新凭据（旧的随即失效）。登记号已归别的安装时不覆盖。
  const issued = await db
    .insert(pushCredentials)
    .values({ registration: issue.registration, installation, ...values })
    .onConflictDoUpdate({
      target: pushCredentials.registration,
      set: values,
      setWhere: eq(pushCredentials.installation, installation),
    })
    .returning({ registration: pushCredentials.registration });
  if (!issued.length) return failure("duplicate", 409);
  return json({ credential });
}

/**
 * 认出凭据并记一次调用。凭据不存在（伪造、已撤销、安装已删除）为 invalid；超过本窗口限额为 limited。
 * 计数在一条 UPDATE 里完成，并发请求不会多放行。
 */
async function consumeCredential(
  db: PushGatewayOptions["db"],
  credential: string,
  now: number,
): Promise<
  | { kind: "ok"; registration: string; installation: string; token: string }
  | { kind: "invalid" | "limited" }
> {
  const fresh = sql`${pushCredentials.windowStart} <= ${now - PUSH_CREDENTIAL_RATE_LIMIT.windowMs}`;
  const [row] = await db
    .update(pushCredentials)
    .set({
      windowStart: sql`CASE WHEN ${fresh} THEN ${now} ELSE ${pushCredentials.windowStart} END`,
      windowCount: sql`CASE WHEN ${fresh} THEN 1 ELSE ${pushCredentials.windowCount} + 1 END`,
    })
    .where(eq(pushCredentials.secretHash, await digest(credential)))
    .returning({
      registration: pushCredentials.registration,
      installation: pushCredentials.installation,
      token: pushCredentials.token,
      windowCount: pushCredentials.windowCount,
    });
  if (!row) return { kind: "invalid" };
  if (row.windowCount > PUSH_CREDENTIAL_RATE_LIMIT.max) return { kind: "limited" };
  return { kind: "ok", ...row };
}

/** Companion 拿推送凭据调用的路由：凭据就是全部授权，不看请求来自哪个服务器。 */
export async function handlePushCredential(
  request: Request,
  action: PushCredentialAction,
  body: string,
  options: PushCredentialOptions,
): Promise<Response> {
  const { db } = options;
  const now = options.now?.() ?? Date.now();
  const credential = bearer(request, pushCredentialSchema);
  if (!credential) return failure("invalid_credential", 401);
  const consumed = await consumeCredential(db, credential, now);
  if (consumed.kind !== "ok")
    return consumed.kind === "limited"
      ? failure("rate_limited", 429)
      : failure("invalid_credential", 401);
  const { registration, installation, token } = consumed;
  const mine = eq(pushCredentials.registration, registration);

  if (action === "credential") {
    // 电脑撤销了这台设备：凭据作废，经它的上报和转发记录随之删除。
    if (request.method !== "DELETE") return new Response(null, { status: 405 });
    await db.delete(pushCredentials).where(mine);
    await refreshInstallationLiveActivity(installation, options);
    return json({ revoked: true });
  }

  if (action === "live-activity") {
    const reported = eq(pushCredentialReports.registration, registration);
    if (request.method === "DELETE") await db.delete(pushCredentialReports).where(reported);
    else if (request.method === "PUT") {
      const row = readLiveActivityReport(body, now);
      if (!row) return failure("invalid_request", 400);
      await db
        .insert(pushCredentialReports)
        .values({ registration, ...row })
        .onConflictDoUpdate({ target: pushCredentialReports.registration, set: row });
    } else return new Response(null, { status: 405 });
    await refreshInstallationLiveActivity(installation, options);
    return json({ reported: true });
  }

  if (request.method !== "POST") return new Response(null, { status: 405 });

  if (action === "send") {
    const send = parse(pushCredentialSendSchema, body);
    if (!send) return failure("invalid_request", 400);
    const [, reserved] = await db.batch([
      db
        .delete(pushCredentialForwards)
        .where(lt(pushCredentialForwards.forwardedAt, new Date(now - PUSH_FORWARD_RETENTION_MS))),
      db
        .insert(pushCredentialForwards)
        .values({ registration, id: send.id, token, forwardedAt: new Date(now) })
        .onConflictDoNothing()
        .returning({ id: pushCredentialForwards.id }),
    ]);
    if (!reserved.length) return failure("duplicate", 409);
    const forward = and(
      eq(pushCredentialForwards.registration, registration),
      eq(pushCredentialForwards.id, send.id),
    );
    let ticket: ExpoTicket;
    try {
      ({ data: ticket } = sendResponseSchema.parse(
        await expo("send", { ...send.message, to: token }, options.expoAccessToken),
      ));
    } catch {
      // 没转发出去：放掉占下的 id，同一 id 可以重试。
      await db.delete(pushCredentialForwards).where(forward);
      return failure("provider_unavailable", 502);
    }
    await db
      .update(pushCredentialForwards)
      .set({ ticket: ticket.id ?? null })
      .where(forward);
    if (ticket.details?.error === "DeviceNotRegistered")
      await removeCredentialToken(registration, installation, token, options);
    return json({ data: ticket });
  }

  const receipts = parse(pushGatewayReceiptsSchema, body);
  if (!receipts) return failure("invalid_request", 400);
  const owned = await db
    .select({ ticket: pushCredentialForwards.ticket, token: pushCredentialForwards.token })
    .from(pushCredentialForwards)
    .where(
      and(
        eq(pushCredentialForwards.registration, registration),
        inArray(pushCredentialForwards.ticket, receipts.ids),
      ),
    );
  const sent = new Map(owned.flatMap(({ ticket, token }) => (ticket ? [[ticket, token]] : [])));
  if (!sent.size) return json({ data: {} });
  let data: Record<string, ExpoTicket>;
  try {
    ({ data } = receiptsResponseSchema.parse(
      await expo("getReceipts", { ids: [...sent.keys()] }, options.expoAccessToken),
    ));
  } catch {
    return failure("provider_unavailable", 502);
  }
  const visible: Record<string, ExpoTicket> = {};
  for (const [ticket, sentToken] of sent) {
    const receipt = data[ticket];
    if (!receipt) continue;
    visible[ticket] = receipt;
    if (receipt.details?.error === "DeviceNotRegistered" && sentToken)
      await removeCredentialToken(registration, installation, sentToken, options);
  }
  return json({ data: visible });
}

/**
 * token 已失效（与环境网关的 removeToken 同义）：凭据仍是这个 token 时作废，经它的转发和上报随之删除；
 * 手机下次打开 App 用新 token 重新领。凭据已换成别的 token 时不动。
 */
async function removeCredentialToken(
  registration: string,
  installation: string,
  token: string,
  options: PushCredentialOptions,
) {
  const removed = await options.db
    .delete(pushCredentials)
    .where(and(eq(pushCredentials.registration, registration), eq(pushCredentials.token, token)))
    .returning({ registration: pushCredentials.registration });
  if (removed.length) await refreshInstallationLiveActivity(installation, options);
}
