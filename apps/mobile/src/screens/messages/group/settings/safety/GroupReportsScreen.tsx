// 本群举报（SIGLA-2334，稿 `mobile-group-settings-reports`；原 GroupReportsSheet 并入）：moderator+，自建群。
// Open（按目标聚合：人数 + 原因分布 + 证据摘要，点进详情处理，内核 `groupReportCardsOf`）/ Handled（近 30 天处理后状态）/
// Appeals（admin+，申诉复核；分给非处置人的 admin，群里没有其他 admin 时 owner 复议自己的处置）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useAgoLabel,
  useGroupAppealReview,
  useGroupReports,
  useReasonLabel,
  type GroupAppealReviewView,
  type GroupReportCard,
  type GroupReportView,
  type GroupView,
} from "@sigla/social";
import { decisionTimeOf, groupReportCardsOf } from "@sigla/social/shell";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Card, Header, Icon, LoadingPanel, Segmented, Tag } from "../../../../../ui";
import { UserAvatar } from "../../../../users/UserAvatar";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "../groupSettingsFrame";
import { useGroupSettingsNav, usePeerHandle } from "../groupSettingsHooks";
import { useAppealDecisionLabel, useReportCardSummary } from "./reportSummary";

type ReportsTab = "open" | "handled" | "appeals";

export function GroupReportsScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-reports-screen" title={t`Reports`}>
      {(context) => <ReportsBody context={context} />}
    </GroupSettingsFrame>
  );
}

function ReportsBody({ context }: { readonly context: GroupSettingsContext }) {
  const { t } = useLingui();
  const { userId, group, ability } = context;
  const [tab, setTab] = useState<ReportsTab>("open");
  const open = useGroupReports(userId, group.groupId, true, "open");
  const handled = useGroupReports(userId, group.groupId, tab === "handled", "handled");
  const appeals = useGroupAppealReview(userId, group.groupId, ability.canReviewAppeals);
  const cards = groupReportCardsOf(open.reports);
  const [nowMs] = useState(() => Date.now());
  const tabs: { value: ReportsTab; label: string }[] = [
    { value: "open", label: t({ message: "Open", context: "report-status" }) },
    { value: "handled", label: t`Handled` },
    ...(ability.canReviewAppeals ? [{ value: "appeals" as const, label: t`Appeals` }] : []),
  ];
  const intro =
    tab === "open"
      ? t`Reports stay anonymous: you see how many people reported and why, not who. Scam, impersonation and illegal reports also go to Sigla.`
      : tab === "handled"
        ? t`Reports handled in the last 30 days.`
        : t`Members can appeal a staff decision once, within 7 days. Appeals go to an admin who didn’t make the decision, so you won’t see appeals about your own.`;
  return (
    <>
      <Header title={t`Reports`} border={false} />
      <SettingsScroll>
        <Segmented<ReportsTab>
          testID="group-settings-reports-tabs"
          accessibilityRole="tab"
          options={tabs}
          value={tab}
          onChange={setTab}
        />
        <SettingsNote>{intro}</SettingsNote>
        {tab === "open" &&
          (open.loading ? (
            <LoadingPanel testID="group-settings-reports-loading" />
          ) : cards.length === 0 ? (
            <SettingsNote>{t`No open reports.`}</SettingsNote>
          ) : (
            <View className="gap-3">
              {cards.map((card) => (
                <OpenCard key={card.key} card={card} group={group} nowMs={nowMs} />
              ))}
            </View>
          ))}
        {tab === "handled" &&
          (handled.reports.length === 0 ? (
            <SettingsNote>
              {handled.loading ? t`Loading reports…` : t`Nothing handled in the last 30 days.`}
            </SettingsNote>
          ) : (
            <Card pad="none" radius="grouped" className="overflow-hidden">
              {handled.reports.map((report, index) => (
                <HandledRow
                  key={report.reportId}
                  report={report}
                  nowMs={nowMs}
                  last={index === handled.reports.length - 1}
                />
              ))}
            </Card>
          ))}
        {tab === "appeals" &&
          (appeals.loading ? (
            <LoadingPanel testID="group-settings-appeals-loading" />
          ) : appeals.appeals.length === 0 ? (
            <SettingsNote>{t`No appeals waiting for you.`}</SettingsNote>
          ) : (
            <Card pad="none" radius="grouped" className="overflow-hidden">
              {appeals.appeals.map((appeal, index) => (
                <AppealRow
                  key={appeal.appealId}
                  appeal={appeal}
                  selfId={userId}
                  groupId={group.groupId}
                  nowMs={nowMs}
                  last={index === appeals.appeals.length - 1}
                />
              ))}
            </Card>
          ))}
      </SettingsScroll>
    </>
  );
}

function OpenCard({
  card,
  group,
  nowMs,
}: {
  readonly card: GroupReportCard;
  readonly group: GroupView;
  readonly nowMs: number;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const nav = useGroupSettingsNav(group.groupId);
  const summary = useReportCardSummary(card, group, nowMs);
  return (
    <Pressable
      testID={`group-report-card-${card.key}`}
      accessibilityRole="button"
      accessibilityLabel={`${summary.kindLabel} · ${summary.countLabel} · ${summary.author.handle}`}
      onPress={() => nav.report(card.key)}
    >
      <Card pad="none" radius="grouped">
        <View className="gap-2 px-gutter py-3">
          <View className="flex-row flex-wrap items-center gap-1.5">
            <Text className="flex-1 text-label font-semibold text-foreground">
              {`${summary.kindLabel} · ${summary.countLabel}`}
            </Text>
            {card.priority && <Tag tone="accent">{t`Sigla reviews`}</Tag>}
          </View>
          <View className="flex-row gap-2.5">
            <UserAvatar
              avatar={summary.author.user?.avatar ?? { kind: "preset", id: "default" }}
              size={32}
            />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-label text-foreground" numberOfLines={1}>
                <Text className="font-semibold text-foreground">{summary.author.handle}</Text>
                <Text className="text-text-3">{` ${summary.where}`}</Text>
              </Text>
              {summary.body !== "" && (
                <Text className="text-body text-foreground" numberOfLines={2}>
                  {summary.body}
                </Text>
              )}
            </View>
            <View className="self-center">
              <Icon name="chevron-forward" size={14} color={colors.text3} />
            </View>
          </View>
          <Text className="text-label text-text-3">
            {i18n._(
              msg({
                message: `${ph({ reasons: summary.reasonsLine })} · ${ph({ ago: summary.latestAgo })}`,
              }),
            )}
          </Text>
        </View>
      </Card>
    </Pressable>
  );
}

function HandledRow({
  report,
  nowMs,
  last,
}: {
  readonly report: GroupReportView;
  readonly nowMs: number;
  readonly last: boolean;
}) {
  const { t, i18n } = useLingui();
  const reasonLabel = useReasonLabel();
  const ago = useAgoLabel(nowMs);
  const target = usePeerHandle(report.evidence?.senderId ?? report.targetUserId ?? "");
  const by = usePeerHandle(report.handled?.byUserId ?? "");
  const handled = report.handled;
  const reason = reasonLabel(report.reason);
  const targetHandle = target.handle;
  const title =
    report.targetKind === "group_message"
      ? i18n._(msg({ message: `Message from ${ph({ targetHandle })} · ${ph({ reason })}` }))
      : i18n._(msg({ message: `User ${ph({ targetHandle })} · ${ph({ reason })}` }));
  const when = handled === null ? "" : ago(handled.at);
  const byHandle = by.handle;
  const meta =
    handled === null
      ? ""
      : handled.bySigla
        ? i18n._(msg({ message: `Handled by Sigla · ${ph({ when })}` }))
        : handled.status === "dismissed"
          ? i18n._(msg({ message: `No violation · ${ph({ byHandle })} · ${ph({ when })}` }))
          : i18n._(msg({ message: `Handled by ${ph({ byHandle })} · ${ph({ when })}` }));
  return (
    <View className="pl-gutter" testID={`group-report-handled-${report.reportId}`}>
      <View
        className={`min-h-[60px] flex-row items-center gap-2.5 py-2 pr-gutter ${last ? "" : "border-b border-hair"}`}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-body text-foreground" numberOfLines={1}>
            {title}
          </Text>
          <Text className="text-label text-text-3" numberOfLines={1}>
            {meta}
          </Text>
        </View>
        <View className="items-end gap-1">
          <Tag>{handled?.status === "dismissed" ? t`No violation` : t`Handled`}</Tag>
          {report.siglaReviewing && <Tag tone="accent">{t`Sigla still reviewing`}</Tag>}
        </View>
      </View>
    </View>
  );
}

function AppealRow({
  appeal,
  selfId,
  groupId,
  nowMs,
  last,
}: {
  readonly appeal: GroupAppealReviewView;
  readonly selfId: string;
  readonly groupId: string;
  readonly nowMs: number;
  readonly last: boolean;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const nav = useGroupSettingsNav(groupId);
  const appellant = usePeerHandle(appeal.appellantId);
  const actor = usePeerHandle(appeal.disposition.actorId);
  const decisionLabel = useAppealDecisionLabel();
  const decided = decisionTimeOf(i18n, appeal.disposition.createdAt, nowMs);
  const when =
    decided === null
      ? ""
      : decided.today
        ? i18n._(msg({ message: `Today ${ph({ time: decided.label })}` }))
        : decided.label;
  const meta =
    appeal.reconsider === true || appeal.disposition.actorId === selfId
      ? t`Your decision · No other admin can review it`
      : i18n._(
          msg({
            message: `${ph({ decision: decisionLabel(appeal) })} by ${ph({ actor: actor.handle })} · ${ph({ when })}`,
          }),
        );
  return (
    <Pressable
      className="pl-gutter"
      testID={`group-appeal-${appeal.appealId}`}
      accessibilityRole="button"
      accessibilityLabel={i18n._(msg({ message: `${ph({ who: appellant.handle })} appealed` }))}
      onPress={() => nav.appeal(appeal.appealId)}
    >
      <View
        className={`min-h-[64px] flex-row items-center gap-3 py-2.5 pr-3 ${last ? "" : "border-b border-hair"}`}
      >
        <UserAvatar
          avatar={appellant.user?.avatar ?? { kind: "preset", id: "default" }}
          size={40}
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-body text-foreground" numberOfLines={1}>
            <Trans>
              <Text className="font-semibold text-foreground">{appellant.handle}</Text> appealed
            </Trans>
          </Text>
          <Text className="text-label text-text-3" numberOfLines={1}>
            {meta}
          </Text>
        </View>
        <Icon name="chevron-forward" size={14} color={colors.text3} />
      </View>
    </Pressable>
  );
}
