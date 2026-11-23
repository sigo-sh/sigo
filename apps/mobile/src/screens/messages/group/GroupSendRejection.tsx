// 群发送被同步规则拒绝的 Not sent 行（ADR-0282 §2，SIGLA-2302；照 `mobile-group-rejection` 稿还原，SIGLA-2328）。
// 拒绝码来自服务端（`IMAGE_REJECTED` 是本地图片拒收）；能做什么（Retry 倒计时 / Edit / Delete）由 social 内核判，
// 壳只翻文案与渲染。两壳各一份（与私信 / 群规同理）。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useGroupSendRejection, type ThreadSendRejection } from "@sigla/social";
import { formatGroupRetryCountdown } from "@sigla/social/shell";

export function GroupSendRejection({
  testID,
  rejection,
  hasImages,
  onRetry,
  onEdit,
  onJoin,
  onDelete,
}: {
  readonly testID: string;
  readonly rejection: ThreadSendRejection;
  readonly hasImages: boolean;
  readonly onRetry: () => void;
  /** 缺省 = 页面不支持把正文放回输入框。 */
  readonly onEdit?: () => void;
  /** 不是成员（NOT_MEMBER）时的 Join group；缺省 = 不给。 */
  readonly onJoin?: () => void;
  readonly onDelete: () => void;
}) {
  const { t, i18n } = useLingui();
  const plan = useGroupSendRejection(rejection, hasImages);
  const reason = (() => {
    switch (rejection.code) {
      case "NOT_MEMBER":
        return i18n._(msg({ message: "You’re not a member of this group." }));
      case "CHANNEL_READ_ONLY":
        return i18n._(msg({ message: "Only moderators can post in this channel." }));
      case "GROUP_ARCHIVED":
        return i18n._(msg({ message: "This group is archived and read-only." }));
      case "SOCIAL_SUSPENDED":
        return i18n._(msg({ message: "Posting is unavailable on your account." }));
      case "TIMED_OUT":
        return i18n._(msg({ message: "You’re muted for a while." }));
      case "TERMS_REQUIRED":
        return i18n._(msg({ message: "Agree to the community rules before posting." }));
      case "JOIN_COOLDOWN":
        return i18n._(msg({ message: "New members can post 10 minutes after joining." }));
      case "RATE_LIMITED":
        return i18n._(msg({ message: "You’re sending messages too quickly." }));
      case "SLOW_MODE":
        return i18n._(msg({ message: "Slow mode is on in this channel." }));
      case "DUPLICATE":
        return i18n._(msg({ message: "You just sent the same message." }));
      case "SECRET_DETECTED":
        return i18n._(
          msg({ message: "Never share seed phrases or private keys. This message wasn’t sent." }),
        );
      case "LINK_NOT_ALLOWED":
        return i18n._(
          msg({
            message:
              "Links aren’t allowed here. Only approved domains can be shared, and new members can’t send links yet.",
          }),
        );
      case "ADDRESS_NOT_ALLOWED":
        return i18n._(
          msg({
            message:
              "Don’t post wallet addresses. Share positions, orders, or traders with a card or a mention.",
          }),
        );
      case "TOO_MANY_MENTIONS":
        return i18n._(msg({ message: "Too many mentions in one message. Mention fewer people." }));
      case "MENTION_ALL_FORBIDDEN":
        return i18n._(msg({ message: "Only admins can mention @everyone." }));
      case "BLOCKED_TERM":
        return i18n._(msg({ message: "This message contains a blocked phrase and wasn’t sent." }));
      case "RAID_MODE":
        return i18n._(
          msg({ message: "Raid protection is on. New members can’t post until it ends." }),
        );
      case "MEDIA_NOT_ALLOWED":
        return i18n._(msg({ message: "New members can’t send images yet." }));
      case "IMAGE_REJECTED":
        return i18n._(msg({ message: "This image can’t be sent." }));
      default:
        return i18n._(msg({ message: "This message wasn’t sent." }));
    }
  })();
  const suffix =
    plan.retry === null
      ? null
      : plan.retry.ready
        ? t`You can retry now.`
        : i18n._(
            msg({
              message: `Try again in ${ph({ countdown: formatGroupRetryCountdown(plan.retry.secondsLeft) })}.`,
            }),
          );
  return (
    <View testID={testID} className="max-w-[88%] items-end gap-0.5 px-1">
      <Text
        testID={`${testID}-reason`}
        accessibilityRole="alert"
        className="text-right text-caption text-short tabular-nums"
      >
        {suffix === null ? reason : `${reason} ${suffix}`}
      </Text>
      <View className="flex-row gap-4">
        {plan.retry !== null && (
          <Pressable
            testID={`${testID}-retry`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !plan.retry.ready }}
            disabled={!plan.retry.ready}
            onPress={onRetry}
            className={`py-1.5 ${plan.retry.ready ? "" : "opacity-40"}`}
          >
            <Text className="text-label font-semibold text-info">{t`Retry`}</Text>
          </Pressable>
        )}
        {plan.join && onJoin !== undefined && (
          <Pressable
            testID={`${testID}-join`}
            accessibilityRole="button"
            onPress={onJoin}
            className="py-1.5"
          >
            <Text className="text-label font-semibold text-foreground">{t`Join group`}</Text>
          </Pressable>
        )}
        {plan.edit && onEdit !== undefined && (
          <Pressable
            testID={`${testID}-edit`}
            accessibilityRole="button"
            onPress={onEdit}
            className="py-1.5"
          >
            <Text className="text-label font-semibold text-foreground">{t`Edit`}</Text>
          </Pressable>
        )}
        <Pressable
          testID={`${testID}-delete`}
          accessibilityRole="button"
          onPress={onDelete}
          className="py-1.5"
        >
          <Text className="text-label font-semibold text-short">{t`Delete`}</Text>
        </Pressable>
      </View>
    </View>
  );
}
