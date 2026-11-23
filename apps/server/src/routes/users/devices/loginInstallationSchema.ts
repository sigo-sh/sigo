import { z } from "zod";

const label = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const loginInstallationSchema = z.strictObject({
  installationId: z.uuidv4(),
  name: label,
  platform: z.enum(["ios", "android"]),
  system: label,
});
