import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { USER_API_BASE } from "./base";

/**
 * 设备会话（ADR-0207 §6）的线上形状。`location` 是 Cloudflare 报的「城市, 国家」（IP 只给归属地，不给原文）；
 * 电脑会话结束后行还在，`endedAt` 有值、`agentRevokedAt` 仍空 = 待撤销。
 */
const isoTime = z.iso.datetime({ offset: true });

export const deviceSessionWireSchema = z.object({
  sessionId: z.string().min(1).max(64),
  client: z.enum(["mobile", "web", "desktop"]),
  deviceLabel: z.string().min(1).max(120).nullable(),
  ua: z.string().min(1).max(512).nullable(),
  location: z.string().min(1).max(120).nullable(),
  agentAddress: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .nullable(),
  agentName: z.string().min(1).max(64).nullable(),
  createdAt: isoTime,
  lastSeenAt: isoTime.nullable(),
  expiresAt: isoTime,
  endedAt: isoTime.nullable(),
  agentRevokedAt: isoTime.nullable(),
  current: z.boolean(),
});

export type DeviceSessionWire = z.output<typeof deviceSessionWireSchema>;

/** 本人全部设备会话（手机设备页 / 电脑现查本机会话是否仍有效：会话失效回 401）。 */
export const listDeviceSessionsEndpoint = defineEndpoint({
  method: "GET",
  path: `${USER_API_BASE}/me/sessions`,
  request: z.strictObject({}),
  response: z.object({ items: z.array(deviceSessionWireSchema) }),
  errors: [],
  examples: [
    {
      name: "phone (current) + computer pending agent revocation",
      request: {},
      response: {
        items: [
          {
            sessionId: "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b",
            client: "mobile",
            deviceLabel: null,
            ua: "Sigla/1.4.0 (iPhone; iOS 19.1)",
            location: "Tokyo, JP",
            agentAddress: null,
            agentName: null,
            createdAt: "2026-11-01T08:00:00.000Z",
            lastSeenAt: "2026-11-19T09:30:00.000Z",
            expiresAt: "2026-12-31T08:00:00.000Z",
            endedAt: null,
            agentRevokedAt: null,
            current: true,
          },
          {
            sessionId: "6a1b2c3d-4e5f-4a7b-8c9d-0e1f2a3b4c5d",
            client: "web",
            deviceLabel: "Chrome on macOS",
            ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1) Chrome/150.0",
            location: "Singapore, SG",
            agentAddress: "0x8a9b0c1d2e3f405162738495a6b7c8d9e0f1a2b3",
            agentName: "sigla-abcdef",
            createdAt: "2026-11-02T08:00:00.000Z",
            lastSeenAt: "2026-11-10T08:00:00.000Z",
            expiresAt: "2026-12-02T08:00:00.000Z",
            endedAt: "2026-11-12T08:00:00.000Z",
            agentRevokedAt: null,
            current: false,
          },
        ],
      },
    },
    { name: "empty list (shape floor)", request: {}, response: { items: [] } },
  ],
});

/** 电脑凭已签的 `renew` 待签请求续期 30 天、换上新 agent 地址（ADR-0207 §5）；只认 web / desktop 会话。 */
export const renewComputerSessionEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/me/sessions/current/renewal`,
  request: z.strictObject({ requestId: z.uuidv4() }),
  response: z.object({ expiresAt: z.string(), agentAddress: z.string() }),
  errors: ["RENEWAL_INVALID", "CLIENT_FORBIDDEN"],
  examples: [
    {
      name: "renewed",
      request: { requestId: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" },
      response: {
        expiresAt: "2026-12-20T08:00:00.000Z",
        agentAddress: "0x8a9b0c1d2e3f405162738495a6b7c8d9e0f1a2b3",
      },
    },
  ],
});

/** 手机结束本人任一会话（幂等）；电脑只能经 `DELETE /auth/session` 退出本机（ADR-0207 §6）。 */
export const endDeviceSessionEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${USER_API_BASE}/me/sessions/:sessionId`,
  request: z.strictObject({ sessionId: z.string().min(1).max(64) }),
  response: z.undefined(),
  status: 204,
  errors: ["SESSION_NOT_FOUND", "CLIENT_FORBIDDEN"],
  examples: [
    {
      name: "end a computer session",
      request: { sessionId: "6a1b2c3d-4e5f-4a7b-8c9d-0e1f2a3b4c5d" },
      response: undefined,
    },
  ],
});
