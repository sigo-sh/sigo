import { z } from "zod";

export const TERMINAL_IMAGE_PASTE_PATH = "/api/terminal/image-paste";
// herdr-core 0.1.22 的单文件上限。每片编码后仍低于桌面协议的 64 KiB 请求上限。
export const MAX_TERMINAL_IMAGE_BYTES: number = 8 * 1024 * 1024;
export const TERMINAL_IMAGE_CHUNK_BYTES: number = 32 * 1024;
export const TERMINAL_IMAGE_REQUEST_BYTES: number = 48 * 1024;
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
      type: TerminalImageType;
      bytes: number;
      data: string;
    }
  | { kind: "chunk"; transfer: string; offset: number; data: string }
  | { kind: "finish" | "cancel"; transfer: string };

export const terminalImageUploadSchema: z.ZodType<ImageUpload> = z.discriminatedUnion("kind", [
  transfer.extend({
    kind: z.literal("begin"),
    streamId: z.uuid(),
    generation: z.uuid(),
    visibilityRevision: z.number().int().nonnegative(),
    type: terminalImageTypeSchema,
    bytes: z.number().int().positive().max(MAX_TERMINAL_IMAGE_BYTES),
    data,
  }),
  transfer.extend({
    kind: z.literal("chunk"),
    offset: z.number().int().positive().max(MAX_TERMINAL_IMAGE_BYTES),
    data,
  }),
  transfer.extend({ kind: z.literal("finish") }),
  transfer.extend({ kind: z.literal("cancel") }),
]);

export const terminalImageReceiptSchema: z.ZodObject<{
  path: z.ZodString;
  platform: z.ZodEnum<{ posix: "posix"; windows: "windows" }>;
}> = z.object({
  path: z
    .string()
    .min(1)
    .max(4096)
    .regex(/^[^\p{Cc}]+$/u),
  platform: z.enum(["posix", "windows"]),
});
