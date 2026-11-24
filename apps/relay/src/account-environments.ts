import type { AccountService, AccountServiceConfig } from "@herdbeat/accounts/server";
import {
  environmentLinkRequestSchema,
  environmentLinkStatusRequestSchema,
  type AccountEnvironments,
  type EnvironmentLinkError,
  type EnvironmentLinkStatus,
} from "@herdbeat/relay/contract";
import {
  isEnvironmentLinked,
  linkEnvironment,
  listAccountEnvironments,
  verifyEnvironmentLinkProof,
} from "@herdbeat/relay/server";

import type { Database } from "./database.ts";
import type { EnvironmentStatus } from "./environment-relay.ts";

// 账号下的环境（ACCOUNT_ENVIRONMENTS_PATH）：accounts 认出 Bearer 会话的账号，relay 持有 EnvironmentLink。
// Companion（`herdbeat login` 之后）POST 登记；Web「我的电脑」GET 列出。

const MAX_BODY = 1024;

function cors(config: AccountServiceConfig, request: Request): Record<string, string> {
  return request.headers.get("Origin") === config.webOrigin
    ? { "Access-Control-Allow-Origin": config.webOrigin, Vary: "Origin" }
    : {};
}

function failure(error: EnvironmentLinkError, status: number, headers: Record<string, string>) {
  return Response.json(error, { status, headers: { ...headers, "Cache-Control": "no-store" } });
}

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // 不是 JSON：交给 schema 判定为 invalid_request。
    return undefined;
  }
}

export async function handleAccountEnvironments(
  request: Request,
  accounts: AccountService,
  config: AccountServiceConfig,
  db: Database,
  statuses: (environmentIds: string[]) => Promise<EnvironmentStatus[]>,
): Promise<Response> {
  const headers = cors(config, request);
  if (request.method === "OPTIONS") {
    if (!headers["Access-Control-Allow-Origin"]) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        "Access-Control-Allow-Methods": "GET",
        "Access-Control-Allow-Headers": "Authorization",
        "Access-Control-Max-Age": "600",
      },
    });
  }
  if (request.method !== "GET" && request.method !== "POST")
    return new Response(null, { status: 405, headers });

  const accountId = await accounts.authenticate(request);
  if (!accountId) return failure({ error: "session_required" }, 401, headers);

  if (request.method === "GET") {
    const rows = await listAccountEnvironments(db, accountId);
    const relay = await statuses(rows.map((row) => row.environmentId));
    const body: AccountEnvironments = {
      quota: config.environmentQuota,
      environments: rows.map((row, index) => {
        const status = relay[index];
        return {
          id: row.environmentId,
          name: row.name ?? row.environmentId.slice(0, 8),
          publicKey: row.publicKey,
          linkedAt: row.linkedAt,
          online: status?.online ?? false,
          latencyMs: status?.latencyMs ?? null,
          lastSeenAt: status?.lastSeenAt === null || !status ? null : new Date(status.lastSeenAt),
        };
      }),
    };
    return Response.json(body, { headers: { ...headers, "Cache-Control": "no-store" } });
  }

  const parsed = environmentLinkRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) return failure({ error: "invalid_request" }, 400, headers);
  const { environmentId, publicKey, name, proof } = parsed.data;
  const proven = await verifyEnvironmentLinkProof({
    serviceOrigin: config.serviceOrigin,
    accountId,
    environmentId,
    publicKey,
    proof,
  });
  if (!proven) return failure({ error: "invalid_proof" }, 400, headers);
  const result = await linkEnvironment(db, {
    accountId,
    environmentId,
    publicKey,
    name,
    quota: config.environmentQuota,
  });
  if (result === "quota_reached")
    return failure({ error: "quota_reached", quota: config.environmentQuota }, 403, headers);
  if (result === "different_key") return failure({ error: "environment_taken" }, 409, headers);
  return Response.json({ environmentId }, { headers: { ...headers, "Cache-Control": "no-store" } });
}

/**
 * ENVIRONMENT_LINK_STATUS_PATH：环境本机查询自己是否仍挂在账号上。
 * 只给 Companion 用，不开 CORS；回答的是调用方已知的（环境, 账号）是否仍配对。
 */
export async function handleEnvironmentLinkStatus(
  request: Request,
  db: Database,
): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const parsed = environmentLinkStatusRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) return failure({ error: "invalid_request" }, 400, {});
  const body: EnvironmentLinkStatus = {
    linked: await isEnvironmentLinked(db, parsed.data.environmentId, parsed.data.accountId),
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
