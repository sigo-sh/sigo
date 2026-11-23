// `google_calendar.event` 确认卡（SIGLA-2394，ADR-0290 §6，实现切片：照稿还原归 R1）：Google Calendar 的建 / 改 / 删事件与邀请参会人。
// 卡按存下的意图与建卡时的快照渲染（不是模型复述）：卡头写连接别名与外部账号；发出类（邀请）醒目标「将发给他人，发出后无法撤回」。
// 清单声明了可编辑字段的，所有者可以先改再批（标题 / 备注 / 地点，或邀请名单）。外部文本（事件标题等）一律按纯文本显示。
// SIGLA-2395：自有写卡多一个「批准并不再询问」（确认方式切成 Auto；卡来自污染 Run 时不出）；确认方式是 Auto 且过了闸的直接执行，卡上
// 只标「自动完成」；写进非主日历的标出日历（别人可能看得到）；污染 Run 里的发出卡标「新收件人」「来路不明的链接」（只提示不拦）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { AlertCircle, AlertTriangle, CheckCircle2, Clock, XCircle } from "lucide-react";

import type {
  CalendarEditableField,
  CalendarEventApprovalCard,
  ExternalWriteCardStatus,
  ExternalWriteOutcome,
} from "@sigla/connectors";
import { formatDate, formatDateTime } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { ApprovalSourceBlock } from "./ApprovalSourceBlock";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

const STATUS_ICON = {
  done: CheckCircle2,
  rejected: AlertCircle,
  declined: XCircle,
  expired: Clock,
} as const satisfies Record<Exclude<ExternalWriteCardStatus, "pending">, unknown>;

/** 事件时间：全天按日期、定时按日期时间（本地时区）。 */
function useWhen(): (start: string | null, end: string | null) => string | null {
  const { i18n } = useLingui();
  return (start, end) => {
    if (start === null) return null;
    const allDay = !start.includes("T");
    const show = (value: string) =>
      allDay
        ? formatDate(Date.parse(`${value}T00:00:00`), i18n.locale)
        : formatDateTime(Date.parse(value), i18n.locale);
    return end === null ? show(start) : `${show(start)} – ${show(end)}`;
  };
}

function useTitle(): (card: CalendarEventApprovalCard) => string {
  const { t } = useLingui();
  return (card) => {
    switch (card.action) {
      case "create":
        return t`Add this event to your calendar?`;
      case "update":
        return t`Change this event?`;
      case "delete":
        return t`Delete this event?`;
      case "invite":
        return t`Send these invitations?`;
    }
  };
}

function useOutcomeText(): (
  card: CalendarEventApprovalCard,
  outcome: ExternalWriteOutcome,
) => string {
  const { t, i18n } = useLingui();
  return (card, outcome) => {
    if (outcome.status === "declined") return t`Declined`;
    if (outcome.status === "expired") return t`Expired. Nothing was changed.`;
    if (outcome.status === "done") {
      switch (card.action) {
        case "create":
          return t`Added to your calendar`;
        case "update":
          return t`Event updated`;
        case "delete":
          return t`Event deleted`;
        case "invite":
          return t`Invitations sent`;
      }
    }
    switch (outcome.failure) {
      case "unresolved":
        return i18n._(
          msg({
            message: `The result is unknown and it won’t be retried. Check ${ph({ service: card.connection.title })} to see whether it went through.`,
          }),
        );
      case "not_granted":
        return t`Not done: this bot no longer has write access to this account.`;
      case "connection_unavailable":
        return t`Not done: this account needs to be reconnected.`;
      case "needs_scope":
        return t`Not done: permission to write was removed. Grant it again in Connectors.`;
      case "not_allowed":
        return t`Not done: the event changed and can no longer be edited here.`;
      case "not_found":
        return t`Not done: the event no longer exists.`;
      case "interrupted":
        return t`Interrupted before anything was sent. Nothing was changed.`;
      default:
        return t`Not done. Nothing was changed.`;
    }
  };
}

/** 卡身一行。 */
function Row({ id, label, value }: { id: string; label: string; value: string }) {
  return (
    <li
      data-testid={`calendar-event-row-${id}`}
      className="text-label flex items-baseline justify-between gap-3 leading-5"
    >
      <span className="shrink-0 font-medium">{label}</span>
      <span className="min-w-0 text-right break-words whitespace-pre-wrap">{value}</span>
    </li>
  );
}

/** 编辑中的值：文本字段按原样，邀请名单按逗号 / 换行分隔。 */
type Draft = Partial<Record<CalendarEditableField, string>>;

function draftOf(card: CalendarEventApprovalCard): Draft {
  return Object.fromEntries(
    card.editableFields.map((field) => [
      field,
      field === "attendees" ? card.args.attendees.join(", ") : (card.args[field] ?? ""),
    ]),
  );
}

/** 只交改过的字段（服务端按清单校验、并进存下的入参）。 */
function changedFields(
  card: CalendarEventApprovalCard,
  draft: Draft,
): Readonly<Record<string, unknown>> | undefined {
  const changed: Record<string, unknown> = {};
  for (const field of card.editableFields) {
    const value = draft[field];
    if (value === undefined) continue;
    if (field === "attendees") {
      const list = value
        .split(/[\s,]+/)
        .map((email) => email.trim())
        .filter((email) => email !== "");
      if (list.join(",") !== card.args.attendees.join(",")) changed[field] = list;
    } else if (value !== (card.args[field] ?? "")) {
      changed[field] = value;
    }
  }
  return Object.keys(changed).length === 0 ? undefined : changed;
}

export function BotCalendarEventCard({
  approval,
  untrustedDomains,
  answering,
  error,
  onAnswer,
}: {
  approval: CalendarEventApprovalCard;
  /** 本次回答读过网页内容 → 来源域名；没读过 → null。 */
  untrustedDomains: readonly string[] | null;
  answering: "approve" | "decline" | null;
  error: string | null;
  onAnswer: (
    approved: boolean,
    fields?: Readonly<Record<string, unknown>>,
    autoOwn?: boolean,
  ) => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState<Draft | null>(null);
  /** 按的是「批准并不再询问」：在途时转圈的是它。 */
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const when = useWhen();
  const title = useTitle()(card);
  const outcomeText = useOutcomeText();
  const { args, current, outcome } = card;
  const StatusIcon = outcome === null ? null : STATUS_ICON[outcome.status];
  const account =
    card.connection.externalAccount === null
      ? card.connection.alias
      : `${card.connection.alias} · ${card.connection.externalAccount}`;
  const labels: Record<CalendarEditableField, string> = {
    title: t({ message: "Title", context: "calendar-event" }),
    description: t({ message: "Notes", context: "calendar-event" }),
    location: t({ message: "Location", context: "calendar-event" }),
    attendees: t({ message: "Invitees", context: "calendar-event" }),
  };
  const rows = [
    ...(current === null
      ? []
      : [
          {
            id: "event",
            label: t({ message: "Event", context: "calendar-event" }),
            value: [current.title, when(current.start, current.end)].filter(Boolean).join("\n"),
          },
        ]),
    ...(args.title === null ? [] : [{ id: "title", label: labels.title, value: args.title }]),
    ...(args.start === null
      ? []
      : [
          {
            id: "when",
            label: t({ message: "When", context: "calendar-event" }),
            value: when(args.start, args.end) ?? "",
          },
        ]),
    ...(args.location === null
      ? []
      : [{ id: "location", label: labels.location, value: args.location }]),
    ...(args.description === null
      ? []
      : [{ id: "description", label: labels.description, value: args.description }]),
    ...(args.attendees.length === 0
      ? []
      : [{ id: "attendees", label: labels.attendees, value: args.attendees.join("\n") }]),
    ...(card.calendar === null
      ? []
      : [
          {
            id: "calendar",
            label: t({ message: "Calendar", context: "calendar-event" }),
            value: card.calendar,
          },
        ]),
  ];
  const approve = (autoOwn: boolean) => {
    setAutoPressed(autoOwn);
    const fields = draft === null ? undefined : changedFields(card, draft);
    onAnswer(true, fields, autoOwn || undefined);
  };
  return (
    <section
      data-testid={`bot-calendar-event-${approval.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-body leading-5 font-medium">{title}</span>
        <span className="text-muted-foreground text-label" data-testid="calendar-event-account">
          {`${card.connection.title} · ${account}`}
        </span>
      </div>
      {card.send && (
        <div
          className="bg-fill-2 rounded-control flex items-start gap-2 px-2.5 py-2"
          data-testid="calendar-event-send-warning"
        >
          <AlertTriangle className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-label leading-4 font-semibold">
            {t`This will be sent to other people and can’t be taken back.`}
          </span>
        </div>
      )}
      {card.calendar !== null && (
        <div
          className="bg-fill-2 rounded-control flex items-start gap-2 px-2.5 py-2"
          data-testid="calendar-event-shared-calendar"
        >
          <AlertTriangle className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-label leading-4">
            {t`This isn’t your main calendar. Other people may be able to see it.`}
          </span>
        </div>
      )}
      {card.warnings !== null && (
        <ul
          className="bg-fill-2 rounded-control flex flex-col gap-1 px-2.5 py-2"
          data-testid="calendar-event-tainted-warnings"
        >
          {card.warnings.newRecipients.map((address) => (
            <li
              key={`r:${address}`}
              className="text-label flex items-start gap-2 leading-4"
              data-testid="calendar-event-new-recipient"
            >
              <AlertTriangle className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">
                <span className="font-semibold">{t`New recipient`}</span> {address}
              </span>
            </li>
          ))}
          {card.warnings.unverifiedLinks.map((url) => (
            <li
              key={`u:${url}`}
              className="text-label flex items-start gap-2 leading-4"
              data-testid="calendar-event-unverified-link"
            >
              <AlertTriangle className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-all">
                <span className="font-semibold">{t`Link from an unknown source`}</span> {url}
              </span>
            </li>
          ))}
        </ul>
      )}
      <ApprovalSourceBlock
        executionTargets={[]}
        readThirdPartyText={card.readThirdPartyText}
        taintSources={card.taintSources}
        skillsInContext={card.skillsInContext}
        untrustedDomains={untrustedDomains}
      />
      {draft === null ? (
        <ul className="flex flex-col gap-1.5">
          {rows.map((row) => (
            <Row key={row.id} id={row.id} label={row.label} value={row.value} />
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-2" data-testid="calendar-event-editor">
          {card.editableFields.map((field) => (
            <label key={field} className="text-label flex flex-col gap-1">
              <span className="font-medium">{labels[field]}</span>
              {field === "description" || field === "attendees" ? (
                <Textarea
                  value={draft[field] ?? ""}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                  data-testid={`calendar-event-edit-${field}`}
                />
              ) : (
                <Input
                  value={draft[field] ?? ""}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                  data-testid={`calendar-event-edit-${field}`}
                />
              )}
            </label>
          ))}
        </div>
      )}
      {card.auto && outcome === null ? null : outcome === null || StatusIcon === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="small"
            variant="primary"
            loading={answering === "approve" && !autoPressed}
            disabled={answering !== null && !(answering === "approve" && !autoPressed)}
            onClick={() => approve(false)}
            data-testid="calendar-event-approve"
          >
            {card.send
              ? t({ message: "Send", context: "calendar-event" })
              : t({ message: "Approve", context: "calendar-event" })}
          </Button>
          {card.offerAutoOwn && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onClick={() => approve(true)}
              data-testid="calendar-event-approve-auto"
            >
              {t({ message: "Approve & don’t ask again", context: "calendar-event" })}
            </Button>
          )}
          {card.editableFields.length > 0 && draft === null && (
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={answering !== null}
              onClick={() => setDraft(draftOf(card))}
              data-testid="calendar-event-edit"
            >
              {t({ message: "Edit", context: "calendar-event" })}
            </Button>
          )}
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="calendar-event-decline"
          >
            {t({ message: "Decline", context: "calendar-event" })}
          </Button>
        </div>
      ) : (
        <span
          className="text-label flex items-center gap-1.5 leading-4"
          role="status"
          data-testid="calendar-event-outcome"
        >
          <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {outcomeText(card, outcome)}
        </span>
      )}
      {card.decidedInTelegram && (
        <TelegramDecidedNote
          declined={card.status === "declined"}
          testId="calendar-event-decided-in-telegram"
        />
      )}
      {card.auto && (
        <span className="text-muted-foreground text-label" data-testid="calendar-event-auto">
          {t`Done without asking: this bot is set to Auto for this account.`}
        </span>
      )}
      {error !== null && (
        <span className="text-destructive text-label" role="alert">
          {error}
        </span>
      )}
    </section>
  );
}
