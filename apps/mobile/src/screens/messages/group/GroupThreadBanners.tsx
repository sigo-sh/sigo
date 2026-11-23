// 群页横幅（SIGLA-2331 照 `mobile-group-notices` / `mobile-group-raid` 稿）：频道栏 / 置顶条之下、消息流之上。
//  * 处置通知（ADR-0282 §4）：warning Callout（标题 = 处置 + 期限 + 原因，正文 = 影响，脚注 = 剩余 · 申诉期），
//    下方右对齐 Appeal（surface 小钮）或 Appeal submitted 标签；哪些挂着由内核判；
//  * 防突袭（ADR-0282 §2）：只有 staff 收到，自动开启写人数与倍数，Review 开群设置，可关。
//  * 群标识（SIGLA-2335 照 `mobile-group-guest` 稿 flag）：诈骗 / 冒充 short 色 Callout，所有人可见，排最前。
//  * 系统通知（SIGLA-2335）：本群未读的举报结果 / 申诉成立，关掉 = 标已读。
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import {
  useNoticeReason,
  type GroupFlag,
  type GroupNoticeBanner,
  type GroupRaidBanner,
  type GroupSystemBanner,
} from "@sigla/social";
import { dayLabel, formatGroupRetryCountdown, untilLabel } from "@sigla/social/shell";

import { Button, Callout, Tag } from "../../../ui";

export function GroupThreadBanners({
  flag,
  system,
  notices,
  raid,
  onAppeal,
  onReviewRaid,
  onDismissSystem,
}: {
  readonly flag: GroupFlag | null;
  readonly system: readonly GroupSystemBanner[];
  readonly notices: readonly GroupNoticeBanner[];
  readonly raid: GroupRaidBanner | null;
  readonly onAppeal: (banner: GroupNoticeBanner) => void;
  readonly onReviewRaid: () => void;
  /** 关掉一条系统通知横幅（标已读）。 */
  readonly onDismissSystem: (notificationId: string) => void;
}) {
  const { t, i18n } = useLingui();
  // 关掉的是「这一轮」防突袭：按到期时刻记，下一轮（新的到期）重新出现。
  const [dismissedRaid, setDismissedRaid] = useState<string | null>(null);
  const showRaid = raid !== null && dismissedRaid !== raid.until;
  if (flag === null && system.length === 0 && notices.length === 0 && !showRaid) return null;
  return (
    <View className="gap-2 px-gutter pb-2">
      {flag !== null && (
        <Callout
          testID="group-flagged-warning"
          tone="short"
          title={flag === "scam" ? t`Possible scam` : t`Possible impersonation`}
        >
          {flag === "scam"
            ? t`Sigla flagged this group as a possible scam. Don’t send funds or share recovery phrases, private keys or signatures.`
            : t`Sigla flagged this group for pretending to be an official group or another team. Don’t trust its links or DMs.`}
        </Callout>
      )}
      {system.map((banner) => (
        <Callout
          key={banner.notificationId}
          testID={`group-system-banner-${banner.kind}`}
          tone={banner.kind === "report-no-violation" ? "neutral" : "info"}
          title={banner.kind === "appeal-upheld" ? t`Appeal approved` : t`Report reviewed`}
          onDismiss={() => onDismissSystem(banner.notificationId)}
          dismissLabel={t`Dismiss`}
        >
          {banner.kind === "appeal-upheld"
            ? t`We reviewed your appeal and reversed this decision.`
            : banner.kind === "report-no-violation"
              ? t`Thanks for your report. We reviewed it and didn’t find a rule violation.`
              : t`Thanks for your report. We reviewed it and took action.`}
        </Callout>
      ))}
      {showRaid && (
        <BannerWithAction
          action={
            <Button
              testID="group-raid-review"
              variant="secondary"
              size="small"
              onPress={onReviewRaid}
            >
              {t`Review`}
            </Button>
          }
        >
          <Callout
            testID="group-raid-banner"
            tone="warning"
            title={
              raid.joinsLastMinute === null
                ? t`Raid protection is on`
                : t`Raid protection turned on automatically`
            }
            footer={
              <Text className="text-label text-warning">
                {i18n._(
                  msg({
                    message: `${ph({ left: formatGroupRetryCountdown(raid.secondsLeft) })} left`,
                  }),
                )}
              </Text>
            }
            onDismiss={() => setDismissedRaid(raid.until)}
            dismissLabel={t`Dismiss`}
          >
            <RaidBody raid={raid} />
          </Callout>
        </BannerWithAction>
      )}
      {notices.map((banner) => (
        <GroupNoticeBannerRow
          key={banner.notice.noticeId}
          banner={banner}
          onAppeal={() => onAppeal(banner)}
        />
      ))}
    </View>
  );
}

function BannerWithAction({
  children,
  action,
}: {
  readonly children: ReactNode;
  readonly action: ReactNode;
}) {
  return (
    <View className="gap-1.5">
      {children}
      {action !== null && <View className="self-end">{action}</View>}
    </View>
  );
}

function RaidBody({ raid }: { readonly raid: GroupRaidBanner }) {
  const { i18n } = useLingui();
  const until = i18n.date(new Date(raid.until), { hour: "2-digit", minute: "2-digit" });
  const joins = raid.joinsLastMinute;
  const multiple = raid.multiple;
  if (joins === null)
    return i18n._(
      msg({ message: `New members can’t post until ${ph({ until })}. Only staff see this.` }),
    );
  if (multiple === null)
    return i18n._(
      msg({
        message: `${ph({ joins })} people joined in the last minute. New members can’t post until ${ph({ until })}. Only staff see this.`,
      }),
    );
  return i18n._(
    msg({
      message: `${ph({ joins })} people joined in the last minute, about ${ph({ multiple })}× the usual rate. New members can’t post until ${ph({ until })}. Only staff see this.`,
    }),
  );
}

function GroupNoticeBannerRow({
  banner,
  onAppeal,
}: {
  readonly banner: GroupNoticeBanner;
  readonly onAppeal: () => void;
}) {
  const { t, i18n } = useLingui();
  const { notice } = banner;
  // 渲染期固定一次「现在」：禁言到期是当天只给时刻，否则带日期。
  const [nowMs] = useState(() => Date.now());
  const until = notice.expiresAt === null ? null : untilLabel(i18n, notice.expiresAt, nowMs);
  const appealUntil = dayLabel(i18n, notice.appealDeadline);
  const reason = useNoticeReason(notice.reason);
  const rejected = banner.appeal === "rejected";
  const title = rejected ? t`Appeal denied` : noticeTitle(i18n, notice.kind, until, reason);
  const body = rejected
    ? rejectedBody(i18n, notice.kind, until, reason)
    : noticeBody(i18n, notice.kind, notice.reason === "automod", banner.mutedMinutes);
  const left =
    banner.secondsLeft === null
      ? null
      : i18n._(
          msg({ message: `${ph({ left: formatGroupRetryCountdown(banner.secondsLeft) })} left` }),
        );
  const appealLine =
    banner.appeal === "available" && appealUntil !== null
      ? i18n._(msg({ message: `You can appeal until ${ph({ appealUntil })}.` }))
      : null;
  const sub = [left, appealLine].filter((part) => part !== null).join(" · ");
  return (
    <BannerWithAction
      action={
        banner.appeal === "available" ? (
          <Button
            testID={`group-appeal-open-${notice.noticeId}`}
            variant="secondary"
            size="small"
            onPress={onAppeal}
          >
            {t`Appeal`}
          </Button>
        ) : banner.appeal === "open" ? (
          <Tag>{t`Appeal submitted`}</Tag>
        ) : null
      }
    >
      <Callout
        testID="group-moderation-notice"
        tone="warning"
        title={title}
        {...(sub === "" ? {} : { footer: <Text className="text-label text-warning">{sub}</Text> })}
      >
        {body}
      </Callout>
    </BannerWithAction>
  );
}

type I18n = ReturnType<typeof useLingui>["i18n"];
type NoticeKind = GroupNoticeBanner["notice"]["kind"];

/** 处置标题（照 `mobile-group-notices` 稿）：处置 + 期限 + 原因类别。 */
function noticeTitle(i18n: I18n, kind: NoticeKind, until: string | null, reason: string): string {
  switch (kind) {
    case "timeout":
      return until === null
        ? i18n._(msg({ message: `You’re muted (${ph({ reason })}).` }))
        : i18n._(msg({ message: `You’re muted until ${ph({ until })} (${ph({ reason })}).` }));
    case "ban":
      return i18n._(msg({ message: `You were banned from this group (${ph({ reason })}).` }));
    case "kick":
      return i18n._(msg({ message: `You were removed from this group (${ph({ reason })}).` }));
    case "social_suspended":
      return i18n._(msg({ message: "Your social features are suspended, so you can only read." }));
    case "message_held":
      return i18n._(msg({ message: `One of your messages is under review (${ph({ reason })}).` }));
    case "message_removed":
      return i18n._(
        msg({ message: `A moderator removed one of your messages (${ph({ reason })}).` }),
      );
  }
}

/** 处置正文：这条处置对我意味着什么；消息被删 / 封禁没有正文。 */
function noticeBody(
  i18n: I18n,
  kind: NoticeKind,
  automod: boolean,
  minutes: number | null,
): ReactNode {
  switch (kind) {
    case "timeout":
      if (!automod)
        return i18n._(
          msg({ message: "You can read this group, but can’t post or react until then." }),
        );
      return minutes === null ? (
        i18n._(
          msg({
            message: "Several of your messages were blocked within a minute, so posting is paused.",
          }),
        )
      ) : (
        <Plural
          value={minutes}
          one="Several of your messages were blocked within a minute, so posting is paused for # minute."
          other="Several of your messages were blocked within a minute, so posting is paused for # minutes."
        />
      );
    case "kick":
      return i18n._(msg({ message: "You can still read this public group and join again." }));
    case "social_suspended":
      return i18n._(
        msg({
          message:
            "This applies to every group and direct message: you can’t post, react, join or create groups.",
        }),
      );
    case "message_held":
      return i18n._(msg({ message: "Others see it collapsed until a moderator reviews it." }));
    case "ban":
    case "message_removed":
      return undefined;
  }
}

/** 申诉被驳回（照稿 appeal-rejected）：终审，不能再申诉。 */
function rejectedBody(i18n: I18n, kind: NoticeKind, until: string | null, reason: string): string {
  return kind === "timeout" && until !== null
    ? i18n._(
        msg({
          message: `We reviewed your appeal and kept the mute until ${ph({ until })} (${ph({ reason })}). This decision is final and can’t be appealed again.`,
        }),
      )
    : i18n._(
        msg({
          message: `We reviewed your appeal and kept this decision (${ph({ reason })}). This decision is final and can’t be appealed again.`,
        }),
      );
}
