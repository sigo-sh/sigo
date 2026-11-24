import {
  inboxRequestSchema,
  inboxResolutionSchema,
  terminalReferenceSchema,
} from "@herdbeat/terminals/contract";
import { z } from "zod";

export const pushRegistrationSchema = z.object({
  registration: z.uuid(),
  encryptionKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  token: z
    .string()
    .max(256)
    .regex(/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/),
});
export type PushRegistration = z.infer<typeof pushRegistrationSchema>;

export const pushEnvelopeSchema = z.object({
  registration: z.uuid(),
  sealed: z.base64().min(40).max(1024),
});

export function pushAssociatedData(registration: string) {
  return `Herdbeat push v1\n${registration}`;
}

export const pushTargetSchema = z.object({ deliveryId: z.uuid() });
export const inboxTargetSchema = z.union([
  pushTargetSchema,
  z.object({ request: inboxRequestSchema }),
  z.object({ terminal: terminalReferenceSchema }),
]);
export type InboxTarget = z.infer<typeof inboxTargetSchema>;

export const deliverySchema = z.object({
  state: z.enum([
    "pending",
    "submitted",
    "provider_accepted",
    "failed",
    "unknown",
  ]),
  readAt: z.number().int().nullable(),
  handledAt: z.number().int().nullable(),
});
export const inboxOpenResponseSchema = inboxResolutionSchema.and(
  z.object({ delivery: deliverySchema.optional() }),
);
