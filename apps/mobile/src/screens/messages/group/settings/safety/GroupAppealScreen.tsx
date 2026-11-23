// 申诉复核（SIGLA-2334，稿 `mobile-group-settings-appeal` / `-appeal-own`；ADR-0282 §5）：admin+，Reports → Appeals 进来。
// 处置摘要 + 被删消息快照 + 申诉理由 + 底部 Deny / Approve（各过一次系统确认）。分给非处置人的 admin；
// `appeal-own` = 群里没有其他 admin，owner 复议自己的处置（顶部 Reconsider your own action）。
// 复核理由服务端必填、稿上无输入框：按决定写固定说明（同 web，SIGLA-2333 偏差）。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useGroupAppealReview, useReasonLabel, type GroupAppealReviewView } from "@sigla/social";
import { decisionTimeOf, parseReportEvidence, untilLabel } from "@sigla/social/shell";

import { notify } from "../../../../../platform/feedback/feedback";
import {
  BottomActionBar,
  Button,
  Callout,
  Header,
  SettingsGroup,
  SettingsRow,
} from "../../../../../ui";
import { UserAvatar } from "../../../../users/UserAvatar";
import { useGroupAlert } from "../groupSettingsAlert";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "../groupSettingsFrame";
import { useGroupSettingsNav, usePeerHandle, useRouteParam } from "../groupSettingsHooks";
import { useAppealDecisionLabel } from "./reportSummary";

const DECISION_REASON = {
  accepted: "Approved by group staff on appeal review.",
  rejected: "Upheld by group staff on appeal review.",
} as const;

export function GroupAppealScreen() {
  const { t } = useLingui();
  const appealId = useRouteParam("appealId") ?? "";
  return (
    <GroupSettingsFrame testID="group-settings-appeal-screen" title={t`Appeal`}>
      {(context) => <AppealLoader context={context} appealId={appealId} />}
    </GroupSettingsFrame>
  );
}

function AppealLoader({
  context,
  appealId,
}: {
  readonly context: GroupSettingsContext;
  readonly appealId: string;
}) {
  const { t } = useLingui();
  const review = useGroupAppealReview(context.userId, context.group.groupId, true);
  const appeal = review.appeals.find((item) => item.appealId === appealId) ?? null;
  if (appeal === null)
    return (
      <>
        <Header title={t`Appeal`} border={false} />
        <SettingsScroll>
          <SettingsNote>
            {review.loading ? t`Loading…` : t`This appeal has already been reviewed.`}
          </SettingsNote>
        </SettingsScroll>
      </>
    );
  return <AppealBody context={context} appeal={appeal} review={review} />;
}

function AppealBody({
  context,
  appeal,
  review,
}: {
  readonly context: GroupSettingsContext;
  readonly appeal: GroupAppealReviewView;
  readonly review: ReturnType<typeof useGroupAppealReview>;
}) {
  const { t, i18n } = useLingui();
  const { userId, group } = context;
  const nav = useGroupSettingsNav(group.groupId);
  const alert = useGroupAlert();
  const reasonLabel = useReasonLabel();
  const decisionLabel = useAppealDecisionLabel();
  const appellant = usePeerHandle(appeal.appellantId);
  const actor = usePeerHandle(appeal.disposition.actorId);
  const [nowMs] = useState(() => Date.now());
  const disposition = appeal.disposition;
  const own = appeal.reconsider === true;
  const handle = appellant.handle;
  const evidence = parseReportEvidence(disposition.evidenceJson);
  const submitted = decisionTimeOf(i18n, appeal.createdAt, nowMs);
  const decided = decisionTimeOf(i18n, disposition.createdAt, nowMs);
  const deciding = review.deciding === appeal.appealId;
  const decidedBy =
    disposition.actorId === userId
      ? group.myRole === "owner"
        ? t`You (owner)`
        : t`You`
      : actor.handle;
  const until =
    disposition.expiresAt === null ? null : untilLabel(i18n, disposition.expiresAt, nowMs);

  const approveBody = (): string => {
    if (disposition.kind === "member_timeout")
      return i18n._(
        msg({
          message: `The mute ends now and ${ph({ handle })} can post again. They’ll be told their appeal was approved.`,
        }),
      );
    if (disposition.kind === "message_remove" || disposition.kind === "message_hold")
      return i18n._(
        msg({
          message: `${ph({ handle })}’s message is restored for everyone and they’re told their appeal was approved.`,
        }),
      );
    if (disposition.kind === "member_ban")
      return i18n._(
        msg({
          message: `The ban is lifted now and ${ph({ handle })} can join again. They’ll be told their appeal was approved.`,
        }),
      );
    return i18n._(
      msg({
        message: `The decision is reversed now and ${ph({ handle })} is told their appeal was approved.`,
      }),
    );
  };
  const denyBody = (): string => {
    const finalNote = i18n._(
      msg({
        message: `${ph({ handle })} will be told the decision is final, and that they can report the group to Sigla if they think it was unfair.`,
      }),
    );
    if (disposition.kind === "member_timeout" && until !== null)
      return `${i18n._(msg({ message: `The mute stays until ${ph({ until })}.` }))} ${finalNote}`;
    if (disposition.kind === "message_remove")
      return `${t`The message stays removed.`} ${finalNote}`;
    return finalNote;
  };
  const decide = (decision: "accepted" | "rejected") => {
    alert.confirm({
      title:
        decision === "accepted"
          ? own
            ? t`Reverse your decision?`
            : i18n._(msg({ message: `Approve ${ph({ handle })}’s appeal?` }))
          : own
            ? t`Keep your decision?`
            : i18n._(msg({ message: `Deny ${ph({ handle })}’s appeal?` })),
      body: decision === "accepted" ? approveBody() : denyBody(),
      confirmLabel: decision === "accepted" ? t`Approve` : t`Deny`,
      onConfirm: () => {
        void review.decide(appeal.appealId, decision, DECISION_REASON[decision]).then((error) => {
          if (error === null) {
            notify(t`Appeal reviewed.`);
            nav.back();
          } else if (error === "APPEAL_REVIEWER_CONFLICT")
            notify(t`Another admin must review your own decision.`, "error");
          else notify(t`Couldn’t review the appeal. Try again.`, "error");
        });
      },
    });
  };

  return (
    <>
      <Header title={t`Appeal`} border={false} />
      <SettingsScroll>
        {own && (
          <Callout tone="info" title={t`Reconsider your own action`} testID="group-appeal-own">
            {t`There’s no other admin to review this, so it comes back to you as the owner. Look at it fresh: approving reverses your decision.`}
          </Callout>
        )}
        <SettingsGroup>
          <View className="flex-row items-center gap-3 px-gutter py-3">
            <UserAvatar
              avatar={appellant.user?.avatar ?? { kind: "preset", id: "default" }}
              size={44}
            />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-title text-foreground">
                {i18n._(msg({ message: `${ph({ handle })} appealed` }))}
              </Text>
              {submitted !== null && (
                <Text className="text-label text-text-3">
                  {submitted.today
                    ? i18n._(
                        msg({ message: `Submitted today at ${ph({ time: submitted.label })}` }),
                      )
                    : i18n._(msg({ message: `Submitted ${ph({ time: submitted.label })}` }))}
                </Text>
              )}
            </View>
          </View>
        </SettingsGroup>
        <SettingsGroup caption={t`Decision`}>
          <SettingsRow label={t`Decision`} value={decisionLabel(appeal)} />
          <SettingsRow label={t`Reason`} value={reasonLabel(disposition.reason)} />
          <SettingsRow label={t`Decided by`} value={decidedBy} />
          {decided !== null && (
            <SettingsRow
              label={t`When`}
              value={
                decided.today
                  ? i18n._(msg({ message: `Today ${ph({ time: decided.label })}` }))
                  : decided.label
              }
            />
          )}
        </SettingsGroup>
        {evidence?.body ? (
          <SettingsGroup caption={t`Removed message`}>
            <View className="gap-1 px-gutter py-3">
              <Text className="text-label text-text-3">
                {i18n.date(new Date(evidence.createdAt), {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </Text>
              <Text className="text-title text-foreground">{evidence.body}</Text>
            </View>
          </SettingsGroup>
        ) : null}
        <SettingsGroup
          caption={t`Why they’re appealing`}
          footer={t`Approving reverses the decision right away. Denying is final, and they can’t appeal it again. Either way, they’re told the result.`}
        >
          <Text className="px-gutter py-3 text-title text-foreground">{appeal.message}</Text>
        </SettingsGroup>
      </SettingsScroll>
      <BottomActionBar variant="split">
        <Button
          testID="group-appeal-deny"
          variant="secondary"
          size="large"
          full
          disabled={deciding}
          onPress={() => decide("rejected")}
        >
          {t`Deny`}
        </Button>
        <Button
          testID="group-appeal-approve"
          variant="primary"
          size="large"
          full
          loading={deciding}
          onPress={() => decide("accepted")}
        >
          {t`Approve`}
        </Button>
      </BottomActionBar>
    </>
  );
}
