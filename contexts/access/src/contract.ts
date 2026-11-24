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
/**
 * `/api/grant`：设备在端到端加密隧道里出示中继代签的 BootstrapGrant，连同 `grant` 用途的持钥证明。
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
}> = proofSchema.extend({ grant: z.string().max(4096) });
export type GrantRedemption = z.infer<typeof grantRedemptionSchema>;
export type GrantRejection = "invalid_grant" | "device_revoked" | "service_unavailable";
const deviceIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const trustedDevicesSchema: z.ZodObject<{
  currentDeviceId: z.ZodString;
  deviceIds: z.ZodArray<z.ZodString>;
}> = z.object({
  currentDeviceId: deviceIdSchema,
  deviceIds: z.array(deviceIdSchema),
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

export function proofMessage(purpose: ProofPurpose, challenge: string): string {
  return `Herdbeat device proof v1\n${purpose}\n${challenge}`;
}
