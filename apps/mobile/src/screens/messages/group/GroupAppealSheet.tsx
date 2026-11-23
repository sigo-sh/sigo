// 申诉一条处置（ADR-0282 §5；SIGLA-2335 照 `mobile-group-sheet-appeal` 稿）：顶栏 Cancel / Submit，处置摘要
// （处置 / 原因 / 时间 / 谁复核）+ 理由（≤ 1000 字）→ 提交后换成「Appeal submitted」+ Done。
// 自建群 staff 的处置由本群 admin 复核，并提示可举报群到 Sigla；AutoMod / 社交撤权 / 自动群与官方群由 Sigla 复核。
import { useState, type ReactNode } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import {
  useNoticeReasonTitle,
  type GroupAppealDecision,
  type GroupNoticeBanner,
  type GroupView,
} from "@sigla/social";
import {
  APPEAL_MESSAGE_MAX_LENGTH,
  decisionTimeOf,
  groupAppealSummaryOf,
  untilLabel,
} from "@sigla/social/shell";

import { notify } from "../../../platform/feedback/feedback";
import {
  Button,
  IconHero,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  TextareaField,
  type SubjectSheet,
} from "../../../ui";

export interface GroupAppealSubject {
  readonly group: GroupView;
  readonly banner: GroupNoticeBanner;
  readonly submit: (message: string) => Promise<string | null>;
}

export function GroupAppealSheet({
  sheet,
}: {
  readonly sheet: SubjectSheet<GroupAppealSubject, void>;
}) {
  const subject = sheet.subject;
  return (
    <Sheet controller={sheet.controller} testID="group-appeal-sheet">
      {subject !== null && (
        <AppealBody
          key={subject.banner.notice.noticeId}
          subject={subject}
          onClose={() => sheet.controller.cancel()}
        />
      )}
    </Sheet>
  );
}

function AppealBody({
  subject,
  onClose,
}: {
  readonly subject: GroupAppealSubject;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const { banner, group } = subject;
  const summary = groupAppealSummaryOf(group, banner.notice, banner.mutedMinutes);
  const byAdmins = summary.reviewer === "group-admins";
  const reason = useNoticeReasonTitle(summary.reason);
  // 渲染期固定一次「现在」：当天的处置写 Today 14:22，否则写日期。
  const [nowMs] = useState(() => Date.now());
  const when = decisionTimeOf(i18n, summary.at, nowMs);
  const time = when?.label ?? "";
  const date =
    when === null
      ? ""
      : when.today
        ? i18n._(msg({ message: `Today ${ph({ time })}` }))
        : when.label;

  const submit = () => {
    if (message.trim() === "" || busy) return;
    setBusy(true);
    void subject.submit(message.trim()).then((error) => {
      setBusy(false);
      if (error === null) setSent(true);
      else if (error === "APPEAL_WINDOW_CLOSED")
        notify(t`The 7-day appeal window has closed.`, "error");
      else if (error === "APPEAL_EXISTS") notify(t`You already appealed this decision.`, "error");
      else notify(t`Couldn’t submit the appeal. Try again.`, "error");
    });
  };

  if (sent)
    return (
      <View testID="group-appeal-sent" className="gap-5 px-gutter pt-6 pb-6">
        <IconHero icon="checkmark-circle-outline" tone="long" size="md" title={t`Appeal submitted`}>
          {byAdmins
            ? t`This group’s admins will review it and you’ll be notified of the result.`
            : t`Sigla will review it within 72 hours and you’ll be notified of the result.`}
        </IconHero>
        <Button testID="group-appeal-done" size="large" full onPress={onClose}>
          {t`Done`}
        </Button>
      </View>
    );

  const rows: readonly { readonly label: string; readonly value: ReactNode }[] = [
    { label: t`Decision`, value: <DecisionLabel decision={summary.decision} nowMs={nowMs} /> },
    { label: t`Reason`, value: reason },
    { label: t`Date`, value: date },
    { label: t`Reviewed by`, value: byAdmins ? t`This group’s admins` : t`Sigla` },
  ];
  return (
    <>
      <SheetHeader
        title={t`Appeal`}
        cancel={{ label: t`Cancel`, onPress: onClose, testID: "group-appeal-cancel" }}
        done={{ label: t`Submit`, onPress: submit, testID: "group-appeal-submit" }}
        doneDisabled={message.trim() === "" || busy}
      />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-3 px-gutter pt-1 pb-6"
      >
        <Text className="px-1 text-body text-muted-foreground">
          {byAdmins
            ? t`Tell us why you think this was a mistake. You can appeal each decision once, within 7 days.`
            : t`Tell us why you think this was a mistake. You can appeal each decision once, within 7 days. Someone other than the person who made it will review your appeal.`}
        </Text>
        <View testID="group-appeal-summary" className="overflow-hidden rounded-card bg-card">
          {rows.map((row, index) => (
            <View
              key={row.label}
              className={`min-h-11 flex-row items-center justify-between gap-3 px-4 ${
                index < rows.length - 1 ? "border-b border-hair" : ""
              }`}
            >
              <Text className="text-body text-muted-foreground">{row.label}</Text>
              <Text className="flex-shrink text-right text-body text-foreground">{row.value}</Text>
            </View>
          ))}
        </View>
        {byAdmins && (
          <Text testID="group-appeal-admins-note" className="px-1 text-caption text-text-3">
            {t`An admin who didn’t make this decision reviews it. If no other admin can, the owner takes another look. If you think this group’s staff are misusing their role, you can also report the group to Sigla.`}
          </Text>
        )}
        <TextareaField
          testID="group-appeal-message"
          label={t`Why should we take another look?`}
          placeholder={t`Explain what happened`}
          value={message}
          onChangeText={setMessage}
          maxLength={APPEAL_MESSAGE_MAX_LENGTH}
          variant="box"
        />
      </SheetScrollView>
    </>
  );
}

/** 申诉摘要的「处置」（照稿 SANCTION.action）。 */
function DecisionLabel({
  decision,
  nowMs,
}: {
  readonly decision: GroupAppealDecision;
  readonly nowMs: number;
}) {
  const { t, i18n } = useLingui();
  switch (decision.kind) {
    case "muted-for":
      return (
        <Plural value={decision.minutes} one="Muted for # minute" other="Muted for # minutes" />
      );
    case "muted-until": {
      const until = untilLabel(i18n, decision.until, nowMs);
      return until === null ? t`Muted` : i18n._(msg({ message: `Muted until ${ph({ until })}` }));
    }
    case "muted":
      return t`Muted`;
    case "message_removed":
      return t`Message removed`;
    case "message_held":
      return t`Message held for review`;
    case "kick":
      return t`Removed from the group`;
    case "ban":
      return t`Banned from the group`;
    case "social_suspended":
      return t`Social features suspended`;
  }
}
