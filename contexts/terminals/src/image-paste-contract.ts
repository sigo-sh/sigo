import { z } from "zod";

export const TERMINAL_IMAGE_PASTE_PATH = "/api/terminal/image-paste";
// herdr-core 0.1.22 的单文件上限。每片编码后仍低于桌面协议的 64 KiB 请求上限。
export const MAX_TERMINAL_IMAGE_BYTES: number = 8 * 1024 * 1024;
export const TERMINAL_IMAGE_CHUNK_BYTES: number = 32 * 1024;
export const TERMINAL_IMAGE_REQUEST_BYTES: number = 48 * 1024;
export const TERMINAL_IMAGE_MACHINE_PUT_TIMEOUT_MS: number = 30_000;
export const TERMINAL_IMAGE_WRITE_TIMEOUT_MS: number = 5_000;
// 给格式校验及 HTTP 回执留出余量，分块请求仍用普通超时。
export const TERMINAL_IMAGE_HTTP_FINISH_TIMEOUT_MS: number =
  TERMINAL_IMAGE_MACHINE_PUT_TIMEOUT_MS + TERMINAL_IMAGE_WRITE_TIMEOUT_MS + 5_000;
export const terminalImageTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const terminalImageTypeSchema: z.ZodEnum<{
  [Type in (typeof terminalImageTypes)[number]]: Type;
}> = z.enum(terminalImageTypes);
export type TerminalImageType = z.infer<typeof terminalImageTypeSchema>;

const transfer = z.object({ transfer: z.uuid() });
const data = z
  .base64()
  .min(4)
  .max(4 * Math.ceil(TERMINAL_IMAGE_CHUNK_BYTES / 3));
type ImageUpload =
  | {
      kind: "begin";
      transfer: string;
      streamId: string;
      generation: string;
      visibilityRevision: number;
      attachment?: string | undefined;
      type: TerminalImageType;
      bytes: number;
      data: string;
    }
  | { kind: "chunk"; transfer: string; offset: number; data: string }
  | { kind: "finish"; transfer: string; bracketed: boolean; grid: { cols: number; rows: number } }
  | { kind: "cancel"; transfer: string };

export const terminalImageUploadSchema: z.ZodType<ImageUpload> = z.discriminatedUnion("kind", [
  transfer.extend({
    kind: z.literal("begin"),
    streamId: z.uuid(),
    generation: z.uuid(),
    visibilityRevision: z.number().int().nonnegative(),
    attachment: z.base64url().min(1).max(2048).optional(),
    type: terminalImageTypeSchema,
    bytes: z.number().int().positive().max(MAX_TERMINAL_IMAGE_BYTES),
    data,
  }),
  transfer.extend({
    kind: z.literal("chunk"),
    offset: z.number().int().positive().max(MAX_TERMINAL_IMAGE_BYTES),
    data,
  }),
  transfer.extend({
    kind: z.literal("finish"),
    bracketed: z.boolean(),
    grid: z.object({
      cols: z.number().int().min(2).max(65535),
      rows: z.number().int().min(2).max(65535),
    }),
  }),
  transfer.extend({ kind: z.literal("cancel") }),
]);

export const terminalImageWriteSchema: z.ZodObject<{
  result: z.ZodEnum<{ written: "written"; unsent: "unsent"; unknown: "unknown" }>;
}> = z.object({ result: z.enum(["written", "unsent", "unknown"]) });
