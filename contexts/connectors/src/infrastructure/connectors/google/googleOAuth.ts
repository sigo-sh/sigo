import { z } from "zod";

import {
  guardedFetch,
  type GuardedFetchOptions,
} from "../../../application/connectors/connectorHttp";
import type { EgressPolicy } from "../../../domain/connectors/egressPolicy";

// Google OAuth 2.0（授权码 + PKCE S256）的防腐层（SIGLA-2391，ADR-0289 §4 §6）。只放协议细节：授权 URL、换 token、刷新、读账号身份。
// 判官：https://developers.google.com/identity/protocols/oauth2/web-server ·
// https://developers.google.com/identity/openid-connect/openid-connect

/** Google 的 issuer（RFC 9207 `iss` 与 id_token `iss` 都比对它）。 */
export const GOOGLE_ISSUER = "https://accounts.google.com";
const GOOGLE_ISSUERS = new Set([GOOGLE_ISSUER, "accounts.google.com"]);

export interface GoogleEndpoints {
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly revokeUrl: string;
  /** Google API 根（Calendar 在 `<apiBaseUrl>/calendar/v3`，Drive 在 `<apiBaseUrl>/drive/v3`）。 */
  readonly apiBaseUrl: string;
  /** Sheets API 根（`<sheetsBaseUrl>/v4/spreadsheets`，SIGLA-2401）。 */
  readonly sheetsBaseUrl: string;
  /** Google Picker 的加载脚本（浏览器里的 Picker 页加载它，SIGLA-2401）。 */
  readonly pickerScriptUrl: string;
  /** Gmail API 根（`<gmailBaseUrl>/gmail/v1/users/me`，SIGLA-2402）。 */
  readonly gmailBaseUrl: string;
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  apiBaseUrl: "https://www.googleapis.com",
  sheetsBaseUrl: "https://sheets.googleapis.com",
  pickerScriptUrl: "https://apis.google.com/js/api.js",
  gmailBaseUrl: "https://gmail.googleapis.com",
};

/** OAuth 端点（换 token / 刷新）的出网白名单。 */
export const GOOGLE_OAUTH_EGRESS = ["oauth2.googleapis.com"] as const;

/**
 * 端点解析（大佬拍板：假授权服务器只靠可配置的 base URL 接入，生产配置拒绝非 Google 域名）：
 * - 未覆盖 → Google 官方端点；
 * - 覆盖只在 `SIGLA_ENV = local` 生效，且必须指向本机回环（`http://127.0.0.1:<port>` / `http://localhost:<port>`）：本地替身
 *   照路径前缀分段（`/accounts`、`/oauth2`、`/www`、`/sheets`、`/apis`、`/gmail`）；
 * - 部署环境（staging / production / 未配）带了覆盖 → 抛错，connector 视为未配置（不会悄悄改打别的主机）。
 * `devLoopbackOrigin` 只在本地覆盖时给出，交给出网边界按 origin 全等放行。
 */
export function resolveGoogleEndpoints(input: {
  readonly siglaEnv: string | undefined;
  readonly overrideBaseUrl: string | undefined;
}): { readonly endpoints: GoogleEndpoints; readonly devLoopbackOrigin?: string } {
  const override = input.overrideBaseUrl?.trim() ?? "";
  if (override === "") return { endpoints: GOOGLE_ENDPOINTS };
  if (input.siglaEnv !== "local") {
    throw new Error("GOOGLE_OAUTH_BASE_URL is only allowed when SIGLA_ENV is local");
  }
  const base = new URL(override);
  if (
    base.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(base.hostname) ||
    base.pathname !== "/" ||
    base.search !== ""
  ) {
    throw new Error("GOOGLE_OAUTH_BASE_URL must be a bare loopback origin");
  }
  return {
    endpoints: {
      authorizeUrl: `${base.origin}/accounts/o/oauth2/v2/auth`,
      tokenUrl: `${base.origin}/oauth2/token`,
      revokeUrl: `${base.origin}/oauth2/revoke`,
      apiBaseUrl: `${base.origin}/www`,
      sheetsBaseUrl: `${base.origin}/sheets`,
      pickerScriptUrl: `${base.origin}/apis/js/api.js`,
      gmailBaseUrl: `${base.origin}/gmail`,
    },
    devLoopbackOrigin: base.origin,
  };
}

export interface GoogleOAuthClientConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly endpoints: GoogleEndpoints;
  /** 本地替身的回环 origin（见 {@link resolveGoogleEndpoints}）。 */
  readonly devLoopbackOrigin?: string;
  /**
   * Google Picker 的浏览器配置（SIGLA-2401）：API key（浏览器 key，按 referrer 限定，不是 secret）与 Cloud 项目号（`setAppId`，
   * `drive.file` 下 Picker 选中即授权给这个 app 必须给）。没配 → Drive connector 在本环境不可用。
   */
  readonly picker?: GooglePickerConfig;
}

export interface GooglePickerConfig {
  readonly apiKey: string;
  readonly appId: string;
}

/** 身份 scope：读外部账号主体（`sub`）与邮箱（默认别名、多账号去重，ADR-0289 §9）。 */
const IDENTITY_SCOPES = ["openid", "email"] as const;

export function googleAuthorizeUrl(
  config: GoogleOAuthClientConfig,
  input: {
    readonly redirectUri: string;
    readonly scopes: readonly string[];
    readonly state: string;
    readonly codeChallenge: string;
  },
  /**
   * 带不带 `include_granted_scopes`（增量授权：Google 回本 client 对该账号授予过的全部 scope 的并集）。Drive 不带（SIGLA-2380 review
   * 第 6 条）：它的 access token 要交给浏览器里的 Picker，不能捎上 Calendar / Gmail 的 scope。我们每次本就按需列全 scope（开写 /
   * Reconnect 连写一起要），并集只是兜底。
   */
  options: { readonly includeGrantedScopes: boolean } = { includeGrantedScopes: true },
): string {
  const url = new URL(config.endpoints.authorizeUrl);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: [...IDENTITY_SCOPES, ...input.scopes].join(" "),
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    // 要 refresh token（后台 Routine 也能用）；`prompt=consent` 让再授权时 Google 也回 refresh token。
    access_type: "offline",
    prompt: "consent",
    ...(options.includeGrantedScopes ? { include_granted_scopes: "true" } : {}),
  }).toString();
  return url.toString();
}

/** 换 token / 刷新的结果。`refreshToken` 只在首次授权回（刷新时 Google 不回，沿用旧的）。 */
export interface GoogleTokenGrant {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  /** access token 到期时刻（epoch ms）。 */
  readonly expiresAt: number;
  readonly scopes: readonly string[];
}

export interface GoogleIdentity {
  readonly subject: string;
  readonly email: string;
}

/** refresh token 已被撤销 / 过期（`invalid_grant`）：连接要重新授权。 */
export class OAuthInvalidGrantError extends Error {
  constructor() {
    super("the authorization grant is no longer valid");
    this.name = "OAuthInvalidGrantError";
  }
}

/** 授权服务器暂时不可用（网络 / 5xx / 429 / 回包读不懂）：连接不变，本次失败。 */
export class OAuthUnavailableError extends Error {
  constructor() {
    super("the authorization server is unavailable");
    this.name = "OAuthUnavailableError";
  }
}

const TokenResponseSchema = z.looseObject({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  id_token: z.string().optional(),
});

const IdTokenClaimsSchema = z.looseObject({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  sub: z.string().min(1).max(255),
  email: z.string().min(3).max(320),
  exp: z.number(),
});

function tokenEgress(config: GoogleOAuthClientConfig): EgressPolicy {
  return {
    allowHosts: GOOGLE_OAUTH_EGRESS,
    ...(config.devLoopbackOrigin === undefined
      ? {}
      : { devLoopbackOrigin: config.devLoopbackOrigin }),
  };
}

async function postToken(
  config: GoogleOAuthClientConfig,
  fetcher: GuardedFetchOptions["fetch"],
  form: Record<string, string>,
  now: number,
): Promise<{ readonly grant: GoogleTokenGrant; readonly idToken: string | undefined }> {
  let response: { readonly status: number; readonly text: string };
  try {
    response = await guardedFetch(
      { policy: tokenEgress(config), fetch: fetcher },
      {
        method: "POST",
        url: config.endpoints.tokenUrl,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({
          ...form,
          client_id: config.clientId,
          client_secret: config.clientSecret,
        }).toString(),
      },
    );
  } catch {
    throw new OAuthUnavailableError();
  }
  const json = safeJson(response.text);
  if (response.status === 400 || response.status === 401) {
    // RFC 6749 §5.2：`invalid_grant` = 授权码 / refresh token 无效、过期或被撤销。其余 4xx 是我方配置错，同样救不回来。
    if (isRecordWith(json, "error") && json["error"] === "invalid_grant") {
      throw new OAuthInvalidGrantError();
    }
    throw new OAuthUnavailableError();
  }
  const parsed = TokenResponseSchema.safeParse(json);
  if (response.status !== 200 || !parsed.success) throw new OAuthUnavailableError();
  return {
    grant: {
      accessToken: parsed.data.access_token,
      refreshToken: parsed.data.refresh_token ?? null,
      expiresAt: now + parsed.data.expires_in * 1000,
      scopes: (parsed.data.scope ?? "").split(" ").filter((scope) => scope !== ""),
    },
    idToken: parsed.data.id_token,
  };
}

/** 用授权码换 token，并从 id_token 读出账号身份。 */
export async function exchangeGoogleCode(
  config: GoogleOAuthClientConfig,
  fetcher: GuardedFetchOptions["fetch"],
  input: { readonly code: string; readonly redirectUri: string; readonly codeVerifier: string },
  now: number,
): Promise<{ readonly grant: GoogleTokenGrant; readonly identity: GoogleIdentity }> {
  const { grant, idToken } = await postToken(
    config,
    fetcher,
    {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    },
    now,
  );
  const identity = idToken === undefined ? null : identityOf(idToken, config.clientId, now);
  if (identity === null) throw new OAuthUnavailableError();
  return { grant, identity };
}

export async function refreshGoogleToken(
  config: GoogleOAuthClientConfig,
  fetcher: GuardedFetchOptions["fetch"],
  refreshToken: string,
  now: number,
): Promise<GoogleTokenGrant> {
  const { grant } = await postToken(
    config,
    fetcher,
    { grant_type: "refresh_token", refresh_token: refreshToken },
    now,
  );
  return grant;
}

/**
 * id_token 的声明。它是这一次直连 token 端点（TLS）拿到的，按 OIDC Core §3.1.3.7 第 6 条可以用 TLS 校验代替验签；仍逐条核对
 * `iss`、`aud`、`exp`（https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation）。
 */
function identityOf(idToken: string, clientId: string, now: number): GoogleIdentity | null {
  const [, payload] = idToken.split(".");
  if (payload === undefined) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(payload.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
          char.charCodeAt(0),
        ),
      ),
    );
  } catch {
    return null;
  }
  const parsed = IdTokenClaimsSchema.safeParse(claims);
  if (!parsed.success) return null;
  const { iss, aud, sub, email, exp } = parsed.data;
  const audiences = Array.isArray(aud) ? aud : [aud];
  if (!GOOGLE_ISSUERS.has(iss) || !audiences.includes(clientId) || exp * 1000 < now - 60_000) {
    return null;
  }
  return { subject: sub, email };
}

/**
 * 撤销（断开连接，ADR-0289 §7）：POST `token=<refresh 或 access token>` 到撤销端点，200 即成功；撤 refresh token 即撤整份授权。
 * https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke
 */
export async function revokeGoogleToken(
  config: GoogleOAuthClientConfig,
  fetcher: GuardedFetchOptions["fetch"],
  token: string,
): Promise<void> {
  const response = await guardedFetch(
    { policy: tokenEgress(config), fetch: fetcher },
    {
      method: "POST",
      url: config.endpoints.revokeUrl,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    },
  );
  if (response.status !== 200) throw new OAuthUnavailableError();
}

/** 授权回调里的 `iss`（RFC 9207）：带了就必须是 Google。 */
export function googleIssuerMatches(iss: string | undefined): boolean {
  return iss === undefined || GOOGLE_ISSUERS.has(iss);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isRecordWith(value: unknown, key: string): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && key in value;
}
