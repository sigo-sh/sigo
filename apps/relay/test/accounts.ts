// 测试账号夹具：直接在 D1 写入账号与会话，并预置固定签名钥，不走 OAuth。
// 后续票（grant 代签、设备码、Seam 2）用它得到可预测的账号、Bearer 会话和可验签的账号 JWT。
import { randomBytes, randomUUID } from "node:crypto";

import { symmetricEncrypt } from "better-auth/crypto";
import { importJWK, SignJWT, type JWK, type JWTPayload } from "jose";

import { TEST_AUTH_SECRET } from "./service.ts";

interface D1Like {
  prepare(query: string): { bind(...values: unknown[]): { run(): Promise<unknown> } };
}

/**
 * 固定的 Ed25519 签名钥，仅供测试。预置到 signing_keys 后，服务签出的账号 JWT 的 kid 与公钥都是已知值，
 * 验签方（中继、Companion 测试）可以直接用 TEST_SIGNING_PUBLIC_JWK 校验，不必先拉 JWKS。
 */
export const TEST_SIGNING_KEY_ID = "test-signing-key";
const privateJwk = {
  kty: "OKP",
  crv: "Ed25519",
  d: "LtI7XWlXGNKXSzfZ8JrCnh0UGhk3Kw2NQ8T5zodmBXA",
  x: "EuaZI-DdjJXkfDOzXWVGAoN8gjbPW6XK3sLUTLJMODk",
} as const satisfies JWK;
export const TEST_SIGNING_PUBLIC_JWK: JWK = {
  kty: privateJwk.kty,
  crv: privateJwk.crv,
  x: privateJwk.x,
};

export function testSigningPublicKey() {
  return importJWK({ ...TEST_SIGNING_PUBLIC_JWK, alg: "EdDSA" }, "EdDSA");
}

/**
 * 用固定签名钥直接签 JWT，模拟「服务被攻破或签错」时才会出现的凭据（如给别的账号签的 grant）。
 * 只有先 seedSigningKey 的服务的 JWKS 才认这把钥。
 */
export async function signWithTestKey(payload: JWTPayload, typ: string) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "EdDSA", kid: TEST_SIGNING_KEY_ID, typ })
    .sign(await importJWK({ ...privateJwk, alg: "EdDSA" }, "EdDSA"));
}

/** 预置固定签名钥；需在服务首次签 JWT 之前调用，否则服务会自己生成一把随机钥。 */
export async function seedSigningKey(d1: D1Like, secret = TEST_AUTH_SECRET) {
  const privateKey = JSON.stringify(
    await symmetricEncrypt({ key: secret, data: JSON.stringify(privateJwk) }),
  );
  await d1
    .prepare(
      "INSERT INTO signing_keys (id, public_key, private_key, alg, crv, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      TEST_SIGNING_KEY_ID,
      JSON.stringify(TEST_SIGNING_PUBLIC_JWK),
      privateKey,
      "EdDSA",
      "Ed25519",
      Date.now(),
    )
    .run();
}

export interface TestAccount {
  accountId: string;
  name: string;
  email: string;
  /** Bearer 会话 token：`Authorization: Bearer <token>`。 */
  sessionToken: string;
}

/** 建一个账号和一条 Bearer 会话。`expiresInMs` 为负数时得到已过期的会话。 */
export async function createTestAccount(
  d1: D1Like,
  input: { name?: string; email?: string; expiresInMs?: number } = {},
): Promise<TestAccount> {
  const accountId = randomUUID();
  const name = input.name ?? "test-account";
  const email = input.email ?? `${accountId}@accounts.test`;
  const now = Date.now();
  await d1
    .prepare(
      "INSERT INTO accounts (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(accountId, name, email, now, now)
    .run();
  const sessionToken = await createTestSession(d1, accountId, input.expiresInMs);
  return { accountId, name, email, sessionToken };
}

/** 为已有账号再签一条会话，例如模拟另一台设备。 */
export async function createTestSession(
  d1: D1Like,
  accountId: string,
  expiresInMs = 7 * 24 * 60 * 60 * 1000,
) {
  const token = randomBytes(24).toString("base64url");
  const now = Date.now();
  await d1
    .prepare(
      "INSERT INTO account_sessions (id, account_id, token, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(randomUUID(), accountId, token, now + expiresInMs, now, now)
    .run();
  return token;
}
