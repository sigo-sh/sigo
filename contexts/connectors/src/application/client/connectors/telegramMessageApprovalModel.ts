// Telegram 发消息确认卡的读模型（SIGLA-2400，ADR-0290 §6）：`telegram.message` 卡按存下的意图（正文）+ 预览（连接别名与外部账号）
// 渲染，不读模型的复述；带修改批准后按回执里换过的意图显示。收件人恒为所有者自己绑定的 Telegram 私聊。坏形状不出卡。
import type { UIMessage } from "ai";

import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  EXTERNAL_WRITE_FAILURES,
  type ExternalWriteConnectionLabel,
} from "../../../domain/connectors/externalWrite";
import { TELEGRAM_WRITE_TOOL_NAMES } from "../../../domain/connectors/telegram/telegramTools";
import { settledOf, writeCallsOf, type ApprovalThreadIndex } from "./connectorApprovalThread";
import type { ExternalWriteCardStatus, ExternalWriteOutcome } from "./externalWriteApprovalModel";

/** 卡上能改的字段（清单声明）。 */
export const TELEGRAM_EDITABLE_FIELDS = ["text"] as const;
export type TelegramEditableField = (typeof TELEGRAM_EDITABLE_FIELDS)[number];

/** 存下的入参（纯文本）。 */
export interface TelegramMessageArgs {
  readonly text: string;
}

export interface TelegramMessageApprovalCard {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly connection: ExternalWriteConnectionLabel;
  readonly args: TelegramMessageArgs;
  readonly editableFields: readonly TelegramEditableField[];
  readonly offerAutoOwn: boolean;
  /** 确认方式是自动、过了对外写闸，没经人审就执行了。 */
  readonly auto: boolean;
  /** 所有者在 Telegram 里点按钮结算的（ADR-0306 §7，SIGLA-2475）：卡上标「已在 Telegram 批准 / 拒绝」。 */
  readonly decidedInTelegram: boolean;
  readonly readThirdPartyText: boolean;
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」，可点开看该版本只读正文；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  readonly deadline: string | null;
  readonly status: ExternalWriteCardStatus;
  readonly outcome: ExternalWriteOutcome | null;
}

function decodeIntent(value: unknown): { readonly args: TelegramMessageArgs } | null {
  if (!isRecord(value) || typeof value["connectionId"] !== "string" || !isRecord(value["args"])) {
    return null;
  }
  const text = value["args"]["text"];
  return typeof text === "string" ? { args: { text } } : null;
}

function decodePreview(value: unknown) {
  if (!isRecord(value) || value["kind"] !== "telegram.message") return null;
  const { connection, editableFields, offerAutoOwn = false } = value;
  if (!Array.isArray(editableFields)) return null;
  if (!isRecord(connection) || typeof offerAutoOwn !== "boolean") return null;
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
    editableFields: editableFields.filter((field): field is TelegramEditableField =>
      isOneOf(TELEGRAM_EDITABLE_FIELDS, field),
    ),
    offerAutoOwn,
  };
}

/** 一条 bot 消息里的 Telegram 发消息确认卡（同一张审批整条线程只在第一次出卡），按消息里的先后。 */
export function telegramMessageApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): TelegramMessageApprovalCard[] {
  const cards = TELEGRAM_WRITE_TOOL_NAMES.flatMap((tool) =>
    writeCallsOf(message, thread, tool, decodeIntent).flatMap(
      (call): TelegramMessageApprovalCard[] => {
        const preview = decodePreview(call.preview);
        if (preview === null) return [];
        const settledIntent = call.receipt === null ? null : decodeIntent(call.receipt.intent);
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
            args: (settledIntent ?? call.intent).args,
            auto: call.auto,
            decidedInTelegram: call.receipt?.decidedBy === "telegram",
            readThirdPartyText: call.readThirdPartyText,
            taintSources: call.taintSources,
            skillsInContext: call.skillsInContext,
            deadline: call.deadline,
            status: outcome?.status ?? "pending",
            outcome,
          },
        ];
      },
    ),
  );
  const order = message.parts.flatMap((part) =>
    "toolCallId" in part && typeof part.toolCallId === "string" ? [part.toolCallId] : [],
  );
  return cards.sort((a, b) => order.indexOf(a.toolCallId) - order.indexOf(b.toolCallId));
}
