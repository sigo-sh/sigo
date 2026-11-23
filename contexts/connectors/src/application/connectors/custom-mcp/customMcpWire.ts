import { z } from "zod";

import { CONNECT_CLIENTS } from "../../../domain/connections/connectionDraft";
import {
  CUSTOM_MCP_AUTHS,
  CUSTOM_MCP_KEY_MAX,
  CUSTOM_MCP_LEVELS,
  CUSTOM_MCP_NOTE_MAX,
  CUSTOM_MCP_SLUG_MAX,
  CUSTOM_MCP_URL_MAX,
} from "../../../domain/connectors/custom-mcp/customMcp";
import { CUSTOM_MCP_LISTED_TOOLS_MAX } from "../../../domain/connectors/custom-mcp/customMcpReview";

// 自加 MCP 端点的请求体（SIGLA-2405）：形状在路由入口校验（`VALIDATION_ERROR`），语义（URL 规则、header 名、slug 是否被占、叠加层是否
// 合规）在 `CustomMcpService` 里判、回具体失败码。

const ToolSettingsSchema = z
  .record(
    z.string().min(1).max(256),
    z.strictObject({
      enabled: z.boolean().optional(),
      level: z.enum(CUSTOM_MCP_LEVELS).optional(),
    }),
  )
  .refine((record) => Object.keys(record).length <= CUSTOM_MCP_LISTED_TOOLS_MAX);

const ProbeShape = {
  url: z.string().min(1).max(CUSTOM_MCP_URL_MAX),
  auth: z.enum(CUSTOM_MCP_AUTHS),
  header: z.string().max(64).optional(),
  key: z.string().max(CUSTOM_MCP_KEY_MAX).optional(),
  // `oauth2`（SIGLA-2406）：授权草稿与完成码（ADR-0302）
  draftId: z.string().min(1).max(64).optional(),
  completionCode: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
};

export const CustomMcpAuthorizeRequestSchema = z.strictObject({
  url: z.string().min(1).max(CUSTOM_MCP_URL_MAX),
  client: z.enum(CONNECT_CLIENTS),
});

export const CustomMcpProbeRequestSchema = z.strictObject(ProbeShape);

export const CustomMcpSaveRequestSchema = z.strictObject({
  ...ProbeShape,
  slug: z.string().min(1).max(CUSTOM_MCP_SLUG_MAX),
  ownerNote: z.string().max(CUSTOM_MCP_NOTE_MAX * 4),
  snapshotHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  tools: ToolSettingsSchema,
});

export const CustomMcpOverlayRequestSchema = z.strictObject({
  ownerNote: z
    .string()
    .max(CUSTOM_MCP_NOTE_MAX * 4)
    .optional(),
  tools: ToolSettingsSchema,
});

export const CustomMcpRefreezeRequestSchema = z.strictObject({
  snapshotHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  tools: ToolSettingsSchema,
});

export const CustomMcpKeepRequestSchema = z.strictObject({
  connectionIds: z.array(z.string().regex(/^[0-9a-f-]{36}$/)).max(50),
});
