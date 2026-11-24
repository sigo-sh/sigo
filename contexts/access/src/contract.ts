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
  policy: "policy";
  approve: "approve";
  deny: "deny";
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
  "policy",
  "approve",
  "deny",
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

/**
 * AccessPolicy：环境的新设备策略。`trust` 让账号代签 grant 的新设备直接受信（「新设备已连接」）；
 * `approve` 即「新设备需批准」，新设备先进入 PendingApproval，核对码一致后由本机或受信设备批准。
 * 只存在环境里，只能在本机（`herdbeat devices approval`）或受信设备（`/api/policy`）上修改。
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

/** 核对码 10 分钟内有效，过期后设备重新请求，换一个新码。 */
export const APPROVAL_LIFETIME_MS: number = 10 * 60 * 1000;

/**
 * VerificationCode（SAS）的输入：环境公钥（raw P-256 base64url，即设备用来核对隧道问候的 pin）、
 * 设备公钥坐标，以及握手记录——设备在 `/api/grant` 里签过的、由环境签发的 grant 挑战。
 * 双方各自用自己看到的值计算；中间人替换了环境公钥或设备公钥，两侧的码就对不上。
 */
export function verificationCodeMessage(
  environmentKey: string,
  deviceKey: DeviceProof["key"],
  challenge: string,
): string {
  return `Herdbeat verification code v1\n${environmentKey}\n${deviceKey.x}\n${deviceKey.y}\n${challenge}`;
}

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 把 `verificationCodeMessage` 的 SHA-256 摘要取前 40 位，编成 `XXXX-XXXX`（去掉易混的 0/1/I/O）。 */
export function formatVerificationCode(digest: Uint8Array): string {
  let code = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of digest.subarray(0, 5)) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      code += CODE_ALPHABET[(buffer >> bits) & 31];
      buffer &= (1 << bits) - 1;
    }
  }
  if (code.length !== 8) throw new Error("Verification code needs a 40-bit digest.");
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function proofMessage(purpose: ProofPurpose, challenge: string): string {
  return `Herdbeat device proof v1\n${purpose}\n${challenge}`;
}
