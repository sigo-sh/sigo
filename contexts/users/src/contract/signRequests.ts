import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { USER_API_BASE } from "./base";

/**
 * 手机待签请求（`/me/sign-requests`，ADR-0207 §2）与设备 agent 撤销中继（`/me/agent-removals`，§6）的线上形状。
 * payload 是 Web 构造的 HL user-signed typed data，server 只卡形状、原样中转（ADR-0083）。实时通道
 * `/me/sign-requests/socket` 是 WS 升级，不在描述符里。
 */

/** 与 domain 的 `SIGN_REQUEST_KINDS` 同序同值（`contractConformance.test.ts` 守）。 */
export const SIGN_REQUEST_KIND_VALUES = [
  "enableTrading",
  "withdraw",
  "transfer",
  "renew",
  "revokeDevice",
  "revokeAgent",
  "botDelegation",
] as const;
/** 与 domain 的 `MAX_PHONE_SIGN_ACTIONS` 同值（`contractConformance.test.ts` 守）。 */
export const MAX_PHONE_SIGN_ACTION_COUNT = 3;

const kindSchema = z.enum(SIGN_REQUEST_KIND_VALUES);
const statusSchema = z.enum(["pending", "signed", "rejected", "expired", "voided"]);
const jsonRecord = z.record(z.string(), z.json());
const HEX_32 = /^0x[0-9a-fA-F]{64}$/;
const signatureSchema = z.object({ r: z.string(), s: z.string(), v: z.number() });

/** 发起端看到的结局：签名（与 `payload.actions` 同序）只回给发起会话。 */
const initiatorViewSchema = z.object({
  requestId: z.string(),
  kind: kindSchema,
  status: statusSchema,
  expiresAt: z.string(),
  signatures: z.exactOptional(z.array(signatureSchema)),
});

/**
 * 手机看到的待签：发起端的设备类型、名字、城市与是否同网是非签名上下文（ADR-0250 §5）。`kind` 不收窄：本版本不认识的种类
 * 由客户端整条跳过（server 先于 App 上新种类时旧 App 只是看不到它）。
 */
const phoneViewSchema = z.object({
  requestId: z.string(),
  kind: z.string(),
  payload: jsonRecord,
  initiator: z.object({
    client: z.enum(["web", "desktop"]),
    deviceLabel: z.string().nullable(),
    city: z.string().nullable(),
    sameNetwork: z.boolean().nullable(),
  }),
  createdAt: z.string(),
  expiresAt: z.string(),
  status: statusSchema,
});

export type SignRequestPhoneViewWire = z.output<typeof phoneViewSchema>;
export type SignRequestInitiatorViewWire = z.output<typeof initiatorViewSchema>;

const SIGN_REQUEST_ERRORS = [
  "SIGN_REQUEST_NOT_FOUND",
  "SIGN_REQUEST_EXPIRED",
  "SIGN_REQUEST_CLOSED",
  "SIGN_REQUEST_FORBIDDEN",
  "SIGN_REQUEST_LIMIT",
  "SIGN_REQUEST_MISMATCH",
  "CLIENT_FORBIDDEN",
] as const;

const REQUEST_ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const PHONE_VIEW = {
  requestId: REQUEST_ID,
  kind: "withdraw",
  payload: { actions: [{ type: "withdraw3" }] },
  initiator: {
    client: "web",
    deviceLabel: "Chrome on macOS",
    city: "Tokyo, JP",
    sameNetwork: true,
  },
  createdAt: "2026-11-20T08:00:00.000Z",
  expiresAt: "2026-11-20T08:05:00.000Z",
  status: "pending",
} as const satisfies z.input<typeof phoneViewSchema>;

/** 手机拉取待签（收件箱兜底）。 */
export const listSignRequestsEndpoint = defineEndpoint({
  method: "GET",
  path: `${USER_API_BASE}/me/sign-requests`,
  request: z.strictObject({}),
  response: z.object({ items: z.array(phoneViewSchema) }),
  errors: ["CLIENT_FORBIDDEN"],
  examples: [{ name: "one pending", request: {}, response: { items: [PHONE_VIEW] } }],
});

/**
 * 电脑会话发起 → 推送到手机。`botDelegation` 的 payload 是 bot 所有者 DO 签发的 attested 授权原文；其余种类是 1–3 条同序签的
 * HL user-signed typed data。种类与 payload 的配对由 server 复验。
 */
export const createSignRequestEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/me/sign-requests`,
  request: z.strictObject({
    kind: kindSchema,
    payload: z.strictObject({
      actions: z.exactOptional(z.array(jsonRecord).min(1).max(MAX_PHONE_SIGN_ACTION_COUNT)),
      authorization: z.exactOptional(jsonRecord),
    }),
  }),
  response: initiatorViewSchema,
  status: 201,
  errors: SIGN_REQUEST_ERRORS,
  examples: [
    {
      name: "withdraw",
      request: { kind: "withdraw", payload: { actions: [{ type: "withdraw3" }] } },
      response: {
        requestId: REQUEST_ID,
        kind: "withdraw",
        status: "pending",
        expiresAt: "2026-11-20T08:05:00.000Z",
      },
    },
  ],
});

/** 发起会话取结局（含签名）。 */
export const getSignRequestEndpoint = defineEndpoint({
  method: "GET",
  path: `${USER_API_BASE}/me/sign-requests/:requestId`,
  request: z.strictObject({ requestId: z.uuidv4() }),
  response: initiatorViewSchema,
  errors: SIGN_REQUEST_ERRORS,
  examples: [
    {
      name: "signed",
      request: { requestId: REQUEST_ID },
      response: {
        requestId: REQUEST_ID,
        kind: "withdraw",
        status: "signed",
        expiresAt: "2026-11-20T08:05:00.000Z",
        signatures: [{ r: `0x${"1".repeat(64)}`, s: `0x${"2".repeat(64)}`, v: 27 }],
      },
    },
  ],
});

/** 手机回传签名（与 `payload.actions` 同序，先签者胜）。 */
export const signSignRequestEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/me/sign-requests/:requestId/signature`,
  request: z.strictObject({
    requestId: z.uuidv4(),
    signatures: z
      .array(
        z.strictObject({
          r: z.string().regex(HEX_32),
          s: z.string().regex(HEX_32),
          v: z.union([z.literal(27), z.literal(28)]),
        }),
      )
      .min(1)
      .max(MAX_PHONE_SIGN_ACTION_COUNT),
  }),
  response: phoneViewSchema,
  errors: SIGN_REQUEST_ERRORS,
  examples: [
    {
      name: "signed",
      request: {
        requestId: REQUEST_ID,
        signatures: [{ r: `0x${"1".repeat(64)}`, s: `0x${"2".repeat(64)}`, v: 27 }],
      },
      response: { ...PHONE_VIEW, status: "signed" },
    },
  ],
});

/** 手机拒绝。 */
export const rejectSignRequestEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/me/sign-requests/:requestId/rejection`,
  request: z.strictObject({ requestId: z.uuidv4() }),
  response: phoneViewSchema,
  errors: SIGN_REQUEST_ERRORS,
  examples: [
    {
      name: "rejected",
      request: { requestId: REQUEST_ID },
      response: { ...PHONE_VIEW, status: "rejected" },
    },
  ],
});

const agentRemovalSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  agentAddress: z.string(),
  agentName: z.string(),
  status: z.enum(["queued", "submitted", "done", "failed"]),
  error: z.exactOptional(z.string()),
});

export type AgentRemovalWire = z.output<typeof agentRemovalSchema>;

const AGENT_REMOVAL = {
  id: "2c3d4e5f-6071-4829-8b1c-2d3e4f5a6b7c",
  sessionId: "6a1b2c3d-4e5f-4a7b-8c9d-0e1f2a3b4c5d",
  agentAddress: "0x8a9b0c1d2e3f405162738495a6b7c8d9e0f1a2b3",
  agentName: "sigla-abcdef",
  status: "queued",
} as const satisfies z.input<typeof agentRemovalSchema>;

/** 撤销中继进度。 */
export const listAgentRemovalsEndpoint = defineEndpoint({
  method: "GET",
  path: `${USER_API_BASE}/me/agent-removals`,
  request: z.strictObject({}),
  response: z.object({ items: z.array(agentRemovalSchema) }),
  errors: ["CLIENT_FORBIDDEN"],
  examples: [{ name: "one queued", request: {}, response: { items: [AGENT_REMOVAL] } }],
});

/**
 * 手机预签的 removal 串行中继：只撤本人电脑会话的 agent（含已登出、待撤销的），payload 必须正是撤销那把 agent 的
 * approveAgent（server 复验，不符 400）。
 */
export const enqueueAgentRemovalsEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/me/agent-removals`,
  request: z.strictObject({
    items: z
      .array(z.strictObject({ sessionId: z.string().min(1).max(64), request: jsonRecord }))
      .min(1)
      .max(10),
  }),
  response: z.object({ items: z.array(agentRemovalSchema) }),
  status: 202,
  errors: ["CLIENT_FORBIDDEN"],
  examples: [
    {
      name: "enqueue one",
      request: {
        items: [
          { sessionId: AGENT_REMOVAL.sessionId, request: { action: { type: "approveAgent" } } },
        ],
      },
      response: { items: [AGENT_REMOVAL] },
    },
  ],
});
