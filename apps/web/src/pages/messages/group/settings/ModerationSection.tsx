// 群设置 · Moderation（moderator+；照 `web-group-settings-moderation` / `-moderation-lists` 稿）：
//  * 顶部：自动防突袭横幅（Turn off）——自建群没有 staff 频道时的落点；防突袭开关；频道慢速档位；
//  * 链接白名单与屏蔽词见 `ModerationLists`（admin+ 可改，moderator 与自动群只读）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ShieldAlert } from "lucide-react";

import {
  useDurationLabel,
  useGroupThreadStatus,
  type GroupAdmin,
  type GroupSettingsAbilities,
  type GroupView,
} from "@sigla/social";
import {
  formatGroupRetryCountdown,
  GROUP_SLOW_MODE_TIERS,
  groupActiveTimeoutUntil,
  groupSecondsUntil,
} from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";
import { toast } from "@sigla/uikit/ui/sonner";
import { Switch } from "@sigla/uikit/ui/switch";

import { ChannelGlyph } from "./ChannelsSection";
import { AllowedLinks, BlockedWords } from "./ModerationLists";

const NO_APPEALS = new Map<string, "open" | "accepted" | "rejected">();

export function ModerationSection({
  group,
  ability,
  admin,
}: {
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly admin: GroupAdmin;
}) {
  const { t } = useLingui();
  const listsEdit = ability.canEdit;
  return (
    <div className="flex flex-col gap-7" data-testid="group-settings-moderation">
      <RaidBlock group={group} ability={ability} admin={admin} />
      <SlowModeBlock group={group} admin={admin} />
      <AllowedLinks ability={ability} admin={admin} editable={listsEdit} />
      <BlockedWords admin={admin} editable={listsEdit} />
      {!listsEdit && (
        <span className="text-label text-muted-foreground">
          {ability.managed
            ? t`Sigla sets the allowed links and blocked words for this group.`
            : t`Only admins and the owner can change allowed links and blocked words.`}
        </span>
      )}
    </div>
  );
}

function RaidBlock({
  group,
  ability,
  admin,
}: {
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly admin: GroupAdmin;
}) {
  const { t, i18n } = useLingui();
  const status = useGroupThreadStatus(group, NO_APPEALS);
  const [nowMs] = useState(() => Date.now());
  const until = groupActiveTimeoutUntil(admin.settings?.raidModeUntil, nowMs);
  const raid = status.raid;
  const on = until !== null || raid !== null;
  const auto = raid !== null && raid.joinsLastMinute !== null;
  const [pending, setPending] = useState(false);
  const setRaid = (active: boolean) => {
    setPending(true);
    void admin.setRaidMode(active).then((error) => {
      setPending(false);
      if (error !== null) toast.error(t`Couldn’t update raid protection. Try again.`);
    });
  };
  // 刚手动开、群视图还没刷新时 status.raid 为空：按审核设置里的到期时刻兜底倒计时。
  const secondsLeft = raid?.secondsLeft ?? groupSecondsUntil(until, nowMs);
  const left = secondsLeft === null ? null : formatGroupRetryCountdown(secondsLeft);
  const endsAt =
    raid === null ? null : i18n.date(new Date(raid.until), { hour: "2-digit", minute: "2-digit" });
  return (
    <>
      {auto && raid !== null && (
        <div
          role="status"
          className="bg-warning/10 border-warning/30 rounded-container flex items-start gap-2.5 border py-3 pr-3 pl-3.5"
          data-testid="group-settings-raid-banner"
        >
          <ShieldAlert className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-label font-semibold">
              {t`Raid protection turned on automatically`}
            </span>
            <span className="text-caption">
              {raid.multiple === null ? (
                <Trans>
                  {raid.joinsLastMinute} people joined in the last minute. People who joined since
                  it turned on can’t post until it ends.
                </Trans>
              ) : (
                <Trans>
                  {raid.joinsLastMinute} people joined in the last minute, about {raid.multiple}×
                  the usual rate. People who joined since it turned on can’t post until it ends.
                </Trans>
              )}
            </span>
            <span className="text-caption text-muted-foreground tabular-nums">
              <Trans>
                Ends at {endsAt} · {left} left
              </Trans>
            </span>
          </span>
          <Button
            type="button"
            size="small"
            variant="outline"
            loading={pending}
            data-testid="group-settings-raid-off"
            onClick={() => setRaid(false)}
          >
            {t`Turn off`}
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-2.5">
        <div className="border-hair rounded-container flex items-start gap-4 border px-4 py-3.5">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body font-semibold">{t`Raid protection`}</span>
            <span className="text-label text-muted-foreground">
              {t`While it’s on, people who join can’t post. It turns off by itself after 30 minutes.`}
            </span>
            {on && left !== null && (
              <span className="text-label text-warning mt-1 flex items-center gap-1.5 tabular-nums">
                <span aria-hidden="true" className="bg-warning size-1.5 rounded-full" />
                {auto
                  ? i18n._(msg({ message: `On (automatic) · ${ph({ left })} left` }))
                  : i18n._(msg({ message: `On · ${ph({ left })} left` }))}
              </span>
            )}
          </span>
          <Switch
            size="md"
            checked={on}
            disabled={pending}
            aria-label={t`Raid protection`}
            data-testid="group-settings-raid"
            onCheckedChange={setRaid}
          />
        </div>
        <span className="text-caption text-muted-foreground px-0.5">
          {ability.managed
            ? t`It also turns on automatically when far more people join than usual. Sigla sets the threshold for this group.`
            : t`It also turns on automatically when 100 or more people join in a minute, 10× the usual rate.`}
        </span>
      </div>
    </>
  );
}

function SlowModeBlock({
  group,
  admin,
}: {
  readonly group: GroupView;
  readonly admin: GroupAdmin;
}) {
  const { t, i18n } = useLingui();
  const durationLabel = useDurationLabel();
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-0.5">
        <span className="text-body font-semibold">{t`Slow mode`}</span>
        <span className="text-label text-muted-foreground">
          {t`Members wait this long between messages in a channel. Moderators, admins and the owner aren’t limited.`}
        </span>
      </div>
      <ul className="border-hair rounded-container divide-hair flex flex-col divide-y border">
        {group.channels.map((channel) => {
          const note =
            channel.audience === "staff"
              ? t`Staff only`
              : channel.postPolicy === "staff"
                ? t`Only staff can post`
                : null;
          return (
            <li
              key={channel.channelId}
              className="flex min-h-12 items-center gap-3 py-2 pr-2.5 pl-3.5"
              data-testid={`group-settings-slow-${channel.channelId}`}
            >
              <ChannelGlyph channel={channel} />
              <span className="text-body min-w-0 flex-1 font-medium">{channel.name}</span>
              {note !== null ? (
                <span className="text-label text-muted-foreground">{note}</span>
              ) : (
                <div className="w-[140px] shrink-0">
                  <Select
                    value={String(channel.slowModeSeconds ?? 0)}
                    onValueChange={(next) =>
                      void admin.setSlowMode(channel.channelId, Number(next)).then((error) => {
                        if (error !== null) toast.error(t`Couldn’t change slow mode. Try again.`);
                      })
                    }
                  >
                    <SelectTrigger
                      size="sm"
                      variant="filled"
                      aria-label={i18n._(
                        msg({ message: `Slow mode for #${ph({ name: channel.name })}` }),
                      )}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {GROUP_SLOW_MODE_TIERS.map((seconds) => (
                        <SelectItem key={seconds} value={String(seconds)}>
                          {durationLabel(seconds)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
