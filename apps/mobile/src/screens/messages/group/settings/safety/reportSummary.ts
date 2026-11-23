// 举报卡摘要与申诉处置摘要（SIGLA-2334）：Reports 列表、举报详情、申诉详情共用。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useAgoLabel,
  useDurationLabel,
  useReasonLabel,
  type GroupAppealReviewView,
  type GroupReportCard,
  type GroupView,
} from "@sigla/social";
import { groupReportTargetOf, groupTimeoutSecondsOf } from "@sigla/social/shell";

import { usePeerHandle } from "../groupSettingsHooks";

/** 举报卡的目标与摘要（列表卡与详情页共用）：作者 / 被举报人、频道与时刻、正文或第一条备注。 */
export function useReportCardSummary(card: GroupReportCard, group: GroupView, nowMs: number) {
  const { t, i18n } = useLingui();
  const reasonLabel = useReasonLabel();
  const ago = useAgoLabel(nowMs);
  const { userId: authorId, isMessage } = groupReportTargetOf(card);
  const author = usePeerHandle(authorId);
  const channel = group.channels.find((item) => item.channelId === card.targetChannelId);
  const count = card.reportIds.length;
  const firstNote = card.notes[0];
  return {
    authorId,
    author,
    isMessage,
    count,
    kindLabel: isMessage
      ? t({ message: "Message", context: "message-noun" })
      : card.targetKind === "group"
        ? t`Group`
        : t`User`,
    countLabel:
      count === 1
        ? t`1 report`
        : i18n._(msg({ message: `${ph({ count: i18n.number(count) })} reports` })),
    where:
      isMessage && card.evidence !== null
        ? `${channel === undefined ? "" : `#${channel.name} · `}${i18n.date(new Date(card.evidence.createdAt), { hour: "2-digit", minute: "2-digit" })}`
        : (author.user?.displayName ?? ""),
    body: isMessage
      ? (card.evidence?.body ?? "")
      : firstNote === undefined
        ? ""
        : i18n._(
            msg({
              message: `Reporter ${ph({ n: firstNote.reporterNumber })}: “${ph({ detail: firstNote.detail })}”`,
            }),
          ),
    reasonsLine: card.reasons
      .map((entry) => `${reasonLabel(entry.reason)} ${i18n.number(entry.count)}`)
      .join(" · "),
    firstAgo: ago(card.firstAt),
    latestAgo: ago(card.latestAt),
  };
}

/** 申诉的处置摘要：`Muted for 1 day` / `Message removed` …（列表行与详情页共用）。 */
export function useAppealDecisionLabel(): (appeal: GroupAppealReviewView) => string {
  const { t, i18n } = useLingui();
  const durationLabel = useDurationLabel();
  return (appeal) => {
    const disposition = appeal.disposition;
    switch (disposition.kind) {
      case "message_remove":
        return t`Message removed`;
      case "message_hold":
        return t`Message held for review`;
      case "member_timeout": {
        const seconds = groupTimeoutSecondsOf(disposition.createdAt, disposition.expiresAt);
        return seconds === null
          ? t`Muted`
          : i18n._(msg({ message: `Muted for ${ph({ duration: durationLabel(seconds) })}` }));
      }
      case "member_kick":
        return t`Removed from the group`;
      case "member_ban":
        return t`Banned`;
      default:
        return t`Restricted`;
    }
  };
}
