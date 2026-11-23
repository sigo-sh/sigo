import { recoverTypedDataAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import {
  AGENT_AUTHORIZATION_DOMAIN,
  AGENT_AUTHORIZATION_TYPES,
  type BotAgentAuthorization,
} from "../../domain/value-objects/agentAuthorization";

// attestation key（ADR-0188 §2.4 步骤 2）：secp256k1，独立于 KEK，存 Secrets Store（`0x` + 64 hex），签名只在 Worker 内。
// 公钥地址按网络编译进手机金库的登记表（SIGLA-1828）；轮换 = 登记表先加「下一把」、发原生包，再换 Secrets Store 值。
//
// 🔒 私钥只在 `parseAttestationKey` 返回的闭包里；错误消息不含材料。

const PRIVATE_KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;

export class AttestationKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttestationKeyError";
  }
}

export interface AttestationSigner {
  /** 金库登记表里的那个地址（小写）。 */
  readonly address: string;
  sign(request: BotAgentAuthorization): Promise<`0x${string}`>;
}

export function parseAttestationKey(secret: string): AttestationSigner {
  const trimmed = secret.trim();
  if (!PRIVATE_KEY_PATTERN.test(trimmed))
    throw new AttestationKeyError("attestation key must be `0x` + 64 hex");
  const account = privateKeyToAccount(trimmed as `0x${string}`);
  return {
    address: account.address.toLowerCase(),
    sign: (request) =>
      account.signTypedData({
        domain: AGENT_AUTHORIZATION_DOMAIN,
        types: AGENT_AUTHORIZATION_TYPES,
        primaryType: "BotAgentAuthorization",
        message: typedMessage(request),
      }),
  };
}

/** 验签用（测试与排障）：恢复出签发地址（小写）。 */
export async function recoverAttester(
  request: BotAgentAuthorization,
  attestation: `0x${string}`,
): Promise<string> {
  const address = await recoverTypedDataAddress({
    domain: AGENT_AUTHORIZATION_DOMAIN,
    types: AGENT_AUTHORIZATION_TYPES,
    primaryType: "BotAgentAuthorization",
    message: typedMessage(request),
    signature: attestation,
  });
  return address.toLowerCase();
}

function typedMessage(request: BotAgentAuthorization) {
  return {
    venue: request.venue,
    network: request.network,
    master: request.master as `0x${string}`,
    agentAddress: request.agentAddress as `0x${string}`,
    kind: request.kind,
    agentName: request.agentName,
    validUntil: BigInt(request.validUntil),
    issuedAt: BigInt(request.issuedAt),
    expiresAt: BigInt(request.expiresAt),
    requestId: request.requestId,
  };
}
