// 自加 MCP 通用确认卡的读模型（SIGLA-2405，ADR-0293 §8）：发出 / 自有写 / 被参数闸拦下的只读调用共用一张 `mcp.write` 卡，不可编辑。
// 卡按存下的意图（入参，JSON 原样显示）+ 预览（server origin、tool 名、级别、资金锁、警示）渲染，不读模型的复述；执行完的结论（`mcp.result`）
// 只有「server 收下 / server 报错」，不带 server 原文。tool 名是所有者 DO 里动态合成的（`mcp_<slug>__*`），按名字形状认，坏形状不出卡。
import { getToolName, isToolUIPart, type UIMessage } from "ai";

import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { isCustomMcpToolName } from "../../../domain/connectors/custom-mcp/customMcp";
import {
  EXTERNAL_WRITE_FAILURES,
  type ExternalWriteConnectionLabel,
  type ExternalWriteWarnings,
  type McpWriteLevel,
} from "../../../domain/connectors/externalWrite";
import { settledOf, writeCallsOf, type ApprovalThreadIndex } from "./connectorApprovalThread";
import type { ExternalWriteCardStatus, ExternalWriteOutcome } from "./externalWriteApprovalModel";

const LEVELS: readonly McpWriteLevel[] = ["send", "own", "read"];

export interface McpWriteApprovalCard {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly connection: ExternalWriteConnectionLabel;
  readonly origin: string;
  readonly tool: string;
  readonly remoteName: string;
  readonly level: McpWriteLevel;
  readonly moneyLocked: boolean;
  /** 入参（JSON，按纯文本显示）。 */
  readonly argsJson: string;
  readonly offerAutoOwn: boolean;
  readonly auto: boolean;
  /** 所有者在 Telegram 里点按钮结算的（ADR-0306 §7，SIGLA-2475）：卡上标「已在 Telegram 批准 / 拒绝」。 */
  readonly decidedInTelegram: boolean;
  readonly warnings: ExternalWriteWarnings | null;
  readonly readThirdPartyText: boolean;
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」，可点开看该版本只读正文；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  readonly deadline: string | null;
  readonly status: ExternalWriteCardStatus;
  readonly outcome: ExternalWriteOutcome | null;
  /** 做成了时：server 收到但报了 tool 级错误（`mcp.result`）。 */
  readonly serverError: boolean;
}

function decodeIntent(value: unknown): { readonly args: Readonly<Record<string, unknown>> } | null {
  return isRecord(value) && typeof value["connectionId"] === "string" && isRecord(value["args"])
    ? { args: value["args"] }
    : null;
}

function isTextList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function decodeWarnings(value: unknown): ExternalWriteWarnings | null {
  if (!isRecord(value)) return null;
  const { newRecipients, unverifiedLinks } = value;
  if (!isTextList(newRecipients) || !isTextList(unverifiedLinks)) return null;
  return newRecipients.length === 0 && unverifiedLinks.length === 0
    ? null
    : { newRecipients, unverifiedLinks };
}

function decodePreview(value: unknown) {
  if (!isRecord(value) || value["kind"] !== "mcp.write") return null;
  const { connection, origin, tool, remoteName, level, moneyLocked, offerAutoOwn = false } = value;
  if (
    !isRecord(connection) ||
    typeof origin !== "string" ||
    typeof tool !== "string" ||
    typeof remoteName !== "string" ||
    !isOneOf(LEVELS, level) ||
    typeof moneyLocked !== "boolean" ||
    typeof offerAutoOwn !== "boolean"
  ) {
    return null;
  }
  const { title, alias, externalAccount } = connection;
  if (
    typeof title !== "string" ||
    typeof alias !== "string" ||
    !isNullableString(externalAccount)
  ) {
    return null;
  }
  return {
    connection: { title, alias, externalAccount },
    origin,
    tool,
    remoteName,
    level,
    moneyLocked,
    offerAutoOwn,
    warnings: decodeWarnings(value["warnings"]),
  };
}

/** 一条 bot 消息里的自加 MCP 确认卡（同一张审批整条线程只在第一次出卡），按消息里的先后。 */
export function mcpWriteApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): McpWriteApprovalCard[] {
  const tools = [
    ...new Set(
      message.parts.flatMap((part) =>
        isToolUIPart(part) && isCustomMcpToolName(getToolName(part)) ? [getToolName(part)] : [],
      ),
    ),
  ];
  const cards = tools.flatMap((tool) =>
    writeCallsOf(message, thread, tool, decodeIntent).flatMap((call): McpWriteApprovalCard[] => {
      const preview = decodePreview(call.preview);
      if (preview === null) return [];
      const settled =
        call.receipt === null ? null : settledOf(call.receipt, EXTERNAL_WRITE_FAILURES);
      const outcome: ExternalWriteOutcome | null =
        settled === null
          ? null
          : {
              status: settled.status,
              ...(settled.failure === undefined ? {} : { failure: settled.failure }),
            };
      return [
        {
          toolCallId: call.toolCallId,
          approvalId: call.approvalId,
          ...preview,
          argsJson: JSON.stringify(call.intent.args, null, 2),
          auto: call.auto,
          decidedInTelegram: call.receipt?.decidedBy === "telegram",
          readThirdPartyText: call.readThirdPartyText,
          taintSources: call.taintSources,
          skillsInContext: call.skillsInContext,
          deadline: call.deadline,
          status: outcome?.status ?? "pending",
          outcome,
          serverError: settled?.result?.["objectId"] === "server_error",
        },
      ];
    }),
  );
  const order = message.parts.flatMap((part) =>
    "toolCallId" in part && typeof part.toolCallId === "string" ? [part.toolCallId] : [],
  );
  return cards.sort((a, b) => order.indexOf(a.toolCallId) - order.indexOf(b.toolCallId));
}
