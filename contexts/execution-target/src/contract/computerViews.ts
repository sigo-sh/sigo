import { z } from "zod";

export const computerSettingsViewSchema = z.object({
  status: z.enum(["running", "idle", "none"]),
  lastResetAt: z.string().nullable(),
  lastResetBy: z.enum(["mobile", "web", "desktop"]).nullable(),
  bannedAt: z.string().nullable(),
});
