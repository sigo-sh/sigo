import { z } from "zod";

// 「连接」页与自加 MCP 写入口的调用方入参（ADR-0319 §4：客户端输入严格）。由 TS 编译器从 domain 请求 schema 的 `z.input` 生成；
// id 形状、白名单 Origin、URL 可达性等业务规则由 domain schema / DO 判。

/** 每个 tool 的叠加层（开关 + 级别），按远端 tool 名。 */
export const toolOverlayInputSchema = z.record(
  z.string(),
  z.strictObject({
    enabled: z.boolean().optional(),
    level: z.enum(["read", "send", "own"]).optional(),
  }),
);

export const authorizeConnectionInputSchema = z.strictObject({
  bots: z.array(z.string()),
  client: z.enum(["web", "mobile", "desktop"]),
  connection: z.string().optional(),
});

export const confirmConnectionInputSchema = z.strictObject({
  code: z.string(),
  alias: z.string().optional(),
});

export const linkConnectionInputSchema = z.strictObject({
  bots: z.array(z.string()),
  client: z.enum(["web", "mobile", "desktop"]),
});

export const renameConnectionInputSchema = z.strictObject({
  alias: z.string(),
});

export const reviewConnectionDraftInputSchema = z.strictObject({
  code: z.string(),
});

export const setConnectionGrantInputSchema = z.strictObject({
  level: z.enum(["off", "read", "write"]),
  writeMode: z.enum(["ask", "auto_own"]).optional(),
  client: z.enum(["web", "mobile", "desktop"]).optional(),
});

export const startDrivePickerInputSchema = z.strictObject({
  client: z.enum(["web", "mobile", "desktop"]),
});

export const customMcpAuthorizeInputSchema = z.strictObject({
  url: z.string(),
  client: z.enum(["web", "mobile", "desktop"]),
});

export const customMcpKeepInputSchema = z.strictObject({
  connectionIds: z.array(z.string()),
});

export const customMcpOverlayInputSchema = z.strictObject({
  tools: toolOverlayInputSchema,
  ownerNote: z.string().optional(),
});

export const customMcpProbeInputSchema = z.strictObject({
  url: z.string(),
  auth: z.enum(["none", "api_key", "oauth2"]),
  header: z.string().optional(),
  key: z.string().optional(),
  draftId: z.string().optional(),
  completionCode: z.string().optional(),
});

export const customMcpRefreezeInputSchema = z.strictObject({
  snapshotHash: z.string(),
  tools: toolOverlayInputSchema,
});

export const customMcpSaveInputSchema = z.strictObject({
  slug: z.string(),
  ownerNote: z.string(),
  snapshotHash: z.string(),
  tools: toolOverlayInputSchema,
  url: z.string(),
  auth: z.enum(["none", "api_key", "oauth2"]),
  header: z.string().optional(),
  key: z.string().optional(),
  draftId: z.string().optional(),
  completionCode: z.string().optional(),
});
