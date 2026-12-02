import { z } from "zod";

export const TERMINAL_IMAGE_PASTE_PATH = "/api/terminal/image-paste";
// herdr-core 0.1.22 的单文件上限。每片编码后仍低于桌面协议的 64 KiB 请求上限。
export const MAX_TERMINAL_IMAGE_BYTES: number = 8 * 1024 * 1024;
export const TERMINAL_IMAGE_CHUNK_BYTES: number = 32 * 1024;
export const TERMINAL_IMAGE_MACHINE_PUT_TIMEOUT_MS: number = 30_000;
export const terminalImageTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const terminalImageTypeSchema: z.ZodEnum<{
  [Type in (typeof terminalImageTypes)[number]]: Type;
}> = z.enum(terminalImageTypes);
export type TerminalImageType = z.infer<typeof terminalImageTypeSchema>;

export const terminalImageWriteSchema: z.ZodObject<{
  result: z.ZodEnum<{ written: "written"; unsent: "unsent"; unknown: "unknown" }>;
}> = z.object({ result: z.enum(["written", "unsent", "unknown"]) });
