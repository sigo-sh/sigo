import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { USER_API_BASE } from "./base";

/**
 * 登录设备（手机安装，`/me/devices`）的线上形状：登记本机、分页列出、撤销某台（推送撤订异步收口，`revoking` 期间可轮询
 * `/revocation`）。
 */
const label = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);

const loginDeviceSchema = z.object({
  deviceId: z.string(),
  name: z.string(),
  platform: z.enum(["ios", "android"]),
  system: z.string(),
  lastSeenAt: z.string(),
  generation: z.number(),
  current: z.boolean(),
  status: z.enum(["active", "revoking"]),
});

export type LoginDeviceWire = z.output<typeof loginDeviceSchema>;

const LOGIN_DEVICE = {
  deviceId: "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b",
  name: "iPhone",
  platform: "ios",
  system: "iOS 19.1",
  lastSeenAt: "2026-11-19T09:30:00.000Z",
  generation: 1,
  current: true,
  status: "active",
} as const satisfies z.input<typeof loginDeviceSchema>;

const DEVICE_ID = "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b";

/** 登记本机安装（同一安装重复登记幂等，回当前代次）。 */
export const enrollLoginDeviceEndpoint = defineEndpoint({
  method: "POST",
  path: `${USER_API_BASE}/me/devices/current`,
  request: z.strictObject({
    installationId: z.uuidv4(),
    name: label,
    platform: z.enum(["ios", "android"]),
    system: label,
  }),
  response: loginDeviceSchema,
  errors: [],
  examples: [
    {
      name: "enroll this phone",
      request: { installationId: DEVICE_ID, name: "iPhone", platform: "ios", system: "iOS 19.1" },
      response: LOGIN_DEVICE,
    },
  ],
});

export const listLoginDevicesEndpoint = defineEndpoint({
  method: "GET",
  path: `${USER_API_BASE}/me/devices`,
  request: z.strictObject({
    cursor: z.exactOptional(z.string().regex(/^(?:[01]:[0-9a-f-]{36})?$/i)),
  }),
  response: z.object({ items: z.array(loginDeviceSchema), nextCursor: z.string().nullable() }),
  errors: ["INVALID_CURSOR"],
  examples: [
    { name: "one device", request: {}, response: { items: [LOGIN_DEVICE], nextCursor: null } },
  ],
});

/** 撤销某台登录设备：结束它的会话、撤推送订阅；`generation` 防撤到重装后的新代次。 */
export const revokeLoginDeviceEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${USER_API_BASE}/me/devices/:deviceId`,
  request: z.strictObject({
    deviceId: z.uuidv4(),
    generation: z.coerce.number().int().positive(),
  }),
  response: z.object({ status: z.literal("revoked") }),
  errors: ["DEVICE_NOT_FOUND"],
  examples: [
    {
      name: "revoke",
      request: { deviceId: DEVICE_ID, generation: 1 },
      response: { status: "revoked" },
    },
  ],
});

/** 撤销进度：推送撤订收口前 `revoking`。 */
export const loginDeviceRevocationEndpoint = defineEndpoint({
  method: "GET",
  path: `${USER_API_BASE}/me/devices/:deviceId/revocation`,
  request: z.strictObject({
    deviceId: z.uuidv4(),
    generation: z.coerce.number().int().positive(),
  }),
  response: z.object({ status: z.enum(["revoked", "revoking"]) }),
  errors: ["DEVICE_NOT_FOUND"],
  examples: [
    {
      name: "still revoking",
      request: { deviceId: DEVICE_ID, generation: 1 },
      response: { status: "revoking" },
    },
  ],
});
