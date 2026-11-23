// `google_calendar.event` 确认卡（SIGLA-2394，ADR-0290 §6，实现切片：照稿还原归 R2；对齐 web 同名卡，文案同一套源串）：Google
// Calendar 的建 / 改 / 删事件与邀请参会人。卡按存下的意图与建卡时的快照渲染：卡头写连接别名与外部账号；发出类（邀请）醒目标「将发给
// 他人，发出后无法撤回」。清单声明了可编辑字段的，所有者可以先改再批。外部文本（事件标题等）一律按纯文本显示。版式沿用部署卡的卡片档。
// SIGLA-2395（同 web）：自有写卡多一个「批准并不再询问」（卡来自污染 Run 时不出）；自动执行的只标「自动完成」；写进非主日历的标出日历；
// 污染 Run 里的发出卡标「新收件人」「来路不明的链接」（只提示不拦）。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  CalendarEditableField,
  CalendarEventApprovalCard,
  ExternalWriteOutcome,
} from "@sigla/connectors";
import { formatDate, formatDateTime } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, FieldError, Icon, Input, toneClass } from "../../../../../ui";
import { useSourcesLine } from "../ApprovalSourceBlock";
import { SkillsInContextRow, TaintSourcesLine } from "../SkillsInContext";
import { TelegramDecidedNote } from "./TelegramDecidedNote";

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
  const colors = useThemeColors();
  const [draft, setDraft] = useState<Draft | null>(null);
  /** 按的是「批准并不再询问」：在途时转圈的是它。 */
  const [autoPressed, setAutoPressed] = useState(false);
  const card = approval;
  const when = useWhen();
  const title = useTitle()(card);
  const outcomeText = useOutcomeText();
  const { sources: taintSources, line: sourcesLine } = useSourcesLine(
    card.taintSources,
    card.skillsInContext,
    untrustedDomains,
  );
  const { args, current, outcome } = card;
  const testID = `bot-calendar-event-${card.toolCallId}`;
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
            key: "event",
            label: t({ message: "Event", context: "calendar-event" }),
            value: [current.title, when(current.start, current.end)].filter(Boolean).join("\n"),
          },
        ]),
    ...(args.title === null ? [] : [{ key: "title", label: labels.title, value: args.title }]),
    ...(args.start === null
      ? []
      : [
          {
            key: "when",
            label: t({ message: "When", context: "calendar-event" }),
            value: when(args.start, args.end) ?? "",
          },
        ]),
    ...(args.location === null
      ? []
      : [{ key: "location", label: labels.location, value: args.location }]),
    ...(args.description === null
      ? []
      : [{ key: "description", label: labels.description, value: args.description }]),
    ...(args.attendees.length === 0
      ? []
      : [{ key: "attendees", label: labels.attendees, value: args.attendees.join("\n") }]),
    ...(card.calendar === null
      ? []
      : [
          {
            key: "calendar",
            label: t({ message: "Calendar", context: "calendar-event" }),
            value: card.calendar,
          },
        ]),
  ];
  const approve = (autoOwn: boolean) => {
    setAutoPressed(autoOwn);
    onAnswer(true, draft === null ? undefined : changedFields(card, draft), autoOwn || undefined);
  };
  return (
    // radius-exempt: chat 套件提议卡圆角 22，稿 `mobile-bot-chat`（与气泡同档）
    <View testID={testID} className="gap-[12px] rounded-[22px] bg-card p-gutter">
      <View className="gap-[2px]">
        <Text className="text-title font-bold text-foreground">{title}</Text>
        <Text testID={`${testID}-account`} className="text-caption text-text-3">
          {`${card.connection.title} · ${account}`}
        </Text>
      </View>
      {card.send && (
        <View
          testID={`${testID}-send-warning`}
          className="flex-row items-start gap-1.5 rounded-md bg-fill-3 px-2.5 py-2"
        >
          <Icon name="warning-outline" size={14} color={colors.warning} />
          <Text className="flex-1 text-caption font-semibold text-foreground">
            {t`This will be sent to other people and can’t be taken back.`}
          </Text>
        </View>
      )}
      {card.calendar !== null && (
        <View
          testID={`${testID}-shared-calendar`}
          className="flex-row items-start gap-1.5 rounded-md bg-fill-3 px-2.5 py-2"
        >
          <Icon name="warning-outline" size={14} color={colors.warning} />
          <Text className="flex-1 text-caption text-foreground">
            {t`This isn’t your main calendar. Other people may be able to see it.`}
          </Text>
        </View>
      )}
      {card.warnings !== null && (
        <View
          testID={`${testID}-tainted-warnings`}
          className="gap-1 rounded-md bg-fill-3 px-2.5 py-2"
        >
          {card.warnings.newRecipients.map((address) => (
            <View key={`r:${address}`} className="flex-row items-start gap-1.5">
              <Icon name="warning-outline" size={14} color={colors.warning} />
              <Text className="flex-1 text-caption text-foreground">
                <Text className="font-semibold">{t`New recipient`}</Text> {address}
              </Text>
            </View>
          ))}
          {card.warnings.unverifiedLinks.map((url) => (
            <View key={`u:${url}`} className="flex-row items-start gap-1.5">
              <Icon name="warning-outline" size={14} color={colors.warning} />
              <Text className="flex-1 text-caption text-foreground">
                <Text className="font-semibold">{t`Link from an unknown source`}</Text> {url}
              </Text>
            </View>
          ))}
        </View>
      )}
      <SkillsInContextRow items={card.skillsInContext} testID={testID} />
      {(card.readThirdPartyText || taintSources.length > 0 || untrustedDomains !== null) && (
        <View
          testID={`${testID}-untrusted`}
          className="flex-row items-start gap-1.5 rounded-md bg-fill-3 px-2.5 py-2"
        >
          <Icon name="globe-outline" size={14} color={colors.warning} />
          <View className="flex-1 gap-0.5">
            <Text className="text-caption font-semibold text-foreground">
              {t`Read third-party text`}
            </Text>
            {sourcesLine !== null && <TaintSourcesLine sources={taintSources} line={sourcesLine} />}
          </View>
        </View>
      )}
      {draft === null ? (
        <View className="gap-[8px]">
          {rows.map((row) => (
            <View
              key={row.key}
              testID={`${testID}-row-${row.key}`}
              className="flex-row items-baseline justify-between gap-3"
            >
              <Text className="text-caption font-semibold text-foreground">{row.label}</Text>
              <Text className="flex-1 text-right text-caption text-foreground">{row.value}</Text>
            </View>
          ))}
        </View>
      ) : (
        <View className="gap-[8px]" testID={`${testID}-editor`}>
          {card.editableFields.map((field) => (
            <View key={field} className="gap-[4px]">
              <Text className="text-caption font-semibold text-foreground">{labels[field]}</Text>
              <View className="rounded-md bg-fill-3 px-2.5 py-2">
                <Input
                  testID={`${testID}-edit-${field}`}
                  accessibilityLabel={labels[field]}
                  value={draft[field] ?? ""}
                  multiline={field === "description" || field === "attendees"}
                  autoCapitalize={field === "attendees" ? "none" : "sentences"}
                  onChangeText={(value) => setDraft({ ...draft, [field]: value })}
                />
              </View>
            </View>
          ))}
        </View>
      )}
      {card.auto && outcome === null ? null : outcome === null ? (
        <View className="gap-[8px]">
          {card.editableFields.length > 0 && draft === null && (
            <Button
              testID={`${testID}-edit`}
              variant="ghost"
              size="small"
              disabled={answering !== null}
              onPress={() => setDraft(draftOf(card))}
            >
              {t({ message: "Edit", context: "calendar-event" })}
            </Button>
          )}
          <View className="flex-row gap-[8px]">
            <Button
              testID={`${testID}-decline`}
              variant="secondary"
              size="regular"
              className="flex-1"
              loading={answering === "decline"}
              disabled={answering === "approve"}
              onPress={() => onAnswer(false)}
            >
              {t({ message: "Decline", context: "calendar-event" })}
            </Button>
            <Button
              testID={`${testID}-approve`}
              variant="primary"
              size="regular"
              className="flex-1"
              loading={answering === "approve" && !autoPressed}
              disabled={answering !== null && !(answering === "approve" && !autoPressed)}
              onPress={() => approve(false)}
            >
              {card.send
                ? t({ message: "Send", context: "calendar-event" })
                : t({ message: "Approve", context: "calendar-event" })}
            </Button>
          </View>
          {card.offerAutoOwn && (
            <Button
              testID={`${testID}-approve-auto`}
              variant="ghost"
              size="small"
              loading={answering === "approve" && autoPressed}
              disabled={answering !== null && !(answering === "approve" && autoPressed)}
              onPress={() => approve(true)}
            >
              {t({ message: "Approve & don’t ask again", context: "calendar-event" })}
            </Button>
          )}
        </View>
      ) : (
        <Text
          testID={`${testID}-status`}
          className={`text-caption ${toneClass(outcome.status === "done" ? "long" : "neutral")}`}
        >
          {outcomeText(card, outcome)}
        </Text>
      )}
      {card.decidedInTelegram && (
        <TelegramDecidedNote
          declined={card.status === "declined"}
          testID={`${testID}-decided-in-telegram`}
        />
      )}
      {card.auto && (
        <Text testID={`${testID}-auto`} className="text-caption text-muted-foreground">
          {t`Done without asking: this bot is set to Auto for this account.`}
        </Text>
      )}
      {error !== null && <FieldError>{error}</FieldError>}
    </View>
  );
}
