// 统一搜索的 Groups 结果行（ADR-0284 §4，SIGLA-2301；照稿 `mobile-search-groups`，SIGLA-2319）：沿用 Traders 行版式——
// 32pt 头像（自动群 = 币种 / outcome 图标 + 官方角标，运营群 = 人群图标 + 角标，自建群 = 人群图标）、群名 + Joined、
// 成员数；右列近 24h 消息数，为 0 时给最后活跃时间。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import type { GroupDiscoveryEntry } from "@sigla/social";
import {
  groupDiscoveryActivityOf,
  groupDiscoveryAvatarOf,
  groupDiscoveryOfficialChip,
} from "@sigla/social/shell";

import { useShortAge } from "../../screens/messages/group/groupDiscoveryLabels";
import { GroupListAvatar } from "../../screens/messages/GroupListAvatar";
import { Tag } from "../../ui";
import { useMinuteClock } from "../clock/useMinuteClock";

export function GroupSearchResultRow({
  row,
  onPress,
}: {
  readonly row: GroupDiscoveryEntry;
  readonly onPress: (groupId: string) => void;
}) {
  const { i18n } = useLingui();
  const activity = groupDiscoveryActivityOf(row);
  const nowMs = useMinuteClock(activity.kind === "lastActive");
  const shortAge = useShortAge();
  return (
    <Pressable
      testID={`market-search-group-${row.groupId}`}
      accessibilityRole="button"
      accessibilityLabel={i18n._(msg({ message: `Open group ${ph({ name: row.name })}` }))}
      className="flex-row items-center gap-[12px] border-b border-hair px-gutter py-[10px] active:bg-fill-2"
      onPress={() => onPress(row.groupId)}
    >
      <GroupListAvatar view={groupDiscoveryAvatarOf(row)} size={32} />
      <View className="min-w-0 flex-1 gap-[2px]">
        <View className="min-w-0 flex-row items-center gap-[6px]">
          <Text numberOfLines={1} className="shrink text-title font-bold text-foreground">
            {row.name}
          </Text>
          {groupDiscoveryOfficialChip(row) && (
            <Text className="rounded-xs bg-fill-2 px-[5px] py-[1px] text-caption leading-[16px] font-semibold text-info">
              <Trans>Official</Trans>
            </Text>
          )}
          {row.joined && (
            <Tag>
              <Trans>Joined</Trans>
            </Tag>
          )}
        </View>
        <Text numberOfLines={1} className="text-caption text-muted-foreground">
          <Plural value={row.memberCount} one="# member" other="# members" />
        </Text>
      </View>
      {activity.kind === "messages24h" ? (
        <View testID={`market-search-group-activity-${row.groupId}`} className="shrink-0 items-end">
          <Text className="font-mono-semibold text-title text-foreground">
            {i18n.number(activity.count)}
          </Text>
          <Text className="text-caption text-muted-foreground">
            <Trans>messages · 24h</Trans>
          </Text>
        </View>
      ) : (
        <Text
          testID={`market-search-group-activity-${row.groupId}`}
          className="shrink-0 text-caption text-muted-foreground"
        >
          {i18n._(msg({ message: `Active ${ph({ time: shortAge(activity.at, nowMs) })} ago` }))}
        </Text>
      )}
    </Pressable>
  );
}
