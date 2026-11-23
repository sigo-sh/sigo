import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";

import { BOT_OAUTH_CALLBACK_PATH } from "@sigla/bot/contract";
import {
  authorizeConnectionEndpoint,
  cancelConnectionDraftEndpoint,
  confirmConnectionDraftEndpoint,
  connectionDraftEndpoint,
  connectionsEndpoint,
  connectorsEndpoint,
  customMcpAuthorizeEndpoint,
  customMcpServerEndpoint,
  customMcpServersEndpoint,
  disconnectConnectionEndpoint,
  keepCustomMcpEndpoint,
  linkConnectionEndpoint,
  probeCustomMcpEndpoint,
  refreezeCustomMcpEndpoint,
  refreshCustomMcpEndpoint,
  removeDriveFileEndpoint,
  renameConnectionEndpoint,
  reviewConnectionDraftEndpoint,
  saveCustomMcpEndpoint,
  setConnectionGrantEndpoint,
  startDrivePickerEndpoint,
  updateCustomMcpEndpoint,
} from "@sigla/connectors/contract";
import {
  AuthorizeConnectionRequestSchema,
  ConfirmConnectionRequestSchema,
  CustomMcpAuthorizeRequestSchema,
  CustomMcpKeepRequestSchema,
  CustomMcpOverlayRequestSchema,
  CustomMcpProbeRequestSchema,
  CustomMcpRefreezeRequestSchema,
  CustomMcpSaveRequestSchema,
  drivePickerUrl,
  LinkConnectionRequestSchema,
  RenameConnectionRequestSchema,
  ReviewConnectionDraftRequestSchema,
  SetConnectionGrantRequestSchema,
  StartDrivePickerRequestSchema,
} from "@sigla/connectors/server";
import { mountEndpoint } from "@sigla/contract-kit/hono";
import { isAllowedOrigin, parseSiglaEnv } from "@sigla/cors-policy";

import type { BotEnv } from "../app";
import { domainInput, HttpError } from "../http";
import { open, ownerStub } from "./session";

// 「连接」页（SIGLA-2390 / SIGLA-2393，ADR-0295）：所有者的连接与按 bot 授予、授权交接（含待确认与完成码）、改名、断开。连接与 bot 恒属会话所属所有者：路径里的 id 只在该所有者 DO 里
// 查，查不到一律 404。

/** 连接 id：内置 `hl` 或服务端生成的 UUID；bot id 同 `/bots`。只放行这两种形状，防路径注入。 */
const CONNECTION_ID_PATTERN = /^(hl|[0-9a-f-]{36})$/;
const BOT_ID_PATTERN = /^[0-9a-f-]{36}$/;
/** connector id（`google_calendar`…）与草稿 id（服务端生成的 UUID）。 */
/** 官方目录 id 与自加 MCP 的 `mcp_<slug>`（slug 可带 `-`，SIGLA-2406 的重新授权走这里）。 */
const CONNECTOR_ID_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;
const DRAFT_ID_PATTERN = /^[0-9a-f-]{36}$/;
/** Drive 文件 id（base64url）。 */
const DRIVE_FILE_ID_PATTERN = /^[A-Za-z0-9_-]{10,200}$/;

/** 自加 MCP 用例的失败 → HTTP（SIGLA-2405）：`{ error, max? }`（小写码，同 `CustomMcpFailure`）。 */
function customMcpFailure(failure: { readonly error: string; readonly max?: number }): never {
  const status =
    failure.error === "not_found" || failure.error === "connection_not_found"
      ? 404
      : failure.error === "plan_limit" ||
          failure.error === "slug_taken" ||
          failure.error === "snapshot_changed" ||
          failure.error === "authorization_required"
        ? 409
        : failure.error === "unreachable" ||
            failure.error === "no_tools" ||
            failure.error === "auth_server_invalid"
          ? 422
          : 400;
  throw new HttpError(
    status,
    failure.error,
    failure.max === undefined ? {} : { max: Number.isFinite(failure.max) ? failure.max : null },
  );
}

/** 自加 MCP 用例的结果：成功取 `value`，失败见 {@link customMcpFailure}。 */
function customMcpValue<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string; readonly max?: number },
): T {
  if (!result.ok) return customMcpFailure(result);
  return result.value;
}

function idOf(id: string, pattern: RegExp, notFound: string): string {
  if (!pattern.test(id)) throw new HTTPException(404, { message: notFound });
  return id;
}

/** 自加 MCP 的连接 id 不合形状：与「不是自加 MCP」同答 404 `not_found`。 */
function mcpConnectionIdOf(connectionId: string): string {
  if (!CONNECTION_ID_PATTERN.test(connectionId)) return customMcpFailure({ error: "not_found" });
  return connectionId;
}

/** 授权回调地址 = 本次请求的 origin（bot 域名，所有用户共用）。 */
function redirectUriOf(c: Context<BotEnv>): string {
  return `${new URL(c.req.url).origin}${BOT_OAUTH_CALLBACK_PATH}`;
}

/** web 发起端：完成码交回发起页的 origin（ADR-0302）——只认白名单里的 origin，否则完成码可能被引到别人的页面。 */
function returnOriginOf(c: Context<BotEnv>, client: string): string | null {
  const origin = c.req.header("origin") ?? "";
  const allowed = isAllowedOrigin(parseSiglaEnv(c.env.SIGLA_ENV), origin) ? origin : null;
  if (client === "web" && allowed === null)
    throw new HTTPException(400, { message: "ORIGIN_NOT_ALLOWED" });
  return client === "web" ? allowed : null;
}

export const connectionsRoutes = new Hono<BotEnv>();

/** Add 段（本环境 OAuth 已配好、所有者还没连过的官方目录 connector，SIGLA-2391）。 */
mountEndpoint(
  connectionsRoutes,
  connectorsEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return { connectors: await stub.connectors().listConnectorCatalog(owner) };
  },
  open,
);

/**
 * `{ url, client }` → `{ draftId, authorizeUrl }`（SIGLA-2406，ADR-0293 §2）：新加 OAuth 自加 MCP——发现授权服务器、建授权草稿。之后的
 * 交接 / 轮询 / 完成码同官方目录 connector；拿到完成码后去探测、复核、保存。先于 `/connections/:connectorId/authorize` 注册。
 */
mountEndpoint(
  connectionsRoutes,
  customMcpAuthorizeEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const request = domainInput(CustomMcpAuthorizeRequestSchema, input);
    const returnOrigin = returnOriginOf(c, request.client);
    const result = await stub
      .connectors()
      .startCustomMcpAuthorization(owner, request, redirectUriOf(c), returnOrigin);
    if (!result.ok) return customMcpFailure(result);
    return result.view;
  },
  open,
);

/** `{ bots, client }` → `{ draftId, authorizeUrl }`（ADR-0289 §4 / ADR-0295 §5）。connector 不存在 / 本环境没配 OAuth / bot 不在 → 404。 */
mountEndpoint(
  connectionsRoutes,
  authorizeConnectionEndpoint,
  async ({ connectorId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = idOf(connectorId, CONNECTOR_ID_PATTERN, "CONNECTOR_UNAVAILABLE");
    const request = domainInput(AuthorizeConnectionRequestSchema, input);
    const returnOrigin = returnOriginOf(c, request.client);
    const result = await stub
      .connectors()
      .startConnectionAuthorization(owner, id, request, redirectUriOf(c), returnOrigin);
    if (!result.ok)
      throw new HTTPException(result.reason === "connection_limit" ? 409 : 404, {
        message: result.reason.toUpperCase(),
      });
    return result.view;
  },
  open,
);

/** `{ bots, client }` → `{ draftId, linkUrl, expiresAt }`（ADR-0295 §7，SIGLA-2400）：账号绑定类 connector（Telegram）。 */
mountEndpoint(
  connectionsRoutes,
  linkConnectionEndpoint,
  async ({ connectorId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = idOf(connectorId, CONNECTOR_ID_PATTERN, "CONNECTOR_UNAVAILABLE");
    const result = await stub
      .connectors()
      .startConnectionLink(owner, id, domainInput(LinkConnectionRequestSchema, input));
    if (!result.ok)
      throw new HTTPException(result.reason === "connection_limit" ? 409 : 404, {
        message: result.reason.toUpperCase(),
      });
    return result.view;
  },
  open,
);

/** 草稿结果（ADR-0295 §6）。 */
mountEndpoint(
  connectionsRoutes,
  connectionDraftEndpoint,
  async ({ draftId }, c) => {
    const { owner, stub } = ownerStub(c);
    const draft = await stub
      .connectors()
      .connectionDraft(owner, idOf(draftId, DRAFT_ID_PATTERN, "DRAFT_NOT_FOUND"));
    if (draft === null) throw new HTTPException(404, { message: "DRAFT_NOT_FOUND" });
    return { draft };
  },
  open,
);

/** 取消还在等的草稿。 */
mountEndpoint(
  connectionsRoutes,
  cancelConnectionDraftEndpoint,
  async ({ draftId }, c) => {
    const { owner, stub } = ownerStub(c);
    await stub
      .connectors()
      .cancelConnectionDraft(owner, idOf(draftId, DRAFT_ID_PATTERN, "DRAFT_NOT_FOUND"));
    return undefined;
  },
  open,
);

/** `{ code }` → `{ draft }`（带外部账号与默认别名，ADR-0302）。完成码不对 / 草稿不是待确认 → 404（不区分）。 */
mountEndpoint(
  connectionsRoutes,
  reviewConnectionDraftEndpoint,
  async ({ draftId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = idOf(draftId, DRAFT_ID_PATTERN, "DRAFT_NOT_FOUND");
    const { code } = domainInput(ReviewConnectionDraftRequestSchema, input);
    const draft = await stub.connectors().reviewConnectionDraft(owner, id, code);
    if (draft === null) throw new HTTPException(404, { message: "DRAFT_NOT_FOUND" });
    return { draft };
  },
  open,
);

/** `{ code, alias? }` → `{ draft }`：确认新连接（ADR-0302）。别名被占 → 409 `ALIAS_TAKEN`；完成码不对 / 草稿不是待确认 → 404。 */
mountEndpoint(
  connectionsRoutes,
  confirmConnectionDraftEndpoint,
  async ({ draftId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = idOf(draftId, DRAFT_ID_PATTERN, "DRAFT_NOT_FOUND");
    const result = await stub
      .connectors()
      .confirmConnectionDraft(owner, id, domainInput(ConfirmConnectionRequestSchema, input));
    if (!result.ok) {
      if (result.reason === "not_found")
        throw new HTTPException(404, { message: "DRAFT_NOT_FOUND" });
      throw new HTTPException(result.reason === "alias_taken" ? 409 : 400, {
        message: result.reason.toUpperCase(),
      });
    }
    return { draft: result.view };
  },
  open,
);

// 所有者自加的远端 MCP（SIGLA-2405，ADR-0293）：只有所有者在「连接」页手动添加。

mountEndpoint(
  connectionsRoutes,
  customMcpServersEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return stub.connectors().customMcpServers(owner);
  },
  open,
);

/** `{ …probe, slug, ownerNote, snapshotHash, tools }` → 201 `{ connectionId }`（保存即冻结）。 */
mountEndpoint(
  connectionsRoutes,
  saveCustomMcpEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    return customMcpValue(
      await stub.connectors().saveCustomMcp(owner, domainInput(CustomMcpSaveRequestSchema, input)),
    );
  },
  open,
);

/** `{ url, auth, header?, key? }` → 复核行与快照哈希（`initialize` + `tools/list`，不落库）。 */
mountEndpoint(
  connectionsRoutes,
  probeCustomMcpEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    return customMcpValue(
      await stub
        .connectors()
        .probeCustomMcp(owner, domainInput(CustomMcpProbeRequestSchema, input)),
    );
  },
  open,
);

/** `{ connectionIds }` → 204（降档后选保留哪几个，ADR-0298 §5）。 */
mountEndpoint(
  connectionsRoutes,
  keepCustomMcpEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const { connectionIds } = domainInput(CustomMcpKeepRequestSchema, input);
    customMcpValue(await stub.connectors().keepCustomMcp(owner, connectionIds));
    return undefined;
  },
  open,
);

/** 复核页；不是自加 MCP 的连接一律 404。 */
mountEndpoint(
  connectionsRoutes,
  customMcpServerEndpoint,
  async ({ connectionId }, c) => {
    const { owner, stub } = ownerStub(c);
    return customMcpValue(
      await stub.connectors().customMcpServer(owner, mcpConnectionIdOf(connectionId)),
    );
  },
  open,
);

/** `{ ownerNote?, tools }` 改叠加层（不重新冻结）。 */
mountEndpoint(
  connectionsRoutes,
  updateCustomMcpEndpoint,
  async ({ connectionId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = mcpConnectionIdOf(connectionId);
    return customMcpValue(
      await stub
        .connectors()
        .updateCustomMcp(owner, id, domainInput(CustomMcpOverlayRequestSchema, input)),
    );
  },
  open,
);

/** `{ snapshotHash, tools }` 确认 diff 后重新冻结。 */
mountEndpoint(
  connectionsRoutes,
  refreezeCustomMcpEndpoint,
  async ({ connectionId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = mcpConnectionIdOf(connectionId);
    return customMcpValue(
      await stub
        .connectors()
        .refreezeCustomMcp(owner, id, domainInput(CustomMcpRefreezeRequestSchema, input)),
    );
  },
  open,
);

/** diff（不落库）。 */
mountEndpoint(
  connectionsRoutes,
  refreshCustomMcpEndpoint,
  async ({ connectionId }, c) => {
    const { owner, stub } = ownerStub(c);
    return customMcpValue(
      await stub.connectors().refreshCustomMcp(owner, mcpConnectionIdOf(connectionId)),
    );
  },
  open,
);

/** HL 恒第一，每个连接带所有者每个 bot 的授予。 */
mountEndpoint(
  connectionsRoutes,
  connectionsEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return { connections: await stub.connectors().listConnections(owner) };
  },
  open,
);

/** `{ alias }` → `{ connection }`：改别名（ADR-0295 §4）。HL → 409 `BUILTIN_CONNECTION`；同 connector 内重名 → 409 `ALIAS_TAKEN`。 */
mountEndpoint(
  connectionsRoutes,
  renameConnectionEndpoint,
  async ({ connectionId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = idOf(connectionId, CONNECTION_ID_PATTERN, "CONNECTION_NOT_FOUND");
    const { alias } = domainInput(RenameConnectionRequestSchema, input);
    const result = await stub.connectors().renameConnection(owner, id, alias);
    if (result === "connection_not_found")
      throw new HTTPException(404, { message: "CONNECTION_NOT_FOUND" });
    if (result === "builtin") throw new HTTPException(409, { message: "BUILTIN_CONNECTION" });
    if (result === "alias_taken") throw new HTTPException(409, { message: "ALIAS_TAKEN" });
    return { connection: result };
  },
  open,
);

/** 204：断开（ADR-0289 §7 / ADR-0295 §8）。HL → 409 `BUILTIN_CONNECTION`（不可断开）。 */
mountEndpoint(
  connectionsRoutes,
  disconnectConnectionEndpoint,
  async ({ connectionId }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = idOf(connectionId, CONNECTION_ID_PATTERN, "CONNECTION_NOT_FOUND");
    const result = await stub.connectors().disconnectConnection(owner, id);
    if (result === "connection_not_found")
      throw new HTTPException(404, { message: "CONNECTION_NOT_FOUND" });
    if (result === "builtin") throw new HTTPException(409, { message: "BUILTIN_CONNECTION" });
    return undefined;
  },
  open,
);

/**
 * `{ client }` → `{ pickerUrl, expiresAt }`（SIGLA-2401，ADR-0291 §3.3）：Google Drive「添加文件」。发起端在系统浏览器里打开
 * `pickerUrl`（bot 域名下的 Picker 页，票据在 fragment，10 分钟、一次性），选完写进这个连接的文件清单，结果经连接列表得知。
 */
mountEndpoint(
  connectionsRoutes,
  startDrivePickerEndpoint,
  async ({ connectionId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = idOf(connectionId, CONNECTION_ID_PATTERN, "CONNECTION_NOT_FOUND");
    const { client } = domainInput(StartDrivePickerRequestSchema, input);
    const result = await stub.connectors().startDrivePicker(owner, id, client);
    if (!result.ok) throw new HTTPException(404, { message: result.reason.toUpperCase() });
    return {
      pickerUrl: drivePickerUrl(new URL(c.req.url).origin, owner.userId, result.ticket),
      expiresAt: result.expiresAt,
    };
  },
  open,
);

/** 204：把文件移出 bot 的视野（Drive 上的文件不动，SIGLA-2401）。 */
mountEndpoint(
  connectionsRoutes,
  removeDriveFileEndpoint,
  async ({ connectionId, fileId }, c) => {
    const { owner, stub } = ownerStub(c);
    if (!CONNECTION_ID_PATTERN.test(connectionId) || !DRIVE_FILE_ID_PATTERN.test(fileId))
      throw new HTTPException(404, { message: "FILE_NOT_FOUND" });
    if (!(await stub.connectors().removeDriveFile(owner, connectionId, fileId)))
      throw new HTTPException(404, { message: "FILE_NOT_FOUND" });
    return undefined;
  },
  open,
);

/**
 * `{ level, writeMode?, client? }` → `{ connection }`：降级即刻移出该 bot 已加载集里超出新级别的 tool（ADR-0294 §6）。升到 Write 而
 * 连接缺写 scope（ADR-0290 §4）→ 409 `{ error: "NEEDS_AUTHORIZATION", needsAuthorization: { draftId, authorizeUrl } }`。web 发起端
 * 同 authorize 要白名单 Origin。连接 / bot 不在 → 404。
 */
mountEndpoint(
  connectionsRoutes,
  setConnectionGrantEndpoint,
  async ({ connectionId, botId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const id = idOf(connectionId, CONNECTION_ID_PATTERN, "CONNECTION_NOT_FOUND");
    const bot = idOf(botId, BOT_ID_PATTERN, "BOT_NOT_FOUND");
    const origin = c.req.header("origin") ?? "";
    const result = await stub
      .connectors()
      .setConnectionGrant(owner, id, bot, domainInput(SetConnectionGrantRequestSchema, input), {
        redirectUri: redirectUriOf(c),
        returnOrigin: isAllowedOrigin(parseSiglaEnv(c.env.SIGLA_ENV), origin) ? origin : null,
      });
    if (result === "connection_not_found" || result === "bot_not_found")
      throw new HTTPException(404, { message: result.toUpperCase() });
    // connector 没有写 tool（ADR-0295 §4）：级别只到 Read。
    if (result === "level_unavailable")
      throw new HTTPException(409, { message: "LEVEL_UNAVAILABLE" });
    if (result === "origin_not_allowed")
      throw new HTTPException(400, { message: "ORIGIN_NOT_ALLOWED" });
    if (result.kind === "needs_authorization")
      throw new HttpError(409, "NEEDS_AUTHORIZATION", { needsAuthorization: result.view });
    return { connection: result.connection };
  },
  open,
);
