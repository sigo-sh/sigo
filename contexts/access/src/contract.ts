import { z } from "zod";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const challengeResponseSchema = z.object({ challenge: token });

export const purposeSchema = z.enum([
  "pair",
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

export const proofSchema = z.object({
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
export const pairingSchema = proofSchema.extend({ invitation: z.string() });
const deviceIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const trustedDevicesSchema = z.object({
  currentDeviceId: deviceIdSchema,
  deviceIds: z.array(deviceIdSchema),
});
export type TrustedDevices = z.infer<typeof trustedDevicesSchema>;
export const revokeDeviceSchema = proofSchema.extend({
  deviceId: deviceIdSchema,
});

export function proofMessage(purpose: ProofPurpose, challenge: string): string {
  return `Herdbeat device proof v1\n${purpose}\n${challenge}`;
}
