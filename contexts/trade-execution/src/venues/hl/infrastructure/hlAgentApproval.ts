import { recoverTypedDataAddress } from "viem";
import { z } from "zod";

import type { ToolNetwork } from "@sigla/agent-tooling";
import { ADDRESS_REGEX, NetworkConfig } from "@sigla/shared-kernel/server";

import type {
  BotAgentAuthorization,
  ListedAgent,
} from "../../../domain/value-objects/agentAuthorization";
import type { HyperliquidInfoClient } from "./hlReaders";

// HL `approveAgent` 的防腐层（ADR-0188 §2.4 步骤 6）：手机只签不发，签名交回所有者 DO；DO 本地 ecrecover 核「签名者 = master、
// payload = 请求」，再自己 POST `/exchange`，并以 master 的 `extraAgents` 核链上生效（就绪判定按 `validUntil > now`
// 自己过滤，ADR-0188 §2.3；`extraAgents` 官方文档未列、SDK 有封装，形状经 S1 / S4 / SIGLA-1828 实测）。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-role ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing（user-signed action 的 EIP-712 domain）。

const HEX_32 = /^0x[0-9a-fA-F]{64}$/;
const HEX_CHAIN_ID = /^0x[0-9a-fA-F]{1,16}$/;

/** 手机交回的 `/exchange` 请求体（= `signAgentApproval` 的产出 `{ action, nonce, signature }`）。 */
export const SignedAgentApprovalSchema = z
  .object({
    action: z
      .object({
        type: z.literal("approveAgent"),
        signatureChainId: z.string().regex(HEX_CHAIN_ID),
        hyperliquidChain: z.enum(["Mainnet", "Testnet"]),
        agentAddress: z.string().regex(ADDRESS_REGEX),
        agentName: z.string().min(1),
        nonce: z.number().int().nonnegative(),
      })
      .strict(),
    nonce: z.number().int().nonnegative(),
    signature: z
      .object({
        r: z.string().regex(HEX_32),
        s: z.string().regex(HEX_32),
        // 有的签名器回 recovery id 0 / 1：归一到 HL 要的 27 / 28（同 users `splitSignature`），提交出去的是归一后的值。
        v: z
          .union([z.literal(0), z.literal(1), z.literal(27), z.literal(28)])
          .transform((v) => (v < 27 ? v + 27 : v) as 27 | 28),
      })
      .strict(),
  })
  .strict();
export type SignedAgentApproval = z.infer<typeof SignedAgentApprovalSchema>;

/** HL user-signed action 的 EIP-712 domain（chainId = action 的 `signatureChainId`）。测试签名替身与 fake HL 共用。 */
export function hlUserSignedDomain(signatureChainId: string) {
  return {
    name: "HyperliquidSignTransaction",
    version: "1",
    chainId: Number.parseInt(signatureChainId, 16),
    verifyingContract: "0x0000000000000000000000000000000000000000",
  } as const;
}

/** HL user-signed action 的 `approveAgent` 类型（与 `@nktkas/hyperliquid` 的 `ApproveAgentTypes` 同形）。 */
export const APPROVE_AGENT_TYPES = {
  "HyperliquidTransaction:ApproveAgent": [
    { name: "hyperliquidChain", type: "string" },
    { name: "agentAddress", type: "address" },
    { name: "agentName", type: "string" },
    { name: "nonce", type: "uint64" },
  ],
} as const;

/** 手机与服务器时钟的容差：nonce（毫秒时间戳）允许早于签发时刻这么多。 */
export const APPROVAL_NONCE_SKEW_MS = 60_000;

export type AgentApprovalMismatch = "payload_mismatch" | "nonce_out_of_window" | "signer_mismatch";

export function hlChainOf(network: ToolNetwork): "Mainnet" | "Testnet" {
  return network === "mainnet" ? "Mainnet" : "Testnet";
}

/**
 * 核手机交回的签名：payload 与请求逐字相等（地址 / 名字 / 网络）、外层 nonce = action nonce 且落在请求窗口内、
 * EIP-712 恢复出的签名者 = master。全部满足回 null。
 */
export async function verifyAgentApproval(
  request: BotAgentAuthorization,
  signed: SignedAgentApproval,
): Promise<AgentApprovalMismatch | null> {
  const { action } = signed;
  if (
    action.hyperliquidChain !== hlChainOf(request.network) ||
    action.agentAddress.toLowerCase() !== request.agentAddress ||
    action.agentName !== request.agentName ||
    action.nonce !== signed.nonce
  )
    return "payload_mismatch";
  if (signed.nonce < request.issuedAt - APPROVAL_NONCE_SKEW_MS || signed.nonce > request.expiresAt)
    return "nonce_out_of_window";
  let signer: string;
  try {
    signer = await recoverTypedDataAddress({
      domain: hlUserSignedDomain(action.signatureChainId),
      types: APPROVE_AGENT_TYPES,
      primaryType: "HyperliquidTransaction:ApproveAgent",
      message: {
        hyperliquidChain: action.hyperliquidChain,
        agentAddress: action.agentAddress as `0x${string}`,
        agentName: action.agentName,
        nonce: BigInt(action.nonce),
      },
      signature: {
        r: signed.signature.r as `0x${string}`,
        s: signed.signature.s as `0x${string}`,
        v: BigInt(signed.signature.v),
      },
    });
  } catch {
    // 恢复不出地址（r / s 不在曲线上等畸形签名）= 这份签名不是 master 签的；这是对客户端输入的判定，不是故障，不记日志。
    return "signer_mismatch";
  }
  return signer.toLowerCase() === request.master ? null : "signer_mismatch";
}

/**
 * venue 对提交的回答。`reason` 是可操作的码；`detail` 是 HL 原文，只进运营日志
 *（原文可能带地址，不进用户文案、不进委托视图、不进 HTTP 响应）。
 */
export type AgentApprovalSubmitResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      /**
       * `agent_already_used`：地址已被批过（HL 不允许重批存活地址）⇒ 这把 key 作废，须重签发。
       * `agent_limit_reached`：named agent 名额满（`Too many extra agents…`），重试不会成功，要先腾位。
       */
      readonly reason:
        | "agent_already_used"
        | "pending_agent_removal"
        | "account_not_funded"
        | "agent_limit_reached"
        | "rejected";
      readonly detail?: string;
    };

/** HL 交互端口：所有者 DO 经它提交与核验；测试用替身。网络失败直接抛（调用方按「结果未知」处理）。 */
export interface AgentApprovalGateway {
  submit(network: ToolNetwork, signed: SignedAgentApproval): Promise<AgentApprovalSubmitResult>;
  /** master 名下的 named agent（`extraAgents`），原样含过期项——过滤归调用方（`agentListedLive`）。 */
  listAgents(network: ToolNetwork, principal: string): Promise<readonly ListedAgent[]>;
  /**
   * 该地址是否仍登记为某账户的 agent（`userRole` = agent）。被顶替的旧地址异步注销，注销完成前同账户再顶替会被拒
   * `User has pending agent removal` 且吃掉 nonce；注销完成恰好是它变 `missing` 的时刻（SIGLA-1829 spike）。
   */
  registered(network: ToolNetwork, address: string): Promise<boolean>;
}

const ExchangeResponseSchema = z.union([
  z.object({ status: z.literal("ok") }).loose(),
  z.object({ status: z.literal("err"), response: z.string() }).loose(),
]);

export function classifyApprovalRejection(
  message: string,
): Extract<AgentApprovalSubmitResult, { ok: false }>["reason"] {
  if (/too many extra agents/i.test(message)) return "agent_limit_reached";
  if (/extra agent already used/i.test(message)) return "agent_already_used";
  if (/pending agent removal/i.test(message)) return "pending_agent_removal";
  if (/must deposit/i.test(message)) return "account_not_funded";
  return "rejected";
}

export interface HlAgentApprovalGatewayDeps {
  /** `/exchange` 出站（Worker 全局 fetch / 测试替身）；端点由 kernel `NetworkConfig` 按网络给出，不在此硬编码。 */
  readonly fetch: typeof fetch;
  /** 该网络的 `/info` 客户端（apps/bot 给带 colo 缓存与 HL 权重计量的那个）。 */
  readonly info: (network: ToolNetwork) => Promise<HyperliquidInfoClient>;
}

/**
 * 生产实现。`/exchange` 收的是手机已签好的 user-signed 请求体：SDK 的 ExchangeClient 只会自己签名，没有「提交现成签名」的口，
 * 故按 kernel 端点原样 POST；`extraAgents` 走 SDK InfoClient。
 */
export function createHlAgentApprovalGateway(
  deps: HlAgentApprovalGatewayDeps,
): AgentApprovalGateway {
  return {
    async submit(network, signed) {
      const config = new NetworkConfig(null);
      config.lockNetwork(network);
      const response = await deps.fetch(`${config.getEndpoint()}/exchange`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(signed),
      });
      if (!response.ok) throw new Error(`hyperliquid exchange ${response.status}`);
      const parsed = ExchangeResponseSchema.parse(await response.json());
      return parsed.status === "ok"
        ? { ok: true }
        : {
            ok: false,
            reason: classifyApprovalRejection(parsed.response),
            detail: parsed.response,
          };
    },
    async listAgents(network, principal) {
      const agents = await (await deps.info(network)).extraAgents({ user: principal });
      return agents.map(({ address, name, validUntil }) => ({ address, name, validUntil }));
    },
    async registered(network, address) {
      const role = await (await deps.info(network)).userRole({ user: address });
      return role.role === "agent";
    },
  };
}
