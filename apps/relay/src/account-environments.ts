import {
  readJsonBody,
  WebCors,
  type AccountService,
  type AccountServiceConfig,
} from "@herdbeat/accounts/server";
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

function failure(error: EnvironmentLinkError, status: number, headers: Record<string, string>) {
  return Response.json(error, { status, headers: { ...headers, "Cache-Control": "no-store" } });
}

export async function handleAccountEnvironments(
  request: Request,
  accounts: AccountService,
  config: AccountServiceConfig,
  db: Database,
  statuses: (environmentIds: string[]) => Promise<EnvironmentStatus[]>,
): Promise<Response> {
  const cors = new WebCors(config.webOrigin);
  const headers = cors.headers(request);
  if (request.method === "OPTIONS")
    return cors.preflight(request, { methods: "GET", headers: "Authorization" });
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

  const parsed = environmentLinkRequestSchema.safeParse(await readJsonBody(request, MAX_BODY));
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
  const parsed = environmentLinkStatusRequestSchema.safeParse(
    await readJsonBody(request, MAX_BODY),
  );
  if (!parsed.success) return failure({ error: "invalid_request" }, 400, {});
  const body: EnvironmentLinkStatus = {
    linked: await isEnvironmentLinked(db, parsed.data.environmentId, parsed.data.accountId),
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
