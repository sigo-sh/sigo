// 群页头部的通知设置（SIGLA-2293，ADR-0281 §6）：通知级别（公开群 mentions / none，私密群多 all）+ 限时静音 1 / 8 小时。
// 级别与静音都存在本人收件箱 DO，经收件箱 WS 多端同步；推送、列表样式与角标都按它变。照稿 `web-chats-groups-notify`（SIGLA-2332）：
// 每档一行说明，静音中只剩 Unmute + 到期时刻。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Bell, BellOff } from "lucide-react";

import {
  useInboxEntryMuted,
  type GroupInboxEntryView,
  type GroupMuteDuration,
  type GroupNotifyLevel,
} from "@sigla/social";
import { groupNotifyLevelsFor, isSameLocalDay } from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

export function GroupNotifyMenu({
  entry,
  onNotify,
  onMute,
}: {
  readonly entry: GroupInboxEntryView;
  readonly onNotify: (notify: GroupNotifyLevel) => void;
  readonly onMute: (duration: GroupMuteDuration | null) => void;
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
  const muted = useInboxEntryMuted(entry);
  const quiet = muted || entry.notify === "none";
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
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="small"
          iconOnly
          variant="ghost"
          data-testid="group-notify-menu"
          aria-label={t`Notification settings`}
          className="text-muted-foreground hover:text-foreground size-7"
        >
          {quiet ? <BellOff /> : <Bell />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[280px]">
        <DropdownMenuLabel>{t`Notify me about`}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={entry.notify}
          onValueChange={(value) => onNotify(value as GroupNotifyLevel)}
        >
          {levels.map((level) => (
            <DropdownMenuRadioItem
              key={level.notify}
              value={level.notify}
              data-testid={`group-notify-${level.notify}`}
              className="items-start"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-px">
                <span>{level.label}</span>
                <span className="text-muted-foreground text-caption">{level.sub}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {muted ? (
          <DropdownMenuItem
            data-testid="group-unmute"
            className="items-start"
            onSelect={() => onMute(null)}
          >
            <Bell className="mt-0.5" />
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span>{t`Unmute`}</span>
              {mutedUntil !== null && (
                <span className="text-muted-foreground text-caption">
                  {i18n._(msg({ message: `Muted until ${ph({ mutedUntil })}` }))}
                </span>
              )}
            </span>
          </DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem data-testid="group-mute-1h" onSelect={() => onMute("1h")}>
              <BellOff />
              {t`Mute for 1 hour`}
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="group-mute-8h" onSelect={() => onMute("8h")}>
              <BellOff />
              {t`Mute for 8 hours`}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
