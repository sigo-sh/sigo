// Gmail 确认卡的读模型（SIGLA-2402，ADR-0290 §6 / ADR-0291 §3.6）：
// - `gmail.draft`（存草稿，自有写）：内容取存下的意图入参；
// - `gmail.send`（发草稿，发出）：内容 = 建卡时读到的草稿快照（预览）⊕ 意图里的覆盖值（所有者在卡上改过的随批准换进意图）。
// 卡按存下的意图 + 预览渲染，不读模型的复述；带修改批准后按回执里换过的意图显示。坏形状不出卡。
import type { UIMessage } from "ai";

import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  EXTERNAL_WRITE_FAILURES,
  type ExternalWriteConnectionLabel,
  type ExternalWriteWarnings,
} from "../../../domain/connectors/externalWrite";
import {
  GMAIL_SEND_EDITABLE_FIELDS,
  GMAIL_TOOL_NAMES,
} from "../../../domain/connectors/gmail/gmailTools";
import { settledOf, writeCallsOf, type ApprovalThreadIndex } from "./connectorApprovalThread";
import type { ExternalWriteCardStatus, ExternalWriteOutcome } from "./externalWriteApprovalModel";

/** 卡上能改的字段（两张卡同一组）。 */
export const GMAIL_EDITABLE_FIELDS = GMAIL_SEND_EDITABLE_FIELDS;
export type GmailEditableField = (typeof GMAIL_EDITABLE_FIELDS)[number];

/** 卡上显示的邮件（纯文本）。 */
export interface GmailEmail {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly body: string;
  /** 附件名（只有发草稿卡可能有，存草稿不带附件）。 */
  readonly attachments: readonly string[];
}

export interface GmailApprovalCard {
  /** `draft` 存草稿（自有写）· `send` 发草稿（发出，恒逐次确认）。 */
  readonly kind: "draft" | "send";
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly connection: ExternalWriteConnectionLabel;
  /** 发件账号（连接的外部账号）。 */
  readonly from: string | null;
  readonly email: GmailEmail;
  readonly editableFields: readonly GmailEditableField[];
  readonly offerAutoOwn: boolean;
  readonly warnings: ExternalWriteWarnings | null;
  /** 确认方式是自动、过了对外写闸，没经人审就执行了（只可能是存草稿）。 */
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

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
}

type Args = Readonly<Record<string, unknown>>;

function decodeIntent(value: unknown): { readonly args: Args } | null {
  if (!isRecord(value) || typeof value["connectionId"] !== "string" || !isRecord(value["args"])) {
    return null;
  }
  return { args: value["args"] };
}

function decodeConnection(value: unknown): ExternalWriteConnectionLabel | null {
  if (!isRecord(value)) return null;
  const { title, alias, externalAccount } = value;
  return typeof title === "string" && typeof alias === "string" && isNullableString(externalAccount)
    ? { title, alias, externalAccount }
    : null;
}

function decodeWarnings(value: unknown): ExternalWriteWarnings | null {
  if (!isRecord(value)) return null;
  const newRecipients = strings(value["newRecipients"]);
  const unverifiedLinks = strings(value["unverifiedLinks"]);
  return newRecipients === null || unverifiedLinks === null
    ? null
    : { newRecipients, unverifiedLinks };
}

function decodeEmail(value: unknown): GmailEmail | null {
  if (!isRecord(value)) return null;
  const to = strings(value["to"]);
  const cc = strings(value["cc"] ?? []);
  const bcc = strings(value["bcc"] ?? []);
  const attachments = strings(value["attachments"] ?? []);
  const { subject, body } = value;
  if (
    to === null ||
    cc === null ||
    bcc === null ||
    attachments === null ||
    typeof subject !== "string" ||
    typeof body !== "string"
  ) {
    return null;
  }
  return { to, cc, bcc, subject, body, attachments };
}

/** 覆盖值（意图里有的字段）叠在草稿快照上。 */
function overlay(base: GmailEmail, args: Args): GmailEmail {
  return {
    to: strings(args["to"]) ?? base.to,
    cc: strings(args["cc"]) ?? base.cc,
    bcc: strings(args["bcc"]) ?? base.bcc,
    subject: typeof args["subject"] === "string" ? args["subject"] : base.subject,
    body: typeof args["body"] === "string" ? args["body"] : base.body,
    attachments: base.attachments,
  };
}

function decodePreview(value: unknown) {
  if (!isRecord(value) || (value["kind"] !== "gmail.draft" && value["kind"] !== "gmail.send")) {
    return null;
  }
  const connection = decodeConnection(value["connection"]);
  const { editableFields, offerAutoOwn = false, from = null } = value;
  if (
    connection === null ||
    !Array.isArray(editableFields) ||
    typeof offerAutoOwn !== "boolean" ||
    !isNullableString(from)
  ) {
    return null;
  }
  const draft = value["kind"] === "gmail.send" ? decodeEmail(value["draft"]) : null;
  if (value["kind"] === "gmail.send" && draft === null) return null;
  return {
    kind: value["kind"] === "gmail.send" ? ("send" as const) : ("draft" as const),
    connection,
    from: from ?? connection.externalAccount,
    draft,
    editableFields: editableFields.filter((field): field is GmailEditableField =>
      isOneOf(GMAIL_EDITABLE_FIELDS, field),
    ),
    offerAutoOwn,
    warnings: decodeWarnings(value["warnings"]),
  };
}

const EMPTY: GmailEmail = { to: [], cc: [], bcc: [], subject: "", body: "", attachments: [] };

/** 一条 bot 消息里的 Gmail 确认卡（同一张审批整条线程只在第一次出卡），按消息里的先后。 */
export function gmailApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): GmailApprovalCard[] {
  const cards = [GMAIL_TOOL_NAMES.createDraft, GMAIL_TOOL_NAMES.sendDraft].flatMap((tool) =>
    writeCallsOf(message, thread, tool, decodeIntent).flatMap((call): GmailApprovalCard[] => {
      const preview = decodePreview(call.preview);
      if (preview === null) return [];
      const settledIntent = call.receipt === null ? null : decodeIntent(call.receipt.intent);
      const args = (settledIntent ?? call.intent).args;
      const email = preview.draft === null ? overlay(EMPTY, args) : overlay(preview.draft, args);
      if (preview.kind === "draft" && email.to.length === 0) return [];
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
          kind: preview.kind,
          toolCallId: call.toolCallId,
          approvalId: call.approvalId,
          connection: preview.connection,
          from: preview.from,
          email,
          editableFields: preview.editableFields,
          offerAutoOwn: preview.offerAutoOwn,
          warnings: preview.warnings,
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

/** 卡上改过的字段（和卡上显示的不同才算；地址按逗号 / 空白拆）。没改回 undefined。 */
export function gmailEditedFields(
  card: GmailApprovalCard,
  draft: {
    readonly to: string;
    readonly cc: string;
    readonly bcc: string;
    readonly subject: string;
    readonly body: string;
  },
): Readonly<Record<string, unknown>> | undefined {
  const split = (text: string) =>
    text
      .split(/[\s,;]+/)
      .map((item) => item.trim())
      .filter((item) => item !== "");
  const fields: Record<string, unknown> = {};
  for (const field of ["to", "cc", "bcc"] as const) {
    const next = split(draft[field]);
    if (card.editableFields.includes(field) && next.join(",") !== card.email[field].join(",")) {
      fields[field] = next;
    }
  }
  if (card.editableFields.includes("subject") && draft.subject !== card.email.subject) {
    fields["subject"] = draft.subject;
  }
  if (card.editableFields.includes("body") && draft.body !== card.email.body) {
    fields["body"] = draft.body;
  }
  return Object.keys(fields).length === 0 ? undefined : fields;
}
