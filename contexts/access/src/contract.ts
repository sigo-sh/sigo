import { z } from "zod";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const challengeResponseSchema: z.ZodObject<{
  challenge: z.ZodString;
}> = z.object({ challenge: token });

export const purposeSchema: z.ZodEnum<{
  pair: "pair";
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
