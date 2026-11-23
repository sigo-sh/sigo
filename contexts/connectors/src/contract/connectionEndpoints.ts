import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { API_BASE } from "./base";
import {
  authorizeConnectionInputSchema,
  confirmConnectionInputSchema,
  customMcpAuthorizeInputSchema,
  customMcpKeepInputSchema,
  customMcpOverlayInputSchema,
  customMcpProbeInputSchema,
  customMcpRefreezeInputSchema,
  customMcpSaveInputSchema,
  linkConnectionInputSchema,
  renameConnectionInputSchema,
  reviewConnectionDraftInputSchema,
  setConnectionGrantInputSchema,
  startDrivePickerInputSchema,
} from "./connectionInputs";
import {
  authorizeConnectionViewSchema,
  connectionDraftViewSchema,
  connectionViewSchema,
  connectorCatalogEntryViewSchema,
  customMcpProbeViewSchema,
  customMcpRefreshViewSchema,
  customMcpServersViewSchema,
  customMcpServerViewSchema,
  linkConnectionViewSchema,
} from "./connectionViews";

/**
 * 「连接」页（SIGLA-2390 / SIGLA-2393，ADR-0295）：所有者的连接与按 bot 授予、授权交接（含待确认与完成码）、改名、断开、Drive 添加
 * 文件；自加远端 MCP（SIGLA-2405，ADR-0293）。挂在 `/v1`，连接与 bot 恒属会话所属所有者：路径里的 id 只在该所有者 DO 里查，查不到一律
 * 404。web 发起端的完成码只交回白名单 Origin（`Origin` 头是传输关注点，不进描述符；不在白名单 → 400 `ORIGIN_NOT_ALLOWED`）。
 * 自加 MCP 的失败体是 `{ error, max? }`（小写码）：400 不合规 / 404 / 409 `plan_limit`·`slug_taken`·`snapshot_changed` /
 * 422 连不上或没有 tool。
 */

const CONNECTION_ID = "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f";

const DRAFT_ID = "6d7e8f9a-0b1c-4d2e-9f3a-4b5c6d7e8f9a";

const BOT_ID = "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b";

const T = "2026-11-20T00:00:00.000Z";

const EXAMPLE_DRAFT = {
  draftId: DRAFT_ID,
  connectorId: "google_calendar",
  status: "pending",
  connectionId: null,
  reconnected: false,
  failure: null,
  externalAccount: null,
  alias: null,
} satisfies z.input<typeof connectionDraftViewSchema>;

const EXAMPLE_TOOL = {
  remoteName: "search",
  name: "search",
  description: "Search the docs.",
  inputSchema: { type: "object" },
  readOnlyHint: true,
  urlParams: false,
  moneyLocked: false,
  oversized: false,
  enabled: true,
  level: "read",
} as const;

const EXAMPLE_MCP_SERVER = {
  connectionId: CONNECTION_ID,
  slug: "docs",
  origin: "https://mcp.example.com",
  auth: "none",
  authOrigin: null,
  pendingAuthOrigin: null,
  ownerNote: "",
  status: "active",
  planLimited: false,
  maxEnabledTools: 40,
  tools: [EXAMPLE_TOOL],
} satisfies z.input<typeof customMcpServerViewSchema>;

/** 连接 id（内置 `hl` 或 UUID）、connector id、草稿 id、bot id、Drive 文件 id：形状由 handler 判，不合 = 404。 */
const pathId = z.string();

const CUSTOM_MCP_ERRORS = [
  "invalid_url",
  "not_https",
  "port_not_allowed",
  "credentials_in_url",
  "fragment_not_allowed",
  "host_not_allowed",
  "too_long",
  "invalid_auth",
  "unreachable",
  "no_tools",
  "plan_limit",
  "invalid_slug",
  "slug_taken",
  "invalid_note",
  "snapshot_changed",
  "authorization_required",
  "auth_server_invalid",
  "unknown_tool",
  "money_locked",
  "oversized",
  "too_many_enabled",
  "not_found",
] as const;

export const EXAMPLE_CONNECTION_VIEW = {
  connectionId: "hl",
  connectorId: "hl",
  title: "Hyperliquid",
  alias: "Hyperliquid",
  externalAccount: null,
  status: "active",
  builtin: true,
  writable: true,
  writeAuthorized: true,
  needsNoTrainingModel: false,
  grants: [{ botId: BOT_ID, level: "read", writeMode: "ask" }],
  files: null,
} satisfies z.input<typeof connectionViewSchema>;

/** Add 段：本环境 OAuth 已配好、所有者还没连满的官方目录 connector（SIGLA-2391）。 */
export const connectorsEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/connectors`,
  request: z.strictObject({}),
  response: z.object({ connectors: z.array(connectorCatalogEntryViewSchema) }),
  errors: [],
  examples: [
    {
      name: "calendar",
      request: {},
      response: {
        connectors: [
          {
            connectorId: "google_calendar",
            title: "Google Calendar",
            provider: "google",
            method: "oauth",
            connected: 0,
            limit: 3,
          },
        ],
      },
    },
  ],
});

/** HL 恒第一，每个连接带所有者每个 bot 的授予。 */
export const connectionsEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/connections`,
  request: z.strictObject({}),
  response: z.object({ connections: z.array(connectionViewSchema) }),
  errors: [],
  examples: [
    { name: "hl only", request: {}, response: { connections: [EXAMPLE_CONNECTION_VIEW] } },
  ],
});

/**
 * 新加 OAuth 自加 MCP（SIGLA-2406，ADR-0293 §2）：发现授权服务器、建授权草稿。先于 `/connections/:connectorId/authorize` 注册
 *（`mcp` 会被它当成 connector id）。
 */
export const customMcpAuthorizeEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/mcp/authorize`,
  request: customMcpAuthorizeInputSchema,
  response: authorizeConnectionViewSchema,
  errors: [...CUSTOM_MCP_ERRORS, "connection_not_found", "ORIGIN_NOT_ALLOWED"],
  examples: [
    {
      name: "start",
      request: { url: "https://mcp.example.com/mcp", client: "mobile" },
      response: { draftId: DRAFT_ID, authorizeUrl: "https://auth.example.com/authorize" },
    },
  ],
});

/** 建草稿、拿授权 URL（ADR-0289 §4 / ADR-0295 §5）；给 `connection` 即重新授权该连接（Reconnect）。 */
export const authorizeConnectionEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/:connectorId/authorize`,
  request: authorizeConnectionInputSchema.extend({ connectorId: pathId }),
  response: authorizeConnectionViewSchema,
  errors: [
    "CONNECTOR_UNAVAILABLE",
    "BOT_NOT_FOUND",
    "CONNECTION_NOT_FOUND",
    "CONNECTION_LIMIT",
    "ORIGIN_NOT_ALLOWED",
  ],
  examples: [
    {
      name: "new",
      request: { connectorId: "google_calendar", bots: [BOT_ID], client: "mobile" },
      response: { draftId: DRAFT_ID, authorizeUrl: "https://accounts.google.com/o/oauth2/auth" },
    },
  ],
});

/** 账号绑定类 connector（Telegram，ADR-0295 §7）：一次性 `t.me` 链接，结果照常经草稿得知。 */
export const linkConnectionEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/:connectorId/link`,
  request: linkConnectionInputSchema.extend({ connectorId: pathId }),
  response: linkConnectionViewSchema,
  errors: ["CONNECTOR_UNAVAILABLE", "BOT_NOT_FOUND", "CONNECTION_LIMIT"],
  examples: [
    {
      name: "telegram",
      request: { connectorId: "telegram", bots: [BOT_ID], client: "mobile" },
      response: {
        draftId: DRAFT_ID,
        linkUrl: "https://t.me/sigla_bot?start=token",
        expiresAt: T,
        completionCode: "123456",
      },
    },
  ],
});

/** 草稿结果（ADR-0295 §6）。 */
export const connectionDraftEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/connections/drafts/:draftId`,
  request: z.strictObject({ draftId: pathId }),
  response: z.object({ draft: connectionDraftViewSchema }),
  errors: ["DRAFT_NOT_FOUND"],
  examples: [
    { name: "pending", request: { draftId: DRAFT_ID }, response: { draft: EXAMPLE_DRAFT } },
  ],
});

/** 取消还在等 / 待确认的草稿。 */
export const cancelConnectionDraftEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${API_BASE}/connections/drafts/:draftId`,
  request: z.strictObject({ draftId: pathId }),
  response: z.undefined(),
  status: 204,
  errors: ["DRAFT_NOT_FOUND"],
  examples: [{ name: "cancel", request: { draftId: DRAFT_ID }, response: undefined }],
});

/** 带完成码看待确认的外部账号与默认别名（ADR-0302）。完成码不对 / 草稿不是待确认 → 404（不区分）。 */
export const reviewConnectionDraftEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/drafts/:draftId/review`,
  request: reviewConnectionDraftInputSchema.extend({ draftId: pathId }),
  response: z.object({ draft: connectionDraftViewSchema }),
  errors: ["DRAFT_NOT_FOUND"],
  examples: [
    {
      name: "confirming",
      request: { draftId: DRAFT_ID, code: "123456" },
      response: {
        draft: {
          ...EXAMPLE_DRAFT,
          status: "confirming",
          externalAccount: "me@example.com",
          alias: "Work",
        },
      },
    },
  ],
});

/** 确认新连接；别名不给即默认别名。别名被占 → 409 `ALIAS_TAKEN`（草稿不动）。 */
export const confirmConnectionDraftEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/drafts/:draftId/confirm`,
  request: confirmConnectionInputSchema.extend({ draftId: pathId }),
  response: z.object({ draft: connectionDraftViewSchema }),
  errors: ["DRAFT_NOT_FOUND", "ALIAS_TAKEN", "ALIAS_INVALID"],
  examples: [
    {
      name: "confirm",
      request: { draftId: DRAFT_ID, code: "123456", alias: "Work" },
      response: { draft: { ...EXAMPLE_DRAFT, status: "active", connectionId: CONNECTION_ID } },
    },
  ],
});

/** 自加 MCP 列表：已用 / 上限（`null` = 不限）/ 各服务器。 */
export const customMcpServersEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/connections/mcp`,
  request: z.strictObject({}),
  response: customMcpServersViewSchema,
  errors: [],
  examples: [{ name: "empty", request: {}, response: { used: 0, max: 3, servers: [] } }],
});

/** 探测：`initialize` + `tools/list`，回复核行与快照哈希（不落库）。 */
export const probeCustomMcpEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/mcp/probe`,
  request: customMcpProbeInputSchema,
  response: customMcpProbeViewSchema,
  errors: CUSTOM_MCP_ERRORS,
  examples: [
    {
      name: "no auth",
      request: { url: "https://mcp.example.com/mcp", auth: "none" },
      response: {
        origin: "https://mcp.example.com",
        authOrigin: null,
        suggestedSlug: "docs",
        snapshotHash: "hash",
        tools: [EXAMPLE_TOOL],
        maxEnabledTools: 40,
      },
    },
  ],
});

/** 保存即冻结（快照哈希对不上 → 409 `snapshot_changed`）。 */
export const saveCustomMcpEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/mcp`,
  request: customMcpSaveInputSchema,
  response: z.object({ connectionId: z.string() }),
  status: 201,
  errors: CUSTOM_MCP_ERRORS,
  examples: [
    {
      name: "save",
      request: {
        url: "https://mcp.example.com/mcp",
        auth: "none",
        slug: "docs",
        ownerNote: "",
        snapshotHash: "hash",
        tools: { search: { enabled: true, level: "read" } },
      },
      response: { connectionId: CONNECTION_ID },
    },
  ],
});

/** 降档后选保留哪几个（ADR-0298 §5）。 */
export const keepCustomMcpEndpoint = defineEndpoint({
  method: "PUT",
  path: `${API_BASE}/connections/mcp/keep`,
  request: customMcpKeepInputSchema,
  response: z.undefined(),
  status: 204,
  errors: CUSTOM_MCP_ERRORS,
  examples: [
    { name: "keep one", request: { connectionIds: [CONNECTION_ID] }, response: undefined },
  ],
});

/** 复核页；不是自加 MCP 的连接一律 404 `not_found`。 */
export const customMcpServerEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/connections/:connectionId/mcp`,
  request: z.strictObject({ connectionId: pathId }),
  response: customMcpServerViewSchema,
  errors: CUSTOM_MCP_ERRORS,
  examples: [
    { name: "review", request: { connectionId: CONNECTION_ID }, response: EXAMPLE_MCP_SERVER },
  ],
});

/** 改叠加层（所有者备注 / tool 开关与级别），不重新冻结。 */
export const updateCustomMcpEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${API_BASE}/connections/:connectionId/mcp`,
  request: customMcpOverlayInputSchema.extend({ connectionId: pathId }),
  response: customMcpServerViewSchema,
  errors: CUSTOM_MCP_ERRORS,
  examples: [
    {
      name: "disable a tool",
      request: { connectionId: CONNECTION_ID, tools: { search: { enabled: false } } },
      response: { ...EXAMPLE_MCP_SERVER, tools: [{ ...EXAMPLE_TOOL, enabled: false }] },
    },
  ],
});

/** 确认 diff 后重新冻结。 */
export const refreezeCustomMcpEndpoint = defineEndpoint({
  method: "PUT",
  path: `${API_BASE}/connections/:connectionId/mcp`,
  request: customMcpRefreezeInputSchema.extend({ connectionId: pathId }),
  response: customMcpServerViewSchema,
  errors: CUSTOM_MCP_ERRORS,
  examples: [
    {
      name: "refreeze",
      request: { connectionId: CONNECTION_ID, snapshotHash: "hash-2", tools: {} },
      response: EXAMPLE_MCP_SERVER,
    },
  ],
});

/** 刷新：重新 `tools/list` 出 diff（不落库）。 */
export const refreshCustomMcpEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/:connectionId/mcp/refresh`,
  request: z.strictObject({ connectionId: pathId }),
  response: customMcpRefreshViewSchema,
  errors: CUSTOM_MCP_ERRORS,
  examples: [
    {
      name: "unchanged",
      request: { connectionId: CONNECTION_ID },
      response: {
        snapshotHash: "hash",
        authOriginChange: null,
        tools: [{ ...EXAMPLE_TOOL, change: "unchanged" }],
        removed: [],
        maxEnabledTools: 40,
      },
    },
  ],
});

/** 改别名（ADR-0295 §4）。HL → 409 `BUILTIN_CONNECTION`；同 connector 内重名 → 409 `ALIAS_TAKEN`。 */
export const renameConnectionEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${API_BASE}/connections/:connectionId`,
  request: renameConnectionInputSchema.extend({ connectionId: pathId }),
  response: z.object({ connection: connectionViewSchema }),
  errors: ["CONNECTION_NOT_FOUND", "BUILTIN_CONNECTION", "ALIAS_TAKEN"],
  examples: [
    {
      name: "rename",
      request: { connectionId: CONNECTION_ID, alias: "Work" },
      response: {
        connection: {
          ...EXAMPLE_CONNECTION_VIEW,
          connectionId: CONNECTION_ID,
          connectorId: "google_calendar",
          builtin: false,
          alias: "Work",
        },
      },
    },
  ],
});

/** 断开（ADR-0289 §7 / ADR-0295 §8）。HL 不可断开 → 409 `BUILTIN_CONNECTION`。 */
export const disconnectConnectionEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${API_BASE}/connections/:connectionId`,
  request: z.strictObject({ connectionId: pathId }),
  response: z.undefined(),
  status: 204,
  errors: ["CONNECTION_NOT_FOUND", "BUILTIN_CONNECTION"],
  examples: [{ name: "disconnect", request: { connectionId: CONNECTION_ID }, response: undefined }],
});

/**
 * Google Drive「添加文件」（SIGLA-2401，ADR-0291 §3.3）：一次性 Picker 页地址（bot 域名下 `/v1/connect/drive-picker`，票据在 fragment，
 * 10 分钟）。发起端在系统浏览器里打开。连接不在 / 不是 Drive / 待重新授权 → 404；本环境没配 Picker → 404 `CONNECTOR_UNAVAILABLE`。
 */
export const startDrivePickerEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/connections/:connectionId/picker`,
  request: startDrivePickerInputSchema.extend({ connectionId: pathId }),
  response: z.object({ pickerUrl: z.string(), expiresAt: z.string() }),
  errors: ["CONNECTION_NOT_FOUND", "CONNECTOR_UNAVAILABLE"],
  examples: [
    {
      name: "picker",
      request: { connectionId: CONNECTION_ID, client: "web" },
      response: {
        pickerUrl: "https://bot.testnet.sigla.pro/v1/connect/drive-picker#ticket",
        expiresAt: T,
      },
    },
  ],
});

/** 把文件移出 bot 的视野（Drive 上的文件不动，SIGLA-2401）。 */
export const removeDriveFileEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${API_BASE}/connections/:connectionId/files/:fileId`,
  request: z.strictObject({ connectionId: pathId, fileId: pathId }),
  response: z.undefined(),
  status: 204,
  errors: ["FILE_NOT_FOUND"],
  examples: [
    {
      name: "remove",
      request: { connectionId: CONNECTION_ID, fileId: "1AbCdEfGhIjKlMn" },
      response: undefined,
    },
  ],
});

/**
 * 设某个 bot 对某个连接的授予：降级即刻移出该 bot 已加载集里超出新级别的 tool（ADR-0294 §6）。升到 Write 而连接缺写 scope
 *（ADR-0290 §4）→ 409 `NEEDS_AUTHORIZATION`，错误体带 `needsAuthorization: { draftId, authorizeUrl }`（服务端已建好增量授权草稿，
 * 发起端照新建连接交接）。connector 没有写 tool → 409 `LEVEL_UNAVAILABLE`。
 */
export const setConnectionGrantEndpoint = defineEndpoint({
  method: "PUT",
  path: `${API_BASE}/connections/:connectionId/grants/:botId`,
  request: setConnectionGrantInputSchema.extend({ connectionId: pathId, botId: pathId }),
  response: z.object({ connection: connectionViewSchema }),
  errors: [
    "CONNECTION_NOT_FOUND",
    "BOT_NOT_FOUND",
    "LEVEL_UNAVAILABLE",
    "ORIGIN_NOT_ALLOWED",
    "NEEDS_AUTHORIZATION",
  ],
  examples: [
    {
      name: "read",
      request: { connectionId: "hl", botId: BOT_ID, level: "read" },
      response: { connection: EXAMPLE_CONNECTION_VIEW },
    },
  ],
});
