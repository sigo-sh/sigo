import { electron } from "@better-auth/electron";
import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { bearer } from "better-auth/plugins/bearer";
import { deviceAuthorization } from "better-auth/plugins/device-authorization";
import { jwt, signJWT, type JwtOptions } from "better-auth/plugins/jwt";
import { oneTimeToken } from "better-auth/plugins/one-time-token";
import { and, eq, inArray, notExists } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { z } from "zod";

import {
  ACCOUNT_AUTH_PATH,
  accountProviderSchema,
  APPLE_NATIVE_SIGN_IN_PATH,
  APPLE_REVOKE_FAILED_CODE,
  appleNativeSignInSchema,
  DESKTOP_CALLBACK_URL,
  DESKTOP_CLIENT_ID,
  DESKTOP_HANDOFF_PATH,
  DESKTOP_SIGN_IN_PATH,
  desktopSignInParamSchema,
  DEVICE_CLIENT_ID,
  MOBILE_APP_ORIGIN,
  SERVICE_METADATA_PATH,
  SERVICE_METADATA_VERSION,
  WEB_HANDOFF_PATH,
  WEB_SIGN_IN_PATH,
  type AccountProvider,
  type ServiceMetadata,
} from "../contract.ts";
import { addDeviceLogin } from "./add-device-login.ts";
import {
  appleClientSecret,
  AppleRevokeFailed,
  revokeAppleTokens,
  signInNatively,
  storeAppleRefreshToken,
  type AppleConfig,
} from "./apple.ts";
import {
  accountIdentities,
  accounts,
  accountSessions,
  authVerifications,
  deviceAuthorizations,
  rateLimits,
  signingKeys,
} from "./schema.ts";

export type AccountsDatabase = DrizzleD1Database<Record<string, unknown>>;

export interface AccountServiceConfig {
  /** better-auth 密钥：签会话 cookie、加密 JWKS 私钥和 OAuth token。 */
  secret: string;
  /** 本服务对外的 origin，也是账号 JWT 的 iss 与 aud。 */
  serviceOrigin: string;
  /** 独立托管的 Web 站点 origin：唯一受信的浏览器来源和登录完成后的落点。 */
  webOrigin: string;
  /** 每个账号能挂的电脑数（Account.environmentQuota）。 */
  environmentQuota: number;
  providers: Partial<
    Record<Exclude<AccountProvider, "apple">, { clientId: string; clientSecret: string }>
  >;
  /** Sign in with Apple；client_secret 按请求用开发者密钥现签。 */
  apple?: AppleConfig;
}

/** 设备码确认页在 Web 上：`${Web}/?service=<服务 origin>`，better-auth 再追加 `&user_code=`。 */
function deviceVerificationUri(config: AccountServiceConfig) {
  const url = new URL("/", config.webOrigin);
  url.searchParams.set("service", config.serviceOrigin);
  return url.href;
}

/** 账号服务之外、随账号生命周期变化的数据；由装配方（Worker）接上别的 context。 */
export interface AccountLifecycle {
  /**
   * 删除账号前调用：解除账号拥有的跨 context 数据（EnvironmentLink 等）。
   * 抛错会中止删号，账号与会话保持原样，用户可以重试。
   */
  beforeDeleteAccount?(accountId: string): Promise<void>;
}

/** electron 插件把授权码写在服务域 cookie `${前缀}.${client_id}` 里，交接页读出后深链交给桌面。 */
const DESKTOP_COOKIE_PREFIX = "herdbeat";
const DESKTOP_CODE_COOKIE = `${DESKTOP_COOKIE_PREFIX}.${DESKTOP_CLIENT_ID}`;

/** 账号 JWT 有效期。中继用 JWKS 本地验签，期内无法撤销，所以保持短。 */
const ACCOUNT_JWT_TTL = "15m";

/** 账号 JWT 与代签凭据共用的签名设置：同一把 JWKS 钥，iss 为服务 origin。 */
function jwtOptions(config: AccountServiceConfig): JwtOptions {
  return {
    schema: { jwks: { modelName: "signingKeys" } },
    jwt: {
      issuer: config.serviceOrigin,
      audience: config.serviceOrigin,
      expirationTime: ACCOUNT_JWT_TTL,
      // 只放 sub（账号 id）等标准声明，不把邮箱、头像带给中继。
      definePayload: () => ({}),
    },
  };
}

const typedTokenSchema = z.object({
  typ: z.string().min(1),
  sub: z.string().min(1),
  aud: z.string().min(1),
  ttlSeconds: z.number().int().positive().max(3600),
  claims: z.record(z.string(), z.unknown()),
});
export interface TypedTokenInput {
  /** JWS header `typ`。 */
  typ: string;
  sub: string;
  aud: string;
  ttlSeconds: number;
  /** 追加的私有声明（如 `cnf`）；标准声明以上面的字段为准。 */
  claims: Record<string, unknown>;
}

/**
 * 服务端专用端点：用账号 JWT 同一把 JWKS 钥签带专用 `typ` 的短期 JWT（BootstrapGrant 等）。
 * better-auth 的 signJWT 端点不能设 header，这里直接调用插件的 signJWT 并带上 typ（RFC 8725 §3.11）。
 */
function typedTokens(config: AccountServiceConfig) {
  return {
    id: "herdbeat-typed-tokens",
    endpoints: {
      signTypedToken: createAuthEndpoint.serverOnly(
        { method: "POST", body: typedTokenSchema },
        async (ctx) => {
          const { typ, sub, aud, ttlSeconds, claims } = ctx.body;
          const iat = Math.floor(Date.now() / 1000);
          const token = await signJWT(ctx, {
            options: jwtOptions(config),
            header: { typ },
            payload: { ...claims, sub, aud, iat, exp: iat + ttlSeconds, jti: crypto.randomUUID() },
          });
          return ctx.json({ token });
        },
      ),
    },
  } as const;
}

/**
 * 按请求构造 better-auth 实例。D1 不支持交互式事务，drizzleAdapter 关闭 transaction（ADR-0003），
 * 多步写入不原子，失败路径留下的行见 apps/relay/test/accounts.test.ts 的孤儿行用例。
 */
function createAuth(
  db: AccountsDatabase,
  config: AccountServiceConfig,
  lifecycle: AccountLifecycle,
  created: string[],
  appleSecret: string | undefined,
) {
  const apple = config.apple;
  return betterAuth({
    appName: "Herdbeat",
    baseURL: config.serviceOrigin,
    basePath: ACCOUNT_AUTH_PATH,
    secret: config.secret,
    // 手机 App 的 scheme：expo 插件把 expo-origin 当来源，登录落点 callbackURL 也只能在它之下。
    // Apple 的 Web 回调是从 appleid.apple.com 跨站 form_post 过来的。
    trustedOrigins: [
      config.webOrigin,
      MOBILE_APP_ORIGIN,
      ...(apple ? ["https://appleid.apple.com"] : []),
    ],
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: "sqlite",
      transaction: false,
      schema: {
        accounts,
        accountSessions,
        accountIdentities,
        authVerifications,
        deviceAuthorizations,
        signingKeys,
        rateLimits,
      },
    }),
    // 领域里 better-auth 的 user 是 Account；身份表用 ownerAccountId 指向账号，第三方 id 存 providerAccountId。
    user: {
      modelName: "accounts",
      // 删号：会话按默认 freshAge（1 天）内签发才能删；better-auth 依次删会话、登录身份、账号，
      // 设备码等 account_id 外键行级联删除。删之前先解除 EnvironmentLink，云端从此不再为该账号签任何凭据。
      deleteUser: {
        enabled: true,
        // Apple token 先撤销（审核指南 5.1.1(v)）：撤销失败时什么都还没改，账号原样保留、可重试。
        beforeDelete: async (account) => {
          try {
            await revokeAppleTokens(db, config.secret, apple, account.id);
          } catch (error) {
            if (!(error instanceof AppleRevokeFailed)) throw error;
            throw new APIError("SERVICE_UNAVAILABLE", {
              code: APPLE_REVOKE_FAILED_CODE,
              message: "Apple sign-in could not be revoked. Try again later.",
            });
          }
          await lifecycle.beforeDeleteAccount?.(account.id);
        },
      },
    },
    session: { modelName: "accountSessions", fields: { userId: "accountId" } },
    account: {
      modelName: "accountIdentities",
      fields: { userId: "ownerAccountId", accountId: "providerAccountId" },
      encryptOAuthTokens: true,
    },
    verification: { modelName: "authVerifications" },
    // 记下本请求新建的账号；首次登录写身份失败时据此删掉孤儿账号（见 removeOrphanAccounts）。
    databaseHooks: {
      user: {
        create: {
          after: (account) => {
            created.push(account.id);
            return Promise.resolve();
          },
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "rateLimits",
      window: 60,
      max: 100,
    },
    advanced: {
      // Cloudflare 边缘覆盖写入 cf-connecting-ip，客户端伪造不了；不读 x-forwarded-for。
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      useSecureCookies: new URL(config.serviceOrigin).protocol === "https:",
    },
    socialProviders: {
      ...(config.providers.github && { github: config.providers.github }),
      ...(config.providers.google && { google: config.providers.google }),
      ...(apple &&
        appleSecret && {
          apple: {
            clientId: apple.servicesId,
            clientSecret: appleSecret,
            appBundleIdentifier: apple.bundleId,
            // Web 回调的 id_token 发给 Services ID，iOS 原生的发给 bundle id。
            audience: [apple.servicesId, apple.bundleId],
          },
        }),
    },
    plugins: [
      bearer(),
      // 桌面：系统浏览器登录后，插件在回调时签一次性授权码（5 分钟），桌面主进程凭 PKCE verifier 换会话。
      electron({ clientID: DESKTOP_CLIENT_ID, cookiePrefix: DESKTOP_COOKIE_PREFIX }),
      // 手机：App 内发起登录，系统浏览器经 expo-authorization-proxy 去第三方，回调后会话 Set-Cookie
      // 放进 `herdbeat://` 深链交回 App；App 把其中的会话 token 当 Bearer 用。
      expo(),
      jwt(jwtOptions(config)),
      typedTokens(config),
      // Web 与服务跨源：OAuth 回调先在服务域落 cookie 会话，再用一次性 token 交给 Web 换 Bearer。
      oneTimeToken({ storeToken: "hashed", disableClientRequest: true, expiresIn: 3 }),
      // 桌面「添加手机」二维码：手机兑换一次性凭据，拿到同一账号的一条新会话。
      addDeviceLogin(),
      // `herdbeat login`：终端显示短码，用户在独立托管的 Web 确认页批准（RFC 8628）。
      deviceAuthorization({
        verificationUri: deviceVerificationUri(config),
        expiresIn: "10m",
        interval: "5s",
        validateClient: (clientId) => clientId === DEVICE_CLIENT_ID,
        schema: {
          deviceCode: { modelName: "deviceAuthorizations", fields: { userId: "accountId" } },
        },
      }),
    ],
  });
}

type Auth = ReturnType<typeof createAuth>;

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
}

export function createAccountService(
  db: AccountsDatabase,
  config: AccountServiceConfig,
  lifecycle: AccountLifecycle = {},
): AccountService {
  const created: string[] = [];
  // Apple 的 client_secret 要异步现签，better-auth 实例在第一次用到时才建。
  let ready: Promise<Auth> | undefined;
  const load = () =>
    (ready ??= (async () =>
      createAuth(
        db,
        config,
        lifecycle,
        created,
        config.apple && (await appleClientSecret(config.apple, config.apple.servicesId)),
      ))());
  const cleanUp = () => removeOrphanAccounts(db, created);
  return {
    handle(request) {
      const { pathname } = new URL(request.url);
      if (pathname === SERVICE_METADATA_PATH) return Promise.resolve(metadata(request, config));
      if (pathname.startsWith(WEB_SIGN_IN_PATH + "/"))
        return load().then((auth) =>
          startWebSignIn(auth, request, pathname.slice(WEB_SIGN_IN_PATH.length + 1)),
        );
      if (pathname === WEB_HANDOFF_PATH)
        return load().then((auth) => completeWebSignIn(auth, request, config));
      if (pathname.startsWith(DESKTOP_SIGN_IN_PATH + "/"))
        return load().then((auth) =>
          startDesktopSignIn(auth, request, pathname.slice(DESKTOP_SIGN_IN_PATH.length + 1)),
        );
      if (pathname === DESKTOP_HANDOFF_PATH)
        return load().then((auth) => completeDesktopSignIn(auth, request));
      if (pathname === ACCOUNT_AUTH_PATH + APPLE_NATIVE_SIGN_IN_PATH)
        return load().then((auth) => signInWithApple(auth, db, request, config, cleanUp));
      if (pathname.startsWith(ACCOUNT_AUTH_PATH + "/"))
        return load().then((auth) => handleAuth(auth, request, config, cleanUp));
    },
    async authenticate(request) {
      const session = await (await load()).api.getSession({ headers: request.headers });
      return session?.user.id;
    },
    async verifyAccountToken(token) {
      const payload = await (await load()).api.verifyJWT({ body: { token } });
      return payload.payload?.sub;
    },
    async signTypedToken(input) {
      const { token } = await (await load()).api.signTypedToken({ body: input });
      return token;
    },
  };
}

/**
 * iOS 原生 Apple 登录（见 apple.ts 的 signInNatively）。转成 better-auth 的 idToken 登录时仍经 handler，
 * 受按 IP 的登录限流约束；App 的来源头（expo-origin）原样转交。
 */
async function signInWithApple(
  auth: Auth,
  db: AccountsDatabase,
  request: Request,
  config: AccountServiceConfig,
  cleanUp: () => Promise<void>,
) {
  const apple = config.apple;
  if (request.method !== "POST" || !apple) return new Response(null, { status: 404 });
  const input = appleNativeSignInSchema.safeParse(await request.json().catch(() => undefined));
  if (!input.success) return Response.json({ code: "invalid_request" }, { status: 400 });
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const name of ["cf-connecting-ip", "expo-origin", "origin", "user-agent"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return signInNatively(
    apple,
    input.data,
    (body) =>
      handleAuth(
        auth,
        new Request(new URL(ACCOUNT_AUTH_PATH + "/sign-in/social", request.url), {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
        config,
        cleanUp,
      ),
    (sub, refreshToken) => storeAppleRefreshToken(db, config.secret, sub, refreshToken),
    async (token) => {
      await db.delete(accountSessions).where(eq(accountSessions.token, token));
    },
  );
}

function metadata(request: Request, config: AccountServiceConfig) {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const body: ServiceMetadata = {
    service: "herdbeat",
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

const signInResponseSchema = z.object({ url: z.url() });

/**
 * Web 顶层跳到这里，服务在自己的域上写 OAuth state cookie，再跳去第三方授权页。
 * 内部转成 better-auth 的 POST /sign-in/social 并经 handler 处理，这样仍受按 IP 的登录限流约束。
 */
function startWebSignIn(auth: Auth, request: Request, provider: string) {
  return startSignIn(auth, request, provider, WEB_HANDOFF_PATH);
}

/**
 * 桌面在系统浏览器里打开这里。state 与 code_challenge 原样交给 electron 插件：它在服务域记下这次请求，
 * 回调建立会话后签出授权码，交接页再深链回桌面。
 */
function startDesktopSignIn(auth: Auth, request: Request, provider: string) {
  const query = new URL(request.url).searchParams;
  const state = desktopSignInParamSchema.safeParse(query.get("state"));
  const challenge = desktopSignInParamSchema.safeParse(query.get("code_challenge"));
  if (!state.success || !challenge.success)
    return Promise.resolve(new Response(null, { status: 404 }));
  const electronQuery = new URLSearchParams({
    client_id: DESKTOP_CLIENT_ID,
    state: state.data,
    code_challenge: challenge.data,
  });
  return startSignIn(auth, request, provider, DESKTOP_HANDOFF_PATH, electronQuery);
}

async function startSignIn(
  auth: Auth,
  request: Request,
  provider: string,
  handoffPath: string,
  query?: URLSearchParams,
) {
  const parsed = accountProviderSchema.safeParse(provider);
  if (request.method !== "GET" || !parsed.success) return new Response(null, { status: 404 });
  const headers = new Headers({ "Content-Type": "application/json" });
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) headers.set("cf-connecting-ip", ip);
  const response = await auth.handler(
    new Request(
      new URL(`${ACCOUNT_AUTH_PATH}/sign-in/social${query ? `?${query}` : ""}`, request.url),
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          provider: parsed.data,
          callbackURL: handoffPath,
          errorCallbackURL: handoffPath,
          disableRedirect: true,
        }),
      },
    ),
  );
  if (!response.ok) return new Response(null, { status: response.status === 429 ? 429 : 404 });
  const body = signInResponseSchema.safeParse(await response.json());
  if (!body.success) return new Response(null, { status: 502 });
  const redirect = new Headers({ Location: body.data.url, "Cache-Control": "no-store" });
  for (const cookie of response.headers.getSetCookie()) redirect.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers: redirect });
}

/**
 * OAuth 回调后落到这里：把服务域上的 cookie 会话换成一次性 token，放进 Web 地址片段交给 Web，
 * 并清掉服务域 cookie。落点固定为配置的 Web origin，不接受请求里的跳转地址。
 */
async function completeWebSignIn(auth: Auth, request: Request, config: AccountServiceConfig) {
  const target = new URL("/", config.webOrigin);
  target.searchParams.set("service", config.serviceOrigin);
  const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  const context = await auth.$context;
  // 清掉服务域上的会话与 OAuth state cookie：成功时会话已交给 Web，失败时也不留残余。
  expireCookies(headers, [context.authCookies.sessionToken, context.createAuthCookie("state")]);
  const failed = new URL(request.url).searchParams.has("error");
  const session = failed ? null : await auth.api.getSession({ headers: request.headers });
  if (session) {
    const { token } = await auth.api.generateOneTimeToken({ headers: request.headers });
    target.hash = new URLSearchParams({ handoff: token }).toString();
  } else {
    target.hash = "error=sign_in_failed";
  }
  headers.set("Location", target.href);
  return new Response(null, { status: 302, headers });
}

/** 清掉服务域上的 cookie（Max-Age=0）：交接完成后浏览器里不留会话和中间状态。 */
function expireCookies(
  headers: Headers,
  cookies: { name: string; attributes: { secure?: boolean | undefined } }[],
  httpOnly = true,
) {
  for (const cookie of cookies)
    headers.append(
      "Set-Cookie",
      `${cookie.name}=; Path=/; Max-Age=0;${httpOnly ? " HttpOnly;" : ""} SameSite=Lax${cookie.attributes.secure ? "; Secure" : ""}`,
    );
}

function readCookie(request: Request, name: string) {
  for (const pair of (request.headers.get("cookie") ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at > 0 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
}

/** 插件写的授权码是带填充、经 URL 编码的 base64url；深链里放去掉填充的形式。 */
function readDesktopCode(request: Request) {
  const raw = readCookie(request, DESKTOP_CODE_COOKIE);
  if (!raw || !/^[A-Za-z0-9_-]{16,1024}(%3D){0,2}$/.test(raw)) return;
  return raw.replace(/(%3D)+$/, "");
}

/**
 * OAuth 回调后落到这里：electron 插件已在服务域写下授权码 cookie（JSON{identifier,state} 的 base64url），
 * 原样放进深链片段交给桌面，并清掉服务域上的会话与中间 cookie。来源会话行保留到桌面兑换，
 * 插件兑换时要求它仍然有效；浏览器里已没有它的 cookie。落点固定为桌面回调地址。
 */
async function completeDesktopSignIn(auth: Auth, request: Request) {
  const context = await auth.$context;
  const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  expireCookies(headers, [
    context.authCookies.sessionToken,
    context.createAuthCookie("state"),
    context.createAuthCookie("transfer_token"),
  ]);
  expireCookies(
    headers,
    [{ name: DESKTOP_CODE_COOKIE, attributes: context.authCookies.sessionToken.attributes }],
    false,
  );
  const code = new URL(request.url).searchParams.has("error")
    ? undefined
    : readDesktopCode(request);
  headers.set(
    "Location",
    `${DESKTOP_CALLBACK_URL}#${code ? `token=${code}` : "error=sign_in_failed"}`,
  );
  return new Response(null, { status: 302, headers });
}

/**
 * 首次登录依次写账号、登录身份、会话（D1 上不原子，ADR-0003）。写身份失败会留下没有身份的孤儿账号：
 * 没人能登录它，而 email 唯一约束让同一邮箱（未验证时 better-auth 不自动关联）的重试永远失败。
 * 所以本请求新建、却没有任何登录身份的账号在请求结束时删掉，会话级联删除。
 */
async function removeOrphanAccounts(db: AccountsDatabase, created: string[]) {
  if (created.length === 0) return;
  await db
    .delete(accounts)
    .where(
      and(
        inArray(accounts.id, created),
        notExists(
          db
            .select({ id: accountIdentities.id })
            .from(accountIdentities)
            .where(eq(accountIdentities.ownerAccountId, accounts.id)),
        ),
      ),
    );
}

/** better-auth 端点；只给配置的 Web origin 开 CORS，客户端统一用 Bearer，不带 cookie。 */
async function handleAuth(
  auth: Auth,
  request: Request,
  config: AccountServiceConfig,
  cleanUp: () => Promise<void>,
) {
  const fromWeb = request.headers.get("Origin") === config.webOrigin;
  if (request.method === "OPTIONS") {
    if (!fromWeb) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": config.webOrigin,
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      },
    });
  }
  const response = await auth.handler(request);
  await cleanUp();
  // OAuth 回调是浏览器顶层跳转：服务端写库失败时 better-auth 回 500，改为经交接页落回 Web 的错误提示。
  if (response.status >= 500 && new URL(request.url).pathname.startsWith(CALLBACK_PATH))
    return new Response(null, {
      status: 302,
      headers: { Location: WEB_HANDOFF_PATH + "?error=server_error", "Cache-Control": "no-store" },
    });
  if (!fromWeb) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", config.webOrigin);
  headers.set("Access-Control-Expose-Headers", "set-auth-token, set-auth-jwt");
  headers.append("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
}
