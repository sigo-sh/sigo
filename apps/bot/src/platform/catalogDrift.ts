import { connectorLogLine, type McpOverlayDrift } from "@sigla/connectors/server";

import { postFeishuText, type FeishuWebhook } from "./redline";

/** 同一（connector, tool, 实测哈希）的飞书告警去重窗口：一天一条（每个所有者 DO 都会撞上同一次漂移）。 */
export const CATALOG_DRIFT_ALERT_TTL_SEC = 24 * 60 * 60;

/**
 * 官方目录 MCP 叠加层漂移的运维告警（ADR-0291 §3.4，SIGLA-2399）：每个下线的 tool 记一条 error 日志（字段白名单：connector / tool /
 * reason / 实测哈希前缀，不含所有者内容）；飞书按 KV 标记一天去重，没配 webhook 只记日志。不打扰所有者。
 */
export async function alertCatalogDrift(input: {
  readonly ownerId: string;
  readonly connectorId: string;
  readonly drift: readonly McpOverlayDrift[];
  readonly kv: KVNamespace;
  readonly webhook: FeishuWebhook | undefined;
  readonly envName: string;
}): Promise<void> {
  const fresh: McpOverlayDrift[] = [];
  for (const entry of input.drift) {
    const observed = entry.observed?.slice(7, 23) ?? "missing";
    console.error(
      connectorLogLine("connector_catalog_drift", {
        user_id: input.ownerId,
        connector: input.connectorId,
        tool: entry.tool,
        reason: entry.observed === null ? "tool_missing" : "schema_changed",
        code: observed,
      }),
    );
    const key = `alert:catalog-drift:${input.connectorId}:${entry.remote}:${observed}`;
    if ((await input.kv.get(key)) !== null) continue;
    await input.kv.put(key, "1", { expirationTtl: CATALOG_DRIFT_ALERT_TTL_SEC });
    fresh.push(entry);
  }
  if (fresh.length === 0 || input.webhook === undefined) return;
  await postFeishuText(
    input.webhook,
    [
      `[${input.envName}] ${input.connectorId} MCP tool surface changed; these tools are offline until the overlay is reviewed:`,
      ...fresh.map(
        (entry) =>
          `- ${entry.remote}: ${entry.observed === null ? "missing" : `observed ${entry.observed}`} (frozen ${entry.expected})`,
      ),
    ].join("\n"),
  );
}
