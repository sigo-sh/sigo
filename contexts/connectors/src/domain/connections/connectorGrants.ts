import type { ConnectorGrants } from "@sigla/agent-tooling";

import {
  maxGrantLevel,
  type Connection,
  type ConnectionGrant,
  type GrantLevel,
} from "./connection";

// 连接授予 → 本 bot 的 connector 门（ADR-0290 §3 / ADR-0294 §4，SIGLA-2390）：tool 暴露按 connector 过滤，同一 connector 多个连接
// 不复制 tool（ADR-0288 §5），故门是 connector 级的最高授予 + 授予了的连接别名（`tool_search` 组头、`connection` 枚举用）。
// 门的形状（`ConnectorGrants`）归 tool 契约层 `@sigla/agent-tooling`，这里只从连接算出它。

/** `disconnected` 的连接不出现在门里（ADR-0289 §7）；`needs_reauth` 照常暴露，调用时回 `connection_unavailable`。 */
export function connectorGrantsOf(
  connections: readonly Connection[],
  botGrants: readonly Pick<ConnectionGrant, "connectionId" | "level">[],
): ConnectorGrants {
  const levelOf = new Map(botGrants.map((grant) => [grant.connectionId, grant.level]));
  const grants: Record<
    string,
    { level: Exclude<GrantLevel, "off">; aliases: string[]; writeAliases: string[] }
  > = {};
  for (const connection of connections) {
    if (connection.status === "disconnected") continue;
    const level = levelOf.get(connection.connectionId) ?? "off";
    if (level === "off") continue;
    const current = grants[connection.connectorId];
    const writeAliases = level === "write" ? [connection.alias] : [];
    if (current === undefined) {
      grants[connection.connectorId] = { level, aliases: [connection.alias], writeAliases };
    } else {
      current.level = maxGrantLevel(current.level, level);
      current.aliases.push(connection.alias);
      current.writeAliases.push(...writeAliases);
    }
  }
  return grants;
}
