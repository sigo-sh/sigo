import { z } from "zod";

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const challengeResponseSchema = z.object({ challenge: token });

export const purposeSchema = z.enum([
  "pair",
  "connect",
  "directory",
  "observe",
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

export function proofMessage(purpose: ProofPurpose, challenge: string): string {
  return `Herdbeat device proof v1\n${purpose}\n${challenge}`;
}
