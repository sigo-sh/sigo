// 对外写确认卡的读模型（SIGLA-2394，ADR-0290 §6）：Google Calendar 的四个写 tool 共用一张 `google_calendar.event` 卡，按 `action` 分支。
// 卡按建审批时存下的意图（入参）+ 预览快照（连接别名 / 外部账号 / 改的是哪个事件）渲染，不读模型的复述；带修改批准后按回执里换过的
// 意图显示。从线程读回来的形状逐字段校验，坏形状不出卡。
import type { UIMessage } from "ai";

import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  CALENDAR_WRITE_ACTIONS,
  EXTERNAL_WRITE_FAILURES,
  type CalendarEventSnapshot,
  type CalendarWriteAction,
  type ExternalWriteConnectionLabel,
  type ExternalWriteFailure,
  type ExternalWriteWarnings,
} from "../../../domain/connectors/externalWrite";
import { GOOGLE_CALENDAR_WRITE_TOOL_NAMES } from "../../../domain/connectors/google-calendar/googleCalendarTools";
import {
  settledOf,
  writeCallsOf,
  type ApprovalThreadIndex,
  type ConnectorCardStatus,
} from "./connectorApprovalThread";

/** 待确认 / 做成了 / 没做成 / 拒绝 / 过期（同 venue 写卡）。 */
export type ExternalWriteCardStatus = ConnectorCardStatus;

/** 卡上能改的字段（清单声明，ADR-0290 §6）。 */
export const CALENDAR_EDITABLE_FIELDS = ["title", "description", "location", "attendees"] as const;
export type CalendarEditableField = (typeof CALENDAR_EDITABLE_FIELDS)[number];

/** 存下的入参（全部按纯文本显示；时间是 RFC 3339 或日期，格式化归壳）。 */
export interface CalendarWriteArgs {
  readonly calendarId: string;
  readonly title: string | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly description: string | null;
  readonly location: string | null;
  /** 仅邀请。 */
  readonly attendees: readonly string[];
}

export interface ExternalWriteOutcome {
  readonly status: Exclude<ExternalWriteCardStatus, "pending">;
  readonly failure?: ExternalWriteFailure;
}

export interface CalendarEventApprovalCard {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly action: CalendarWriteAction;
  readonly connection: ExternalWriteConnectionLabel;
  /** 发出类（邀请）：醒目标「将发给他人，发出后无法撤回」。 */
  readonly send: boolean;
  /** 改 / 删 / 邀请的那个事件（建卡时读到的）；新建为 null。 */
  readonly current: CalendarEventSnapshot | null;
  readonly args: CalendarWriteArgs;
  readonly editableFields: readonly CalendarEditableField[];
  /** 写进的不是主日历时那个日历的 id（别人可能看得到）；主日历为 null。 */
  readonly calendar: string | null;
  /** 出「批准并让此 bot 自动执行」（自有写、当时逐次确认、上下文干净；SIGLA-2395）。 */
  readonly offerAutoOwn: boolean;
  /** 污染 Run 里的发出卡警示（新收件人 / 来路不明的链接）；没有为 null。 */
  readonly warnings: ExternalWriteWarnings | null;
  /** 确认方式是自动、过了对外写闸，没经人审就执行了（卡上不出按钮）。 */
  readonly auto: boolean;
  /** 所有者在 Telegram 里点按钮结算的（ADR-0306 §7，SIGLA-2475）：卡上标「已在 Telegram 批准 / 拒绝」。 */
  readonly decidedInTelegram: boolean;
  /** 提出它的模型上下文读过第三方文本（闸理由码 `tainted_context`）。 */
  readonly readThirdPartyText: boolean;
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」，可点开看该版本只读正文；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  /** 过期时刻（ISO）。 */
  readonly deadline: string | null;
  readonly status: ExternalWriteCardStatus;
  readonly outcome: ExternalWriteOutcome | null;
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const optionalText = (value: unknown): string | null | undefined =>
  value === undefined ? null : typeof value === "string" ? value : undefined;

interface DecodedIntent {
  readonly args: CalendarWriteArgs;
}

function decodeIntent(value: unknown): DecodedIntent | null {
  if (!isRecord(value) || !isText(value["connectionId"]) || !isRecord(value["args"])) return null;
  const args = value["args"];
  const title = optionalText(args["title"]);
  const start = optionalText(args["start"]);
  const end = optionalText(args["end"]);
  const description = optionalText(args["description"]);
  const location = optionalText(args["location"]);
  const attendees = args["attendees"] ?? [];
  if (
    !isText(args["calendarId"]) ||
    title === undefined ||
    start === undefined ||
    end === undefined ||
    description === undefined ||
    location === undefined ||
    !Array.isArray(attendees) ||
    !attendees.every(isText)
  ) {
    return null;
  }
  return {
    args: {
      calendarId: args["calendarId"],
      title,
      start,
      end,
      description,
      location,
      attendees,
    },
  };
}

function decodeSnapshot(value: unknown): CalendarEventSnapshot | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const { title, start, end, allDay, otherAttendees } = value;
  return typeof title === "string" &&
    isText(start) &&
    isText(end) &&
    typeof allDay === "boolean" &&
    typeof otherAttendees === "number" &&
    Number.isSafeInteger(otherAttendees) &&
    otherAttendees >= 0
    ? { title, start, end, allDay, otherAttendees }
    : undefined;
}

interface DecodedPreview {
  readonly action: CalendarWriteAction;
  readonly connection: ExternalWriteConnectionLabel;
  readonly send: boolean;
  readonly current: CalendarEventSnapshot | null;
  readonly editableFields: readonly CalendarEditableField[];
  readonly calendar: string | null;
  readonly offerAutoOwn: boolean;
  readonly warnings: ExternalWriteWarnings | null;
}

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText);

/** 警示（老卡 / 没有 = null；坏形状也按 null，不出半截警示）。 */
function decodeWarnings(value: unknown): ExternalWriteWarnings | null {
  if (!isRecord(value)) return null;
  const { newRecipients, unverifiedLinks } = value;
  if (!isTextList(newRecipients) || !isTextList(unverifiedLinks)) return null;
  return newRecipients.length === 0 && unverifiedLinks.length === 0
    ? null
    : { newRecipients, unverifiedLinks };
}

function decodePreview(value: unknown): DecodedPreview | null {
  if (!isRecord(value) || value["kind"] !== "google_calendar.event") return null;
  const { action, connection, send, editableFields } = value;
  const current = decodeSnapshot(value["current"]);
  if (!isOneOf(CALENDAR_WRITE_ACTIONS, action) || typeof send !== "boolean") return null;
  if (current === undefined || !Array.isArray(editableFields) || !isRecord(connection)) return null;
  const { title, alias, externalAccount } = connection;
  if (!isText(title) || !isText(alias) || !isNullableString(externalAccount)) return null;
  const calendar = value["calendar"];
  return {
    action,
    connection: { title, alias, externalAccount },
    send,
    current,
    calendar: isText(calendar) ? calendar : null,
    // 发出卡永不出（防坏形状 / 改过的预览）
    offerAutoOwn: !send && value["offerAutoOwn"] === true,
    warnings: send ? decodeWarnings(value["warnings"]) : null,
    editableFields: editableFields.filter((field): field is CalendarEditableField =>
      isOneOf(CALENDAR_EDITABLE_FIELDS, field),
    ),
  };
}

/** 一条 bot 消息里的 Google Calendar 写确认卡（同一张审批整条线程只在第一次出卡），按消息里的先后。 */
export function calendarEventApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): CalendarEventApprovalCard[] {
  const cards = GOOGLE_CALENDAR_WRITE_TOOL_NAMES.flatMap((tool) =>
    writeCallsOf(message, thread, tool, decodeIntent).flatMap(
      (call): CalendarEventApprovalCard[] => {
        const preview = decodePreview(call.preview);
        if (preview === null) return [];
        // 带修改批准：回执里的意图是换过的那份（执行的就是它）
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
