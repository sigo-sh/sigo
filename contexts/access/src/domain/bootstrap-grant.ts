import { createHash, createPublicKey, verify } from "node:crypto";

import {
  BOOTSTRAP_GRANT_LIFETIME_SECONDS,
  BOOTSTRAP_GRANT_TYPE,
  bootstrapGrantClaimsSchema,
  deviceKeyThumbprintInput,
} from "@herdbeat/relay/contract";
import { z } from "zod";

import type { DeviceProof } from "../contract.ts";

// BootstrapGrant 的校验规则（ADR-0002）：服务签名钥（Ed25519，JWKS 公开）签、专用 typ、
// iss 为所链接的服务、sub 为所链接的账号、aud 为本环境、cnf 绑定出示证明的设备公钥、60 秒内有效。
// 只做无状态判断；jti 是否用过由 AccessStore 在兑换事务里判定。

/** 允许的时钟偏差（秒）：环境与服务的时钟不必严格同步。 */
const CLOCK_SKEW_SECONDS = 30;

const headerSchema = z.object({
  alg: z.literal("EdDSA"),
  typ: z.literal(BOOTSTRAP_GRANT_TYPE),
  kid: z.string().min(1).max(256),
});

/** JWKS 里的 Ed25519 公钥（better-auth jwt 插件的默认钥型）。 */
export const serviceKeySchema: z.ZodObject<{
  kid: z.ZodString;
  kty: z.ZodLiteral<"OKP">;
  crv: z.ZodLiteral<"Ed25519">;
  x: z.ZodString;
}> = z.object({
  kid: z.string(),
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type ServiceKey = z.infer<typeof serviceKeySchema>;

export interface GrantExpectation {
  /** 环境所链接的服务 origin，即 grant 的 iss。 */
  issuer: string;
  /** 环境所链接的账号 id，即 grant 的 sub。 */
  accountId: string;
  environmentId: string;
  /** 当前时间（秒）。 */
  now: number;
}

export interface AcceptedGrant {
  jti: string;
  /** 过期时间（毫秒），已用 jti 记录保留到这之后。 */
  expiresAt: number;
}

function decodeJson(part: string): unknown {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

/** grant 的 kid；外形不对时返回 undefined。 */
export function grantKeyId(grant: string): string | undefined {
  const [header] = grant.split(".");
  const parsed = headerSchema.safeParse(header && decodeJson(header));
  return parsed.success ? parsed.data.kid : undefined;
}

/** 设备公钥的 RFC 7638 指纹，与 grant 的 `cnf.jkt` 比对。 */
export function deviceKeyThumbprint(key: DeviceProof["key"]): string {
  return createHash("sha256").update(deviceKeyThumbprintInput(key)).digest("base64url");
}

/** 验签并检查全部声明；任何一项不符都返回 undefined（fail closed）。 */
export function verifyBootstrapGrant(
  grant: string,
  key: ServiceKey,
  device: DeviceProof["key"],
  expected: GrantExpectation,
): AcceptedGrant | undefined {
  const parts = grant.split(".");
  if (parts.length !== 3) return;
  const [header = "", payload = "", signature = ""] = parts;
  const head = headerSchema.safeParse(decodeJson(header));
  if (!head.success || head.data.kid !== key.kid) return;
  try {
    const publicKey = createPublicKey({
      key: { kty: key.kty, crv: key.crv, x: key.x },
      format: "jwk",
    });
    if (
      !verify(
        null,
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      )
    )
      return;
  } catch {
    // 公钥或签名编码无效：按验签失败处理。
    return;
  }
  const claims = bootstrapGrantClaimsSchema.safeParse(decodeJson(payload));
  if (!claims.success) return;
  const { iss, sub, aud, jti, iat, exp, cnf } = claims.data;
  const { now } = expected;
  if (
    iss !== expected.issuer ||
    sub !== expected.accountId ||
    aud !== expected.environmentId ||
    cnf.jkt !== deviceKeyThumbprint(device) ||
    exp <= now - CLOCK_SKEW_SECONDS ||
    iat > now + CLOCK_SKEW_SECONDS ||
    exp - iat > BOOTSTRAP_GRANT_LIFETIME_SECONDS
  )
    return;
  return { jti, expiresAt: (exp + CLOCK_SKEW_SECONDS) * 1000 };
}
