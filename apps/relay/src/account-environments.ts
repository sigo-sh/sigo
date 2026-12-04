import {
  readJsonBody,
  WebCors,
  type AccountService,
  type AccountServiceConfig,
} from "@sigo/accounts/server";
import {
  environmentLinkRequestSchema,
  environmentLinkStatusRequestSchema,
  type AccountEnvironments,
  type EnvironmentLinkError,
  type EnvironmentLinkStatus,
} from "@sigo/relay/contract";
import {
  isEnvironmentLinked,
  linkEnvironment,
  listAccountEnvironments,
  verifyEnvironmentLinkProof,
} from "@sigo/relay/server";

import type { Database } from "./database.ts";
import type { EnvironmentStatus } from "./environment-relay.ts";

// Environments under an Account (ACCOUNT_ENVIRONMENTS_PATH): accounts identifies the Bearer session's account, and relay holds EnvironmentLink.
// Companion registers via POST (after `sigo login`); Web "My computers" lists them via GET.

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
  /** Account.environmentQuota (`readEnvironmentQuota`). */
  quota: number,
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
      quota,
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
    quota,
  });
  if (result === "quota_reached") return failure({ error: "quota_reached", quota }, 403, headers);
  if (result === "different_key") return failure({ error: "environment_taken" }, 409, headers);
  return Response.json({ environmentId }, { headers: { ...headers, "Cache-Control": "no-store" } });
}

/**
 * ENVIRONMENT_LINK_STATUS_PATH: lets an Environment locally query whether it is still linked to an Account.
 * Companion-only without CORS; answers whether the caller's known (environment, account) pair is still linked.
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
