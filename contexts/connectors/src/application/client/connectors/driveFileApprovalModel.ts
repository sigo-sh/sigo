// Google Drive 自有写确认卡的读模型（SIGLA-2401，ADR-0290 §6）：`google_drive.file` 卡按存下的意图（标题 / 正文 / 行 / 范围）+ 预览（动作、
// 连接别名与外部账号、写进哪个文件、它是否共享）渲染，不读模型的复述；带修改批准后按回执里换过的意图显示。坏形状不出卡。
import type { UIMessage } from "ai";

import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  DRIVE_WRITE_ACTIONS,
  EXTERNAL_WRITE_FAILURES,
  type DriveWriteAction,
  type ExternalWriteConnectionLabel,
} from "../../../domain/connectors/externalWrite";
import { GOOGLE_DRIVE_WRITE_TOOL_NAMES } from "../../../domain/connectors/google-drive/googleDriveTools";
import { settledOf, writeCallsOf, type ApprovalThreadIndex } from "./connectorApprovalThread";
import type { ExternalWriteCardStatus, ExternalWriteOutcome } from "./externalWriteApprovalModel";

/** 卡上能改的字段（清单声明：建 Doc 的标题与正文、建 Sheet 的标题）。 */
export const DRIVE_EDITABLE_FIELDS = ["title", "content"] as const;
export type DriveEditableField = (typeof DRIVE_EDITABLE_FIELDS)[number];

/** 一格：字符串 / 数字 / 布尔（按原样写进表，不解析公式）。 */
export type DriveCell = string | number | boolean;

/** 存下的入参（按动作只有其中几项）。 */
export interface DriveFileArgs {
  readonly title: string | null;
  readonly content: string | null;
  /** 追加的行 / 新表的首几行 / 改范围的新值。 */
  readonly rows: readonly (readonly DriveCell[])[];
  /** 追加到哪个 tab（不给 = 第一张表）/ 改哪个范围。 */
  readonly sheet: string | null;
  readonly range: string | null;
}

export interface DriveFileApprovalCard {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly action: DriveWriteAction;
  readonly connection: ExternalWriteConnectionLabel;
  /** 写进哪个已有文件（追加 / 改范围）；名字是对方内容，按纯文本显示。新建为 null。 */
  readonly file: { readonly name: string; readonly shared: boolean } | null;
  readonly args: DriveFileArgs;
  readonly editableFields: readonly DriveEditableField[];
  readonly offerAutoOwn: boolean;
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

function isCell(value: unknown): value is DriveCell {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function rowsOf(value: unknown): readonly (readonly DriveCell[])[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const rows = value.map((row) => (Array.isArray(row) && row.every(isCell) ? row : null));
  return rows.some((row) => row === null) ? null : (rows as DriveCell[][]);
}

function text(value: unknown): string | null | undefined {
  if (value === undefined) return null;
  return typeof value === "string" ? value : undefined;
}

function decodeIntent(value: unknown): { readonly args: DriveFileArgs } | null {
  if (!isRecord(value) || typeof value["connectionId"] !== "string" || !isRecord(value["args"])) {
    return null;
  }
  const args = value["args"];
  const rows = rowsOf(args["rows"] ?? args["values"]);
  const title = text(args["title"]);
  const content = text(args["content"]);
  const sheet = text(args["sheet"]);
  const range = text(args["range"]);
  if (
    rows === null ||
    title === undefined ||
    content === undefined ||
    sheet === undefined ||
    range === undefined
  ) {
    return null;
  }
  return { args: { title, content, rows, sheet, range } };
}

function decodePreview(value: unknown) {
  if (!isRecord(value) || value["kind"] !== "google_drive.file") return null;
  const { action, connection, file, editableFields, offerAutoOwn = false } = value;
  if (!isOneOf(DRIVE_WRITE_ACTIONS, action) || !Array.isArray(editableFields)) return null;
  if (!isRecord(connection) || typeof offerAutoOwn !== "boolean") return null;
  const { title, alias, externalAccount } = connection;
  if (
    typeof title !== "string" ||
    typeof alias !== "string" ||
    !isNullableString(externalAccount)
  ) {
    return null;
  }
  let target: DriveFileApprovalCard["file"] = null;
  if (file !== null) {
    if (
      !isRecord(file) ||
      typeof file["name"] !== "string" ||
      typeof file["shared"] !== "boolean"
    ) {
      return null;
    }
    target = { name: file["name"], shared: file["shared"] };
  }
  return {
    action,
    connection: { title, alias, externalAccount },
    file: target,
    editableFields: editableFields.filter((field): field is DriveEditableField =>
      isOneOf(DRIVE_EDITABLE_FIELDS, field),
    ),
    offerAutoOwn,
  };
}

/** 一条 bot 消息里的 Drive 写确认卡（同一张审批整条线程只在第一次出卡），按消息里的先后。 */
export function driveFileApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): DriveFileApprovalCard[] {
  const cards = GOOGLE_DRIVE_WRITE_TOOL_NAMES.flatMap((tool) =>
    writeCallsOf(message, thread, tool, decodeIntent).flatMap((call): DriveFileApprovalCard[] => {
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
    }),
  );
  const order = message.parts.flatMap((part) =>
    "toolCallId" in part && typeof part.toolCallId === "string" ? [part.toolCallId] : [],
  );
  return cards.sort((a, b) => order.indexOf(a.toolCallId) - order.indexOf(b.toolCallId));
}
