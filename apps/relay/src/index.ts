import {
  DESKTOP_WORKBENCH_ORIGIN,
  isAllowedWebOrigin,
  MOBILE_APP_ORIGIN,
} from "@sigo/accounts/contract";
import {
  createAccountService,
  readAccountServiceConfig,
  WebCors,
  type AccountService,
  type RateLimitRule,
} from "@sigo/accounts/server";
import {
  CLOUD_ENVIRONMENTS_PATH,
  CLOUD_PLAN_PATH,
  CLOUD_USAGE_PATH,
  environmentPreviewPath,
  OAUTH_CALLBACK_PATH,
  readBotMigrationSnapshotPath,
  readBotPresenceSnapshotPath,
  readBotReadArchivePagePath,
  readBotReadSnapshotPath,
  readCloudEnvironmentPath,
  readEnvironmentPreviewPath,
  readEnvironmentWebhookMailboxPath,
  readMigrationStagePath,
  readWebhookIngressToken,
  readWebhookRoutePath,
  WEBHOOK_ROUTES_PATH,
} from "@sigo/cloud-environments/contract";
import { forgetCloudAccount } from "@sigo/cloud-environments/server";
import {
  readLiveActivityInstallationPath,
  readPushCredentialPath,
  readPushGatewayPath,
  readPushInstallationPath,
} from "@sigo/notifications/contract";
import { forgetLiveActivityAccount, sweepLiveActivities } from "@sigo/notifications/gateway";
import {
  ACCOUNT_ENVIRONMENTS_PATH,
  ENVIRONMENT_LINK_STATUS_PATH,
  isAccountToken,
  isEnvironmentKey,
  readBootstrapGrantPath,
  RELAY_PROTOCOL,
} from "@sigo/relay/contract";
import {
  findEnvironmentLink,
  readEnvironmentQuota,
  unlinkAccountEnvironments,
} from "@sigo/relay/server";

import { handleAccountEnvironments, handleEnvironmentLinkStatus } from "./account-environments.ts";
import { handleBootstrapGrant } from "./bootstrap-grant.ts";
import {
  handleBotMigrationSnapshot,
  handleBotPresenceSnapshot,
  handleBotReadArchivePage,
  handleBotReadSnapshot,
  handleCloudEnvironmentAction,
  handleCloudMigrationStage,
  handleCloudPlan,
  handleCloudUsage,
  handleCreateCloudEnvironment,
} from "./cloud-api.ts";
import type { CloudEnvironmentDO } from "./cloud-environment.ts";
import { openDatabase } from "./database.ts";
import { ENVIRONMENT_KEY_HEADER, type EnvironmentRelay } from "./environment-relay.ts";
import {
  handleLiveActivityInstallationRequest,
  readApns,
  type ApnsBindings,
} from "./live-activity.ts";
import {
  handlePushCredentialRequest,
  handlePushGatewayRequest,
  handlePushInstallationRequest,
} from "./push-gateway.ts";
import { matchRoute } from "./routes.ts";
import {
  handleEnvironmentWebhookMailbox,
  handleOAuthCallback,
  handleRegisterWebhookRoute,
  handleWebhookIngress,
  handleWebhookRouteAction,
} from "./webhook-api.ts";

export { CloudEnvironmentDO } from "./cloud-environment.ts";
export { EnvironmentRelay } from "./environment-relay.ts";

interface Env extends ApnsBindings {
  ENVIRONMENT_RELAY: DurableObjectNamespace<EnvironmentRelay>;
  CLOUD_ENVIRONMENT: DurableObjectNamespace<CloudEnvironmentDO>;
  CLOUD_STORAGE: R2Bucket;
  DB: D1Database;
  SIGO_WEB_ORIGIN: string;
  // Account service (accounts context): account routes are unavailable when secrets or origin are missing.
  BETTER_AUTH_SECRET?: string;
  SIGO_SERVICE_ORIGIN?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_APP_BUNDLE_IDENTIFIER?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_PRIVATE_KEY?: string;
  SIGO_ENVIRONMENT_QUOTA?: string;
  // Access token passed by the push gateway when forwarding to Expo Push (required when enhanced push security is enabled on the Expo project).
  EXPO_ACCESS_TOKEN?: string;
  // Server-side billing/admin secret required to call `PUT /v1/cloud/plan` (fails closed with 403 when unset).
  SIGO_CLOUD_ADMIN_SECRET?: string;
}

/** Resolve browser credential to Account ID: only accepts Account JWTs, verified locally against JWKS (ADR-0002). */
async function browserAccount(
  credential: string | undefined,
  accounts: AccountService | undefined,
) {
  return isAccountToken(credential) ? accounts?.verifyAccountToken(credential) : undefined;
}

function webSocketProtocols(request: Request) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return;
  const protocols = request.headers
    .get("Sec-WebSocket-Protocol")
    ?.split(",")
    .map((value) => value.trim());
  if (protocols?.[0] !== RELAY_PROTOCOL) return;
  return protocols;
}

/** Delegated grant signing: only one is needed when opening a new computer, so normal usage stays well below this limit. */
const GRANT_RATE_LIMIT: RateLimitRule = { bucket: "grant", max: 20, windowSeconds: 60 };
/** "My computers" list and Companion registration: Web, mobile, and desktop poll this list. */
const ENVIRONMENTS_RATE_LIMIT: RateLimitRule = {
  bucket: "environments",
  max: 120,
  windowSeconds: 60,
};

/** Same IP exceeded quota: 429, while still allowing Web to read the error code. */
async function rateLimited(
  request: Request,
  accounts: AccountService,
  cors: WebCors,
  rule: RateLimitRule,
) {
  if (request.method === "OPTIONS" || (await accounts.consumeRateLimit(request, rule))) return;
  return Response.json(
    { error: "rate_limited" },
    {
      status: 429,
      headers: { ...cors.headers(request), "Cache-Control": "no-store", "Retry-After": "60" },
    },
  );
}

async function environmentStatuses(env: Env, ids: string[]) {
  return Promise.all(ids.map((id) => env.ENVIRONMENT_RELAY.getByName(id).status()));
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  // Stateless zero-persistence OAuth callback redirector (ADR-0030): handled before opening D1 or DOs.
  if (url.pathname === OAUTH_CALLBACK_PATH) {
    return handleOAuthCallback(request, env.SIGO_WEB_ORIGIN);
  }

  // Account service and Relay share one Worker and one D1 database (ADR-0002/0003); routes owned by accounts are handled there first.
  const accountConfig = readAccountServiceConfig(env);
  const db = openDatabase(env.DB);
  const cloudDeps = {
    db,
    cloudEnvironments: env.CLOUD_ENVIRONMENT,
    environmentRelays: env.ENVIRONMENT_RELAY,
    storage: env.CLOUD_STORAGE,
  };

  // Public sealed-box webhook ingress (`hooks.<service>/wh/<token>` or `<service>/wh/<token>`).
  const webhookToken = readWebhookIngressToken(url.pathname);
  if (webhookToken) {
    return handleWebhookIngress(request, webhookToken, cloudDeps);
  }

  const accounts = accountConfig
    ? createAccountService(db, accountConfig, {
        beforeDeleteAccount: async (accountId) => {
          await forgetLiveActivityAccount(db, accountId);
          const r2Keys = await forgetCloudAccount(db, accountId);
          const listedMigrations = await env.CLOUD_STORAGE.list({
            prefix: `migrations/${accountId}/`,
          });
          for (const obj of listedMigrations.objects) {
            r2Keys.push(obj.key);
          }
          if (r2Keys.length > 0) {
            await env.CLOUD_STORAGE.delete(r2Keys);
          }
          await unlinkAccountEnvironments(db, accountId);
        },
      })
    : undefined;
  if (accountConfig && accounts) {
    const accountResponse = accounts.handle(request);
    if (accountResponse) return accountResponse;
    const cors = new WebCors(accountConfig.webOrigin);
    if (url.pathname === ACCOUNT_ENVIRONMENTS_PATH)
      return (
        (await rateLimited(request, accounts, cors, ENVIRONMENTS_RATE_LIMIT)) ??
        handleAccountEnvironments(
          request,
          accounts,
          accountConfig,
          db,
          (ids) => environmentStatuses(env, ids),
          readEnvironmentQuota(env),
        )
      );
    const grantFor = readBootstrapGrantPath(url.pathname);
    if (grantFor)
      return (
        (await rateLimited(request, accounts, cors, GRANT_RATE_LIMIT)) ??
        handleBootstrapGrant(request, grantFor, accounts, accountConfig, db)
      );
    if (url.pathname === ENVIRONMENT_LINK_STATUS_PATH)
      return handleEnvironmentLinkStatus(request, db);
    const installation = readLiveActivityInstallationPath(url.pathname);
    if (installation)
      return (
        (await rateLimited(request, accounts, cors, ENVIRONMENTS_RATE_LIMIT)) ??
        handleLiveActivityInstallationRequest(request, installation, accounts, {
          db,
          apns: readApns(env),
        })
      );

    // Cloud usage, plan, provisioning, and webhook route repointing (account-authenticated).
    if (url.pathname === CLOUD_USAGE_PATH) {
      return handleCloudUsage(request, accounts, accountConfig, db);
    }
    if (url.pathname === CLOUD_PLAN_PATH) {
      return handleCloudPlan(request, accounts, accountConfig, db, env.SIGO_CLOUD_ADMIN_SECRET);
    }
    if (url.pathname === CLOUD_ENVIRONMENTS_PATH) {
      return handleCreateCloudEnvironment(request, accounts, accountConfig, cloudDeps);
    }
    const migrationId = readMigrationStagePath(url.pathname);
    if (migrationId) {
      return handleCloudMigrationStage(request, migrationId, accounts, accountConfig, cloudDeps);
    }
    const webhookAction = readWebhookRoutePath(url.pathname);
    if (webhookAction) {
      return handleWebhookRouteAction(request, webhookAction, accounts, accountConfig, cloudDeps);
    }
  }

  // Routes accepting either Account Bearer or Companion environment-key signatures.
  if (url.pathname === WEBHOOK_ROUTES_PATH) {
    return handleRegisterWebhookRoute(request, accounts, accountConfig, db);
  }
  const cloudEnvRoute = readCloudEnvironmentPath(url.pathname);
  if (cloudEnvRoute) {
    return handleCloudEnvironmentAction(request, cloudEnvRoute, accounts, accountConfig, cloudDeps);
  }
  const presenceEnvId = readBotPresenceSnapshotPath(url.pathname);
  if (presenceEnvId) {
    return handleBotPresenceSnapshot(request, presenceEnvId, accounts, accountConfig, cloudDeps);
  }
  const readArchiveRoute = readBotReadArchivePagePath(url.pathname);
  if (readArchiveRoute) {
    return handleBotReadArchivePage(
      request,
      readArchiveRoute.environmentId,
      readArchiveRoute.botId,
      readArchiveRoute.pageId,
      accounts,
      accountConfig,
      cloudDeps,
    );
  }
  const readSnapshotRoute = readBotReadSnapshotPath(url.pathname);
  if (readSnapshotRoute) {
    return handleBotReadSnapshot(
      request,
      readSnapshotRoute.environmentId,
      readSnapshotRoute.botId,
      accounts,
      accountConfig,
      cloudDeps,
    );
  }
  const migrationSnapshotRoute = readBotMigrationSnapshotPath(url.pathname);
  if (migrationSnapshotRoute) {
    return handleBotMigrationSnapshot(
      request,
      migrationSnapshotRoute.environmentId,
      migrationSnapshotRoute.botId,
      accounts,
      accountConfig,
      cloudDeps,
    );
  }
  const previewRoute = readEnvironmentPreviewPath(url.pathname);
  if (previewRoute) {
    return handleEnvironmentPreviewProxy(request, url, previewRoute, env, db);
  }
  const mailboxRoute = readEnvironmentWebhookMailboxPath(url.pathname);
  if (mailboxRoute) {
    return handleEnvironmentWebhookMailbox(request, mailboxRoute, cloudDeps);
  }

  // Push gateway: Companion calls directly with a signature from the Environment private key, without an Account session.
  const pushRoute = readPushGatewayPath(url.pathname);
  if (pushRoute)
    return handlePushGatewayRequest(
      request,
      pushRoute,
      db,
      accounts,
      env.EXPO_ACCESS_TOKEN,
      readApns(env),
    );

  // Self-hosted Service via the official gateway (SIGO-83): mobile fetches credentials with an installation key and Companion forwards with them; neither requires an Account session.
  const gatewayOptions = () => ({
    db,
    expoAccessToken: env.EXPO_ACCESS_TOKEN,
    apns: readApns(env),
  });
  const installationRoute = readPushInstallationPath(url.pathname);
  if (installationRoute)
    return handlePushInstallationRequest(request, installationRoute, gatewayOptions(), accounts);
  const credentialAction = readPushCredentialPath(url.pathname);
  if (credentialAction)
    return handlePushCredentialRequest(request, credentialAction, gatewayOptions(), accounts);

  const route = matchRoute(url);
  if (!route) return new Response(null, { status: 404 });
  const webOrigin = env.SIGO_WEB_ORIGIN;

  const protocols = webSocketProtocols(request);
  if (!protocols) return new Response(null, { status: 426 });
  const relay = env.ENVIRONMENT_RELAY.getByName(route.id);

  if (route.role === "browser") {
    // Browsers are limited to the hosted Web origin and loopback Local workbench pages; the mobile app uses its own scheme origin and the desktop workbench renderer uses its custom protocol page origin (web pages cannot forge either Origin).
    const origin = request.headers.get("Origin");
    if (
      !isAllowedWebOrigin(webOrigin, origin) &&
      origin !== MOBILE_APP_ORIGIN &&
      origin !== DESKTOP_WORKBENCH_ORIGIN
    )
      return new Response(null, { status: 403 });
    if (protocols.length !== 2) return new Response(null, { status: 426 });
    const account = await browserAccount(protocols[1], accounts);
    if (!account) return new Response(null, { status: 401 });
    const link = await findEnvironmentLink(db, route.id);
    if (link?.accountId !== account) return new Response(null, { status: 403 });
    return relay.fetch(request);
  }

  // Companion and the tunnels it opens carry no shared secret: Companion answers the challenge with its registered Environment key, and tunnel IDs are sent only to verified connections.
  if (protocols.length !== 1) return new Response(null, { status: 426 });
  if (route.role === "tunnel") return relay.fetch(request);

  const publicKey = url.searchParams.get("key");
  if (!isEnvironmentKey(publicKey)) return new Response(null, { status: 400 });
  const link = await findEnvironmentLink(db, route.id);
  if (!link) return new Response(null, { status: 404 });
  if (link.publicKey !== publicKey) return new Response(null, { status: 409 });
  const headers = new Headers(request.headers);
  headers.set(ENVIRONMENT_KEY_HEADER, link.publicKey);
  return relay.fetch(new Request(request, { headers }));
}

const PREVIEW_SANDBOX_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors 'none'";

function decodeBase64Bytes(base64: string): Uint8Array {
  if (!base64) return new Uint8Array();
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Proxies authenticated remote Web & Mobile Live Preview requests (`/v1/environments/:id/preview/redeem`
 * and `/v1/environments/:id/preview/app/*`) over the environment's Companion control socket.
 * Rewrites `Location` and `Set-Cookie` paths under `/v1/environments/:id/preview/*` and enforces
 * `CSP: sandbox` so proxied preview content can never access Relay origin state.
 */
async function handleEnvironmentPreviewProxy(
  request: Request,
  url: URL,
  previewRoute: { readonly environmentId: string; readonly previewPath: string },
  env: Env,
  db: ReturnType<typeof openDatabase>,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json(
      { error: "method_not_allowed" },
      { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } },
    );
  }
  const link = await findEnvironmentLink(db, previewRoute.environmentId);
  if (!link) {
    return Response.json(
      { error: "unknown_environment" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const cookieHeader = request.headers.get("Cookie") ?? undefined;
  const acceptHeader = request.headers.get("Accept") ?? undefined;
  const proxied = await env.ENVIRONMENT_RELAY.getByName(previewRoute.environmentId).proxyPreview({
    method: request.method,
    path: `${previewRoute.previewPath}${url.search}`,
    ...(cookieHeader !== undefined && { cookie: cookieHeader }),
    ...(acceptHeader !== undefined && { accept: acceptHeader }),
  });

  if (!proxied) {
    return Response.json(
      { error: "environment_offline" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const outHeaders = new Headers();
  const isHttps = url.protocol === "https:";
  for (const [key, value] of Object.entries(proxied.headers)) {
    const lower = key.toLowerCase();
    if (lower === "location" && value.startsWith("/preview/")) {
      outHeaders.set("Location", environmentPreviewPath(previewRoute.environmentId, value));
      continue;
    }
    if (lower === "set-cookie") {
      const rewrittenPath = value.replace(
        /Path=\/preview\/app\//i,
        `Path=/v1/environments/${previewRoute.environmentId}/preview/app/`,
      );
      outHeaders.set(
        "Set-Cookie",
        isHttps && !/;\s*Secure\b/i.test(rewrittenPath)
          ? `${rewrittenPath}; Secure`
          : rewrittenPath,
      );
      continue;
    }
    outHeaders.set(key, value);
  }
  // Always enforce Relay-side security headers after copying proxied headers.
  outHeaders.set("Cache-Control", "no-store");
  outHeaders.set("Referrer-Policy", "no-referrer");
  outHeaders.set("X-Content-Type-Options", "nosniff");
  if (previewRoute.previewPath.startsWith("/preview/app/")) {
    outHeaders.set("Content-Security-Policy", PREVIEW_SANDBOX_CSP);
  }

  const body = request.method === "HEAD" ? null : decodeBase64Bytes(proxied.bodyBase64);
  return new Response(body, {
    status: proxied.status,
    headers: outHeaders,
  });
}

/**
 * Cross-origin isolated hosted Web pages (COEP require-corp, ADR-0028) block cross-origin no-cors resources lacking CORP.
 * Anything returned by the Relay may be referenced directly by the page, so tag all responses with `Cross-Origin-Resource-Policy: cross-origin`; WebSocket upgrades (101) are returned as-is.
 */
function withResourcePolicy(response: Response): Response {
  if (response.status === 101 || response.webSocket) return response;
  const headers = new Headers(response.headers);
  headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    return withResourcePolicy(await route(request, env));
  },

  /** Periodic Live Activity sweep: zeroed activities ending after 30 minutes, 8-hour expirations, and stale reports do not generate requests on their own. */
  async scheduled(_controller, env, context) {
    context.waitUntil(sweepLiveActivities({ db: openDatabase(env.DB), apns: readApns(env) }));
  },
} satisfies ExportedHandler<Env>;
