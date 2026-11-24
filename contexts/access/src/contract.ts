import { accountProviderSchema, MOBILE_SCHEME } from "@herdbeat/accounts/contract";
import { isRelayId, readRelayOrigin } from "@herdbeat/relay/contract";
import { z } from "zod";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const challengeResponseSchema: z.ZodObject<{
  challenge: z.ZodString;
}> = z.object({ challenge: token });

export const purposeSchema: z.ZodEnum<{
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
  ticket: "ticket";
}> = z.enum([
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
  "ticket",
]);
export type ProofPurpose = z.infer<typeof purposeSchema>;

/**
 * `/api/challenge` 请求体。`grant` 用途必须带设备承诺 `commitment`（见 `grantCommitmentMessage`）：
 * 设备锁定环境公钥（pin）后先生成随机数并交出承诺，环境才发挑战；兑换时揭示的随机数与设备钥必须对得上承诺，
 * 这样看到挑战之后，中间人再换设备钥或随机数去碰核对码都会被拒。
 */
export const challengeRequestSchema: z.ZodUnion<
  [
    z.ZodObject<{ purpose: z.ZodLiteral<"grant">; commitment: z.ZodString }>,
    z.ZodObject<{ purpose: z.ZodEnum<{ [P in Exclude<ProofPurpose, "grant">]: P }> }>,
  ]
> = z.union([
  z.object({ purpose: z.literal("grant"), commitment: token }),
  z.object({ purpose: purposeSchema.exclude(["grant"]) }),
]);
export type ChallengeRequest = z.infer<typeof challengeRequestSchema>;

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
 * 设备承诺的原文：设备公钥坐标与设备在锁定 pin 之后生成的 32 字节随机数（base64url）。
 * 承诺值是它的 SHA-256（base64url），取 grant 挑战时交给环境。
 */
export function grantCommitmentMessage(deviceKey: DeviceProof["key"], nonce: string): string {
  return `Herdbeat verification commitment v2\n${deviceKey.x}\n${deviceKey.y}\n${nonce}`;
}

/**
 * VerificationCode（SAS）的输入：环境公钥（raw P-256 base64url，即设备用来核对隧道问候的 pin）、
 * 设备公钥坐标、环境在收到承诺后才签发的 grant 挑战，以及设备揭示的承诺随机数。
 * 双方各自用自己看到的值计算；中间人替换了环境公钥或设备公钥，两侧的码就对不上。
 * 挑战发出前设备钥与随机数已被承诺钉住，设备揭示随机数前中间人也已给出自己的挑战，
 * 所以哪一侧都没法在看到对方输入后再换值碰码，只能 2^-40 碰运气。
 */
export function verificationCodeMessage(
  environmentKey: string,
  deviceKey: DeviceProof["key"],
  challenge: string,
  nonce: string,
): string {
  return `Herdbeat verification code v2\n${environmentKey}\n${deviceKey.x}\n${deviceKey.y}\n${challenge}\n${nonce}`;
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

// ---- AddDeviceTicket：环境本机签发、扫码兑换的一次性凭据（「添加手机」二维码）。----

/** 二维码 5 分钟内有效。 */
export const ADD_DEVICE_TICKET_LIFETIME_MS: number = 5 * 60 * 1000;

/**
 * `/api/ticket`：扫码的设备在端到端加密隧道里出示 AddDeviceTicket 与 `ticket` 用途的持钥证明。
 * 兑换等同已批准：不论 AccessPolicy，设备直接成为已确认的受信设备并拿到 AccessSession（200 `{ trusted: true }`）。
 * ticket 不存在、已用过或已过期 403 `invalid_ticket`；设备被本机撤销过 403 `device_revoked`（ticket 不消耗）。
 */
export const ticketRedemptionSchema: z.ZodObject<{
  challenge: z.ZodString;
  key: z.ZodObject<{
    kty: z.ZodLiteral<"EC">;
    crv: z.ZodLiteral<"P-256">;
    x: z.ZodString;
    y: z.ZodString;
  }>;
  signature: z.ZodString;
  ticket: z.ZodString;
  device: z.ZodOptional<typeof deviceLabelSchema>;
}> = proofSchema.extend({ ticket: token, device: deviceLabelSchema.optional() });
export type TicketRedemption = z.infer<typeof ticketRedemptionSchema>;
export type TicketRejection = "invalid_ticket" | "device_revoked";

/** 环境本机查看自己签出的 ticket：等待扫码、已被某台设备兑换、或已过期（含被作废）。 */
export const ticketStatusSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{ state: z.ZodLiteral<"waiting">; expiresAt: z.ZodNumber }>,
    z.ZodObject<{
      state: z.ZodLiteral<"redeemed">;
      device: z.ZodObject<{
        name: z.ZodNullable<z.ZodString>;
        kind: z.ZodNullable<typeof deviceKindSchema>;
      }>;
    }>,
    z.ZodObject<{ state: z.ZodLiteral<"expired"> }>,
  ],
  "state"
> = z.discriminatedUnion("state", [
  z.object({ state: z.literal("waiting"), expiresAt: z.number().int() }),
  z.object({
    state: z.literal("redeemed"),
    device: z.object({ name: z.string().nullable(), kind: deviceKindSchema.nullable() }),
  }),
  z.object({ state: z.literal("expired") }),
]);
export type TicketStatus = z.infer<typeof ticketStatusSchema>;

/**
 * 添加设备二维码的内容：服务、环境、环境公钥指纹（`environmentKeyFingerprint`）、AddDeviceTicket、
 * 一次性账号登录交接凭据，以及给扫码方确认页显示的账号名、登录方式、电脑名和账号里的电脑数。
 * 显示字段只用于让用户辨认「是不是我的电脑」，不参与任何信任判断。
 */
export const addDeviceCodeSchema: z.ZodObject<{
  service: z.ZodString;
  environmentId: z.ZodString;
  fingerprint: z.ZodString;
  ticket: z.ZodString;
  login: z.ZodString;
  account: z.ZodString;
  provider: z.ZodOptional<z.ZodEnum<{ github: "github"; google: "google"; apple: "apple" }>>;
  computer: z.ZodString;
  computers: z.ZodOptional<z.ZodNumber>;
}> = z.object({
  service: z.string().refine((value) => readRelayOrigin(value)?.origin === value),
  environmentId: z.string().refine(isRelayId),
  fingerprint: token,
  ticket: token,
  login: token,
  account: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  provider: accountProviderSchema.optional(),
  computer: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  computers: z.number().int().positive().max(999).optional(),
});
export type AddDeviceCode = z.infer<typeof addDeviceCodeSchema>;

/** 二维码里的深链主机名：`herdbeat://add?…`。 */
const ADD_DEVICE_HOST = "add";

/** 二维码内容：`herdbeat://add?s=&e=&k=&t=&l=&a=&p=&c=&n=`（短参数名让二维码更稀疏、好扫）。 */
export function addDeviceLink(code: AddDeviceCode): string {
  const params = new URLSearchParams({
    s: code.service,
    e: code.environmentId,
    k: code.fingerprint,
    t: code.ticket,
    l: code.login,
    a: code.account,
  });
  if (code.provider) params.set("p", code.provider);
  params.set("c", code.computer);
  if (code.computers !== undefined) params.set("n", String(code.computers));
  return `${MOBILE_SCHEME}://${ADD_DEVICE_HOST}?${params.toString()}`;
}

/** 读扫到的二维码或深链；不是添加设备链接或字段不合法时返回 undefined。 */
export function readAddDeviceLink(link: string): AddDeviceCode | undefined {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return;
  }
  if (url.protocol !== `${MOBILE_SCHEME}:` || url.hostname !== ADD_DEVICE_HOST) return;
  const read = (name: string) => url.searchParams.get(name) ?? undefined;
  const computers = read("n");
  const parsed = addDeviceCodeSchema.safeParse({
    service: read("s"),
    environmentId: read("e"),
    fingerprint: read("k"),
    ticket: read("t"),
    login: read("l"),
    account: read("a"),
    provider: read("p"),
    computer: read("c"),
    computers: computers === undefined ? undefined : Number(computers),
  });
  return parsed.success ? parsed.data : undefined;
}

function decodeBase64url(value: string): Uint8Array {
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function encodeBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * 环境公钥指纹：raw P-256 公钥（pin 的 base64url 解码）的 SHA-256，base64url。
 * 哈希由调用方提供（环境 node:crypto，手机 noble），本函数保持纯函数。
 */
export async function environmentKeyFingerprint(
  pin: string,
  sha256: (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>,
): Promise<string> {
  return encodeBase64url(await sha256(decodeBase64url(pin)));
}
