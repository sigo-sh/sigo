// 群通知设置 sheet（SIGLA-2293，ADR-0281 §6）：通知级别（公开群 mentions / none，私密群多 all）+ 限时静音 1 / 8 小时。
// sheet 由群页持有，选中即提交并关闭；级别与静音都存在本人收件箱 DO，多端同步。照稿 `mobile-group-sheet-notify`
// （SIGLA-2332）：每档一行说明、选中挂对勾，静音中只剩 Unmute + 到期时刻。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { GroupInboxEntryView, GroupMuteDuration, GroupNotifyLevel } from "@sigla/social";
import { groupNotifyLevelsFor, isSameLocalDay } from "@sigla/social/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, SettingsGroup, SettingsRow, SheetHeader } from "../../../ui";

export type GroupNotifyChoice =
  | { readonly kind: "notify"; readonly notify: GroupNotifyLevel }
  | { readonly kind: "mute"; readonly duration: GroupMuteDuration | null };

export function GroupNotifySheet({
  entry,
  muted,
  onSelect,
}: {
  readonly entry: GroupInboxEntryView;
  readonly muted: boolean;
  readonly onSelect: (choice: GroupNotifyChoice) => void;
}) {
  const { t, i18n } = useLingui();
  const formatMutedUntil = (iso: string) => {
    const until = new Date(iso);
    const sameDay = isSameLocalDay(until.getTime(), new Date().getTime());
    return i18n.date(
      until,
      sameDay
        ? { hour: "2-digit", minute: "2-digit" }
        : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
    );
  };
  const colors = useThemeColors();
  // 档位由内核定（公开群没有 all，ADR-0281 §6），这里只配文案。
  const copy: Record<GroupNotifyLevel, { readonly label: string; readonly sub: string }> = {
    all: { label: t`All messages`, sub: t`Every message, bundled into one alert a minute` },
    mentions: {
      label: t`Mentions and replies`,
      sub: t`Default. Other new messages show as a dot`,
    },
    none: { label: t`Nothing`, sub: t`No alerts. @ mentions still show a count` },
  };
  const levels = groupNotifyLevelsFor(entry.visibility).map((notify) => ({
    notify,
    ...copy[notify],
  }));
  // 到期跨日时带日期，免得「Muted until 04:00」读成今天（SIGLA-2332 review）。
  const mutedUntil = entry.mutedUntil === null ? null : formatMutedUntil(entry.mutedUntil);
  return (
    <>
      <SheetHeader title={t`Notifications`} />
      <SettingsGroup title={t`Notify me about`}>
        {levels.map((level, index) => (
          <SettingsRow
            key={level.notify}
            testID={`group-notify-${level.notify}`}
            label={level.label}
            sub={level.sub}
            control={
              entry.notify === level.notify ? (
                <Icon name="checkmark" size={18} color={colors.primary} />
              ) : undefined
            }
            accessibilityState={{ selected: entry.notify === level.notify }}
            last={index === levels.length - 1}
            onPress={() => onSelect({ kind: "notify", notify: level.notify })}
          />
        ))}
      </SettingsGroup>
      <SettingsGroup>
        {muted ? (
          <SettingsRow
            testID="group-unmute"
            label={t`Unmute`}
            {...(mutedUntil === null
              ? {}
              : { sub: i18n._(msg({ message: `Muted until ${ph({ mutedUntil })}` })) })}
            onPress={() => onSelect({ kind: "mute", duration: null })}
          />
        ) : (
          <>
            <SettingsRow
              testID="group-mute-1h"
              label={t`Mute for 1 hour`}
              last={false}
              onPress={() => onSelect({ kind: "mute", duration: "1h" })}
            />
            <SettingsRow
              testID="group-mute-8h"
              label={t`Mute for 8 hours`}
              onPress={() => onSelect({ kind: "mute", duration: "8h" })}
            />
          </>
        )}
      </SettingsGroup>
    </>
  );
}
