import { getToolName, isToolUIPart, type UIMessage } from "ai";

import { isCustomMcpToolName } from "./custom-mcp/customMcp";
import { GOOGLE_CALENDAR_CONNECTOR_ID } from "./google-calendar/googleCalendarTools";
import { NOTION_CONNECTOR_ID } from "./notion/notionTools";
import { TELEGRAM_CONNECTOR_ID } from "./telegram/telegramTools";

// 本地副本不存 connector 内容（ADR-0299 §4，SIGLA-2398）：副本写入时，非 venue connector 的 tool part 只留 tool 名、调用 id、状态与
// 审批 id 一类 Sigla 自己的标识，入参与输出里的对方内容换成占位。副本只用于同步前的首帧，tool 详情要等同步——这样过期与断开不必追到客户端。

/** 非 venue 的 connector（官方目录）：tool 名前缀 `<id>__`。新接 connector 加在这里（`apps/bot` 的注册表测试对照）。 */
export const CONTENT_CONNECTOR_IDS: readonly string[] = [
  GOOGLE_CALENDAR_CONNECTOR_ID,
  NOTION_CONNECTOR_ID,
  TELEGRAM_CONNECTOR_ID,
];

export const REPLICA_CONTENT_PLACEHOLDER = "[Connector content loads after sync.]";

/** 官方目录的内容 connector，或所有者自加 MCP（`mcp_<slug>__*`，SIGLA-2405：内容同样 30 天留存、断开即清）。 */
export function isContentConnectorTool(toolName: string): boolean {
  return (
    CONTENT_CONNECTOR_IDS.some((id) => toolName.startsWith(`${id}__`)) ||
    isCustomMcpToolName(toolName)
  );
}

/** 输出里留下的键：都是 Sigla 写的状态与标识。 */
const KEPT_OUTPUT_KEYS = ["status", "approvalId", "kind", "approvalStatus", "error"] as const;

function strippedOutput(output: unknown): unknown {
  if (typeof output !== "object" || output === null || Array.isArray(output)) {
    return REPLICA_CONTENT_PLACEHOLDER;
  }
  const record = output as Readonly<Record<string, unknown>>;
  return Object.fromEntries(
    KEPT_OUTPUT_KEYS.flatMap((key) => (key in record ? [[key, record[key]]] : [])),
  );
}

/** 一条消息里 connector tool part 去内容；没有这类 part 原样回（同一引用）。 */
export function withoutConnectorContent(message: UIMessage): UIMessage {
  let touched = false;
  const parts = message.parts.map((part): UIMessage["parts"][number] => {
    if (!isToolUIPart(part) || !isContentConnectorTool(getToolName(part))) return part;
    touched = true;
    switch (part.state) {
      case "output-available":
        return {
          ...part,
          input: {},
          output: strippedOutput(part.output),
        };
      case "output-error":
        return {
          ...part,
          input: {},
          errorText: REPLICA_CONTENT_PLACEHOLDER,
        };
      default:
        return { ...part, input: {} };
    }
  });
  return touched ? { ...message, parts } : message;
}

/**
 * 去过内容的副本记这个版本号：握手游标解析不过（版本须是非负整数）→ 服务端按「没有本地副本」回整帧，被去内容的消息在同步时补全。
 * 否则增量同步按版本只发变更，去过内容的消息永远等不到原样（SIGLA-2398）。
 */
export const STRIPPED_REPLICA_VERSION = -1;
