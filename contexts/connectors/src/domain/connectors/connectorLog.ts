// connector 路径的日志字段白名单（ADR-0299 §7，SIGLA-2398）：指标、Workers Logs、告警、错误上报只记 connector id、tool 名、结果码、
// 耗时、字节数、HTTP 状态、中继出口（外加事件名与所有者 id）。入参值、输出、别名、对方账号、连接 id 明文一律不进——不在白名单的键直接丢。

export const CONNECTOR_LOG_FIELDS = [
  "event",
  "user_id",
  "connector",
  "tool",
  "result",
  "code",
  "reason",
  "duration_ms",
  "bytes",
  "http_status",
  "egress",
] as const;
export type ConnectorLogField = (typeof CONNECTOR_LOG_FIELDS)[number];

const ALLOWED: ReadonlySet<string> = new Set(CONNECTOR_LOG_FIELDS);

/** 结构化日志一行（JSON）：只留白名单键，值只收字符串 / 数字 / 布尔。 */
export function connectorLogLine(
  event: string,
  fields: Partial<Record<ConnectorLogField, unknown>> & Readonly<Record<string, unknown>>,
): string {
  const kept = Object.entries(fields).filter(
    ([key, value]) =>
      ALLOWED.has(key) &&
      key !== "event" &&
      (typeof value === "string" || typeof value === "number" || typeof value === "boolean"),
  );
  return JSON.stringify({ event, ...Object.fromEntries(kept) });
}
