import { z } from "zod";

// apps/bot「连接」页（ADR-0289 / ADR-0295）与自加远端 MCP（ADR-0293）的响应视图（ADR-0319，SIG-228）。由 TS 编译器从领域类型生成后
// 各存一份（契约不能 import domain）：`contractConformance.test.ts` 在 tsc 层双向守同形。响应宽进。

/** 自加 MCP 复核页的一行 tool（快照 + 所有者叠加层；`change` 只在刷新 diff 里有）。 */
export const customMcpToolViewSchema = z.object({
  remoteName: z.string(),
  name: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  readOnlyHint: z.boolean(),
  urlParams: z.boolean(),
  moneyLocked: z.boolean(),
  oversized: z.boolean(),
  enabled: z.boolean(),
  level: z.enum(["read", "send", "own"]),
  change: z.exactOptional(z.enum(["new", "changed", "unchanged"])),
});

export const connectionViewSchema = z.object({
  connectionId: z.string(),
  connectorId: z.string(),
  title: z.string(),
  alias: z.string(),
  externalAccount: z.string().nullable(),
  status: z.enum(["active", "needs_reauth", "disconnected"]),
  builtin: z.boolean(),
  writable: z.boolean(),
  writeAuthorized: z.boolean(),
  needsNoTrainingModel: z.boolean(),
  grants: z.array(
    z.object({
      botId: z.string(),
      level: z.enum(["off", "read", "write"]),
      writeMode: z.enum(["ask", "auto_own"]),
    }),
  ),
  files: z
    .array(
      z.object({
        fileId: z.string(),
        name: z.string(),
        kind: z.enum(["doc", "sheet", "other"]),
        source: z.enum(["picked", "created"]),
        shared: z.boolean(),
      }),
    )
    .nullable(),
});

export const grantNeedsAuthorizationViewSchema = z.object({
  draftId: z.string(),
  authorizeUrl: z.string(),
});

export const connectorCatalogEntryViewSchema = z.object({
  connectorId: z.string(),
  title: z.string(),
  provider: z.string(),
  method: z.enum(["oauth", "link"]),
  connected: z.number(),
  limit: z.number(),
});

export const linkConnectionViewSchema = z.object({
  draftId: z.string(),
  linkUrl: z.string(),
  expiresAt: z.string(),
  completionCode: z.string(),
});

export const authorizeConnectionViewSchema = z.object({
  draftId: z.string(),
  authorizeUrl: z.string(),
});

export const connectionDraftViewSchema = z.object({
  draftId: z.string(),
  connectorId: z.string(),
  status: z.enum(["active", "pending", "confirming", "failed", "expired"]),
  connectionId: z.string().nullable(),
  reconnected: z.boolean(),
  failure: z.enum(["denied", "error", "account_mismatch", "limit", "account_taken"]).nullable(),
  externalAccount: z.string().nullable(),
  alias: z.string().nullable(),
});

export const customMcpServerViewSchema = z.object({
  connectionId: z.string(),
  slug: z.string(),
  origin: z.string(),
  auth: z.enum(["none", "api_key", "oauth2"]),
  authOrigin: z.string().nullable(),
  pendingAuthOrigin: z.string().nullable(),
  ownerNote: z.string(),
  status: z.enum(["active", "needs_review"]),
  planLimited: z.boolean(),
  maxEnabledTools: z.number(),
  tools: z.array(customMcpToolViewSchema),
});

export const customMcpServersViewSchema = z.object({
  used: z.number(),
  max: z.number().nullable(),
  servers: z.array(
    z.object({
      connectionId: z.string(),
      slug: z.string(),
      origin: z.string(),
      status: z.enum(["active", "needs_review"]),
      planLimited: z.boolean(),
      keep: z.boolean(),
      createdAt: z.string(),
    }),
  ),
});

export const customMcpProbeViewSchema = z.object({
  origin: z.string(),
  authOrigin: z.string().nullable(),
  suggestedSlug: z.string(),
  snapshotHash: z.string(),
  tools: z.array(customMcpToolViewSchema),
  maxEnabledTools: z.number(),
});

export const customMcpRefreshViewSchema = z.object({
  snapshotHash: z.string(),
  authOriginChange: z.object({ from: z.string().nullable(), to: z.string() }).nullable(),
  tools: z.array(customMcpToolViewSchema),
  removed: z.array(z.object({ remoteName: z.string(), name: z.string() })),
  maxEnabledTools: z.number(),
});
