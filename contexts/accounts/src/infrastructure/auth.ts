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
  APPLE_REVOKE_FAILED_CODE,
  DESKTOP_CLIENT_ID,
  DEVICE_CLIENT_ID,
  MOBILE_APP_ORIGIN,
  type AccountProvider,
} from "../contract.ts";
import { addDeviceLogin } from "./add-device-login.ts";
import { AppleRevokeFailed, revokeAppleTokens, type AppleConfig } from "./apple.ts";
import {
  accountIdentities,
  accounts,
  accountSessions,
  authVerifications,
  deviceAuthorizations,
  rateLimits,
  signingKeys,
} from "./schema.ts";

// better-auth 装配：账号、会话、登录身份与插件（桌面、手机、JWT、设备码、一次性交接），以及账号 JWT 与代签凭据的签名设置。

export type AccountsDatabase = DrizzleD1Database<Record<string, unknown>>;

export interface AccountServiceConfig {
  /** better-auth 密钥：签会话 cookie、加密 JWKS 私钥和 OAuth token。 */
  secret: string;
  /** 本服务对外的 origin，也是账号 JWT 的 iss 与 aud。 */
  serviceOrigin: string;
  /** 独立托管的 Web 站点 origin：唯一受信的浏览器来源和登录完成后的落点。 */
  webOrigin: string;
  providers: Partial<
    Record<Exclude<AccountProvider, "apple">, { clientId: string; clientSecret: string }>
  >;
  /** Sign in with Apple；client_secret 按请求用开发者密钥现签。 */
  apple?: AppleConfig;
}

/** 设备码确认页在 Web 上：`${Web}/device?service=<服务 origin>`，better-auth 再追加 `&user_code=`。 */
function deviceVerificationUri(config: AccountServiceConfig) {
  const url = new URL("/device", config.webOrigin);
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
export const DESKTOP_COOKIE_PREFIX: string = "sigo";
export const DESKTOP_CODE_COOKIE: string = `${DESKTOP_COOKIE_PREFIX}.${DESKTOP_CLIENT_ID}`;

/** better-auth 的来源模式：回环主机任意端口（含缺省端口）。 */
const LOOPBACK_ORIGIN_PATTERNS = [
  "http://127.0.0.1",
  "http://127.0.0.1:*",
  "http://localhost",
  "http://localhost:*",
];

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
    id: "sigo-typed-tokens",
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
    appName: "Sigo",
    baseURL: config.serviceOrigin,
    basePath: ACCOUNT_AUTH_PATH,
    secret: config.secret,
    // 手机 App 的 scheme：expo 插件把 expo-origin 当来源，登录落点 callbackURL 也只能在它之下。
    // Apple 的 Web 回调是从 appleid.apple.com 跨站 form_post 过来的。
    // 回环来源（本机工作台页面，任意端口，与 isLoopbackOrigin 同一范围）：页面用 Bearer 调账号接口。
    trustedOrigins: [
      config.webOrigin,
      ...LOOPBACK_ORIGIN_PATTERNS,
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
      // better-auth 的计数只在静默满一个 window 后清零，按 5 秒间隔轮询设备码会一直累加，约 8 分钟就打满默认规则。
      // 轮询节奏由设备码插件按码限制（过快回 slow_down），这里 window 取得比轮询间隔短：
      // 正常轮询每次都重新计数，同一 IP 连续猛刷则 4 秒内最多 10 次。
      customRules: {
        "/device/token": { window: 4, max: 10 },
      },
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
            // 用户授权过一次后（例如先在 Web 登录），iOS 原生 identityToken 可能不带 email。
            // 身份以 Apple sub 为准：已有身份按 sub 找回原账号、不改邮箱；全新用户用不可投递的占位邮箱建号。
            mapProfileToUser: (profile) =>
              profile.email ? {} : { email: `${profile.sub}@apple-sub.invalid` },
          },
        }),
    },
    plugins: [
      bearer(),
      // 桌面：系统浏览器登录后，插件在回调时签一次性授权码（5 分钟），桌面主进程凭 PKCE verifier 换会话。
      electron({ clientID: DESKTOP_CLIENT_ID, cookiePrefix: DESKTOP_COOKIE_PREFIX }),
      // 手机：App 内发起登录，系统浏览器经 expo-authorization-proxy 去第三方，回调后会话 Set-Cookie
      // 放进 `sigo://` 深链交回 App；App 把其中的会话 token 当 Bearer 用。
      expo(),
      jwt(jwtOptions(config)),
      typedTokens(config),
      // Web 与服务跨源：OAuth 回调先在服务域落 cookie 会话，再用一次性 token 交给 Web 换 Bearer。
      oneTimeToken({ storeToken: "hashed", disableClientRequest: true, expiresIn: 3 }),
      // 桌面「添加手机」二维码：手机兑换一次性凭据，拿到同一账号的一条新会话。
      addDeviceLogin(),
      // `sigo login`：终端显示短码，用户在独立托管的 Web 确认页批准（RFC 8628）。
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

/** 服务域上的一个 cookie：交接完成后按名称与属性清掉。 */
export interface AuthCookie {
  name: string;
  attributes: { secure?: boolean | undefined };
}

/**
 * 账号服务用到的 better-auth 能力。better-auth 的实例类型只留在本文件里，
 * 路由与登录交接只依赖这个接口。
 */
export interface AuthRuntime {
  /** 交给 better-auth 自己的端点处理。 */
  handler(request: Request): Promise<Response>;
  /** 请求头里的账号会话（Bearer 或 cookie）对应的账号 id；没有或已过期时为 undefined。 */
  sessionAccount(headers: Headers): Promise<string | undefined>;
  /** 本地验签账号 JWT，返回账号 id。 */
  verifyAccountToken(token: string): Promise<string | undefined>;
  signTypedToken(input: TypedTokenInput): Promise<string>;
  /** 为请求头里的会话签一次性交接 token。 */
  oneTimeToken(headers: Headers): Promise<string>;
  /** 交接页要清掉的服务域 cookie：会话、OAuth state 与桌面 transfer token。 */
  cookies(): Promise<{ session: AuthCookie; state: AuthCookie; transferToken: AuthCookie }>;
}

/** 装配 better-auth 并包成 AuthRuntime；参数同 `createAuth`。 */
export function createAuthRuntime(
  db: AccountsDatabase,
  config: AccountServiceConfig,
  lifecycle: AccountLifecycle,
  created: string[],
  appleSecret: string | undefined,
): AuthRuntime {
  const auth = createAuth(db, config, lifecycle, created, appleSecret);
  return {
    handler: (request) => auth.handler(request),
    async sessionAccount(headers) {
      return (await auth.api.getSession({ headers }))?.user.id;
    },
    async verifyAccountToken(token) {
      return (await auth.api.verifyJWT({ body: { token } })).payload?.sub;
    },
    async signTypedToken(input) {
      return (await auth.api.signTypedToken({ body: input })).token;
    },
    async oneTimeToken(headers) {
      return (await auth.api.generateOneTimeToken({ headers })).token;
    },
    async cookies() {
      const context = await auth.$context;
      return {
        session: context.authCookies.sessionToken,
        state: context.createAuthCookie("state"),
        transferToken: context.createAuthCookie("transfer_token"),
      };
    },
  };
}

/**
 * 首次登录依次写账号、登录身份、会话（D1 上不原子，ADR-0003）。写身份失败会留下没有身份的孤儿账号：
 * 没人能登录它，而 email 唯一约束让同一邮箱（未验证时 better-auth 不自动关联）的重试永远失败。
 * 所以本请求新建、却没有任何登录身份的账号在请求结束时删掉，会话级联删除。
 */
export async function removeOrphanAccounts(db: AccountsDatabase, created: string[]): Promise<void> {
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
