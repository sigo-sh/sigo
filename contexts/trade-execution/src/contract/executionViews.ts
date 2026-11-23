import { z } from "zod";

export const tradingPolicyViewSchema = z.object({
  policy: z.object({
    mode: z.enum(["per_trade", "auto"]),
    maxOrderNotionalUsd: z.string(),
    maxDailyNotionalUsd: z.string(),
    maxDailyLossUsd: z.string(),
    dailyActionBudget: z.number(),
    perMinuteActionLimit: z.number(),
    marketAllowlist: z.array(z.string()).nullable(),
    maxAdverseDeviationPct: z.string(),
    maxLeverage: z.number().nullable(),
  }),
  killSwitch: z.object({
    engaged: z.boolean(),
    changedAt: z.string().nullable(),
    changedBy: z.enum(["mobile", "web", "desktop"]).nullable(),
  }),
  updatedAt: z.string().nullable(),
  defaults: z.object({
    mode: z.enum(["per_trade", "auto"]),
    maxOrderNotionalUsd: z.string(),
    maxDailyNotionalUsd: z.string(),
    maxDailyLossUsd: z.string(),
    dailyActionBudget: z.number(),
    perMinuteActionLimit: z.number(),
    marketAllowlist: z.array(z.string()).nullable(),
    maxAdverseDeviationPct: z.string(),
    maxLeverage: z.number().nullable(),
  }),
  canLoosen: z.boolean(),
  usage: z
    .object({
      network: z.enum(["mainnet", "testnet"]),
      day: z.string(),
      dailyNotionalUsd: z.string(),
      dailyActions: z.number(),
    })
    .nullable(),
});

export const attestedAgentAuthorizationSchema = z.object({
  request: z.object({
    venue: z.literal("hl"),
    network: z.enum(["mainnet", "testnet"]),
    master: z.string(),
    agentAddress: z.string(),
    kind: z.enum(["activate", "rotate", "revoke"]),
    agentName: z.string(),
    validUntil: z.number(),
    issuedAt: z.number(),
    expiresAt: z.number(),
    requestId: z.string(),
  }),
  /** EIP-191 签名（65 字节）：金库按原文重算 digest，签名形状先在这里核。 */
  attestation: z.templateLiteral(["0x", z.string().regex(/^[0-9a-fA-F]{130}$/)]),
  attester: z.string(),
});

export const delegationSchema = z.object({
  id: z.string(),
  venue: z.literal("hl"),
  network: z.enum(["mainnet", "testnet"]),
  principal: z.string(),
  delegateAddress: z.string(),
  scope: z.string(),
  validUntil: z.number(),
  status: z.enum(["active", "requested", "submitted", "revoking", "revoked", "expired"]),
  endReason: z
    .enum(["revoked", "request_expired", "submit_rejected", "validity_ended", "rotated"])
    .nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  activatedAt: z.string().nullable(),
  lastSubmitFailure: z
    .object({
      reason: z.enum(["agent_limit_reached", "rejected"]),
      at: z.number(),
    })
    .nullable(),
});

export const delegationsViewSchema = z.object({
  delegations: z.array(delegationSchema),
  pendingRequest: attestedAgentAuthorizationSchema.nullable(),
});
