import {
  ACCOUNT_AUTH_PATH,
  accountProviderSchema,
  APPLE_NATIVE_SIGN_IN_PATH,
  DESKTOP_HANDOFF_PATH,
  DESKTOP_SIGN_IN_PATH,
  SERVICE_METADATA_PATH,
  SERVICE_METADATA_VERSION,
  WEB_HANDOFF_PATH,
  WEB_SIGN_IN_PATH,
  type ServiceMetadata,
} from "../contract.ts";
import { appleClientSecret } from "./apple.ts";
import {
  createAuthRuntime,
  removeOrphanAccounts,
  type AccountLifecycle,
  type AccountsDatabase,
  type AccountServiceConfig,
  type AuthRuntime,
  type TypedTokenInput,
} from "./auth.ts";
import { WebCors } from "./http.ts";
import { consumeRateLimit, type RateLimitRule } from "./rate-limit.ts";
import {
  completeDesktopSignIn,
  completeWebSignIn,
  signInWithApple,
  startDesktopSignIn,
  startWebSignIn,
} from "./sign-in-handoff.ts";

// 账号服务的 HTTP 入口：按路由表把 accounts 拥有的路径交给元数据、登录交接或 better-auth 处理。

export interface AccountService {
  /** 处理 accounts 拥有的路径；不属于它的请求返回 undefined，交给中继路由。 */
  handle(request: Request): Promise<Response> | undefined;
  /** 读请求里的 Bearer 账号会话，返回账号 id；没有会话或已过期时返回 undefined。 */
  authenticate(request: Request): Promise<string | undefined>;
  /**
   * 用本服务的 JWKS 在本地验签账号 JWT（iss、aud 为服务 origin，未过期），返回账号 id；
   * 不查会话表，签名、声明或格式不对都返回 undefined。
   */
  verifyAccountToken(token: string): Promise<string | undefined>;
  /** 用服务签名钥签带专用 `typ`、随机 `jti` 的短期 JWT；验签方按 JWKS 校验。 */
  signTypedToken(input: TypedTokenInput): Promise<string>;
  /**
   * 给 accounts 之外的端点按客户端 IP（cf-connecting-ip）记一次请求；超过规则的限额时返回 false。
   * better-auth 自己的端点已由它的限流覆盖。
   */
  consumeRateLimit(request: Request, rule: RateLimitRule): Promise<boolean>;
}

interface RouteContext {
  request: Request;
  /** 前缀路由里前缀之后的部分（如登录方式），精确路由为空串。 */
  rest: string;
  auth: () => Promise<AuthRuntime>;
  /** 经 better-auth handler 处理，并清掉本请求留下的孤儿账号。 */
  forward: (request: Request) => Promise<Response>;
}

interface Route {
  path: string;
  /** 为 true 时按 `path + "/"` 前缀匹配。 */
  prefix?: boolean;
  handle(context: RouteContext): Promise<Response> | Response;
}

function routes(db: AccountsDatabase, config: AccountServiceConfig): readonly Route[] {
  return [
    { path: SERVICE_METADATA_PATH, handle: ({ request }) => metadata(request, config) },
    {
      path: WEB_SIGN_IN_PATH,
      prefix: true,
      handle: async ({ auth, request, rest }) =>
        startWebSignIn(await auth(), request, rest, config),
    },
    {
      path: WEB_HANDOFF_PATH,
      handle: async ({ auth, request }) => completeWebSignIn(await auth(), request, config),
    },
    {
      path: DESKTOP_SIGN_IN_PATH,
      prefix: true,
      handle: async ({ auth, request, rest }) => startDesktopSignIn(await auth(), request, rest),
    },
    {
      path: DESKTOP_HANDOFF_PATH,
      handle: async ({ auth, request }) => completeDesktopSignIn(await auth(), request),
    },
    {
      path: ACCOUNT_AUTH_PATH + APPLE_NATIVE_SIGN_IN_PATH,
      handle: ({ request, forward }) => signInWithApple(db, request, config, forward),
    },
    // better-auth 自己的端点放最后：上面的精确路径也在它的前缀之下。
    { path: ACCOUNT_AUTH_PATH, prefix: true, handle: ({ request, forward }) => forward(request) },
  ];
}

function matchRoute(table: readonly Route[], pathname: string) {
  for (const route of table) {
    if (!route.prefix && pathname === route.path) return { route, rest: "" };
    if (route.prefix && pathname.startsWith(route.path + "/"))
      return { route, rest: pathname.slice(route.path.length + 1) };
  }
}

export function createAccountService(
  db: AccountsDatabase,
  config: AccountServiceConfig,
  lifecycle: AccountLifecycle = {},
): AccountService {
  const created: string[] = [];
  // Apple 的 client_secret 要异步现签，better-auth 实例在第一次用到时才建。
  let ready: Promise<AuthRuntime> | undefined;
  const load = () =>
    (ready ??= (async () =>
      createAuthRuntime(
        db,
        config,
        lifecycle,
        created,
        config.apple && (await appleClientSecret(config.apple, config.apple.servicesId)),
      ))());
  const cors = new WebCors(config.webOrigin);
  const forward = async (request: Request) =>
    handleAuth(await load(), request, cors, () => removeOrphanAccounts(db, created));
  const table = routes(db, config);
  return {
    handle(request) {
      const matched = matchRoute(table, new URL(request.url).pathname);
      if (!matched) return undefined;
      const { route, rest } = matched;
      return Promise.resolve(route.handle({ request, rest, auth: load, forward }));
    },
    authenticate: async (request) => (await load()).sessionAccount(request.headers),
    verifyAccountToken: async (token) => (await load()).verifyAccountToken(token),
    signTypedToken: async (input) => (await load()).signTypedToken(input),
    consumeRateLimit: (request, rule) => consumeRateLimit(db, request, rule),
  };
}

function metadata(request: Request, config: AccountServiceConfig) {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const body: ServiceMetadata = {
    service: "sigo",
    version: SERVICE_METADATA_VERSION,
    providers: accountProviderSchema.options.filter((provider) =>
      provider === "apple" ? !!config.apple : !!config.providers[provider],
    ),
    jwks: new URL(ACCOUNT_AUTH_PATH + "/jwks", config.serviceOrigin).href,
    web: config.webOrigin,
  };
  // 公开元数据，任何来源都可读，不带凭据。
  return Response.json(body, {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
  });
}

const CALLBACK_PATH = ACCOUNT_AUTH_PATH + "/callback/";

/** better-auth 端点；只给配置的 Web origin 开 CORS，客户端统一用 Bearer，不带 cookie。 */
async function handleAuth(
  auth: AuthRuntime,
  request: Request,
  cors: WebCors,
  cleanUp: () => Promise<void>,
) {
  if (request.method === "OPTIONS")
    return cors.preflight(request, {
      methods: "GET, POST",
      headers: "Authorization, Content-Type",
    });
  const response = await auth.handler(request);
  await cleanUp();
  // OAuth 回调是浏览器顶层跳转：服务端写库失败时 better-auth 回 500，改为经交接页落回 Web 的错误提示。
  if (response.status >= 500 && new URL(request.url).pathname.startsWith(CALLBACK_PATH))
    return new Response(null, {
      status: 302,
      headers: { Location: WEB_HANDOFF_PATH + "?error=server_error", "Cache-Control": "no-store" },
    });
  return cors.apply(request, response, "set-auth-token, set-auth-jwt");
}
