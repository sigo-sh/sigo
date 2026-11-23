// Moderation（SIGLA-2334，稿 `mobile-group-settings-moderation`）：moderator+。入口：Group settings → Safety → Moderation，
// 或群页自动防突袭横幅的 Review。自动防突袭横幅（Turn off）+ 防突袭开关 + 频道慢速档位（iOS 下拉菜单）+ 白名单 / 屏蔽词入口。
import { useState } from "react";
import { Text } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useDurationLabel,
  useGroupAdmin,
  useGroupThreadStatus,
  type GroupChannelView,
} from "@sigla/social";
import {
  formatGroupRetryCountdown,
  GROUP_SLOW_MODE_TIERS,
  groupActiveTimeoutUntil,
  groupSecondsUntil,
} from "@sigla/social/shell";

import { notify } from "../../../../../platform/feedback/feedback";
import { Callout, Header, SettingsGroup, SettingsRow, Toggle } from "../../../../../ui";
import {
  GroupSettingsFrame,
  SettingsScroll,
  type GroupSettingsContext,
} from "../groupSettingsFrame";
import { useGroupSettingsNav } from "../groupSettingsHooks";

const NO_APPEALS = new Map<string, "open" | "accepted" | "rejected">();

export function GroupModerationScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-moderation-screen" title={t`Moderation`}>
      {(context) => <ModerationBody context={context} />}
    </GroupSettingsFrame>
  );
}

function ModerationBody({ context }: { readonly context: GroupSettingsContext }) {
  const { t, i18n } = useLingui();
  const { userId, group, ability } = context;
  const admin = useGroupAdmin(userId, group.groupId, true);
  const nav = useGroupSettingsNav(group.groupId);
  const status = useGroupThreadStatus(group, NO_APPEALS);
  const durationLabel = useDurationLabel();
  const [nowMs] = useState(() => Date.now());
  const [pending, setPending] = useState(false);
  const until = groupActiveTimeoutUntil(admin.settings?.raidModeUntil, nowMs);
  const raid = status.raid;
  const on = until !== null || raid !== null;
  const auto = raid !== null && raid.joinsLastMinute !== null;
  // 刚手动开、群视图还没刷新时 status.raid 为空：按审核设置里的到期时刻兜底倒计时。
  const secondsLeft = raid?.secondsLeft ?? groupSecondsUntil(until, nowMs);
  const left = secondsLeft === null ? null : formatGroupRetryCountdown(secondsLeft);
  const endsAt =
    raid === null ? null : i18n.date(new Date(raid.until), { hour: "2-digit", minute: "2-digit" });
  const hosts = admin.settings?.linkHosts.length ?? 0;
  const terms = admin.settings?.blockedTerms.length ?? 0;

  const setRaid = (active: boolean) => {
    setPending(true);
    void admin.setRaidMode(active).then((error) => {
      setPending(false);
      if (error !== null) notify(t`Couldn’t update raid protection. Try again.`, "error");
    });
  };
  const raidSub = !on
    ? t({ message: "Off", context: "toggle-value" })
    : left === null
      ? t`On`
      : auto
        ? i18n._(msg({ message: `On (automatic) · ${ph({ left })} left` }))
        : i18n._(msg({ message: `On · ${ph({ left })} left` }));

  return (
    <>
      <Header title={t`Moderation`} border={false} />
      <SettingsScroll>
        {auto && raid !== null && (
          <Callout
            testID="group-settings-raid-banner"
            tone="warning"
            title={t`Raid protection turned on automatically`}
            footer={
              <Text className="text-label text-warning">
                <Trans>
                  Ends at {endsAt} · {left} left
                </Trans>
              </Text>
            }
            action={{
              label: t`Turn off`,
              onPress: () => setRaid(false),
              loading: pending,
              testID: "group-settings-raid-off",
            }}
          >
            {raid.multiple === null ? (
              <Trans>
                {raid.joinsLastMinute} people joined in the last minute. People who joined since it
                turned on can’t post until it ends.
              </Trans>
            ) : (
              <Trans>
                {raid.joinsLastMinute} people joined in the last minute, about {raid.multiple}× the
                usual rate. People who joined since it turned on can’t post until it ends.
              </Trans>
            )}
          </Callout>
        )}
        <SettingsGroup
          footer={`${t`While it’s on, people who join can’t post. It turns off by itself after 30 minutes.`} ${
            ability.managed
              ? t`It also turns on automatically when far more people join than usual.`
              : t`It also turns on automatically when 100 or more people join in a minute, 10× the usual rate.`
          }`}
        >
          <SettingsRow
            testID="group-settings-raid"
            label={t`Raid protection`}
            sub={raidSub}
            control={
              <Toggle
                on={on}
                onChange={setRaid}
                disabled={pending}
                accessibilityLabel={t`Raid protection`}
                testID="group-settings-raid-control"
              />
            }
          />
        </SettingsGroup>
        <SettingsGroup
          caption={t`Slow mode`}
          footer={t`Members wait this long between messages in a channel. Moderators, admins and the owner aren’t limited.`}
        >
          {group.channels.map((channel) => (
            <SlowModeRow
              key={channel.channelId}
              channel={channel}
              durationLabel={durationLabel}
              onSet={(seconds) =>
                void admin.setSlowMode(channel.channelId, seconds).then((error) => {
                  if (error !== null) notify(t`Couldn’t change slow mode. Try again.`, "error");
                })
              }
            />
          ))}
        </SettingsGroup>
        <SettingsGroup
          caption={t`Rules`}
          {...(ability.managed
            ? { footer: t`Sigla sets the allowed links and blocked words for this group.` }
            : !ability.canEdit
              ? { footer: t`Only admins and the owner can change these.` }
              : {})}
        >
          <SettingsRow
            testID="group-settings-links"
            label={t`Allowed links`}
            value={i18n._(msg({ message: `${ph({ hosts: i18n.number(hosts) })} added` }))}
            chevron
            onPress={nav.links}
          />
          <SettingsRow
            testID="group-settings-words"
            label={t`Blocked words`}
            value={i18n.number(terms)}
            chevron
            onPress={nav.words}
          />
        </SettingsGroup>
      </SettingsScroll>
    </>
  );
}

/** 频道慢速一行：只有 staff 可见 / 只有 staff 能发的频道不给档位（稿右侧写原因）。 */
function SlowModeRow({
  channel,
  durationLabel,
  onSet,
}: {
  readonly channel: GroupChannelView;
  readonly durationLabel: (seconds: number) => string;
  readonly onSet: (seconds: number) => void;
}) {
  const { t, i18n } = useLingui();
  const label = i18n._(msg({ message: `# ${ph({ name: channel.name })}` }));
  const note =
    channel.audience === "staff"
      ? t`Staff only`
      : channel.postPolicy === "staff"
        ? t`Only staff can post`
        : null;
  if (note !== null)
    return (
      <SettingsRow testID={`group-settings-slow-${channel.channelId}`} label={label} value={note} />
    );
  return (
    <SettingsRow<string>
      testID={`group-settings-slow-${channel.channelId}`}
      label={label}
      menu={{
        title: i18n._(msg({ message: `Slow mode for #${ph({ name: channel.name })}` })),
        options: GROUP_SLOW_MODE_TIERS.map((seconds) => ({
          value: String(seconds),
          label: durationLabel(seconds),
        })),
        value: String(channel.slowModeSeconds ?? 0),
        onSelect: (value) => {
          const seconds = GROUP_SLOW_MODE_TIERS.find((tier) => String(tier) === value);
          if (seconds !== undefined) onSet(seconds);
        },
        testID: `group-settings-slow-menu-${channel.channelId}`,
      }}
    />
  );
}
