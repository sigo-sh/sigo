import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { USER_API_BASE } from "./base";

/**
 * 扫码配对（`/pairings/:pairingId`，ADR-0207 §3，ADR-0208 §2 §4）的线上形状。码由 Web / 桌面本机出，匿名登记（按 IP 限流），
 * 手机凭 mobile 会话推进，兑换只认登记时交的 Web 密钥。实时状态走 `/pairings/:pairingId/socket`（WS 升级，不在描述符里）。
 * 编号须由密钥推出、编号格式不对按「找不到」处理——这两条由 server 复验，契约只卡形状。
 */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const secretSchema = z.string().regex(TOKEN);
const AGENT_NAME = /^sigla-[a-z2-7]{6}$/;

const pairingWebViewSchema = z.object({
  status: z.enum(["created", "scanned", "signed", "redeemed", "expired", "voided"]),
  /** 毫秒时间戳。 */
  expiresAt: z.number(),
  reason: z.exactOptional(z.enum(["cancelled", "declined"])),
});

export type PairingWebViewWire = z.output<typeof pairingWebViewSchema>;

const PAIRING_ERRORS = [
  "PAIRING_NOT_FOUND",
  "PAIRING_EXPIRED",
  "PAIRING_CLOSED",
  "PAIRING_ALREADY_SCANNED",
  "PAIRING_OUT_OF_ORDER",
  "PAIRING_FORBIDDEN",
] as const;

const PAIRING_ID = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE";
const WEB_SECRET = "ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210_-ZyXwV";
const SCAN_TICKET = "Q1w2E3r4T5y6U7i8O9p0A1s2D3f4G5h6J7k8L9z0X1c";
const EXPIRES_AT = 1795000120000;

/** 电脑登记本机出的码：首次 / 同编号同密钥重放都回 200；编号已被别的密钥占用 409。 */
export const registerPairingEndpoint = defineEndpoint({
  method: "PUT",
  path: `${USER_API_BASE}/pairings/:pairingId`,
  request: z.strictObject({
    pairingId: z.string(),
    webSecret: secretSchema,
    client: z.enum(["web", "desktop"]),
    agentAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    agentName: z.string().regex(AGENT_NAME),
  }),
  response: z.object({ expiresAt: z.string() }),
  errors: ["PAIRING_ID_TAKEN"],
  examples: [
    {
      name: "register",
      request: {
        pairingId: PAIRING_ID,
        webSecret: WEB_SECRET,
        client: "web",
        agentAddress: "0x8a9b0c1d2e3f405162738495a6b7c8d9e0f1a2b3",
        agentName: "sigla-abcdef",
      },
      response: { expiresAt: "2026-11-20T08:02:00.000Z" },
    },
  ],
});

/** 电脑取消配对。 */
export const cancelPairingEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/pairings/:pairingId/cancel`,
  request: z.strictObject({ pairingId: z.string(), webSecret: secretSchema }),
  response: pairingWebViewSchema,
  errors: PAIRING_ERRORS,
  examples: [
    {
      name: "cancelled",
      request: { pairingId: PAIRING_ID, webSecret: WEB_SECRET },
      response: { status: "voided", expiresAt: EXPIRES_AT, reason: "cancelled" },
    },
  ],
});

const pairingReplaceSchema = z.object({
  sessionId: z.string(),
  deviceLabel: z.string().nullable(),
  agentName: z.string(),
});

/** 手机扫码：回设备信息、扫码票据、满额时的默认顶替对象（流程内不改选，ADR-0208 §4）。 */
export const scanPairingEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/pairings/:pairingId/scan`,
  request: z.strictObject({ pairingId: z.string() }),
  response: z.object({
    scanTicket: z.string(),
    device: z.object({
      client: z.enum(["web", "desktop"]),
      label: z.string(),
      ua: z.string(),
      city: z.string().nullable(),
    }),
    agent: z.object({ address: z.string(), name: z.string() }),
    sameNetwork: z.boolean(),
    replace: pairingReplaceSchema.nullable(),
    noRoom: z.boolean(),
    expiresAt: z.string(),
  }),
  errors: [...PAIRING_ERRORS, "CLIENT_FORBIDDEN"],
  examples: [
    {
      name: "scanned",
      request: { pairingId: PAIRING_ID },
      response: {
        scanTicket: SCAN_TICKET,
        device: { client: "web", label: "Chrome on macOS", ua: "Mozilla/5.0", city: "Tokyo, JP" },
        agent: { address: "0x8a9b0c1d2e3f405162738495a6b7c8d9e0f1a2b3", name: "sigla-abcdef" },
        sameNetwork: true,
        replace: null,
        noRoom: false,
        expiresAt: "2026-11-20T08:02:00.000Z",
      },
    },
  ],
});

/** 手机取消（Web 收到 `declined` 帧自动换码）。 */
export const declinePairingEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/pairings/:pairingId/decline`,
  request: z.strictObject({ pairingId: z.string(), scanTicket: secretSchema }),
  response: pairingWebViewSchema,
  errors: [...PAIRING_ERRORS, "CLIENT_FORBIDDEN"],
  examples: [
    {
      name: "declined",
      request: { pairingId: PAIRING_ID, scanTicket: SCAN_TICKET },
      response: { status: "voided", expiresAt: EXPIRES_AT, reason: "declined" },
    },
  ],
});

/**
 * 手机交 SIWE 签名（+ 已签 action 原样中继），回生效的 agent 名（顶掉旧设备时换成旧设备的）；扫码后名额才被占满 → 409
 * `COMPUTER_LIMIT`。
 */
export const approvePairingEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/pairings/:pairingId/approve`,
  request: z.strictObject({
    pairingId: z.string(),
    scanTicket: secretSchema,
    challengeId: z.uuidv4(),
    signature: z
      .templateLiteral(["0x", z.string()])
      .refine((value) => /^0x[0-9a-fA-F]{130}$/.test(value)),
    actions: z.exactOptional(z.array(z.record(z.string(), z.json())).max(3)),
  }),
  response: pairingWebViewSchema.extend({ agentName: z.string() }),
  errors: [...PAIRING_ERRORS, "CLIENT_FORBIDDEN", "COMPUTER_LIMIT", "CHALLENGE_INVALID"],
  examples: [
    {
      name: "approved",
      request: {
        pairingId: PAIRING_ID,
        scanTicket: SCAN_TICKET,
        challengeId: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed",
        signature: `0x${"ab".repeat(65)}`,
      },
      response: { status: "signed", expiresAt: EXPIRES_AT, agentName: "sigla-abcdef" },
    },
  ],
});

/** 电脑兑换：users 会话 Bearer（一次性）+ 手机中继来的已签 action。 */
export const redeemPairingEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/pairings/:pairingId/redeem`,
  request: z.strictObject({ pairingId: z.string(), webSecret: secretSchema }),
  response: z.object({
    accessToken: z.string(),
    accessTokenExpiresAt: z.string(),
    refreshToken: z.string(),
    sessionExpiresAt: z.string(),
    sessionId: z.string(),
    userId: z.string(),
    client: z.enum(["web", "desktop"]),
    agentName: z.string(),
    walletAddress: z.string(),
    actions: z.array(z.record(z.string(), z.json())),
  }),
  errors: PAIRING_ERRORS,
  examples: [
    {
      name: "redeemed",
      request: { pairingId: PAIRING_ID, webSecret: WEB_SECRET },
      response: {
        accessToken: "a".repeat(43),
        accessTokenExpiresAt: "2026-11-20T09:00:00.000Z",
        refreshToken: "r".repeat(43),
        sessionExpiresAt: "2026-12-20T08:00:00.000Z",
        sessionId: "6a1b2c3d-4e5f-4a7b-8c9d-0e1f2a3b4c5d",
        userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        client: "web",
        agentName: "sigla-abcdef",
        walletAddress: "0x1111111111111111111111111111111111111111",
        actions: [],
      },
    },
  ],
});
