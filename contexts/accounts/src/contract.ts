import { z } from "zod";

/** better-auth 挂载路径；OAuth 回调为 `${ACCOUNT_AUTH_PATH}/callback/<provider>`。 */
export const ACCOUNT_AUTH_PATH = "/api/auth";
export const SERVICE_METADATA_PATH = "/.well-known/sigo";
/** Web 用顶层跳转开始登录，避免跨源 fetch 丢失 OAuth state cookie。 */
export const WEB_SIGN_IN_PATH = "/v1/web/sign-in";
/** 登录完成后，服务把一次性交接 token 放进 Web 地址的片段（#handoff=）交给 Web。 */
export const WEB_HANDOFF_PATH = "/v1/web/handoff";
export const SERVICE_METADATA_VERSION = 1;
/** Web 登录起点的查询参数：登录完成后落回的页面 origin（本机工作台页面用，缺省为 SIGO_WEB_ORIGIN）。 */
export const WEB_SIGN_IN_ORIGIN_PARAM = "origin";

/**
 * 回环来源（RFC 8252 §7.3）：`http://127.0.0.1` 或 `http://localhost`，任意端口。本机工作台页面由 Companion
 * 在回环端口上托管（ADR-0014），端口每次可能不同，所以按主机判定、不登记端口。只认规范形式的 origin 字符串。
 */
export function isLoopbackOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  return (
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
    url.origin === origin
  );
}

/** 服务接受的浏览器来源：配置的 Web origin（SIGO_WEB_ORIGIN），或回环来源（本机工作台页面）。 */
export function isAllowedWebOrigin(webOrigin: string, origin: string | null | undefined): boolean {
  return typeof origin === "string" && (origin === webOrigin || isLoopbackOrigin(origin));
}

export const accountProviderSchema: z.ZodEnum<{
  github: "github";
  google: "google";
  apple: "apple";
}> = z.enum(["github", "google", "apple"]);
export type AccountProvider = z.infer<typeof accountProviderSchema>;

/** `/.well-known/sigo`：客户端按它确认服务地址可用、列出登录方式并找到 JWKS。 */
export const serviceMetadataSchema: z.ZodObject<{
  service: z.ZodLiteral<"sigo">;
  version: z.ZodNumber;
  providers: z.ZodArray<typeof accountProviderSchema>;
  jwks: z.ZodURL;
  web: z.ZodURL;
}> = z.object({
  service: z.literal("sigo"),
  version: z.number().int().positive(),
  providers: z.array(accountProviderSchema),
  jwks: z.url(),
  /** 服务允许登录的 Web origin（SIGO_WEB_ORIGIN）：CORS 与设备码确认页都只认它。 */
  web: z.url(),
});
export type ServiceMetadata = z.infer<typeof serviceMetadataSchema>;

/** 切换服务时 `/.well-known/sigo` 的判定结果；失败原因由各端翻成提示文案。 */
export type ServiceCheck =
  | { ok: true; metadata: ServiceMetadata }
  /** 不是 Sigo 服务（404、网页、其他 JSON）。 */
  | { ok: false; reason: "not_sigo" }
  /** 服务比客户端新，元数据版本不认识。 */
  | { ok: false; reason: "unsupported_version" }
  /** 服务声明的 origin（SIGO_SERVICE_ORIGIN）与填的地址不同：电脑验签和登录回调都会失败。 */
  | { ok: false; reason: "origin_mismatch"; declared: string }
  /** 服务只允许另一个 Web 登录（SIGO_WEB_ORIGIN）。 */
  | { ok: false; reason: "web_not_allowed"; web: string }
  /** 服务没配置任何登录方式（缺 OAuth 凭据）。 */
  | { ok: false; reason: "no_providers" };

/**
 * 判断 `service` 的元数据能否切换过去。`webOrigin` 是当前网页的 origin；手机、桌面不走 CORS，不传。
 * 元数据是外部输入，这里同时做 schema 校验。
 */
export function checkServiceMetadata(
  service: URL,
  body: unknown,
  webOrigin?: string,
): ServiceCheck {
  const version = z.object({ service: z.literal("sigo"), version: z.number() }).safeParse(body);
  if (!version.success) return { ok: false, reason: "not_sigo" };
  if (version.data.version > SERVICE_METADATA_VERSION)
    return { ok: false, reason: "unsupported_version" };
  const parsed = serviceMetadataSchema.safeParse(body);
  if (!parsed.success) return { ok: false, reason: "not_sigo" };
  const metadata = parsed.data;
  const declared = new URL(metadata.jwks).origin;
  if (declared !== service.origin) return { ok: false, reason: "origin_mismatch", declared };
  // 本机工作台页面在回环来源上：服务一律接受回环来源，不看它登记的 Web。
  if (webOrigin !== undefined && !isAllowedWebOrigin(new URL(metadata.web).origin, webOrigin))
    return { ok: false, reason: "web_not_allowed", web: new URL(metadata.web).origin };
  if (metadata.providers.length === 0) return { ok: false, reason: "no_providers" };
  return { ok: true, metadata };
}

/** `GET /api/auth/get-session` 中客户端用到的部分；未登录或会话过期时服务返回 null。 */
export const accountSessionSchema: z.ZodNullable<
  z.ZodObject<{
    user: z.ZodObject<{ id: z.ZodString; name: z.ZodString; email: z.ZodString }>;
    session: z.ZodObject<{ expiresAt: z.ZodCoercedDate }>;
  }>
> = z
  .object({
    user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
    session: z.object({ expiresAt: z.coerce.date() }),
  })
  .nullable();
export type AccountSession = z.infer<typeof accountSessionSchema>;

/** Web 回到首页时片段里携带的登录结果。 */
export type WebHandoff = { kind: "token"; token: string } | { kind: "error" };

export function readWebHandoff(hash: string): WebHandoff | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const token = params.get("handoff");
  if (token && /^[A-Za-z0-9_-]{16,128}$/.test(token)) return { kind: "token", token };
  if (params.has("handoff") || params.has("error")) return { kind: "error" };
}

// ---- 手机登录（@better-auth/expo）：系统浏览器登录，服务把会话经 `sigo://` 深链交回 App。----

/** 手机 App 的深链 scheme（apps/mobile/app.json 的 `scheme`）。 */
export const MOBILE_SCHEME = "sigo";
/**
 * App 的来源：expoClient 以 `expo-origin` 头报给账号服务（受信来源、登录落点只能在它之下），
 * 开中继隧道时也作为 WebSocket 的 Origin。浏览器网页不可能带这个来源。
 */
export const MOBILE_APP_ORIGIN: string = `${MOBILE_SCHEME}://`;

// ---- 「添加手机」：二维码里的一次性账号登录交接凭据。----

/**
 * better-auth 下的路径（前面加 ACCOUNT_AUTH_PATH）：桌面凭 Bearer 会话 `issue` 一张 5 分钟、一次性的凭据，
 * 手机 `redeem` 后得到同一账号的一条新会话（Set-Cookie + set-auth-token），桌面关掉二维码时 `cancel`。
 */
export const ADD_DEVICE_LOGIN_PATH = "/add-device-login";
export const ADD_DEVICE_LOGIN_LIFETIME_MS: number = 5 * 60 * 1000;

/** 登录交接凭据：32 字节随机数的 base64url。 */
export const addDeviceLoginTokenSchema: z.ZodString = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** `issue` 的响应：凭据与毫秒到期时间。 */
export const addDeviceLoginSchema: z.ZodObject<{
  token: z.ZodString;
  expiresAt: z.ZodNumber;
}> = z.object({ token: addDeviceLoginTokenSchema, expiresAt: z.number().int() });
export type AddDeviceLogin = z.infer<typeof addDeviceLoginSchema>;

// ---- 设备码登录（RFC 8628）：`sigo login` 在终端显示短码，用户在 Web 确认页批准。----

/** `sigo login` 申请设备码时使用的 client_id；服务只接受它。 */
export const DEVICE_CLIENT_ID = "sigo-cli";
export const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
/** Web 确认页的查询参数：服务签出的 verification_uri_complete 是 `${Web}/device?service=…&user_code=…`。 */
export const DEVICE_USER_CODE_PARAM = "user_code";

/** `POST /api/auth/device/code` 的响应（RFC 8628 §3.2）。 */
export const deviceCodeSchema: z.ZodObject<{
  device_code: z.ZodString;
  user_code: z.ZodString;
  verification_uri: z.ZodURL;
  verification_uri_complete: z.ZodURL;
  expires_in: z.ZodNumber;
  interval: z.ZodNumber;
}> = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1),
  verification_uri: z.url(),
  verification_uri_complete: z.url(),
  expires_in: z.number().int().positive(),
  interval: z.number().int().positive(),
});
export type DeviceCode = z.infer<typeof deviceCodeSchema>;

/** `POST /api/auth/device/token` 成功时的响应：独立模式下 access_token 是 Bearer 会话 token。 */
export const deviceTokenSchema: z.ZodObject<{
  access_token: z.ZodString;
  token_type: z.ZodLiteral<"Bearer">;
}> = z.object({ access_token: z.string().min(1), token_type: z.literal("Bearer") });

/** `POST /api/auth/device/token` 的错误响应（RFC 8628 §3.5）；未知错误码按失败处理。 */
export const deviceTokenErrorSchema: z.ZodObject<{ error: z.ZodString }> = z.object({
  error: z.string(),
});

/** `GET /api/auth/device?user_code=` 的响应：短码当前状态，认领账号可见 client_id。 */
export const deviceReviewSchema: z.ZodObject<{
  status: z.ZodEnum<{ pending: "pending"; approved: "approved"; denied: "denied" }>;
  client_id: z.ZodOptional<z.ZodString>;
}> = z.object({
  status: z.enum(["pending", "approved", "denied"]),
  client_id: z.string().optional(),
});
export type DeviceReview = z.infer<typeof deviceReviewSchema>;

/** 短码在终端里按 `XXXX-XXXX` 显示；Web 输入时容忍空格、连字符和小写。 */
export function formatUserCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function normalizeUserCode(input: string): string | undefined {
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z0-9]{8}$/.test(code) ? code : undefined;
}

/** better-auth 端点失败时的响应体：稳定错误码 `code`（文案 `message` 不用于判断）。 */
export const authErrorSchema: z.ZodObject<{ code: z.ZodString }> = z.object({ code: z.string() });

/**
 * 删除账号（`POST ${ACCOUNT_AUTH_PATH}/delete-user`）要求会话在一天内签发；
 * 过期时 400 且 code 为它，客户端提示重新登录后再删。
 */
export const STALE_SESSION_CODE = "SESSION_EXPIRED";

// ---- Sign in with Apple：Web 走 form_post 回调，iOS 原生拿 identityToken 与授权码交给服务。----

/**
 * iOS 原生 Apple 登录：`POST ${ACCOUNT_AUTH_PATH}${APPLE_NATIVE_SIGN_IN_PATH}`。服务用授权码换 refresh token
 *（删号时撤销），再按 better-auth 的 idToken 登录建会话；响应与 `/sign-in/social` 的 idToken 分支相同。
 */
export const APPLE_NATIVE_SIGN_IN_PATH = "/apple/native-sign-in";

export const appleNativeSignInSchema: z.ZodObject<{
  identityToken: z.ZodString;
  nonce: z.ZodString;
  authorizationCode: z.ZodString;
  givenName: z.ZodOptional<z.ZodString>;
  familyName: z.ZodOptional<z.ZodString>;
}> = z.object({
  identityToken: z.string().min(1).max(8192),
  /** App 生成的原始 nonce；交给 Apple 的是它的 SHA-256。 */
  nonce: z.string().min(16).max(128),
  authorizationCode: z.string().min(1).max(1024),
  // Apple 只在首次授权时给姓名，且不放进 identityToken。
  givenName: z.string().max(128).optional(),
  familyName: z.string().max(128).optional(),
});
export type AppleNativeSignIn = z.infer<typeof appleNativeSignInSchema>;

/**
 * 删号前撤销 Apple token 失败（Apple 暂时不可用等）：503 且 code 为它，账号保持原样，客户端提示稍后重试。
 */
export const APPLE_REVOKE_FAILED_CODE = "APPLE_REVOKE_FAILED";

/** `GET /api/auth/token`（Bearer 会话）：签一个账号 JWT（15 分钟），中继凭它放行浏览器隧道。 */
export const accountTokenSchema: z.ZodObject<{ token: z.ZodString }> = z.object({
  token: z.string().max(4096),
});

// ---- 桌面登录（@better-auth/electron）：系统浏览器登录，深链带回授权码，桌面主进程用 PKCE verifier 换会话。----

/** 桌面 App 在 electron 插件里的 client_id。 */
export const DESKTOP_CLIENT_ID = "sigo-desktop";
/** 桌面注册的深链协议（反向域名，electron 插件要求）。 */
export const DESKTOP_PROTOCOL = "sh.sigo.desktop";
/** 登录完成后系统浏览器跳回桌面的地址；授权码放在片段 `#token=` 里，不进服务器日志。 */
export const DESKTOP_CALLBACK_URL: string = `${DESKTOP_PROTOCOL}:/auth/callback`;
/** 桌面工作台协议：渲染进程页面在 `sigo-local://workbench/` 下（Electron 注册的标准、安全 scheme）。 */
export const DESKTOP_WORKBENCH_SCHEME = "sigo-local";
export const DESKTOP_WORKBENCH_HOST = "workbench";
/**
 * 桌面工作台渲染进程经中继打开账号下其他电脑时 WebSocket 的 Origin（SIGO-167，与手机的 `sigo://` 同理）：
 * 网页带不出这个来源。中继只认这一个规范串，不按 scheme 前缀放行。
 */
export const DESKTOP_WORKBENCH_ORIGIN: string = `${DESKTOP_WORKBENCH_SCHEME}://${DESKTOP_WORKBENCH_HOST}`;
/** 桌面在系统浏览器里打开 `${DESKTOP_SIGN_IN_PATH}/<provider>?state=&code_challenge=` 开始登录。 */
export const DESKTOP_SIGN_IN_PATH = "/v1/desktop/sign-in";
/** OAuth 回调后的交接页：读出 electron 插件写在服务域的授权码，深链交给桌面。 */
export const DESKTOP_HANDOFF_PATH = "/v1/desktop/handoff";
/** 桌面用授权码 + verifier 换会话：`POST ${ACCOUNT_AUTH_PATH}${DESKTOP_TOKEN_PATH}`。 */
export const DESKTOP_TOKEN_PATH = "/electron/token";

/** state 与 code_challenge：base64url，长度覆盖 PKCE 的 43 字符 challenge。 */
export const desktopSignInParamSchema: z.ZodString = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);

/** `POST /api/auth/electron/token` 成功时的响应：token 是 Bearer 会话 token。 */
export const desktopTokenSchema: z.ZodObject<{
  token: z.ZodString;
  user: z.ZodObject<{ id: z.ZodString; name: z.ZodString; email: z.ZodString }>;
}> = z.object({
  token: z.string().min(1),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
});

/** 深链带回的结果：授权码与发起时的 state，或登录失败。 */
export type DesktopHandoff = { kind: "code"; code: string; state: string } | { kind: "error" };

const desktopHandoffTokenSchema = z.object({
  identifier: z.string().regex(/^[A-Za-z0-9]{16,128}$/),
  state: desktopSignInParamSchema,
});

/**
 * 读深链 `sh.sigo.desktop:/auth/callback#token=<base64url(JSON{identifier,state})>`；
 * 不是桌面回调地址时返回 undefined，格式不对一律按失败处理。
 */
export function readDesktopHandoff(link: string): DesktopHandoff | undefined {
  const hashAt = link.indexOf("#");
  const base = hashAt < 0 ? link : link.slice(0, hashAt);
  if (base !== DESKTOP_CALLBACK_URL) return;
  const params = new URLSearchParams(hashAt < 0 ? "" : link.slice(hashAt + 1));
  const token = params.get("token");
  if (!token) return { kind: "error" };
  let decoded: unknown;
  try {
    const base64 = token.replace(/-/g, "+").replace(/_/g, "/");
    decoded = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))),
    );
  } catch {
    return { kind: "error" };
  }
  const parsed = desktopHandoffTokenSchema.safeParse(decoded);
  if (!parsed.success) return { kind: "error" };
  return { kind: "code", code: parsed.data.identifier, state: parsed.data.state };
}
