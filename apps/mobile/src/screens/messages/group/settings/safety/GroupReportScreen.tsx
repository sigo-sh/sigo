// 举报详情（SIGLA-2334，稿 `mobile-group-settings-report` / `-report-user`）：moderator+，Reports 列表点卡片进来。
// 证据快照（消息举报）/ 被举报人（用户举报）+ 举报人数与原因分布 + 匿名备注 + 处理动作
// （删除 / 解除待审 · 禁言 / 移出 / 封禁 → 处置 sheet）+ No violation；scam / impersonation / illegal 标明 Sigla 仍复核
// （staff 处理不关单）。处置成功后把这张卡上的举报一起结案并回列表。
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useGroupAdmin,
  useGroupReports,
  useReasonLabel,
  type GroupReportCard,
} from "@sigla/social";
import { groupReportCardsOf } from "@sigla/social/shell";

import { notify } from "../../../../../platform/feedback/feedback";
import { Callout, Header, SettingsGroup, SettingsRow, Tag, useSheetWith } from "../../../../../ui";
import { UserAvatar } from "../../../../users/UserAvatar";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "../groupSettingsFrame";
import { useGroupSettingsNav, useRouteParam } from "../groupSettingsHooks";
import { MemberSanctionSheet, type MemberSanctionSubject } from "../MemberSanctionSheet";
import { useReportCardSummary } from "./reportSummary";

export function GroupReportScreen() {
  const { t } = useLingui();
  const key = useRouteParam("key") ?? "";
  return (
    <GroupSettingsFrame testID="group-settings-report-screen" title={t`Report`}>
      {(context) => <ReportLoader context={context} cardKey={key} />}
    </GroupSettingsFrame>
  );
}

function ReportLoader({
  context,
  cardKey,
}: {
  readonly context: GroupSettingsContext;
  readonly cardKey: string;
}) {
  const { t } = useLingui();
  const reports = useGroupReports(context.userId, context.group.groupId, true, "open");
  const card = groupReportCardsOf(reports.reports).find((item) => item.key === cardKey) ?? null;
  if (card === null)
    return (
      <>
        <Header title={t`Report`} border={false} />
        <SettingsScroll>
          <SettingsNote>
            {reports.loading ? t`Loading reports…` : t`This report has already been handled.`}
          </SettingsNote>
        </SettingsScroll>
      </>
    );
  return <ReportBody context={context} card={card} reports={reports} />;
}

function ReportBody({
  context,
  card,
  reports,
}: {
  readonly context: GroupSettingsContext;
  readonly card: GroupReportCard;
  readonly reports: ReturnType<typeof useGroupReports>;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const { userId, group, ability } = context;
  const admin = useGroupAdmin(userId, group.groupId, true);
  const nav = useGroupSettingsNav(group.groupId);
  const reasonLabel = useReasonLabel();
  const [nowMs] = useState(() => Date.now());
  const summary = useReportCardSummary(card, group, nowMs);
  const sanctionSheet = useSheetWith<MemberSanctionSubject>();
  // 防连点的进行中标记（不参与渲染，用 ref）。
  const busy = useRef(false);
  const handle = summary.author.handle;
  const topReason = card.reasons[0]?.reason ?? "other";

  const closeAll = async (status: "resolved" | "dismissed") => {
    for (const reportId of card.reportIds) {
      const error = await reports.resolve(reportId, status);
      if (error !== null && error !== "OPS_REVIEW_REQUIRED") {
        notify(t`Couldn’t update this report. Try again.`, "error");
        return;
      }
    }
    notify(status === "dismissed" ? t`Marked no violation.` : t`Report handled.`);
    nav.back();
  };
  const run = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    await action().catch(() => undefined);
    busy.current = false;
  };
  const moderateMessage = (action: "remove" | "release") =>
    run(async () => {
      if (card.evidence === null || card.targetChannelId === null) return;
      const error = await admin.moderateMessage(
        card.targetChannelId,
        card.evidence.seq,
        action,
        topReason,
      );
      if (error !== null) {
        notify(t`Couldn’t do that. Try again.`, "error");
        return;
      }
      if (action === "remove") await closeAll("resolved");
      else notify(t`Message shown to everyone again.`);
    });
  const sanction = (action: MemberSanctionSubject["action"]) => {
    if (summary.authorId === "") return;
    void sanctionSheet
      .present({ action, userId: summary.authorId, handle, reason: topReason })
      .then((outcome) => {
        if (outcome.status === "confirmed") void closeAll("resolved");
      });
  };

  return (
    <>
      <Header title={t`Report`} border={false} />
      <SettingsScroll>
        {summary.isMessage && card.evidence !== null ? (
          <SettingsGroup
            caption={t`Reported message`}
            footer={t`Saved when it was first reported. Edits or deletes after that don’t change it.`}
          >
            <View className="flex-row gap-2.5 px-gutter py-3" testID="group-report-evidence">
              <UserAvatar
                avatar={summary.author.user?.avatar ?? { kind: "preset", id: "default" }}
                size={36}
              />
              <View className="min-w-0 flex-1 gap-1">
                <Text className="text-label text-foreground">
                  <Text className="font-semibold text-foreground">{handle}</Text>
                  <Text className="text-text-3">{` ${summary.where}`}</Text>
                </Text>
                <Text className="text-title text-foreground">{card.evidence.body ?? ""}</Text>
              </View>
            </View>
          </SettingsGroup>
        ) : (
          <SettingsGroup caption={t`Reported person`}>
            <View
              className="flex-row items-center gap-3 px-gutter py-3"
              testID="group-report-person"
            >
              <UserAvatar
                avatar={summary.author.user?.avatar ?? { kind: "preset", id: "default" }}
                size={44}
              />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-title font-semibold text-foreground">
                  {summary.author.name || handle}
                </Text>
                <Text className="text-label text-text-3">{handle}</Text>
              </View>
            </View>
          </SettingsGroup>
        )}
        {card.priority && (
          <View className="-mt-3 flex-row gap-1.5 px-gutter">
            <Tag tone="accent">{t`Sigla reviews`}</Tag>
          </View>
        )}
        <SettingsGroup
          caption={summary.countLabel}
          footer={
            summary.count === 1
              ? i18n._(msg({ message: `Reported ${ph({ ago: summary.firstAgo })}` }))
              : i18n._(
                  msg({
                    message: `First reported ${ph({ first: summary.firstAgo })} · Latest ${ph({ latest: summary.latestAgo })}`,
                  }),
                )
          }
        >
          {card.reasons.map((entry) => (
            <SettingsRow
              key={entry.reason}
              label={reasonLabel(entry.reason)}
              value={i18n.number(entry.count)}
            />
          ))}
        </SettingsGroup>
        {card.notes.length > 0 && (
          <SettingsGroup
            caption={t`Notes from reporters`}
            footer={t`Reporters stay anonymous. Numbers only tell notes apart.`}
          >
            {card.notes.map((note, index) => (
              <View
                key={note.reporterNumber}
                className={`gap-0.5 px-gutter py-2.5 ${index === card.notes.length - 1 ? "" : "border-b border-hair"}`}
              >
                <Text className="text-label text-text-3">
                  {i18n._(msg({ message: `Reporter ${ph({ n: note.reporterNumber })}` }))}
                </Text>
                <Text className="text-body text-foreground">{`“${note.detail}”`}</Text>
              </View>
            ))}
          </SettingsGroup>
        )}
        {card.priority && (
          <Callout tone="info" title={t`Sigla reviews these reports too`}>
            {t`You can still act now. Your action won’t close this report.`}
          </Callout>
        )}
        <SettingsGroup
          caption={t`Actions`}
          {...(ability.canRemove
            ? {}
            : { footer: t`Only admins and the owner can remove or ban people.` })}
        >
          {summary.isMessage && (
            <SettingsRow
              testID="group-report-remove-message"
              label={t`Remove message`}
              destructive
              onPress={() => void moderateMessage("remove")}
            />
          )}
          {summary.isMessage && (
            <SettingsRow
              testID="group-report-approve-message"
              label={t`Approve message`}
              sub={t`Show it to everyone again`}
              onPress={() => void moderateMessage("release")}
            />
          )}
          {summary.authorId !== "" && (
            <SettingsRow
              testID="group-report-mute"
              label={i18n._(msg({ message: `Mute ${ph({ handle })}…` }))}
              chevron
              onPress={() => sanction("mute")}
            />
          )}
          {summary.authorId !== "" && ability.canRemove && (
            <SettingsRow
              testID="group-report-kick"
              label={i18n._(msg({ message: `Remove ${ph({ handle })} from group…` }))}
              destructive
              chevron
              onPress={() => sanction("kick")}
            />
          )}
          {summary.authorId !== "" && ability.canRemove && (
            <SettingsRow
              testID="group-report-ban"
              label={i18n._(msg({ message: `Ban ${ph({ handle })}…` }))}
              destructive
              chevron
              onPress={() => sanction("ban")}
            />
          )}
        </SettingsGroup>
        <SettingsGroup
          footer={t`No violation closes the report without action. People who reported it are told it was reviewed.`}
        >
          <SettingsRow
            testID="group-report-dismiss"
            label={t`No violation`}
            onPress={() => void run(() => closeAll("dismissed"))}
          />
          {summary.isMessage && card.evidence !== null && card.targetChannelId !== null && (
            <SettingsRow
              testID="group-report-jump"
              label={t`Jump to message`}
              chevron
              onPress={() =>
                // 群页就在设置栈底下：退回它并带上消息定位（不再叠一层群页）。
                router.dismissTo({
                  pathname: "/groups/[groupId]",
                  params: {
                    groupId: group.groupId,
                    channel: card.targetChannelId ?? "",
                    seq: String(card.evidence?.seq ?? ""),
                  },
                })
              }
            />
          )}
        </SettingsGroup>
      </SettingsScroll>
      <MemberSanctionSheet
        sheet={sanctionSheet}
        actorRole={ability.role}
        privateGroup={group.visibility === "private"}
        onSubmit={(subject, options) =>
          admin.moderateMember(
            subject.userId,
            subject.action === "mute" ? "timeout" : subject.action,
            options,
          )
        }
      />
    </>
  );
}
