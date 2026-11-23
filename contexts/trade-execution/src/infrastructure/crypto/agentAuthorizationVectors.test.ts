// attestation 契约对拍（SIGLA-1828）：手机金库的 Rust 验签用 `fixtures/bot-authorization-vectors.json` 逐字节对拍 digest 与签发地址；
// 这里用服务端真源（`AGENT_AUTHORIZATION_DOMAIN` / `AGENT_AUTHORIZATION_TYPES` / `parseAttestationKey`）再核同一份向量——
// 服务端改了字段 / 类型 / domain 而金库没跟上（或反过来），两侧必有一侧红。
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { hashTypedData } from "viem";
import { describe, expect, it } from "vitest";

import {
  AGENT_AUTHORIZATION_DOMAIN,
  AGENT_AUTHORIZATION_TYPES,
  checkAgentAuthorization,
  type BotAgentAuthorization,
} from "../../domain/value-objects/agentAuthorization";
import { parseAttestationKey, recoverAttester } from "./agentAuthorizationAttestation";

const VECTORS = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      "../../../../../apps/mobile/modules/sigla-key-vault/rust/fixtures/bot-authorization-vectors.json",
    ),
    "utf8",
  ),
) as {
  attesterPrivateKey: string;
  attester: string;
  request: BotAgentAuthorization;
  digest: string;
  attestation: `0x${string}`;
};

describe("BotAgentAuthorization attestation 向量（金库对拍）", () => {
  it("服务端签名器签出的就是向量里的 attestation，digest 一致", async () => {
    const { request } = VECTORS;
    expect(checkAgentAuthorization(request)).toBeNull();
    const signer = parseAttestationKey(VECTORS.attesterPrivateKey);
    expect(signer.address).toBe(VECTORS.attester.toLowerCase());
    expect(await signer.sign(request)).toBe(VECTORS.attestation);
    expect(await recoverAttester(request, VECTORS.attestation)).toBe(
      VECTORS.attester.toLowerCase(),
    );
    expect(
      hashTypedData({
        domain: AGENT_AUTHORIZATION_DOMAIN,
        types: AGENT_AUTHORIZATION_TYPES,
        primaryType: "BotAgentAuthorization",
        message: {
          ...request,
          master: request.master as `0x${string}`,
          agentAddress: request.agentAddress as `0x${string}`,
          validUntil: BigInt(request.validUntil),
          issuedAt: BigInt(request.issuedAt),
          expiresAt: BigInt(request.expiresAt),
        },
      }),
    ).toBe(VECTORS.digest);
  });
});
