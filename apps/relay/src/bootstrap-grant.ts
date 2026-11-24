import type { AccountService, AccountServiceConfig } from "@herdbeat/accounts/server";
import {
  BOOTSTRAP_GRANT_LIFETIME_SECONDS,
  BOOTSTRAP_GRANT_TYPE,
  bootstrapGrantRequestSchema,
  deviceKeyThumbprintInput,
  type BootstrapGrantError,
  type DeviceKey,
} from "@herdbeat/relay/contract";
import { isEnvironmentLinked } from "@herdbeat/relay/server";

import type { Database } from "./database.ts";

// BootstrapGrant 代签（bootstrapGrantPath）：accounts 认出 Bearer 会话的账号，relay 确认它就是 EnvironmentLink
// 的所属账号，再用服务签名钥签一次性 grant。中继只签凭据，不持有也不转交 AccessSession。

const MAX_BODY = 1024;

function cors(config: AccountServiceConfig, request: Request): Record<string, string> {
  return request.headers.get("Origin") === config.webOrigin
    ? { "Access-Control-Allow-Origin": config.webOrigin, Vary: "Origin" }
    : {};
}

function reply(body: BootstrapGrantError | { grant: string }, status: number, headers: object) {
  return Response.json(body, { status, headers: { ...headers, "Cache-Control": "no-store" } });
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

async function thumbprint(key: DeviceKey) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(deviceKeyThumbprintInput(key)),
  );
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function handleBootstrapGrant(
  request: Request,
  environmentId: string,
  accounts: AccountService,
  config: AccountServiceConfig,
  db: Database,
): Promise<Response> {
  const headers = cors(config, request);
  if (request.method === "OPTIONS") {
    if (!headers["Access-Control-Allow-Origin"]) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
      },
    });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers });

  const accountId = await accounts.authenticate(request);
  if (!accountId) return reply({ error: "session_required" }, 401, headers);
  const parsed = bootstrapGrantRequestSchema.safeParse(await readBody(request));
  if (!parsed.success) return reply({ error: "invalid_request" }, 400, headers);
  // 只给链接所属账号签；环境不存在与属于别人同样回 404，不透露归属。
  if (!(await isEnvironmentLinked(db, environmentId, accountId)))
    return reply({ error: "unknown_environment" }, 404, headers);

  const grant = await accounts.signTypedToken({
    typ: BOOTSTRAP_GRANT_TYPE,
    sub: accountId,
    aud: environmentId,
    ttlSeconds: BOOTSTRAP_GRANT_LIFETIME_SECONDS,
    claims: { cnf: { jkt: await thumbprint(parsed.data.key) } },
  });
  return reply({ grant }, 200, headers);
}
