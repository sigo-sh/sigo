// 连接相关的聊天卡（ADR-0295 §9，SIGLA-2393）。零运行时依赖：服务端写进 tool 结果的 `cards`，两壳经 `threadCardsOf` 解码渲染。

/**
 * `connection_unavailable`（连接 `needs_reauth`）附带的 Reconnect 卡：壳上「Reconnect」就地对这个连接发起重新授权，「Manage」进连接
 * 详情。只带不透明 id、connector 品牌名与所有者起的别名——都不是外部内容。
 */
export interface ConnectionReconnectCardWire {
  readonly kind: "connection.reconnect";
  readonly connectionId: string;
  readonly connectorId: string;
  /** connector 品牌名（`Google Calendar`），不进 i18n。 */
  readonly title: string;
  readonly alias: string;
}

export type ConnectionReconnectCard = ConnectionReconnectCardWire;

const ID_PATTERN = /^[0-9a-f-]{36}$/;
const CONNECTOR_ID_PATTERN = /^[a-z][a-z0-9_]{1,31}$/;
const ALIAS_PATTERN = /^[a-z0-9-]{1,32}$/;

/** 坏形状 → null（壳退回兜底卡）。 */
export function decodeConnectionReconnectCard(
  value: Readonly<Record<string, unknown>>,
): ConnectionReconnectCard | null {
  const { connectionId, connectorId, title, alias } = value;
  if (
    typeof connectionId !== "string" ||
    !ID_PATTERN.test(connectionId) ||
    typeof connectorId !== "string" ||
    !CONNECTOR_ID_PATTERN.test(connectorId) ||
    typeof title !== "string" ||
    title === "" ||
    title.length > 64 ||
    typeof alias !== "string" ||
    !ALIAS_PATTERN.test(alias)
  ) {
    return null;
  }
  return { kind: "connection.reconnect", connectionId, connectorId, title, alias };
}

/**
 * `connection_needs_scope`（ADR-0289 §5 / ADR-0290 §4）附带的 Grant permission 卡：授予已是 Write，但写 scope 在对方被收回了。壳上
 * 「Grant permission」就地对这个连接发起增量授权（同开写那条路），成功后不用改授予。只带不透明 id、品牌名与别名。
 */
export interface ConnectionGrantPermissionCardWire {
  readonly kind: "connection.grant_permission";
  readonly connectionId: string;
  readonly connectorId: string;
  readonly title: string;
  readonly alias: string;
  /** 要补授权的 bot（回调成功后它的 Write 授予照旧生效）。 */
  readonly botId: string;
}

export type ConnectionGrantPermissionCard = ConnectionGrantPermissionCardWire;

export function decodeConnectionGrantPermissionCard(
  value: Readonly<Record<string, unknown>>,
): ConnectionGrantPermissionCard | null {
  const reconnect = decodeConnectionReconnectCard(value);
  const { botId } = value;
  if (reconnect === null || typeof botId !== "string" || !ID_PATTERN.test(botId)) return null;
  const { connectionId, connectorId, title, alias } = reconnect;
  return { kind: "connection.grant_permission", connectionId, connectorId, title, alias, botId };
}
