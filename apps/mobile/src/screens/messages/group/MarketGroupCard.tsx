// 交易屏 / outcome 详情屏的群卡（ADR-0284 §1 §3 §7，SIGLA-2299；照 kit `MobileMarketGroupCard`，SIGLA-2319）：市场群嵌入预览。
// 只在卡片滚进屏幕（`useViewportVisibility`）且 App 在前台时拉取，每 10 秒一次；响应与身份无关，
// 成员态由本人收件箱里的群条目合成（Join / Open + @ 数）。整卡可点进群页（访客只读）；虚群只画一行邀请；
// 归档只给 Open、不显示在线数；消息行 = 默认频道最新一条 + 相对时间，我屏蔽的人折叠为 Blocked user。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useDmInbox,
  useDmSession,
  useMarketGroup,
  useMyBlockedIds,
  type MarketGroupPreviewRow,
} from "@sigla/social";
import {
  marketGroupAvatarOf,
  marketGroupMembershipOf,
  marketGroupPreviewRowsOf,
} from "@sigla/social/shell";

import { useMinuteClock } from "../../../platform/clock/useMinuteClock";
import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useViewportVisibility } from "../../../platform/navigation/ScrollViewport";
import { useDmPeer } from "../../../platform/social/useDmPeer";
import { useGroupGuestLogin } from "../../../platform/social/useGroupGuestLogin";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Icon, Tag } from "../../../ui";
import { GroupListAvatar } from "../GroupListAvatar";
import { useShortAge } from "./groupDiscoveryLabels";

function LatestMessage({
  row,
  time,
  testID,
}: {
  readonly row: MarketGroupPreviewRow;
  readonly time: string;
  readonly testID: string;
}) {
  const peer = useDmPeer(row.senderId);
  const colors = useThemeColors();
  return (
    <View
      testID={`${testID}-message`}
      className="flex-row items-center gap-[6px] border-t border-hair pt-[10px]"
    >
      {row.blocked ? (
        <>
          <Icon name="ban-outline" size={14} color={colors.mutedForeground} accessible={false} />
          <Text className="min-w-0 flex-1 text-body leading-[18px] text-muted-foreground">
            <Trans>Blocked user</Trans>
          </Text>
        </>
      ) : (
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 text-body leading-[18px] text-muted-foreground"
        >
          <Text className="font-semibold text-foreground">{peer.name}: </Text>
          {row.content.kind === "photo" ? <Trans>Photo</Trans> : row.content.body}
        </Text>
      )}
      <Text className="shrink-0 text-label leading-[16px] text-text-3">{time}</Text>
    </View>
  );
}

/**
 * 一个市场的群卡。`market = null` 时市场还没解析出来，不画。不可见 / 后台时不发请求。
 */
export function MarketGroupCard({
  market,
  testID = "market-group-card",
}: {
  readonly market: string | null;
  readonly testID?: string;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const { onLayout, visible } = useViewportVisibility();
  const session = useDmSession();
  const onLogin = useGroupGuestLogin();
  const inbox = useDmInbox(session, demand);
  const blockedIds = useMyBlockedIds(session?.userId ?? null);
  const entry = useMarketGroup(market ?? "", visible && demand.data && market !== null);
  const nowMs = useMinuteClock(visible);
  const shortAge = useShortAge();
  const group = entry.group;
  const groupId = group?.groupId ?? null;
  const membership = marketGroupMembershipOf(inbox.groups, groupId);

  const openGroup = (id: string): void => {
    router.push({ pathname: "/groups/[groupId]", params: { groupId: id } });
  };

  const join = (): void => {
    if (session === null) {
      onLogin();
      return;
    }
    void entry.join().then((result) => {
      if ("groupId" in result) {
        openGroup(result.groupId);
        return;
      }
      if (result.error === "USERNAME_REQUIRED")
        notify(t`Set a username before joining groups.`, "error");
      else if (result.error === "BANNED") notify(t`You’re banned from this group.`, "error");
      else if (result.error === "GROUP_ARCHIVED")
        notify(t`This group is archived and can’t be joined.`, "error");
      else notify(t`Couldn’t join this group. Try again.`, "error");
    });
  };

  // 没有群 / 出错 / 还在读：留一个量位置的占位（onLayout 必须先发生，否则「在屏上」永远不为真，
  // 请求也永远不会发——卡片是懒加载的）。
  // 市场还没解析出来：不画、也不量。
  if (market === null) return null;
  if (group === null || group.state === "none" || entry.status === "error")
    return <View testID={`${testID}-placeholder`} className="mt-3 h-1" onLayout={onLayout} />;

  const name = group.name ?? "";
  const avatar = marketGroupAvatarOf(market, name, group.official);
  const joinLabel = session === null ? t`Log in to join` : t`Join`;

  if (group.state === "virtual") {
    return (
      <View testID={`${testID}-virtual`} className="mx-gutter mt-3" onLayout={onLayout}>
        <View className="flex-row items-center gap-[10px] rounded-card bg-card px-3 py-[10px]">
          <GroupListAvatar view={avatar} size={28} badgeSurface="card" />
          <Text numberOfLines={1} className="min-w-0 flex-1 text-title leading-[20px]">
            <Trans>
              <Text className="font-bold text-foreground">{name}</Text>
              <Text className="text-muted-foreground"> group · No one yet</Text>
            </Trans>
          </Text>
          <Button
            size="small"
            variant="primary"
            testID={`${testID}-join`}
            loading={entry.joining}
            onPress={join}
          >
            {joinLabel}
          </Button>
        </View>
      </View>
    );
  }

  const archived = group.state === "archived";
  const rows = marketGroupPreviewRowsOf(group.messages, blockedIds);
  const latest = rows.length === 0 ? null : rows[rows.length - 1];
  const mentions = membership.joined ? membership.mentionCount : 0;
  const openable = membership.joined || archived;
  return (
    <View testID={testID} className="mx-gutter mt-3" onLayout={onLayout}>
      <Pressable
        testID={`${testID}-open-group`}
        accessibilityRole="button"
        accessibilityLabel={i18n._(msg({ message: `Open ${ph({ name })} group` }))}
        className="gap-[10px] rounded-card bg-card p-3 active:opacity-80"
        onPress={() => openGroup(groupId ?? "")}
      >
        <View className="flex-row items-center gap-[10px]">
          <GroupListAvatar view={avatar} size={36} badgeSurface="card" />
          <View className="min-w-0 flex-1 gap-[2px]">
            <View className="min-w-0 flex-row items-center gap-[6px]">
              <Text
                numberOfLines={1}
                className="shrink text-title leading-[20px] font-bold text-foreground"
              >
                {name}
              </Text>
              {archived && (
                <Tag>
                  <Trans>Archived</Trans>
                </Tag>
              )}
            </View>
            <View className="flex-row items-center gap-[5px]">
              <Text className="text-label leading-[16px] text-muted-foreground">
                <Plural value={group.memberCount} one="# member" other="# members" />
              </Text>
              {!archived && (
                <>
                  <Text className="text-label leading-[16px] text-muted-foreground">·</Text>
                  <View className="size-[6px] rounded-full bg-long" />
                  <Text
                    testID={`${testID}-online`}
                    className="text-label leading-[16px] text-muted-foreground"
                  >
                    {i18n._(msg({ message: `${ph({ count: group.onlineCount ?? 0 })} online` }))}
                  </Text>
                </>
              )}
            </View>
          </View>
          {mentions > 0 && (
            <View
              testID={`${testID}-mentions`}
              accessibilityLabel={i18n._(msg({ message: `${ph({ count: mentions })} mentions` }))}
              className="shrink-0 rounded-full bg-info px-[7px] py-[1px]"
            >
              <Text className="text-label leading-[16px] font-bold text-on-fill">{`@${mentions}`}</Text>
            </View>
          )}
          {openable ? (
            <Button
              size="small"
              variant="secondary"
              testID={`${testID}-open`}
              onPress={() => openGroup(groupId ?? "")}
            >
              {t({ message: "Open", context: "open-action" })}
            </Button>
          ) : (
            <Button
              size="small"
              variant="primary"
              testID={`${testID}-join`}
              loading={entry.joining}
              onPress={join}
            >
              {joinLabel}
            </Button>
          )}
        </View>
        {latest === null ? (
          <View className="border-t border-hair pt-[10px]">
            <Text className="text-body leading-[18px] text-muted-foreground">
              <Trans>No messages yet.</Trans>
            </Text>
          </View>
        ) : (
          <LatestMessage row={latest} time={shortAge(latest.at, nowMs)} testID={testID} />
        )}
      </Pressable>
    </View>
  );
}
