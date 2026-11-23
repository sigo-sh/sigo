import type { z } from "zod";

import {
  buildConnectorReadOutput,
  ConnectorToolError,
  toConnectorToolFailure,
} from "@sigla/agent-tooling";

import { mcpResultText } from "../../../domain/connectors/mcp/mcpTools";
import { notionRemoteArgs } from "../../../domain/connectors/notion/notionOverlay";
import {
  FetchPageInputSchema,
  NOTION_CONNECTOR_ID,
  NOTION_TOOL_NAMES,
  NotionReadOutputSchema,
  SearchPagesInputSchema,
  type NotionReadToolName,
} from "../../../domain/connectors/notion/notionTools";
import type { CalendarReadResult } from "../google-calendar/googleCalendarReads";
import type { McpSession } from "../mcp/mcpSessions";

// `notion__*` 读 tool 的用例（SIGLA-2399，ADR-0288 §9）：按 Sigla schema 校验入参 → 映射成远端入参 → 经 MCP 会话调 → 结果
//（`structuredContent` 优先，其次 text）整段按 (c) 包裹并污染 Run；image / audio / resource 内容丢弃并在 `omitted` 里注明。server 标了
// `isError` 的同样作为 (c) 文本回给模型（错误文案也是对方写的），在跑登记记 `connector_error`。

export function isNotionReadTool(name: string): name is NotionReadToolName {
  return name === NOTION_TOOL_NAMES.searchPages || name === NOTION_TOOL_NAMES.fetchPage;
}

function inputOf<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ConnectorToolError(
      "invalid_input",
      issue === undefined
        ? "invalid input"
        : `${issue.path.join(".") || "input"}: ${issue.message}`,
    );
  }
  return parsed.data;
}

export async function runNotionRead(
  name: NotionReadToolName,
  rawInput: unknown,
  session: McpSession,
  now: () => number,
  /** 多连接时本次用的连接别名（外壳 `connection`）。 */
  connection?: string,
  signal?: AbortSignal,
): Promise<CalendarReadResult> {
  try {
    const args =
      name === NOTION_TOOL_NAMES.searchPages
        ? inputOf(SearchPagesInputSchema, rawInput)
        : inputOf(FetchPageInputSchema, rawInput);
    const result = await session.call(
      name,
      notionRemoteArgs(name, args),
      signal === undefined ? {} : { signal },
    );
    const { text, omitted, isError } = mcpResultText(result);
    const built = buildConnectorReadOutput(NotionReadOutputSchema, {
      envelope: {
        asOf: new Date(now()).toISOString(),
        connector: NOTION_CONNECTOR_ID,
        ...(connection === undefined ? {} : { connection }),
      },
      body: { result: text, omitted, cards: [] },
      origin: { kind: "connector", ref: "id" in args ? args.id : name },
    });
    return {
      output: built.output,
      errorCode: isError ? "connector_error" : null,
      taintSources: built.taintSources,
      reauthConnectionId: null,
    };
  } catch (error) {
    const failure = toConnectorToolFailure(error, "Notion");
    return {
      output: failure,
      errorCode: failure.error,
      taintSources: [],
      reauthConnectionId: null,
    };
  }
}
