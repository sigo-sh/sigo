import { z } from "zod";

import { deviceKindSchema, deviceLabelSchema, proofSchema, token } from "./contract/proof.ts";

// Access 的线上结构：持钥证明（contract/proof.ts）、grant 兑换、受信设备与 AccessPolicy、批准请求，
// 核对码（contract/verification.ts）与扫码添加设备（contract/add-device.ts）。

export {
  challengeRequestSchema,
  challengeResponseSchema,
  deviceKindSchema,
  deviceLabelSchema,
  proofMessage,
  proofSchema,
  purposeSchema,
  type ChallengeRequest,
  type DeviceKind,
  type DeviceLabel,
  type DeviceProof,
  type ProofPurpose,
} from "./contract/proof.ts";
export {
  APPROVAL_LIFETIME_MS,
  formatVerificationCode,
  grantCommitmentMessage,
  verificationCodeMessage,
} from "./contract/verification.ts";
export * from "./contract/add-device.ts";

/**
 * `/api/grant`：设备在端到端加密隧道里出示中继代签的 BootstrapGrant，连同 `grant` 用途的持钥证明、
 * 揭示的承诺随机数 `nonce`，以及可选的设备名称与类型（`device`）。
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
  nonce: z.ZodString;
  device: z.ZodOptional<typeof deviceLabelSchema>;
}> = proofSchema.extend({
  grant: z.string().max(4096),
  nonce: token,
  device: deviceLabelSchema.optional(),
});
export type GrantRedemption = z.infer<typeof grantRedemptionSchema>;
export type GrantRejection = "invalid_grant" | "device_revoked" | "service_unavailable";
const deviceIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
/** 设备怎么成为受信设备的：经账号代签的 grant（直接信任或经批准），或扫电脑上的添加设备二维码。 */
export const deviceAdditionSchema: z.ZodEnum<{ account: "account"; ticket: "ticket" }> = z.enum([
  "account",
  "ticket",
]);
export type DeviceAddition = z.infer<typeof deviceAdditionSchema>;

/**
 * 设备列表里的一台受信设备。名称、类型、添加时间在旧库的设备上可能缺失（null）。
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

/**
 * AccessPolicy：环境的新设备策略。`trust` 让账号代签 grant 的新设备直接受信（「新设备已连接」）；
 * `approve` 即「新设备需批准」，新设备先进入 PendingApproval，核对码一致后由本机或受信设备批准。
 * 只存在环境里，只能在本机（`sigo devices approval`）或受信设备（`/api/policy`）上修改。
 */
export const accessPolicySchema: z.ZodEnum<{ trust: "trust"; approve: "approve" }> = z.enum([
  "trust",
  "approve",
]);
export type AccessPolicy = z.infer<typeof accessPolicySchema>;

/** 等待批准的新设备：名称与类型由设备自报，`code` 是环境一侧算出的核对码，`expiresAt` 为毫秒时间戳。 */
export const pendingApprovalSchema: z.ZodObject<{
  deviceId: z.ZodString;
  name: z.ZodNullable<z.ZodString>;
  kind: z.ZodNullable<typeof deviceKindSchema>;
  code: z.ZodString;
  expiresAt: z.ZodNumber;
}> = z.object({
  deviceId: deviceIdSchema,
  name: z.string().nullable(),
  kind: deviceKindSchema.nullable(),
  code: z.string().regex(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/),
  expiresAt: z.number().int(),
});
export type PendingApproval = z.infer<typeof pendingApprovalSchema>;

/**
 * `/api/devices`：能访问这台电脑的设备，按接入先后排列；`currentDeviceId` 是发起请求的设备。
 * 同时带上 AccessPolicy 和尚未过期的批准请求，受信设备据此显示开关与「X 请求访问」。
 */
export const trustedDevicesSchema: z.ZodObject<{
  currentDeviceId: z.ZodString;
  devices: z.ZodArray<typeof trustedDeviceSchema>;
  policy: typeof accessPolicySchema;
  approvals: z.ZodArray<typeof pendingApprovalSchema>;
}> = z.object({
  currentDeviceId: deviceIdSchema,
  devices: z.array(trustedDeviceSchema),
  policy: accessPolicySchema,
  approvals: z.array(pendingApprovalSchema),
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

/** `/api/approvals/approve`、`/api/approvals/deny`：受信设备批准或拒绝请求，请求体形状与撤销相同。 */
export const decideApprovalSchema: typeof revokeDeviceSchema = revokeDeviceSchema;

/** `/api/policy`：受信设备修改 AccessPolicy（`policy` 用途的持钥证明）。 */
export const changePolicySchema: z.ZodObject<{
  challenge: z.ZodString;
  key: z.ZodObject<{
    kty: z.ZodLiteral<"EC">;
    crv: z.ZodLiteral<"P-256">;
    x: z.ZodString;
    y: z.ZodString;
  }>;
  signature: z.ZodString;
  policy: typeof accessPolicySchema;
}> = proofSchema.extend({ policy: accessPolicySchema });

/**
 * `/api/grant` 在「新设备需批准」时的回复：202，加密响应头里下发的会话 token 在批准前不可用，
 * 批准事务把它登记为 AccessSession。
 */
export const grantPendingSchema: z.ZodObject<{
  pending: z.ZodObject<{ expiresAt: z.ZodNumber }>;
}> = z.object({ pending: z.object({ expiresAt: z.number().int() }) });

/** `/api/approval`：等待批准的设备凭 `/api/grant` 下发的 token 查询状态。 */
export const approvalStatusSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{ state: z.ZodLiteral<"pending">; expiresAt: z.ZodNumber }>,
    z.ZodObject<{ state: z.ZodLiteral<"approved"> }>,
    z.ZodObject<{ state: z.ZodLiteral<"denied"> }>,
    z.ZodObject<{ state: z.ZodLiteral<"expired"> }>,
  ],
  "state"
> = z.discriminatedUnion("state", [
  z.object({ state: z.literal("pending"), expiresAt: z.number().int() }),
  z.object({ state: z.literal("approved") }),
  z.object({ state: z.literal("denied") }),
  z.object({ state: z.literal("expired") }),
]);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

/**
 * 受信设备的接入与带证明的 Access 端点（经中继隧道进来）。本机主人调用一律 403 `device_only`：
 * 本机主人改用不带证明的 {@link OWNER_ACCESS_PATHS}。
 */
export const DEVICE_ACCESS_PATHS: {
  readonly challenge: "/api/challenge";
  readonly grant: "/api/grant";
  readonly ticket: "/api/ticket";
  readonly approval: "/api/approval";
  readonly policy: "/api/policy";
  readonly approve: "/api/approvals/approve";
  readonly deny: "/api/approvals/deny";
  readonly connect: "/api/connect";
  readonly devices: "/api/devices";
  readonly confirm: "/api/devices/confirm";
  readonly revoke: "/api/devices/revoke";
  readonly logout: "/api/logout";
} = {
  challenge: "/api/challenge",
  grant: "/api/grant",
  ticket: "/api/ticket",
  approval: "/api/approval",
  policy: "/api/policy",
  approve: "/api/approvals/approve",
  deny: "/api/approvals/deny",
  connect: "/api/connect",
  devices: "/api/devices",
  confirm: "/api/devices/confirm",
  revoke: "/api/devices/revoke",
  logout: "/api/logout",
};

// ---- 本机主人管理 Access（ADR-0014）：设备、批准、AccessPolicy 与「添加手机」ticket。----
// 本机主人（桌面窗口、本机浏览器）已由传输层认证，请求不带设备证明；这组端点只对本机主人开放，
// 受信设备调用一律 403 `owner_only`（受信设备仍用 `/api/devices`、`/api/policy` 等带证明的端点）。
// 语义与 `sigo devices` 一致：撤销同一事务删会话与推送登记，批准与受信设备批准同一事务。

/** 本机主人的 Access 端点。 */
export const OWNER_ACCESS_PATHS: {
  readonly devices: "/api/access/devices";
  readonly confirm: "/api/access/devices/confirm";
  readonly revoke: "/api/access/devices/revoke";
  readonly restore: "/api/access/devices/restore";
  readonly approve: "/api/access/approvals/approve";
  readonly deny: "/api/access/approvals/deny";
  readonly policy: "/api/access/policy";
  readonly issueTicket: "/api/access/tickets/issue";
  readonly ticketStatus: "/api/access/tickets/status";
  readonly cancelTicket: "/api/access/tickets/cancel";
} = {
  devices: "/api/access/devices",
  confirm: "/api/access/devices/confirm",
  revoke: "/api/access/devices/revoke",
  restore: "/api/access/devices/restore",
  approve: "/api/access/approvals/approve",
  deny: "/api/access/approvals/deny",
  policy: "/api/access/policy",
  issueTicket: "/api/access/tickets/issue",
  ticketStatus: "/api/access/tickets/status",
  cancelTicket: "/api/access/tickets/cancel",
};

/** 本机主人 Access 端点的公共前缀：受信设备经隧道调到这里一律 `owner_only`。 */
export const OWNER_ACCESS_PREFIX = "/api/access/";

/** 撤销或拒绝过的设备：账号代签不能让它们再接入，本机主人可以解除。 */
export const revokedDeviceSchema: z.ZodObject<{
  id: z.ZodString;
  revokedAt: z.ZodNumber;
}> = z.object({ id: deviceIdSchema, revokedAt: z.number().int() });
export type RevokedDevice = z.infer<typeof revokedDeviceSchema>;

/**
 * `/api/access/devices`：环境本机看到的全部设备状态（与 `sigo devices` 列出的一致）。
 * 没有「当前设备」：本机主人不是受信设备。`online` 来自 Companion 里打开着的连接。
 */
export const ownerDevicesSchema: z.ZodObject<{
  policy: typeof accessPolicySchema;
  approvals: z.ZodArray<typeof pendingApprovalSchema>;
  devices: z.ZodArray<typeof trustedDeviceSchema>;
  revoked: z.ZodArray<typeof revokedDeviceSchema>;
}> = z.object({
  policy: accessPolicySchema,
  approvals: z.array(pendingApprovalSchema),
  devices: z.array(trustedDeviceSchema),
  revoked: z.array(revokedDeviceSchema),
});
export type OwnerDevices = z.infer<typeof ownerDevicesSchema>;

/**
 * 对一台设备或一个批准请求的操作（confirm / revoke / restore / approve / deny）。
 * 设备或请求已不存在、已过期时 404（`unknown_device` / `unknown_request`），成功 200 `{ done: true }`。
 */
export const ownerDeviceActionSchema: z.ZodObject<{ deviceId: z.ZodString }> = z.object({
  deviceId: deviceIdSchema,
});

/** `/api/access/policy`：本机主人开关「新设备需批准」，回 200 `{ policy }`。 */
export const ownerPolicySchema: z.ZodObject<{ policy: typeof accessPolicySchema }> = z.object({
  policy: accessPolicySchema,
});

/**
 * `/api/access/tickets/issue`：环境本机签出的 AddDeviceTicket，连同放进二维码的环境身份
 * （环境 id、环境公钥指纹）与电脑名（账号「我的电脑」里没有名字时用它）。
 */
export const issuedTicketSchema: z.ZodObject<{
  ticket: z.ZodString;
  expiresAt: z.ZodNumber;
  environmentId: z.ZodString;
  fingerprint: z.ZodString;
  computer: z.ZodString;
}> = z.object({
  ticket: token,
  expiresAt: z.number().int(),
  environmentId: z.string(),
  fingerprint: token,
  computer: z.string().max(256),
});
export type IssuedTicket = z.infer<typeof issuedTicketSchema>;

/** `/api/access/tickets/status`、`/api/access/tickets/cancel` 的请求体。 */
export const ownerTicketSchema: z.ZodObject<{ ticket: z.ZodString }> = z.object({ ticket: token });
