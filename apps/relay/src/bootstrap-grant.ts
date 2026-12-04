import {
  readJsonBody,
  WebCors,
  type AccountService,
  type AccountServiceConfig,
} from "@sigo/accounts/server";
import {
  BOOTSTRAP_GRANT_LIFETIME_SECONDS,
  BOOTSTRAP_GRANT_TYPE,
  bootstrapGrantRequestSchema,
  deviceKeyThumbprintInput,
  type BootstrapGrantError,
  type DeviceKey,
} from "@sigo/relay/contract";
import { isEnvironmentLinked } from "@sigo/relay/server";

import type { Database } from "./database.ts";

// BootstrapGrant delegation (bootstrapGrantPath): accounts identifies the Bearer session's account, relay verifies it owns the
// EnvironmentLink, and signs a one-time grant with the service signing key. Relay only issues the credential and never holds or forwards AccessSession.

const MAX_BODY = 1024;

function reply(body: BootstrapGrantError | { grant: string }, status: number, headers: object) {
  return Response.json(body, { status, headers: { ...headers, "Cache-Control": "no-store" } });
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
  const cors = new WebCors(config.webOrigin);
  const headers = cors.headers(request);
  if (request.method === "OPTIONS")
    return cors.preflight(request, { methods: "POST", headers: "Authorization, Content-Type" });
  if (request.method !== "POST") return new Response(null, { status: 405, headers });

  const accountId = await accounts.authenticate(request);
  if (!accountId) return reply({ error: "session_required" }, 401, headers);
  const parsed = bootstrapGrantRequestSchema.safeParse(await readJsonBody(request, MAX_BODY));
  if (!parsed.success) return reply({ error: "invalid_request" }, 400, headers);
  // Only issue to the account that owns the link; return 404 for both missing and foreign environments to avoid leaking ownership.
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
