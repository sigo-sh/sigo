import { z } from "zod";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const challengeResponseSchema: z.ZodObject<{
  challenge: z.ZodString;
}> = z.object({ challenge: token });

export const purposeSchema: z.ZodEnum<{
  pair: "pair";
  grant: "grant";
  connect: "connect";
  directory: "directory";
  observe: "observe";
  inbox: "inbox";
  "push-register": "push-register";
  "layout-read": "layout-read";
  "layout-edit": "layout-edit";
  devices: "devices";
  confirm: "confirm";
  revoke: "revoke";
}> = z.enum([
  "pair",
  "grant",
  "connect",
  "directory",
  "observe",
  "inbox",
  "push-register",
  "layout-read",
  "layout-edit",
  "devices",
  "confirm",
  "revoke",
]);
export type ProofPurpose = z.infer<typeof purposeSchema>;

export const proofSchema: z.ZodObject<{
  challenge: z.ZodString;
  key: z.ZodObject<{
    kty: z.ZodLiteral<"EC">;
    crv: z.ZodLiteral<"P-256">;
    x: z.ZodString;
    y: z.ZodString;
  }>;
  signature: z.ZodString;
}> = z.object({
  challenge: token,
  key: z.object({
    kty: z.literal("EC"),
    crv: z.literal("P-256"),
    x: token,
    y: token,
  }),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
});
export type DeviceProof = z.infer<typeof proofSchema>;
export const pairingSchema: z.ZodObject<{
  challenge: z.ZodString;
  key: z.ZodObject<{
    kty: z.ZodLiteral<"EC">;
    crv: z.ZodLiteral<"P-256">;
    x: z.ZodString;
    y: z.ZodString;
  }>;
  signature: z.ZodString;
  invitation: z.ZodString;
}> = proofSchema.extend({ invitation: z.string() });
/** 设备类型：决定列表里的图标与「手机 / 平板 / 电脑 / 浏览器」文案。 */
export const deviceKindSchema: z.ZodEnum<{
  phone: "phone";
  tablet: "tablet";
  computer: "computer";
  browser: "browser";
}> = z.enum(["phone", "tablet", "computer", "browser"]);
export type DeviceKind = z.infer<typeof deviceKindSchema>;

/** 设备自报的名称与类型，只用于在设备列表和「新设备已连接」里辨认，不参与信任判断。 */
export const deviceLabelSchema: z.ZodObject<{
  name: z.ZodString;
  kind: z.ZodEnum<{
    phone: "phone";
    tablet: "tablet";
    computer: "computer";
    browser: "browser";
  }>;
}> = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  kind: deviceKindSchema,
});
export type DeviceLabel = z.infer<typeof deviceLabelSchema>;

/**
 * `/api/grant`：设备在端到端加密隧道里出示中继代签的 BootstrapGrant，连同 `grant` 用途的持钥证明，
 * 以及可选的设备名称与类型（`device`）。
 * 兑换成功 200 `{ trusted: true }` 并下发 AccessSession；grant 无效、已用过、不属于本环境或不绑定该设备时
 * 403 `invalid_grant`，设备已被本机撤销时 403 `device_revoked`，取不到所链接服务的 JWKS 时 503 `service_unavailable`。
 */
export const grantRedemptionSchema: z.ZodObject<{
  challenge: z.ZodString;
  key: z.ZodObject<{
    kty: z.ZodLiteral<"EC">;
    crv: z.ZodLiteral<"P-256">;
    x: z.ZodString;
    y: z.ZodString;
  }>;
  signature: z.ZodString;
  grant: z.ZodString;
  device: z.ZodOptional<typeof deviceLabelSchema>;
}> = proofSchema.extend({
  grant: z.string().max(4096),
  device: deviceLabelSchema.optional(),
});
export type GrantRedemption = z.infer<typeof grantRedemptionSchema>;
export type GrantRejection = "invalid_grant" | "device_revoked" | "service_unavailable";
const deviceIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
/** 设备怎么成为受信设备的：经账号代签的 grant，或本机邀请码（HERD-47 删除）。 */
export const deviceAdditionSchema: z.ZodEnum<{ account: "account"; invite: "invite" }> = z.enum([
  "account",
  "invite",
]);
export type DeviceAddition = z.infer<typeof deviceAdditionSchema>;

/**
 * 设备列表里的一台受信设备。名称、类型、添加时间在旧库或邀请配对的设备上可能缺失（null）。
 * `confirmed` 为 false 表示经账号自动信任、还没人在环境或受信设备上选「是我」，即「新设备已连接」待处理。
 * `online` 表示它此刻有打开着的终端流或布局请求；最近活跃时间按毫秒时间戳。
 */
export const trustedDeviceSchema: z.ZodObject<{
  id: z.ZodString;
  name: z.ZodNullable<z.ZodString>;
  kind: z.ZodNullable<typeof deviceKindSchema>;
  addedVia: typeof deviceAdditionSchema;
  addedAt: z.ZodNullable<z.ZodNumber>;
  lastActiveAt: z.ZodNullable<z.ZodNumber>;
  online: z.ZodBoolean;
  confirmed: z.ZodBoolean;
}> = z.object({
  id: deviceIdSchema,
  name: z.string().nullable(),
  kind: deviceKindSchema.nullable(),
  addedVia: deviceAdditionSchema,
  addedAt: z.number().int().nullable(),
  lastActiveAt: z.number().int().nullable(),
  online: z.boolean(),
  confirmed: z.boolean(),
});
export type TrustedDevice = z.infer<typeof trustedDeviceSchema>;

/** `/api/devices`：能访问这台电脑的设备，按接入先后排列；`currentDeviceId` 是发起请求的设备。 */
export const trustedDevicesSchema: z.ZodObject<{
  currentDeviceId: z.ZodString;
  devices: z.ZodArray<typeof trustedDeviceSchema>;
}> = z.object({
  currentDeviceId: deviceIdSchema,
  devices: z.array(trustedDeviceSchema),
});
export type TrustedDevices = z.infer<typeof trustedDevicesSchema>;
export const revokeDeviceSchema: z.ZodObject<{
  challenge: z.ZodString;
  key: z.ZodObject<{
    kty: z.ZodLiteral<"EC">;
    crv: z.ZodLiteral<"P-256">;
    x: z.ZodString;
    y: z.ZodString;
  }>;
  signature: z.ZodString;
  deviceId: z.ZodString;
}> = proofSchema.extend({
  deviceId: deviceIdSchema,
});
/** `/api/devices/confirm`：受信设备对「新设备已连接」选「是我」，请求体形状与撤销相同（`confirm` 用途）。 */
export const confirmDeviceSchema: typeof revokeDeviceSchema = revokeDeviceSchema;

export function proofMessage(purpose: ProofPurpose, challenge: string): string {
  return `Herdbeat device proof v1\n${purpose}\n${challenge}`;
}
