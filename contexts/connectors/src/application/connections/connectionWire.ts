import { z } from "zod";

import {
  CONNECTION_ALIAS_PATTERN,
  DEFAULT_WRITE_MODE,
  GRANT_LEVELS,
  isBuiltinConnection,
  WRITE_MODES,
  type Connection,
  type ConnectionGrant,
} from "../../domain/connections/connection";
import {
  CONNECT_CLIENTS,
  CONNECTION_COMPLETION_CODE_PATTERN,
} from "../../domain/connections/connectionDraft";
import type {
  ConnectionFileView,
  ConnectionsView,
  ConnectionView,
} from "../../domain/connections/connectionProtocol";

// 连接与授予的请求校验与线上视图（SIGLA-2390）：HTTP 面进出的形状都在这里。

/**
 * `PUT /connections/:connectionId/grants/:botId`：级别 + 可选的对外写确认方式（不给 = 不变，新开写为 `ask`）。升 Write 要补授权时按
 * `client` 从这一端交接（ADR-0290 §4）；不给时取会话签发端。
 */
export const SetConnectionGrantRequestSchema = z.strictObject({
  level: z.enum(GRANT_LEVELS),
  writeMode: z.enum(WRITE_MODES).optional(),
  client: z.enum(CONNECT_CLIENTS).optional(),
});
export type SetConnectionGrantRequest = z.output<typeof SetConnectionGrantRequestSchema>;

/**
 * `POST /connections/:connectorId/authorize`（ADR-0295 §5 第 2 步）：给哪些 bot 默认 Read、发起端。bot 不在本所有者名下 → 404。
 */
export const AuthorizeConnectionRequestSchema = z.strictObject({
  bots: z.array(z.string().regex(/^[0-9a-f-]{36}$/)).max(100),
  client: z.enum(CONNECT_CLIENTS),
  /** 重新授权这个连接（Reconnect，ADR-0289 §7）：只认它原来的外部账号；`bots` 被忽略（授予不变）。 */
  connection: z
    .string()
    .regex(/^[0-9a-f-]{36}$/)
    .optional(),
});
export type AuthorizeConnectionRequest = z.output<typeof AuthorizeConnectionRequestSchema>;

/** `POST /connections/:connectorId/link`（ADR-0295 §7，SIGLA-2400）：给哪些 bot 默认 Read、发起端。 */
export const LinkConnectionRequestSchema = z.strictObject({
  bots: z.array(z.string().regex(/^[0-9a-f-]{36}$/)).max(100),
  client: z.enum(CONNECT_CLIENTS),
});
export type LinkConnectionRequest = z.output<typeof LinkConnectionRequestSchema>;

/** `POST /connections/:connectionId/picker`（SIGLA-2401）：Google Drive「添加文件」从哪一端打开。 */
export const StartDrivePickerRequestSchema = z.strictObject({ client: z.enum(CONNECT_CLIENTS) });

/** 完成码（ADR-0302）。 */
const CompletionCodeSchema = z.string().regex(CONNECTION_COMPLETION_CODE_PATTERN);

/** `POST /connections/drafts/:draftId/review`：带完成码看待确认的账号。 */
export const ReviewConnectionDraftRequestSchema = z.strictObject({ code: CompletionCodeSchema });

/** `POST /connections/drafts/:draftId/confirm`：带完成码确认；别名不给即默认别名。 */
export const ConfirmConnectionRequestSchema = z.strictObject({
  code: CompletionCodeSchema,
  alias: z.string().regex(CONNECTION_ALIAS_PATTERN).optional(),
});
export type ConfirmConnectionRequest = z.output<typeof ConfirmConnectionRequestSchema>;

/** `PATCH /connections/:connectionId`：改别名（ADR-0295 §4）。 */
export const RenameConnectionRequestSchema = z.strictObject({
  alias: z.string().regex(CONNECTION_ALIAS_PATTERN),
});

export function toConnectionsView(input: {
  readonly connections: readonly Connection[];
  readonly grants: readonly ConnectionGrant[];
  /** 所有者的 bot，按创建先后（连接详情一个 bot 一行）。 */
  readonly botIds: readonly string[];
  /** connector id → 品牌名（清单 `title`）；没登记的回 id 本身。 */
  readonly titleOf: (connectorId: string) => string;
  /** connector 有没有写 tool（级别能不能给到 Write）。 */
  readonly writableOf: (connectorId: string) => boolean;
  /** 这个连接已授予的 scope 够不够开写。 */
  readonly writeAuthorizedOf: (connection: Connection) => boolean;
  /** 这个 connector 的内容要不训练的模型、而所有者此刻的对话模型不是（ADR-0299 §5）。 */
  readonly needsNoTrainingModelOf: (connectorId: string) => boolean;
  /** 按文件授权的 connector 的文件清单（Google Drive）；其余 null。 */
  readonly filesOf: (connection: Connection) => readonly ConnectionFileView[] | null;
}): ConnectionsView {
  return {
    connections: input.connections
      .filter((connection) => connection.status !== "disconnected")
      .map((connection) => toConnectionView(connection, input)),
  };
}

function toConnectionView(
  connection: Connection,
  input: Parameters<typeof toConnectionsView>[0],
): ConnectionView {
  const grantOf = new Map(
    input.grants
      .filter((grant) => grant.connectionId === connection.connectionId)
      .map((grant) => [grant.botId, grant]),
  );
  return {
    connectionId: connection.connectionId,
    connectorId: connection.connectorId,
    title: input.titleOf(connection.connectorId),
    alias: connection.alias,
    externalAccount: connection.externalAccount,
    status: connection.status,
    builtin: isBuiltinConnection(connection),
    writable: input.writableOf(connection.connectorId),
    writeAuthorized: input.writeAuthorizedOf(connection),
    needsNoTrainingModel: input.needsNoTrainingModelOf(connection.connectorId),
    grants: input.botIds.map((botId) => ({
      botId,
      level: grantOf.get(botId)?.level ?? "off",
      writeMode: grantOf.get(botId)?.writeMode ?? DEFAULT_WRITE_MODE,
    })),
    files: input.filesOf(connection),
  };
}
