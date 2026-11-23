// 群页横幅（SIGLA-2331 照 `web-group-notices` / `web-group-raid` 稿）：频道栏 / 置顶条之下、消息流之上。
//  * 处置通知（ADR-0282 §4）：原因类别 + 期限 + 剩余 + 申诉期 + Appeal / Appeal submitted；哪些挂着由内核判
//    （过期禁言、已解除的撤权、过了申诉期的一次性处置都收起）；
//  * 防突袭（ADR-0282 §2）：只有 staff 收到，自动开启写人数与倍数，Review 去群设置的 Moderation 分区，可关。
//  * 群标识（SIGLA-2335 照 `web-group-guest` 稿 flag）：诈骗 / 冒充红色警示，所有人可见，排最前。
//  * 系统通知（SIGLA-2335）：本群未读的举报结果 / 申诉成立，关掉 = 标已读。
import { useState, type ReactNode } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Info,
  ShieldAlert,
  X,
} from "lucide-react";

import {
  useNoticeReason,
  type GroupFlag,
  type GroupNoticeBanner,
  type GroupRaidBanner,
  type GroupSystemBanner,
} from "@sigla/social";
import { dayLabel, formatGroupRetryCountdown, untilLabel } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { GROUP_COLUMN } from "./groupLayout";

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
  /** staff 横幅的 Review：打开群设置的 Moderation 分区。 */
  readonly onReviewRaid: () => void;
  /** 关掉一条系统通知横幅（标已读）。 */
  readonly onDismissSystem: (notificationId: string) => void;
}) {
  // 关掉的是「这一轮」防突袭：按到期时刻记，下一轮（新的到期）重新出现。
  const [dismissedRaid, setDismissedRaid] = useState<string | null>(null);
  const showRaid = raid !== null && dismissedRaid !== raid.until;
  if (flag === null && system.length === 0 && notices.length === 0 && !showRaid) return null;
  return (
    <div className={cn(GROUP_COLUMN, "flex shrink-0 flex-col gap-2 px-6 pt-2")}>
      {flag !== null && <GroupFlagBanner flag={flag} />}
      {system.map((banner) => (
        <GroupSystemBannerRow
          key={banner.notificationId}
          banner={banner}
          onDismiss={() => onDismissSystem(banner.notificationId)}
        />
      ))}
      {showRaid && (
        <GroupRaidBannerRow
          raid={raid}
          onReview={onReviewRaid}
          onDismiss={() => setDismissedRaid(raid.until)}
        />
      )}
      {notices.map((banner) => (
        <GroupNoticeBannerRow
          key={banner.notice.noticeId}
          banner={banner}
          onAppeal={() => onAppeal(banner)}
        />
      ))}
    </div>
  );
}

/** 横幅色调（照稿 TONE）：底 / 内描边 / 图标色；danger 的标题也用 destructive。 */
const BANNER_TONE = {
  danger: {
    box: "bg-destructive/10 ring-destructive/35",
    icon: "text-destructive",
    title: "text-destructive",
  },
  warning: { box: "bg-warning/10 ring-warning/30", icon: "text-warning", title: "text-foreground" },
  info: { box: "bg-info/8 ring-info/24", icon: "text-info", title: "text-foreground" },
  neutral: {
    box: "bg-fill-2 ring-transparent",
    icon: "text-muted-foreground",
    title: "text-foreground",
  },
} as const;

/** 横幅骨架：色调底 + 内描边，左图标、标题 / 正文 / 次行，右侧动作。 */
function ToneBanner({
  testId,
  tone = "warning",
  icon,
  title,
  body,
  sub,
  trailing,
}: {
  readonly testId: string;
  readonly tone?: keyof typeof BANNER_TONE;
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly body: ReactNode;
  readonly sub: ReactNode;
  readonly trailing: ReactNode;
}) {
  const palette = BANNER_TONE[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      data-testid={testId}
      className={cn(
        "rounded-container flex items-start gap-2.5 py-2.5 pr-2.5 pl-3 ring-1 ring-inset",
        palette.box,
      )}
    >
      <span aria-hidden className={cn("mt-0.5 shrink-0 [&_svg]:size-4", palette.icon)}>
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("text-label font-semibold", palette.title)}>{title}</span>
        {body !== null && <span className="text-caption text-foreground">{body}</span>}
        {sub !== null && (
          <span className="text-caption text-muted-foreground tabular-nums">{sub}</span>
        )}
      </div>
      {trailing}
    </div>
  );
}

function GroupRaidBannerRow({
  raid,
  onReview,
  onDismiss,
}: {
  readonly raid: GroupRaidBanner;
  readonly onReview: () => void;
  readonly onDismiss: () => void;
}) {
  const { t, i18n } = useLingui();
  const until = i18n.date(new Date(raid.until), { hour: "2-digit", minute: "2-digit" });
  const left = formatGroupRetryCountdown(raid.secondsLeft);
  const joins = raid.joinsLastMinute;
  const multiple = raid.multiple;
  return (
    <ToneBanner
      testId="group-raid-banner"
      icon={<ShieldAlert />}
      title={joins === null ? t`Raid protection is on` : t`Raid protection turned on automatically`}
      body={<RaidBody joins={joins} multiple={multiple} until={until} />}
      sub={<Trans>{left} left</Trans>}
      trailing={
        <>
          <Button
            type="button"
            size="small"
            variant="outline"
            data-testid="group-raid-review"
            className="self-center"
            onClick={onReview}
          >
            {t`Review`}
          </Button>
          <Button
            type="button"
            size="small"
            iconOnly
            variant="ghost"
            aria-label={t`Dismiss`}
            data-testid="group-raid-dismiss"
            className="text-muted-foreground"
            onClick={onDismiss}
          >
            <X />
          </Button>
        </>
      }
    />
  );
}

/** 防突袭正文：自动开启写人数（与倍数），手动开启只写到期。 */
function RaidBody({
  joins,
  multiple,
  until,
}: {
  readonly joins: number | null;
  readonly multiple: number | null;
  readonly until: string;
}) {
  if (joins === null)
    return <Trans>New members can’t post until {until}. Only staff see this.</Trans>;
  if (multiple === null)
    return (
      <Trans>
        {joins} people joined in the last minute. New members can’t post until {until}. Only staff
        see this.
      </Trans>
    );
  return (
    <Trans>
      {joins} people joined in the last minute, about {multiple}× the usual rate. New members can’t
      post until {until}. Only staff see this.
    </Trans>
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
  const title = rejected ? (
    <Trans>Appeal denied</Trans>
  ) : (
    <NoticeTitle kind={notice.kind} until={until} reason={reason} />
  );
  const body = rejected ? (
    <NoticeRejectedBody kind={notice.kind} until={until} reason={reason} />
  ) : (
    <NoticeBody
      kind={notice.kind}
      automod={notice.reason === "automod"}
      minutes={banner.mutedMinutes}
    />
  );
  const left =
    banner.secondsLeft === null ? null : (
      <Trans>{formatGroupRetryCountdown(banner.secondsLeft)} left</Trans>
    );
  const appealLine =
    banner.appeal === "available" && appealUntil !== null ? (
      <Trans>You can appeal until {appealUntil}.</Trans>
    ) : null;
  const sub =
    left !== null && appealLine !== null ? (
      <>
        {left} · {appealLine}
      </>
    ) : (
      (left ?? appealLine)
    );
  return (
    <ToneBanner
      testId="group-moderation-notice"
      icon={<AlertTriangle />}
      title={title}
      body={body}
      sub={sub}
      trailing={
        banner.appeal === "available" ? (
          <Button
            type="button"
            size="small"
            variant="outline"
            data-testid={`group-appeal-open-${notice.noticeId}`}
            className="self-center"
            onClick={onAppeal}
          >
            {t`Appeal`}
          </Button>
        ) : banner.appeal === "open" ? (
          <span
            data-testid={`group-appeal-submitted-${notice.noticeId}`}
            className="bg-fill-2 text-caption text-muted-foreground flex shrink-0 items-center gap-1 self-center rounded-full px-2 py-0.5 font-medium"
          >
            <Check aria-hidden className="size-3" />
            {t`Appeal submitted`}
          </span>
        ) : null
      }
    />
  );
}

type NoticeKind = GroupNoticeBanner["notice"]["kind"];

/** 处置标题（照 `web-group-notices` 稿）：处置 + 期限 + 原因类别。 */
function NoticeTitle({
  kind,
  until,
  reason,
}: {
  readonly kind: NoticeKind;
  readonly until: string | null;
  readonly reason: string;
}) {
  switch (kind) {
    case "timeout":
      return until === null ? (
        <Trans>You’re muted ({reason}).</Trans>
      ) : (
        <Trans>
          You’re muted until {until} ({reason}).
        </Trans>
      );
    case "ban":
      return <Trans>You were banned from this group ({reason}).</Trans>;
    case "kick":
      return <Trans>You were removed from this group ({reason}).</Trans>;
    case "social_suspended":
      return <Trans>Your social features are suspended, so you can only read.</Trans>;
    case "message_held":
      return <Trans>One of your messages is under review ({reason}).</Trans>;
    case "message_removed":
      return <Trans>A moderator removed one of your messages ({reason}).</Trans>;
  }
}

/** 处置正文：这条处置对我意味着什么；消息被删没有正文。 */
function NoticeBody({
  kind,
  automod,
  minutes,
}: {
  readonly kind: NoticeKind;
  readonly automod: boolean;
  readonly minutes: number | null;
}) {
  switch (kind) {
    case "timeout":
      if (!automod)
        return <Trans>You can read this group, but can’t post or react until then.</Trans>;
      return minutes === null ? (
        <Trans>Several of your messages were blocked within a minute, so posting is paused.</Trans>
      ) : (
        <Plural
          value={minutes}
          one="Several of your messages were blocked within a minute, so posting is paused for # minute."
          other="Several of your messages were blocked within a minute, so posting is paused for # minutes."
        />
      );
    case "kick":
      return <Trans>You can still read this public group and join again.</Trans>;
    case "social_suspended":
      return (
        <Trans>
          This applies to every group and direct message: you can’t post, react, join or create
          groups.
        </Trans>
      );
    case "message_held":
      return <Trans>Others see it collapsed until a moderator reviews it.</Trans>;
    case "ban":
    case "message_removed":
      return null;
  }
}

/** 申诉被驳回（照稿 appeal-rejected）：终审，不能再申诉。 */
function NoticeRejectedBody({
  kind,
  until,
  reason,
}: {
  readonly kind: NoticeKind;
  readonly until: string | null;
  readonly reason: string;
}) {
  return kind === "timeout" && until !== null ? (
    <Trans>
      We reviewed your appeal and kept the mute until {until} ({reason}). This decision is final and
      can’t be appealed again.
    </Trans>
  ) : (
    <Trans>
      We reviewed your appeal and kept this decision ({reason}). This decision is final and can’t be
      appealed again.
    </Trans>
  );
}

/** 群标识红色警示（照稿 flag）：诈骗 / 冒充。 */
function GroupFlagBanner({ flag }: { readonly flag: GroupFlag }) {
  const { t } = useLingui();
  return (
    <ToneBanner
      testId="group-flagged-warning"
      tone="danger"
      icon={<AlertCircle />}
      title={flag === "scam" ? t`Possible scam` : t`Possible impersonation`}
      body={
        flag === "scam"
          ? t`Sigla flagged this group as a possible scam. Don’t send funds or share recovery phrases, private keys or signatures.`
          : t`Sigla flagged this group for pretending to be an official group or another team. Don’t trust its links or DMs.`
      }
      sub={null}
      trailing={null}
    />
  );
}

/** 举报结果 / 申诉成立（Sigla 系统通知，照稿 report-actioned / report-no-violation / appeal-upheld），可关。 */
function GroupSystemBannerRow({
  banner,
  onDismiss,
}: {
  readonly banner: GroupSystemBanner;
  readonly onDismiss: () => void;
}) {
  const { t } = useLingui();
  const noViolation = banner.kind === "report-no-violation";
  return (
    <ToneBanner
      testId={`group-system-banner-${banner.kind}`}
      tone={noViolation ? "neutral" : "info"}
      icon={noViolation ? <Info /> : <CheckCircle2 />}
      title={banner.kind === "appeal-upheld" ? t`Appeal approved` : t`Report reviewed`}
      body={
        banner.kind === "appeal-upheld"
          ? t`We reviewed your appeal and reversed this decision.`
          : noViolation
            ? t`Thanks for your report. We reviewed it and didn’t find a rule violation.`
            : t`Thanks for your report. We reviewed it and took action.`
      }
      sub={null}
      trailing={
        <Button
          type="button"
          size="small"
          iconOnly
          variant="ghost"
          aria-label={t`Dismiss`}
          data-testid="group-system-banner-dismiss"
          className="text-muted-foreground"
          onClick={onDismiss}
        >
          <X />
        </Button>
      }
    />
  );
}
