import {
  buildConnectorReadOutput,
  ConnectorToolError,
  toConnectorToolFailure,
} from "@sigla/agent-tooling";

import { isCustomMcpToolName } from "../../../domain/connectors/custom-mcp/customMcp";
import { customMcpOutputSchema } from "../../../domain/connectors/custom-mcp/customMcpManifest";
import type { McpWriteCardWire } from "../../../domain/connectors/externalWrite";
import { mcpResultText } from "../../../domain/connectors/mcp/mcpTools";
import type { ExternalWriteAdapter, ParsedWriteArgs } from "../externalWriteAdapters";
import type { CalendarReadResult } from "../google-calendar/googleCalendarReads";
import type { McpSessionPool } from "../mcp/mcpSessions";
import type { CustomMcpSession } from "./customMcpClient";
import type { CustomMcpRuntime } from "./customMcpService";

// 自加 MCP 的调用（ADR-0293 §5–§8，SIGLA-2405）：
// - 只读级别：参数闸（在执行入口，见 `OwnerConnectors`）过了即调，结果整段 (c) 包裹并记 `mcp` 来源；
// - 自有写 / 发出 / 参数闸拦下的只读：走对外写管线（审批、执行账本、审计），这里是它的适配器：`mcp.write` 通用卡（不可编辑），批准后
//   执行。批准后的执行结果只回「成功 / server 报错」，不把 server 原文带回线程（不经污染登记的回执不能夹带第三方文本）。

/** 入参须是对象（形状由 server 自己校验）。 */
export function parseCustomMcpArgs(input: unknown): ParsedWriteArgs {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? { ok: true, args: { ...(input as Record<string, unknown>) } }
    : { ok: false, message: "input: expected an object" };
}

/** 入参里的全部字符串（惰性检查 / 发出卡警示用）。 */
function argTexts(value: unknown, out: string[] = [], depth = 0): string[] {
  if (out.length > 500 || depth > 8) return out;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) argTexts(item, out, depth + 1);
  else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) argTexts(item, out, depth + 1);
  }
  return out;
}

/** 只读级别的调用：结果整段 (c)，image / audio / resource 丢弃并注明。server 标了 `isError` 也按 (c) 文本回、记 `connector_error`。 */
export async function runCustomMcpRead(input: {
  readonly runtime: CustomMcpRuntime;
  readonly remoteName: string;
  readonly toolName: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly session: CustomMcpSession;
  readonly now: () => number;
  readonly signal?: AbortSignal;
}): Promise<CalendarReadResult> {
  const { runtime } = input;
  try {
    const result = await input.session.call(
      input.remoteName,
      input.args,
      input.signal === undefined ? {} : { signal: input.signal },
    );
    const { text, omitted, isError } = mcpResultText(result);
    const built = buildConnectorReadOutput(customMcpOutputSchema(runtime.manifest.id), {
      envelope: { asOf: new Date(input.now()).toISOString(), connector: runtime.manifest.id },
      body: { result: text, omitted, cards: [] },
      origin: { kind: "mcp", ref: input.toolName },
    });
    return {
      output: built.output,
      errorCode: isError ? "connector_error" : null,
      taintSources: built.taintSources,
      reauthConnectionId: null,
    };
  } catch (error) {
    const failure = toConnectorToolFailure(error, runtime.server.origin);
    return {
      output: failure,
      errorCode: failure.error,
      taintSources: [],
      reauthConnectionId: null,
    };
  }
}

/**
 * 对外写管线的适配器：只认自加 MCP 的 tool 名（`mcp_<slug>__*`）。`runtimeOf` 按连接 id 现取（叠加层 / 冻结快照随时可能被所有者改）。
 */
export function customMcpWriteAdapter(input: {
  readonly runtimeOf: (connectionId: string) => CustomMcpRuntime | undefined;
  readonly sessions: McpSessionPool<CustomMcpSession>;
}): ExternalWriteAdapter {
  const toolOf = (connectionId: string, name: string) =>
    input.runtimeOf(connectionId)?.tools.find((tool) => tool.name === name);
  return {
    handles: isCustomMcpToolName,
    parseArgs: (_name, raw) => parseCustomMcpArgs(raw),
    // 自有写的「所有者独占」由所有者在复核页定（第三方 server 的语义 Sigla 判断不了）；发出 / 只读不走自动
    ownSpace: () => true,
    payloadTexts: (_name, args) => argTexts(args),
    recipients: () => [],
    prepareCard: (name, args, common, context) => {
      const runtime = input.runtimeOf(context.connection.connectionId);
      const tool = toolOf(context.connection.connectionId, name);
      if (runtime === undefined || tool === undefined) {
        throw new ConnectorToolError("connector_unavailable", "this MCP tool is not available");
      }
      const level = tool.level;
      const card: McpWriteCardWire = {
        kind: "mcp.write",
        connection: common.connection,
        origin: runtime.server.origin,
        tool: name,
        remoteName: tool.remoteName,
        level,
        send: common.send,
        moneyLocked: tool.moneyLocked,
        editableFields: [],
        ...(common.offerAutoOwn ? { offerAutoOwn: true } : {}),
        ...(common.warnings === undefined ? {} : { warnings: common.warnings }),
      };
      return Promise.resolve(card);
    },
    execute: async (name, args, context) => {
      const tool = toolOf(context.connection.connectionId, name);
      const runtime = input.runtimeOf(context.connection.connectionId);
      if (tool === undefined || runtime === undefined) {
        return {
          kind: "rejected",
          error: "connector_unavailable",
          message: "Nothing was sent: this MCP tool is no longer enabled.",
        };
      }
      if (runtime.planLimited) {
        return {
          kind: "rejected",
          error: "connection_unavailable",
          message:
            "Nothing was sent: this MCP server is paused because it is over the plan's limit.",
        };
      }
      let submitted = false;
      try {
        const result = await input.sessions.with(
          { runId: context.runId, manifest: runtime.manifest, connection: context.connection },
          (session) =>
            session.call(tool.remoteName, args, {
              ...(context.signal === undefined ? {} : { signal: context.signal }),
              beforeSend: () => {
                submitted = context.submit();
                return submitted;
              },
            }),
        );
        const { isError } = mcpResultText(result);
        // server 收到并报了 tool 级错误：这类 server 的语义 Sigla 不知道，按「已发出、server 报错」记成功送达、卡上标出
        return { kind: "applied", objectId: isError ? "server_error" : "ok" };
      } catch (error) {
        const known =
          error instanceof ConnectorToolError ? (error as ConnectorToolError<string>) : null;
        if (
          !submitted ||
          known?.code === "connection_unavailable" ||
          known?.code === "connector_rate_limited"
        ) {
          return {
            kind: "rejected",
            error:
              known?.code === "connection_unavailable"
                ? "connection_unavailable"
                : known?.code === "connector_rate_limited"
                  ? "connector_rate_limited"
                  : "connector_unavailable",
            message: `Nothing was sent: ${known?.message ?? "the MCP server could not be reached"}.`,
          };
        }
        return { kind: "unresolved" };
      }
    },
  };
}
