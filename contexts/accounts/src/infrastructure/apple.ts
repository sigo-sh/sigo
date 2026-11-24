import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { z } from "zod";

import { accountIdentities } from "./schema.ts";

// Sign in with Apple 中 better-auth 没覆盖的部分：
// - client_secret：Apple 要求用开发者密钥（.p8）签 ES256 JWT，最长 6 个月；这里每次用到时现签，不存长期 secret。
// - iOS 原生登录：App 拿到的 identityToken 只能证明身份，服务还要用授权码换 refresh token，删号时才能撤销。
// - 删号撤销：App Store 审核指南 5.1.1(v) 要求删号时调用 Apple 的 /auth/revoke。

const APPLE_ORIGIN = "https://appleid.apple.com";
const APPLE_TOKEN_URL = `${APPLE_ORIGIN}/auth/token`;
const APPLE_REVOKE_URL = `${APPLE_ORIGIN}/auth/revoke`;
/** 现签的 client_secret 只在本次请求里用，有效期取短。 */
const CLIENT_SECRET_TTL_SECONDS = 600;
const TIMEOUT_MS = 10_000;

export interface AppleConfig {
  /** Web 登录用的 Services ID（better-auth 的 clientId）。 */
  servicesId: string;
  /** iOS App 的 bundle id：原生 identityToken 的 aud，也是原生授权码换 token 时的 client_id。 */
  bundleId: string;
  teamId: string;
  keyId: string;
  /** 开发者密钥 .p8 的 PKCS#8 PEM。 */
  privateKey: string;
}

type Database = DrizzleD1Database<Record<string, unknown>>;

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function encodeJson(value: unknown) {
  return base64url(new TextEncoder().encode(JSON.stringify(value)));
}

function pemBody(pem: string) {
  const body = pem
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "");
  return Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
}

/**
 * Apple 的 client_secret：ES256 JWT，iss = Team ID，sub = client_id，aud = Apple，kid = 开发者密钥 id。
 * WebCrypto 的 ECDSA 签名本就是 JWS 要求的 r||s 格式。
 */
export async function appleClientSecret(config: AppleConfig, clientId: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemBody(config.privateKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const iat = Math.floor(Date.now() / 1000);
  const input = `${encodeJson({ alg: "ES256", kid: config.keyId })}.${encodeJson({
    iss: config.teamId,
    iat,
    exp: iat + CLIENT_SECRET_TTL_SECONDS,
    aud: APPLE_ORIGIN,
    sub: clientId,
  })}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(input),
  );
  return `${input}.${base64url(new Uint8Array(signature))}`;
}

const jwtClaimsSchema = z.looseObject({ sub: z.string().min(1), aud: z.string().min(1) });

/** 读 JWT 的 sub 与 aud，不验签：只用于 TLS 直连 Apple 拿到的 token，或已由 better-auth 验过签的 token。 */
function readClaims(token: string) {
  const payload = token.split(".")[1];
  if (!payload) return;
  try {
    const json: unknown = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(payload.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
          char.charCodeAt(0),
        ),
      ),
    );
    const parsed = jwtClaimsSchema.safeParse(json);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return;
  }
}

const tokenResponseSchema = z.object({
  refresh_token: z.string().min(1),
  id_token: z.string().min(1),
});

/** 用 iOS 原生授权码换 Apple token（client_id 为 bundle id）；失败返回 undefined。 */
async function exchangeNativeCode(config: AppleConfig, code: string) {
  const response = await fetch(APPLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: config.bundleId,
      client_secret: await appleClientSecret(config, config.bundleId),
      code,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) return;
  const parsed = tokenResponseSchema.safeParse(await response.json());
  if (!parsed.success) return;
  const claims = readClaims(parsed.data.id_token);
  if (!claims) return;
  return { refreshToken: parsed.data.refresh_token, sub: claims.sub };
}

/** `POST /api/auth/apple/native-sign-in` 的请求体（contract 里的 appleNativeSignInSchema）。 */
export interface NativeSignIn {
  identityToken: string;
  nonce: string;
  authorizationCode: string;
  givenName?: string | undefined;
  familyName?: string | undefined;
}

/**
 * iOS 原生登录：先用授权码换 refresh token 并核对它与 identityToken 是同一 Apple 用户，
 * 再交给 better-auth 的 idToken 登录（验签、aud、nonce），成功后把 refresh token 加密存进该登录身份。
 * 任一步失败都不留下会话。
 */
export async function signInNatively(
  config: AppleConfig,
  input: NativeSignIn,
  signIn: (body: unknown) => Promise<Response>,
  store: (sub: string, refreshToken: string) => Promise<boolean>,
  revokeSession: (token: string) => Promise<void>,
): Promise<Response> {
  const claimed = readClaims(input.identityToken);
  const exchanged = claimed && (await exchangeNativeCode(config, input.authorizationCode));
  if (!claimed || !exchanged) return Response.json({ code: "INVALID_TOKEN" }, { status: 401 });
  if (exchanged.sub !== claimed.sub) {
    await discard(config, exchanged.refreshToken);
    return Response.json({ code: "INVALID_TOKEN" }, { status: 401 });
  }
  const name =
    input.givenName || input.familyName
      ? {
          name: {
            ...(input.givenName && { firstName: input.givenName }),
            ...(input.familyName && { lastName: input.familyName }),
          },
        }
      : undefined;
  const response = await signIn({
    provider: "apple",
    idToken: { token: input.identityToken, nonce: input.nonce, ...(name && { user: name }) },
  });
  const text = await response.text();
  const signedIn = response.ok ? signInResponseSchema.safeParse(safeJson(text)) : undefined;
  const stored = signedIn?.success && (await store(claimed.sub, exchanged.refreshToken));
  if (!stored) {
    await discard(config, exchanged.refreshToken);
    if (signedIn?.success) await revokeSession(signedIn.data.token);
    if (!response.ok) return new Response(text, response);
    return new Response(null, { status: 500 });
  }
  return new Response(text, response);
}

/** 换到却没用上的 refresh token 当场撤销，不在 Apple 那边留下授权。 */
async function discard(config: AppleConfig, refreshToken: string) {
  try {
    await revoke(config, config.bundleId, refreshToken, "refresh_token");
  } catch {
    // 尽力而为：登录已经失败，撤销不成只会让这个 token 在 Apple 那边闲置。
  }
}

const signInResponseSchema = z.object({ token: z.string().min(1) });

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** 把原生登录换到的 refresh token 写进对应的 Apple 登录身份（与 better-auth 同样按密钥加密）。 */
export async function storeAppleRefreshToken(
  db: Database,
  secret: string,
  sub: string,
  refreshToken: string,
): Promise<boolean> {
  const updated = await db
    .update(accountIdentities)
    .set({
      refreshToken: await symmetricEncrypt({ key: secret, data: refreshToken }),
      updatedAt: new Date(),
    })
    .where(
      and(eq(accountIdentities.providerId, "apple"), eq(accountIdentities.providerAccountId, sub)),
    )
    .returning({ id: accountIdentities.id });
  return updated.length > 0;
}

/** Apple 撤销失败：账号保持原样，客户端提示稍后重试。 */
export class AppleRevokeFailed extends Error {
  override name = "AppleRevokeFailed";
}

const revokeErrorSchema = z.object({ error: z.string() });

/**
 * 删号前撤销该账号全部 Apple 登录身份的 token。client_id 取自存下的 id_token 的 aud
 *（Web 登录是 Services ID，原生登录是 bundle id），撤销时用同一个 client 的 secret。
 * token 已失效（用户已在 Apple ID 设置里停用）视为已撤销；其他失败抛 AppleRevokeFailed，删号中止。
 */
export async function revokeAppleTokens(
  db: Database,
  secret: string,
  config: AppleConfig | undefined,
  accountId: string,
): Promise<void> {
  const identities = await db
    .select({
      refreshToken: accountIdentities.refreshToken,
      accessToken: accountIdentities.accessToken,
      idToken: accountIdentities.idToken,
    })
    .from(accountIdentities)
    .where(
      and(
        eq(accountIdentities.ownerAccountId, accountId),
        eq(accountIdentities.providerId, "apple"),
      ),
    );
  for (const identity of identities) {
    const stored = identity.refreshToken ?? identity.accessToken;
    if (!stored) continue;
    // 有 Apple 身份却没配置 Apple：撤销不了，不能悄悄删号。
    if (!config) throw new AppleRevokeFailed("Apple is not configured.");
    const clientId = identity.idToken ? readClaims(identity.idToken)?.aud : undefined;
    if (clientId !== config.servicesId && clientId !== config.bundleId)
      throw new AppleRevokeFailed("Unknown Apple client.");
    const token = await symmetricDecrypt({ key: secret, data: stored });
    await revoke(config, clientId, token, identity.refreshToken ? "refresh_token" : "access_token");
  }
}

/**
 * 调 Apple 的 /auth/revoke。Apple 回 invalid_grant 表示 token 已失效，视为已撤销；
 * 网络错误或其他失败抛 AppleRevokeFailed。
 */
async function revoke(
  config: AppleConfig,
  clientId: string,
  token: string,
  hint: "refresh_token" | "access_token",
) {
  let response: Response;
  try {
    response = await fetch(APPLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: await appleClientSecret(config, clientId),
        token,
        token_type_hint: hint,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new AppleRevokeFailed("Apple revoke unreachable.", { cause: error });
  }
  if (response.ok) return;
  const failure = revokeErrorSchema.safeParse(await response.json().catch(() => undefined));
  if (response.status === 400 && failure.success && failure.data.error === "invalid_grant") return;
  throw new AppleRevokeFailed(`Apple revoke failed with ${response.status}.`);
}
