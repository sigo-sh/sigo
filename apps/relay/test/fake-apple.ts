// Sign in with Apple 替身：作为 Miniflare outboundService 接住 Worker 发往 appleid.apple.com 的请求。
// 实现 better-auth Apple provider 与 Sigo 自补的撤销用到的接口：JWKS、换 token、撤销 token。
// client_secret 按 Apple 的规则校验：ES256、kid 为开发者密钥 id、iss 为 Team ID、aud 为 Apple、sub 为 client_id。
import { generateKeyPairSync, randomUUID } from "node:crypto";

import { exportJWK, importSPKI, jwtVerify, SignJWT } from "jose";

export const APPLE_AUTHORIZE_URL = "https://appleid.apple.com/auth/authorize";
const APPLE_ISSUER = "https://appleid.apple.com";

/** 测试服务的 Apple 配置：Web 用 Services ID，iOS 原生用 bundle id，二者共用一把开发者密钥。 */
export const APPLE_SERVICES_ID = "test.sigo.web";
export const APPLE_BUNDLE_ID = "test.sigo.app";
export const APPLE_TEAM_ID = "TEAM123456";
export const APPLE_KEY_ID = "KEY1234567";

const developerKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
const developerPublicKey = importSPKI(
  developerKey.publicKey.export({ type: "spki", format: "pem" }).toString(),
  "ES256",
);

/** startService 的 bindings：开启 Apple 登录（开发者私钥是 .p8 的 PKCS#8 PEM）。 */
export const APPLE_BINDINGS: Record<string, string> = {
  APPLE_CLIENT_ID: APPLE_SERVICES_ID,
  APPLE_APP_BUNDLE_IDENTIFIER: APPLE_BUNDLE_ID,
  APPLE_TEAM_ID,
  APPLE_KEY_ID,
  APPLE_PRIVATE_KEY: developerKey.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};

export interface FakeAppleUser {
  sub: string;
  email: string;
}

export const DEFAULT_APPLE_USER: FakeAppleUser = {
  sub: "001234.apple-user.0042",
  email: "ada@privaterelay.appleid.test",
};

export interface RevokeCall {
  clientId: string;
  token: string;
  tokenTypeHint: string | null;
}

/** 撤销接口的应答方式：正常 200，或模拟 Apple 拒绝/故障。 */
export type RevokeBehavior = "ok" | "invalid_grant" | "invalid_client" | "unavailable";

interface Grant {
  clientId: string;
  nonce: string | undefined;
}

/** Apple 的 id_token 签名钥（RS256）；生成 RSA 钥较慢，所有替身共用一把。 */
const signingKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const kid = "apple-test-key";

export function fakeApple(user: FakeAppleUser = DEFAULT_APPLE_USER) {
  const codes = new Map<string, Grant>();
  const refreshTokens = new Map<string, string>();
  const revoked: RevokeCall[] = [];
  let revokeBehavior: RevokeBehavior = "ok";
  let withholdEmail = false;

  async function idToken(clientId: string, nonce: string | undefined) {
    const email = withholdEmail ? {} : { email: user.email, email_verified: "true" };
    return new SignJWT({ ...email, ...(nonce && { nonce }) })
      .setProtectedHeader({ alg: "RS256", kid })
      .setIssuer(APPLE_ISSUER)
      .setAudience(clientId)
      .setSubject(user.sub)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(signingKey.privateKey);
  }

  /** 按 Apple 规则校验 client_secret，返回其 sub（client_id）；不合规返回 undefined。 */
  async function clientOf(form: URLSearchParams) {
    const clientId = form.get("client_id");
    const secret = form.get("client_secret");
    if (!clientId || !secret) return;
    try {
      const { payload, protectedHeader } = await jwtVerify(secret, await developerPublicKey, {
        issuer: APPLE_TEAM_ID,
        audience: APPLE_ISSUER,
        subject: clientId,
        algorithms: ["ES256"],
      });
      if (protectedHeader.kid !== APPLE_KEY_ID || typeof payload.exp !== "number") return;
      return clientId;
    } catch {
      return;
    }
  }

  return {
    user,
    revoked,
    setRevokeBehavior(behavior: RevokeBehavior) {
      revokeBehavior = behavior;
    },
    /** 之后签的 id_token 不带 email：真机上用户已授权过（例如先在 Web 登录）后，原生 identityToken 可能不含 email。 */
    withholdEmail() {
      withholdEmail = true;
    },
    /** 模拟用户在 Apple 授权页同意（Web）：按授权地址里的 client_id 与 nonce 签授权码。 */
    authorize(authorizeUrl: URL) {
      const code = "c" + randomUUID().replaceAll("-", "");
      codes.set(code, {
        clientId: authorizeUrl.searchParams.get("client_id") ?? "",
        nonce: authorizeUrl.searchParams.get("nonce") ?? undefined,
      });
      return code;
    },
    /** 模拟 iOS 原生授权：App 拿到 identityToken 与 authorizationCode（client_id 为 bundle id）。 */
    async authorizeNative(nonce: string, clientId = APPLE_BUNDLE_ID) {
      const code = "c" + randomUUID().replaceAll("-", "");
      codes.set(code, { clientId, nonce });
      return { identityToken: await idToken(clientId, nonce), authorizationCode: code };
    },
    /** 给别的 Apple 用户签的 identityToken（换 token 时 sub 对不上）。 */
    async foreignIdToken(nonce: string) {
      return fakeApple({ sub: "009999.someone-else", email: "eve@example.test" })
        .authorizeNative(nonce)
        .then((value) => value.identityToken);
    },
    async outbound(request: Request): Promise<Response> {
      const url = new URL(request.url);
      if (url.href === `${APPLE_ISSUER}/auth/keys`) {
        const jwk = await exportJWK(signingKey.publicKey);
        return Response.json({ keys: [{ ...jwk, kid, alg: "RS256", use: "sig" }] });
      }
      if (url.href === `${APPLE_ISSUER}/auth/token` && request.method === "POST") {
        const form = new URLSearchParams(await request.text());
        const clientId = await clientOf(form);
        if (!clientId) return Response.json({ error: "invalid_client" }, { status: 400 });
        const code = form.get("code") ?? "";
        const grant = codes.get(code);
        if (form.get("grant_type") !== "authorization_code" || grant?.clientId !== clientId)
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        codes.delete(code);
        const refresh = "r" + randomUUID().replaceAll("-", "");
        refreshTokens.set(refresh, clientId);
        return Response.json({
          access_token: "a" + randomUUID().replaceAll("-", ""),
          token_type: "Bearer",
          expires_in: 3600,
          refresh_token: refresh,
          id_token: await idToken(clientId, grant.nonce),
        });
      }
      if (url.href === `${APPLE_ISSUER}/auth/revoke` && request.method === "POST") {
        const form = new URLSearchParams(await request.text());
        const clientId = await clientOf(form);
        if (revokeBehavior === "unavailable") return new Response(null, { status: 503 });
        if (!clientId || revokeBehavior === "invalid_client")
          return Response.json({ error: "invalid_client" }, { status: 400 });
        if (revokeBehavior === "invalid_grant")
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        const token = form.get("token") ?? "";
        revoked.push({ clientId, token, tokenTypeHint: form.get("token_type_hint") });
        refreshTokens.delete(token);
        return new Response(null, { status: 200 });
      }
      return new Response(null, { status: 404 });
    },
    /** Apple 那边仍有效的 refresh token（未被撤销），按签发它的 client_id。 */
    liveRefreshTokens() {
      return [...refreshTokens].map(([token, clientId]) => ({ token, clientId }));
    },
  };
}
