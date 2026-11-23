import { privateKeyToAccount } from "viem/accounts";

import type { BotAgentAuthorization } from "../domain/value-objects/agentAuthorization";
import {
  APPROVE_AGENT_TYPES,
  hlChainOf,
  hlUserSignedDomain,
  type SignedAgentApproval,
} from "../venues/hl/infrastructure/hlAgentApproval";

// 手机 `signAgentApproval` 的测试替身（SIGLA-1827）：用一把测试 master key 照请求签 HL `approveAgent`（user-signed EIP-712），
// 产出 `{ action, nonce, signature }`，与手机交回 DO 的请求体同形。只用于测试 / testnet 集成测，生产手机走金库。

/** 公开的 Hardhat 测试账户 #1（人人知道私钥，绝不用于真网）：workers 池 fake server 的 mobile 会话钱包。 */
export const FAKE_MASTER_PRIVATE_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;
export const FAKE_MASTER_ADDRESS =
  privateKeyToAccount(FAKE_MASTER_PRIVATE_KEY).address.toLowerCase();

/** 手机交回 DO 的请求体（= 提交端点的入参形状）。 */
export type SignedAgentApprovalBody = SignedAgentApproval;

export async function signAgentApprovalForTest(
  privateKey: `0x${string}`,
  request: Pick<BotAgentAuthorization, "network" | "agentAddress" | "agentName">,
  options: { readonly nonce?: number; readonly agentAddress?: string } = {},
): Promise<SignedAgentApprovalBody> {
  const action = {
    type: "approveAgent" as const,
    // HL 文档示例用 Arbitrum Sepolia 的 chainId；任意链 id 都可，签名域与之一致即可。
    signatureChainId: "0x66eee" as const,
    hyperliquidChain: hlChainOf(request.network),
    agentAddress: options.agentAddress ?? request.agentAddress,
    agentName: request.agentName,
    nonce: options.nonce ?? Date.now(),
  };
  const signature = await privateKeyToAccount(privateKey).signTypedData({
    domain: hlUserSignedDomain(action.signatureChainId),
    types: APPROVE_AGENT_TYPES,
    primaryType: "HyperliquidTransaction:ApproveAgent",
    message: {
      hyperliquidChain: action.hyperliquidChain,
      agentAddress: action.agentAddress as `0x${string}`,
      agentName: action.agentName,
      nonce: BigInt(action.nonce),
    },
  });
  const v = Number.parseInt(signature.slice(130, 132), 16);
  return {
    action,
    nonce: action.nonce,
    signature: {
      r: `0x${signature.slice(2, 66)}`,
      s: `0x${signature.slice(66, 130)}`,
      v: v < 27 ? ((v + 27) as 27 | 28) : (v as 27 | 28),
    },
  };
}
