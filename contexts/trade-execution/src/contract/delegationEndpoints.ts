import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { API_BASE } from "./base";
import {
  attestedAgentAuthorizationSchema,
  delegationSchema,
  delegationsViewSchema,
} from "./executionViews";

/**
 * 画像（SIGLA-1658 / SIGLA-2022）、模型凭证与模型槽（BYOK，SIGLA-1655 / SIGLA-1986，自定义端点 SIGLA-1996）、委托授权
 *（SIGLA-1827 / 1829 / 1830，ADR-0217）的端点，挂在 `/v1`。入参只描述形状；长度 / 格式 / 服务商白名单 / 签名核对由 domain 与 DO 判。
 * 凭证只写不读：响应只有 id / provider / 区域 / 末 4 位 / 状态 / 时间 / 余额。委托响应不含委托 key / DEK / 签名器。
 */

const T = "2026-11-20T00:00:00.000Z";

const REQUEST_ID = "7d8e9f0a-1b2c-4d3e-8f4a-5b6c7d8e9f0a";

const requestId = z.string();

// —— 委托授权：签发与撤销三端都能发起；提交 / 放弃只在手机会话（403 `PHONE_REQUIRED`）——

const EXAMPLE_ATTESTED = {
  request: {
    venue: "hl",
    network: "testnet",
    master: "0x1111111111111111111111111111111111111111",
    agentAddress: "0x2222222222222222222222222222222222222222",
    kind: "activate",
    agentName: "sigla",
    validUntil: 1_795_000_000_000,
    issuedAt: 1_790_000_000_000,
    expiresAt: 1_790_000_600_000,
    requestId: REQUEST_ID,
  },
  attestation: `0x${"ab".repeat(65)}`,
  attester: "0x3333333333333333333333333333333333333333",
} satisfies z.input<typeof attestedAgentAuthorizationSchema>;

const EXAMPLE_DELEGATION = {
  id: REQUEST_ID,
  venue: "hl",
  network: "testnet",
  principal: EXAMPLE_ATTESTED.request.master,
  delegateAddress: EXAMPLE_ATTESTED.request.agentAddress,
  scope: "trade",
  validUntil: 1_795_000_000_000,
  status: "requested",
  endReason: null,
  createdAt: T,
  updatedAt: T,
  activatedAt: null,
  lastSubmitFailure: null,
} satisfies z.input<typeof delegationSchema>;

const delegationBody = z.object({ delegation: delegationSchema });

/** 手机签好的 HL `approveAgent`（`@sigla/account` 的 `signAgentApproval` 产出）：DO 逐字段核签后提交 HL。 */
const signedAgentApprovalSchema = z.strictObject({
  action: z.strictObject({
    type: z.literal("approveAgent"),
    signatureChainId: z.string(),
    hyperliquidChain: z.enum(["Mainnet", "Testnet"]),
    agentAddress: z.string(),
    agentName: z.string(),
    nonce: z.number(),
  }),
  nonce: z.number(),
  signature: z.strictObject({
    r: z.string(),
    s: z.string(),
    v: z.union([z.literal(27), z.literal(28)]),
  }),
});

/** `pendingRequest` = 手机可断点续签的那一份（同一份请求原样再给）。 */
export const delegationsEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/delegations`,
  request: z.strictObject({}),
  response: delegationsViewSchema,
  errors: [],
  examples: [
    {
      name: "pending",
      request: {},
      response: { delegations: [EXAMPLE_DELEGATION], pendingRequest: EXAMPLE_ATTESTED },
    },
  ],
});

/** 已有在用委托 ⇒ 续签（kind = rotate，换新 key），否则激活。同时只能有一份在途（409 `REQUEST_IN_FLIGHT`）。 */
export const issueDelegationEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/delegations/hl/requests`,
  request: z.strictObject({}),
  response: z.object({ request: attestedAgentAuthorizationSchema, delegation: delegationSchema }),
  status: 201,
  errors: ["REQUEST_IN_FLIGHT"],
  examples: [
    {
      name: "activate",
      request: {},
      response: { request: EXAMPLE_ATTESTED, delegation: EXAMPLE_DELEGATION },
    },
  ],
});

/**
 * 回 active（或 submitted：已收下、链上待确认）。400 = 请求体坏；404 / 409 / 410 = 请求不在、已提交、已过期；422 = 签名或 payload
 * 与请求不符、或 venue 拒绝（没入金 / 地址被占用时错误体带服务端已重签发的 `request`、可带 `delegation`）；409
 * `PENDING_AGENT_REMOVAL` 带 `retryAt`（epoch ms）；503 = venue 不可达（结果未知，轮询 `GET /delegations`）。
 */
export const submitDelegationEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/delegations/requests/:requestId/submit`,
  request: signedAgentApprovalSchema.extend({ requestId }),
  response: delegationBody,
  errors: [
    "INVALID_PAYLOAD",
    "REQUEST_NOT_FOUND",
    "ALREADY_SUBMITTED",
    "REQUEST_EXPIRED",
    "PAYLOAD_MISMATCH",
    "NONCE_OUT_OF_WINDOW",
    "SIGNER_MISMATCH",
    "AGENT_ALREADY_USED",
    "PENDING_AGENT_REMOVAL",
    "ACCOUNT_NOT_FUNDED",
    "AGENT_LIMIT_REACHED",
    "REJECTED",
    "VENUE_UNAVAILABLE",
  ],
  examples: [
    {
      name: "submit",
      request: {
        requestId: REQUEST_ID,
        action: {
          type: "approveAgent",
          signatureChainId: "0x66eee",
          hyperliquidChain: "Testnet",
          agentAddress: EXAMPLE_ATTESTED.request.agentAddress,
          agentName: "sigla",
          nonce: 1_790_000_000_000,
        },
        nonce: 1_790_000_000_000,
        signature: { r: "0x01", s: "0x02", v: 27 },
      },
      response: { delegation: { ...EXAMPLE_DELEGATION, status: "submitted" } },
    },
  ],
});

/** 停用 bot 交易：委托 key 当场销毁；`request` = 要手机签的链上顶替（丢弃地址），链上本无授权 / 顶替已在途 ⇒ null。 */
export const revokeDelegationEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/delegations/hl/revoke`,
  request: z.strictObject({}),
  response: z.object({ request: attestedAgentAuthorizationSchema.nullable() }),
  errors: [],
  examples: [{ name: "nothing on chain", request: {}, response: { request: null } }],
});

/** 手机签名失败 / 取消，放弃这份未提交的请求。 */
export const abandonDelegationEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/delegations/requests/:requestId/abandon`,
  request: z.strictObject({ requestId }),
  response: delegationBody,
  errors: ["REQUEST_NOT_FOUND", "ALREADY_SUBMITTED"],
  examples: [
    {
      name: "abandon",
      request: { requestId: REQUEST_ID },
      response: {
        delegation: { ...EXAMPLE_DELEGATION, status: "revoked", endReason: "request_expired" },
      },
    },
  ],
});
