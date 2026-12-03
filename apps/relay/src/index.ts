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

export { EnvironmentRelay } from "./environment-relay.ts";

interface Env extends ApnsBindings {
  ENVIRONMENT_RELAY: DurableObjectNamespace<EnvironmentRelay>;
  DB: D1Database;
  SIGO_WEB_ORIGIN: string;
  // 账号服务（accounts context）：缺密钥或 origin 时账号路由不可用。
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
  // 推送网关转给 Expo Push 时用的 access token（Expo 项目开启增强推送安全时需要）。
  EXPO_ACCESS_TOKEN?: string;
}

/** 浏览器凭据换成账号 id：只认账号 JWT，用 JWKS 在本地验签（ADR-0002）。 */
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

/** 代签：每次打开新电脑才需要一张，正常使用远低于此。 */
const GRANT_RATE_LIMIT: RateLimitRule = { bucket: "grant", max: 20, windowSeconds: 60 };
/** 「我的电脑」列表与 Companion 登记：Web、手机、桌面会轮询列表。 */
const ENVIRONMENTS_RATE_LIMIT: RateLimitRule = {
  bucket: "environments",
  max: 120,
  windowSeconds: 60,
};

/** 同一 IP 超过限额：429，Web 仍能读到错误码。 */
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
  // 账号服务与中继同一个 Worker、同一个 D1（ADR-0002/0003）；accounts 拥有的路径先交给它。
  const accountConfig = readAccountServiceConfig(env);
  const url = new URL(request.url);
  const db = openDatabase(env.DB);
  const accounts = accountConfig
    ? createAccountService(db, accountConfig, {
        beforeDeleteAccount: async (accountId) => {
          await forgetLiveActivityAccount(db, accountId);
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
  }

  // 推送网关：Companion 用环境私钥签名直接调用，不依赖账号会话。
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

  // 自建服务经官方网关（SIGO-83）：手机用安装密钥领凭据，Companion 拿凭据转发；都不依赖账号会话。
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
    // 浏览器只认独立托管的 Web 与回环来源的本机工作台页面；手机 App 以自己的 scheme、桌面工作台渲染进程以
    // 工作台协议页面的 origin 为来源（网页带不出这两个 Origin）。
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

  // Companion 与它开的隧道不带共享密钥：Companion 用登记的环境密钥应答挑战，隧道 id 只发给通过挑战的连接。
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

/**
 * 跨源隔离的托管 Web 页（COEP require-corp，ADR-0028）会拦没有 CORP 的跨源 no-cors 资源。中继回的东西都可能被
 * 页面直接引用，统一标 `Cross-Origin-Resource-Policy: cross-origin`；WebSocket 升级（101）原样返回。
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

  /** 定时清扫实时活动：归零 30 分钟结束、8 小时到期、过期上报都不会自己产生请求。 */
  async scheduled(_controller, env, context) {
    context.waitUntil(sweepLiveActivities({ db: openDatabase(env.DB), apns: readApns(env) }));
  },
} satisfies ExportedHandler<Env>;
