import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { z } from "zod";

export interface DirectAttachment {
  socket: string;
  coreId: string;
  address: string;
  pid: number;
  createdMs: number;
}

const attachment = z.strictObject({
  socket: z.string().min(1).max(512),
  coreId: z.string().min(1).max(256),
  address: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => !value.includes("/")),
  pid: z.number().int().positive(),
  createdMs: z.number().int().nonnegative(),
  scope: z.string().max(256),
});
const PURPOSE = Buffer.from("sigo-local-host-attachment-v1");

export function sealHostAttachment(route: DirectAttachment, secret: string, scope: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(secret, "base64url"), nonce);
  cipher.setAAD(PURPOSE);
  const payload = Buffer.concat([
    cipher.update(JSON.stringify({ ...route, scope })),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), payload]).toString("base64url");
}

export function openHostAttachment(
  proof: string,
  secret: string,
  scope: string,
): DirectAttachment | undefined {
  try {
    const wire = Buffer.from(proof, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(secret, "base64url"),
      wire.subarray(0, 12),
    );
    decipher.setAAD(PURPOSE);
    decipher.setAuthTag(wire.subarray(12, 28));
    const payload: unknown = JSON.parse(
      Buffer.concat([decipher.update(wire.subarray(28)), decipher.final()]).toString(),
    );
    const parsed = attachment.safeParse(payload);
    if (parsed.success && parsed.data.scope === scope) return parsed.data;
  } catch {
    // 无法解封的附着凭据作废。
  }
}
