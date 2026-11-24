// 测试环境身份夹具：生成与 Companion relay_identity 同形的环境钥，并签 EnvironmentLink 持钥证明。
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";

import type { TestAccount } from "./accounts.ts";
import type { TestService } from "./service.ts";

export interface TestEnvironment {
  id: string;
  publicKey: string;
  signingKey: KeyObject;
}

/** 环境身份：ECDSA P-256，raw 公钥（65 字节未压缩点）base64url，与 Companion 的 relay_identity 同形。 */
export function createEnvironment(): TestEnvironment {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const raw = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x ?? "", "base64url"),
    Buffer.from(jwk.y ?? "", "base64url"),
  ]);
  return { id: randomUUID(), publicKey: raw.toString("base64url"), signingKey: privateKey };
}

/** 持钥证明：环境私钥签 `Herdbeat environment link v1\0<服务 origin>\0<账号 id>\0<环境 id>`（P1363）。 */
export function prove(
  environment: TestEnvironment,
  accountId: string,
  environmentId?: string,
  serviceOrigin = "https://service.test",
) {
  const message = `Herdbeat environment link v1\0${serviceOrigin}\0${accountId}\0${environmentId ?? environment.id}`;
  return sign("sha256", Buffer.from(message), {
    key: environment.signingKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

/** 用账号会话登记 EnvironmentLink（Companion 的 POST），返回状态码与响应体。 */
export async function link(
  service: TestService,
  account: TestAccount,
  environment: TestEnvironment,
  name = "vps-tokyo",
  proof?: string,
) {
  const response = await service.fetch("/v1/account/environments", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${account.sessionToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      environmentId: environment.id,
      publicKey: environment.publicKey,
      name,
      proof: proof ?? prove(environment, account.accountId, undefined, service.origin.origin),
    }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}
