import { z } from "zod";

// 设备持钥证明的线上形状：挑战、用途、设备公钥与签名，以及设备自报的名称与类型。

export const token: z.ZodString = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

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

export function proofMessage(purpose: ProofPurpose, challenge: string): string {
  return `Herdbeat device proof v1\n${purpose}\n${challenge}`;
}
