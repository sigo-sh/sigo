import {
  ConnectorToolError,
  type ConnectorManifest,
  type ServiceConnectorErrorCode,
} from "@sigla/agent-tooling";

import type { Connection, GrantLevel } from "../../domain/connections/connection";
import type { ConnectionReconnectCardWire } from "../../domain/connections/connectionCards";
import { GMAIL_CONNECTOR_ID, isGmailReadTool } from "../../domain/connectors/gmail/gmailTools";
import { GOOGLE_CALENDAR_CONNECTOR_ID } from "../../domain/connectors/google-calendar/googleCalendarTools";
import {
  GOOGLE_DRIVE_CONNECTOR_ID,
  isGoogleDriveReadTool,
} from "../../domain/connectors/google-drive/googleDriveTools";
import { NOTION_CONNECTOR_ID } from "../../domain/connectors/notion/notionTools";
import type { GmailApi } from "../../infrastructure/connectors/gmail/gmailApi";
import type { DriveApi } from "../../infrastructure/connectors/google-drive/googleDriveApi";
import type { GoogleOAuthClientConfig } from "../../infrastructure/connectors/google/googleOAuth";
import { createGoogleOAuthProvider } from "../../infrastructure/connectors/google/googleOAuthProvider";
import {
  createMcpOAuthProvider,
  type McpClientRegistrations,
} from "../../infrastructure/connectors/mcp/mcpOAuth";
import type { ConnectorsDb } from "../../infrastructure/sqlite/connectorsDatabase";
import type { OAuthProviderAdapter } from "../connections/connectionAuthorization";
import type { ConnectionCredentialStore } from "./connectionCredentialStore";
import { ConnectorHttp, type RateLimiter } from "./connectorHttp";
import { runGmailRead } from "./gmail/gmailReads";
import {
  calendarFailure,
  isGoogleCalendarTool,
  runGoogleCalendarRead,
  type CalendarReadResult,
} from "./google-calendar/googleCalendarReads";
import { runGoogleDriveRead } from "./google-drive/googleDriveReads";
import type { McpSessionPool } from "./mcp/mcpSessions";
import { isNotionReadTool, runNotionRead } from "./notion/notionReads";

// 外部服务 connector tool 的执行入口（SIGLA-2391，ADR-0288 §6 §7）：在所有者 DO 内选连接 → 判连接状态与 scope → 造该连接的
// `ConnectorHttp` 句柄 → 交给 connector 的读用例。选连接（ADR-0289 §9，SIGLA-2393）：该 bot 在这个 connector 上只有一个授予了的连接
// 就用它；有多个时 tool 入参带必填的 `connection`（别名枚举，无默认），按它选。`connection` 不是 connector 用例的入参，选完即剥掉。

/** 本环境的 connector 出网与 OAuth 配置（Worker 按 env 解析好传进来）。 */
export interface ConnectorEnvironment {
  /** Google OAuth app（两环境各一套，ADR-0289 §10）；没配 → null，Google connector 不可用。 */
  readonly google: GoogleOAuthClientConfig | null;
  /** Notion 远端 MCP（SIGLA-2399）：生产 endpoint 或本地回环替身；没配 → null。 */
  readonly notion: McpConnectorConfig | null;
  /** 远端 MCP 的 DCR 注册（所有者 DO，按 issuer 复用）。 */
  readonly mcpClients: McpClientRegistrations;
  readonly fetch: typeof fetch;
  readonly now: () => number;
}

/** 一个远端 MCP connector 在本环境的接入点（`resolveMcpEndpoints` 解析好）。 */
export interface McpConnectorConfig {
  readonly serverUrl: string;
  readonly issuer: string;
  readonly devLoopbackOrigin?: string;
}

/** 本环境这个 connector 的 MCP 接入点；不是 MCP connector / 没配 → null。 */
export function mcpConfigFor(
  env: ConnectorEnvironment,
  manifest: ConnectorManifest,
): McpConnectorConfig | null {
  return manifest.oauth?.provider === "mcp" && manifest.id === NOTION_CONNECTOR_ID
    ? env.notion
    : null;
}

export function oauthProviderFor(
  env: ConnectorEnvironment,
  manifest: ConnectorManifest,
): OAuthProviderAdapter | null {
  if (manifest.oauth?.provider === "google" && env.google !== null) {
    // Drive 离不开 Picker（`drive.file` 下只能经它选文件）：本环境没配 Picker 即视为 Drive 不可用（Add 段不出、authorize 404）。
    if (manifest.id === GOOGLE_DRIVE_CONNECTOR_ID && env.google.picker === undefined) return null;
    // Drive 的 token 要交给浏览器里的 Picker：不带增量授权并集（SIGLA-2380 review 第 6 条）
    return createGoogleOAuthProvider(env.google, env.fetch, env.now, {
      includeGrantedScopes: manifest.id !== GOOGLE_DRIVE_CONNECTOR_ID,
    });
  }
  const mcp = mcpConfigFor(env, manifest);
  if (mcp !== null) {
    return createMcpOAuthProvider(
      {
        serverUrl: mcp.serverUrl,
        issuer: mcp.issuer,
        providerName: manifest.title,
        egress: manifest.egress,
        ...(mcp.devLoopbackOrigin === undefined
          ? {}
          : { devLoopbackOrigin: mcp.devLoopbackOrigin }),
      },
      env.fetch,
      env.mcpClients,
      env.now,
    );
  }
  return null;
}

export type ServiceToolResult = CalendarReadResult;

function fail(code: ServiceConnectorErrorCode, message: string) {
  return new ConnectorToolError<ServiceConnectorErrorCode>(code, message);
}

/** tool 入参里选连接的字段名（多连接时注入，ADR-0288 §5）。 */
export const CONNECTION_INPUT_FIELD = "connection";

/**
 * 这个 bot 在这个 connector 上授予了的、未断开的连接，按建立先后。写 tool 只认授予到 `write` 的（ADR-0290 §3：`connection` 枚举只列
 * 授予了对应级别的连接）。
 */
export function grantedConnections(
  db: ConnectorsDb,
  botId: string,
  connectorId: string,
  minLevel: Exclude<GrantLevel, "off"> = "read",
): Connection[] {
  const granted = new Set(
    db.connections
      .grantsForBot(botId)
      .filter((grant) => (minLevel === "write" ? grant.level === "write" : grant.level !== "off"))
      .map((grant) => grant.connectionId),
  );
  return db.connections
    .list()
    .filter(
      (connection) =>
        connection.connectorId === connectorId &&
        connection.status !== "disconnected" &&
        granted.has(connection.connectionId),
    );
}

type ConnectionChoice =
  | { readonly kind: "chosen"; readonly connection: Connection; readonly multiple: boolean }
  | { readonly kind: "none" }
  | { readonly kind: "invalid"; readonly message: string };

/** 按入参选连接：一个就用它（入参里的 `connection` 忽略）；多个则必须给对别名。 */
export function chooseConnection(
  db: ConnectorsDb,
  botId: string,
  connectorId: string,
  input: unknown,
  minLevel: Exclude<GrantLevel, "off"> = "read",
): ConnectionChoice {
  const candidates = grantedConnections(db, botId, connectorId, minLevel);
  const [only] = candidates;
  if (only === undefined) return { kind: "none" };
  if (candidates.length === 1) return { kind: "chosen", connection: only, multiple: false };
  const aliases = candidates.map((connection) => connection.alias);
  const requested =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)[CONNECTION_INPUT_FIELD]
      : undefined;
  const chosen = candidates.find((connection) => connection.alias === requested);
  if (chosen === undefined) {
    return {
      kind: "invalid",
      message: `${CONNECTION_INPUT_FIELD}: required, one of ${aliases.join(", ")}`,
    };
  }
  return { kind: "chosen", connection: chosen, multiple: true };
}

/** Reconnect 卡（ADR-0295 §9）。 */
export function reconnectCard(
  manifest: ConnectorManifest,
  connection: Connection,
): ConnectionReconnectCardWire {
  return {
    kind: "connection.reconnect",
    connectionId: connection.connectionId,
    connectorId: manifest.id,
    title: manifest.title,
    alias: connection.alias,
  };
}

/** 连接待重新授权：结构化失败 + Reconnect 卡（ADR-0289 §7：tool 照常暴露，模型据此告诉所有者原因）。 */
export function needsReauthMessage(manifest: ConnectorManifest, connection: Connection): string {
  return `the ${manifest.title} connection "${connection.alias}" needs to be reconnected; tell the owner and point them to the Reconnect card`;
}

function needsReauth(manifest: ConnectorManifest, connection: Connection): ServiceToolResult {
  return calendarFailure(fail("connection_unavailable", needsReauthMessage(manifest, connection)), [
    reconnectCard(manifest, connection),
  ]);
}

/**
 * 造某个连接的已认证 HTTP 句柄（凭据注入、出网白名单、限速，ADR-0288 §8）。本环境没配该 connector 的 OAuth app → null。
 */
export function connectorHttpFor(input: {
  readonly manifest: ConnectorManifest;
  readonly connection: Connection;
  readonly env: ConnectorEnvironment;
  readonly credentials: ConnectionCredentialStore;
  readonly rateLimiter: RateLimiter;
}): { readonly http: ConnectorHttp; readonly apiBaseUrl: string } | null {
  const { manifest, env } = input;
  const provider = oauthProviderFor(env, manifest);
  const mcp = mcpConfigFor(env, manifest);
  const base =
    mcp !== null
      ? { apiBaseUrl: mcp.serverUrl, devLoopbackOrigin: mcp.devLoopbackOrigin }
      : manifest.oauth?.provider === "google" && env.google !== null
        ? {
            apiBaseUrl: env.google.endpoints.apiBaseUrl,
            devLoopbackOrigin: env.google.devLoopbackOrigin,
          }
        : null;
  if (provider === null || base === null) return null;
  return {
    http: new ConnectorHttp({
      policy: {
        allowHosts: manifest.egress,
        ...(base.devLoopbackOrigin === undefined
          ? {}
          : { devLoopbackOrigin: base.devLoopbackOrigin }),
      },
      fetch: env.fetch,
      credentials: input.credentials.credentialsFor(input.connection, provider.refresher),
      rateLimiter: input.rateLimiter,
    }),
    apiBaseUrl: base.apiBaseUrl,
  };
}

/** Drive / Sheets 的句柄（SIGLA-2401）：Sheets 在另一个主机，根地址取本环境的 Google 端点。 */
export function driveApiFor(input: Parameters<typeof connectorHttpFor>[0]): DriveApi | null {
  const handle = connectorHttpFor(input);
  const google = input.env.google;
  if (handle === null || google === null) return null;
  return { ...handle, sheetsBaseUrl: google.endpoints.sheetsBaseUrl };
}

/** Gmail 的句柄（SIGLA-2402）：Gmail API 在自己的主机，根地址取本环境的 Google 端点。 */
export function gmailApiFor(input: Parameters<typeof connectorHttpFor>[0]): GmailApi | null {
  const handle = connectorHttpFor(input);
  const google = input.env.google;
  if (handle === null || google === null) return null;
  return { http: handle.http, gmailBaseUrl: google.endpoints.gmailBaseUrl };
}

/** 剥掉选连接的字段，剩下的交给 connector 用例按自己的严格 schema 校验。 */
export function withoutConnectionField(input: unknown): unknown {
  if (typeof input !== "object" || input === null || !(CONNECTION_INPUT_FIELD in input)) {
    return input;
  }
  const { [CONNECTION_INPUT_FIELD]: _connection, ...rest } = input as Record<string, unknown>;
  return rest;
}

/**
 * 一次 connector 调用放不放行、放行即记账（SIGLA-2398）：每所有者每 connector 每 UTC 日调用上限（ADR-0298 §2），以及留存用的出处账
 *（ADR-0299 §2 §3）。到上限回 false：作为 tool 结果 `connector_daily_limit` 回给模型，不让 Run 失败。
 */
export type AdmitConnectorCall = (call: {
  readonly connectorId: string;
  readonly connectionId: string;
  readonly tool: string;
}) => Promise<boolean>;

export function dailyLimitError(title: string): ConnectorToolError<ServiceConnectorErrorCode> {
  return fail(
    "connector_daily_limit",
    `the daily limit for ${title} calls has been reached; tell the owner it resets at 00:00 UTC and do not retry today`,
  );
}

export async function runServiceConnectorTool(input: {
  readonly name: string;
  readonly input: unknown;
  readonly admit: AdmitConnectorCall;
  readonly manifest: ConnectorManifest;
  readonly botId: string;
  readonly db: ConnectorsDb;
  readonly env: ConnectorEnvironment;
  readonly credentials: ConnectionCredentialStore;
  readonly rateLimiter: RateLimiter;
  /** 远端 MCP connector 的会话池与本次调用所在的 Run（按 Run 复用会话，ADR-0288 §10）。 */
  readonly mcpSessions?: McpSessionPool;
  readonly runId?: string | null;
  readonly signal?: AbortSignal;
}): Promise<ServiceToolResult> {
  const { manifest, env } = input;
  const choice = chooseConnection(input.db, input.botId, manifest.id, input.input);
  if (choice.kind === "invalid") return calendarFailure(fail("invalid_input", choice.message));
  if (choice.kind === "none") {
    return calendarFailure(
      fail("connection_unavailable", `no ${manifest.title} connection is available to this bot`),
    );
  }
  const { connection } = choice;
  if (connection.status !== "active") {
    return needsReauth(manifest, connection);
  }
  const required = manifest.oauth?.readScopes ?? [];
  if (required.some((scope) => !connection.scopes.includes(scope))) {
    return calendarFailure(
      fail(
        "connection_needs_scope",
        `the ${manifest.title} connection was not granted the permission this tool needs; ask the owner to reconnect it and allow access`,
      ),
    );
  }
  const handle = connectorHttpFor({
    manifest,
    connection,
    env,
    credentials: input.credentials,
    rateLimiter: input.rateLimiter,
  });
  if (handle === null) {
    return calendarFailure(
      fail("connector_unavailable", `${manifest.title} is not available right now`),
    );
  }
  if (
    !(await input.admit({
      connectorId: manifest.id,
      connectionId: connection.connectionId,
      tool: input.name,
    }))
  ) {
    return calendarFailure(dailyLimitError(manifest.title));
  }
  if (manifest.id === GOOGLE_CALENDAR_CONNECTOR_ID && isGoogleCalendarTool(input.name)) {
    const result = await runGoogleCalendarRead(
      input.name,
      withoutConnectionField(input.input),
      {
        ...handle,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      },
      env.now,
      choice.multiple ? connection.alias : undefined,
    );
    // 调用中途判失效（刷新 `invalid_grant` / 刷新后仍 401）：同样附 Reconnect 卡。
    if (result.errorCode === "connection_unavailable") {
      return needsReauth(manifest, connection);
    }
    return result;
  }
  if (manifest.id === GOOGLE_DRIVE_CONNECTOR_ID && isGoogleDriveReadTool(input.name)) {
    const api = driveApiFor({
      manifest,
      connection,
      env,
      credentials: input.credentials,
      rateLimiter: input.rateLimiter,
    });
    if (api === null) {
      return calendarFailure(
        fail("connector_unavailable", `${manifest.title} is not available right now`),
      );
    }
    const result = await runGoogleDriveRead(input.name, withoutConnectionField(input.input), {
      api: { ...api, ...(input.signal === undefined ? {} : { signal: input.signal }) },
      connection,
      files: input.db.driveFiles,
      title: manifest.title,
      now: env.now,
      ...(choice.multiple ? { alias: connection.alias } : {}),
    });
    if (result.errorCode === "connection_unavailable") return needsReauth(manifest, connection);
    return result;
  }
  if (manifest.id === GMAIL_CONNECTOR_ID && isGmailReadTool(input.name)) {
    const api = gmailApiFor({
      manifest,
      connection,
      env,
      credentials: input.credentials,
      rateLimiter: input.rateLimiter,
    });
    if (api === null) {
      return calendarFailure(
        fail("connector_unavailable", `${manifest.title} is not available right now`),
      );
    }
    const result = await runGmailRead(input.name, withoutConnectionField(input.input), {
      api: { ...api, ...(input.signal === undefined ? {} : { signal: input.signal }) },
      now: env.now,
      ...(choice.multiple ? { alias: connection.alias } : {}),
    });
    if (result.errorCode === "connection_unavailable") return needsReauth(manifest, connection);
    return result;
  }
  if (manifest.id === NOTION_CONNECTOR_ID && isNotionReadTool(input.name)) {
    const sessions = input.mcpSessions;
    if (sessions === undefined) throw new Error("notion reads need an MCP session pool");
    const name = input.name;
    const result = await sessions
      .with({ runId: input.runId ?? null, manifest, connection }, (session) =>
        runNotionRead(
          name,
          withoutConnectionField(input.input),
          session,
          env.now,
          choice.multiple ? connection.alias : undefined,
          input.signal,
        ),
      )
      .catch((): ServiceToolResult =>
        calendarFailure(
          fail("connector_unavailable", `${manifest.title} is not available right now`),
        ),
      );
    if (result.errorCode === "connection_unavailable") return needsReauth(manifest, connection);
    return result;
  }
  throw new Error(`no executor for connector tool "${input.name}"`);
}
