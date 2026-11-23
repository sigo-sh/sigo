// 连接授予 → 本 bot 的 connector 门（ADR-0290 §3 / ADR-0294 §4，SIGLA-2390）：tool 暴露按 connector 过滤，同一 connector 多个连接
// 不复制 tool（ADR-0288 §5），故门是 connector 级的最高授予 + 授予了的连接别名（`tool_search` 组头、`connection` 枚举用）。
// 授予怎么从连接算出来归持有连接的能力；这里只是注册表读的形状。

/** 本 bot 在某个 connector 上的可见范围：`read` 只放只读 tool，`write` 读写都放。没有条目 = `off`。 */
export interface ConnectorAccess {
  readonly level: "read" | "write";
  /** 授予了的连接别名（级别 ≥ read），按连接建立先后。 */
  readonly aliases: readonly string[];
  /** 授予到 `write` 的连接别名：写 tool 的 `connection` 枚举只列这些（ADR-0290 §3）。 */
  readonly writeAliases: readonly string[];
}

/** connector id → 可见范围。 */
export type ConnectorGrants = Readonly<Record<string, ConnectorAccess>>;

/** 门的稳定键（`tool_search` description 按门缓存，同一授予下逐字不变）。 */
export function connectorGrantsKey(grants: ConnectorGrants): string {
  return Object.keys(grants)
    .sort()
    .map((id) => `${id}:${grants[id]?.level ?? ""}:${(grants[id]?.aliases ?? []).join("+")}`)
    .join(",");
}
