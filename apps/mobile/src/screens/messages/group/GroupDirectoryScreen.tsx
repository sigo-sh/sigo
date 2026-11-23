// 群目录（ADR-0284 §5，SIGLA-2301；照稿 `mobile-group-directory*`，SIGLA-2319）：我的市场 / 官方 / 热门市场 / 社区四区，
// 空分区整段不出；四区全空且没有自选 / 持仓时整页空态（Search markets）。带 `q` 时展示群搜索的完整结果。
// 入口：Chats 的 Groups 筛选（「Discover groups」/ 空态）、统一搜索 Groups 分组的 See all。排序 / 去重在内核 `groupDirectoryViewOf`。
import { useMemo, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { msg, ph, plural } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useMasterAddress } from "@sigla/account";
import { useCoinFavorites, usePerpsOpenPositions } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDmInbox,
  useGroupDirectory,
  useGroupSearch,
  useMarketGroups,
  type GroupDiscoveryEntry,
  type GroupListAvatarView,
  type MarketGroupSummary,
} from "@sigla/social";
import {
  groupDirectoryViewOf,
  groupDiscoveryActivityOf,
  groupDiscoveryAvatarOf,
  groupDiscoveryJoined,
  groupDiscoveryOfficialChip,
  groupSearchQueryTooShort,
  marketGroupSummaryAvatarOf,
} from "@sigla/social/shell";
import { useSpotFavorites, useSpotSelectorEntries } from "@sigla/spot";
import { useUserSession } from "@sigla/users";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { EmptyState, Header, Icon, Screen, Tag } from "../../../ui";
import { GroupListAvatar } from "../GroupListAvatar";

const MY_MARKETS_LIMIT = 20;

function useMyMarkets(): readonly string[] {
  const masterAddress = useMasterAddress();
  const positions = usePerpsOpenPositions(masterAddress, ACTIVE_MARKET_DATA_DEMAND).data;
  const perpFavorites = useCoinFavorites();
  const spotFavorites = useSpotFavorites();
  const spot = useSpotSelectorEntries(ACTIVE_MARKET_DATA_DEMAND);
  return useMemo(() => {
    const markets: string[] = [];
    const add = (market: string) => {
      if (markets.includes(market) || markets.length >= MY_MARKETS_LIMIT) return;
      markets.push(market);
    };
    for (const position of positions ?? []) add(`perp:${position.market.coin}`);
    for (const coin of perpFavorites) add(`perp:${coin}`);
    for (const entry of spot.entries)
      if (spotFavorites.includes(entry.market.wsCoin)) add(`spot:${entry.market.tokenId}`);
    return markets;
  }, [positions, perpFavorites, spotFavorites, spot.entries]);
}

/** 一个分区；空分区整段不画（稿：空分区不出、也不写空文案）。 */
function Section({
  title,
  children,
}: {
  readonly title: string | null;
  readonly children: ReactNode[];
}) {
  if (children.length === 0) return null;
  return (
    <View accessibilityLabel={title ?? undefined}>
      {title !== null && (
        <View className="px-gutter pt-[18px] pb-[6px]">
          <Text
            accessibilityRole="header"
            className="text-body font-semibold text-muted-foreground"
          >
            {title}
          </Text>
        </View>
      )}
      {children}
    </View>
  );
}

/** 一行：头像 + 群名 + Official / Joined + 副行（在线数可选）+ chevron；整行可点。 */
function DirectoryRow({
  testID,
  avatar,
  name,
  officialChip,
  joined,
  meta,
  online,
  onPress,
}: {
  readonly testID: string;
  readonly avatar: GroupListAvatarView;
  readonly name: string;
  readonly officialChip: boolean;
  readonly joined: boolean;
  readonly meta: string;
  readonly online: number | null;
  readonly onPress: () => void;
}) {
  const { i18n } = useLingui();
  const colors = useThemeColors();
  const onlineLabel =
    online === null ? null : i18n._(msg({ message: `${ph({ count: online })} online` }));
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[name, meta, onlineLabel].filter((part) => part !== null).join(" · ")}
      className="flex-row items-center gap-3 border-b border-hair bg-background px-gutter py-[10px] active:bg-fill-2"
      onPress={onPress}
    >
      <GroupListAvatar view={avatar} size={40} />
      <View className="min-w-0 flex-1 gap-[2px]">
        <View className="min-w-0 flex-row items-center gap-[6px]">
          <Text numberOfLines={1} className="shrink text-title font-bold text-foreground">
            {name}
          </Text>
          {officialChip && (
            <Text className="rounded-xs bg-fill-2 px-[5px] py-[1px] text-caption leading-[16px] font-semibold text-info">
              <Trans>Official</Trans>
            </Text>
          )}
          {joined && (
            <Tag>
              <Trans>Joined</Trans>
            </Tag>
          )}
        </View>
        <View className="min-w-0 flex-row items-center gap-[5px]">
          <Text numberOfLines={1} className="shrink text-label text-muted-foreground">
            {meta}
          </Text>
          {onlineLabel !== null && (
            <>
              <Text className="text-label text-muted-foreground">·</Text>
              <View className="size-[6px] rounded-full bg-long" />
              <Text className="text-label text-muted-foreground">{onlineLabel}</Text>
            </>
          )}
        </View>
      </View>
      <Icon name="chevron-forward" size={16} color={colors.text3} accessible={false} />
    </Pressable>
  );
}

function useMembersLabel(): (count: number) => string {
  const { i18n } = useLingui();
  return (count) =>
    i18n._(
      msg({
        message: plural(count, { one: "# member", other: "# members" }),
        comment: "群目录行副行的成员数（SIGLA-2319）",
      }),
    );
}

export function GroupDirectoryScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const { q } = useLocalSearchParams<{ q?: string }>();
  const demand = useScreenDemand();
  const session = useUserSession();
  const query = typeof q === "string" ? q.trim() : "";
  const searching = query !== "" && !groupSearchQueryTooShort(query);
  const search = useGroupSearch(query, searching);
  const directory = useGroupDirectory(!searching);
  const myMarkets = useMyMarkets();
  const markets = useMarketGroups(myMarkets, !searching);
  const inbox = useDmInbox(
    session.sessionPresent && session.userId !== null ? { userId: session.userId } : null,
    demand,
  );
  const joinedGroupIds = new Set(inbox.groups.map((group) => group.groupId));
  const view = groupDirectoryViewOf({
    myMarkets,
    summaries: markets.items,
    directory: directory.directory,
  });
  const members = useMembersLabel();
  const origin = (group: GroupDiscoveryEntry) =>
    group.origin === "asset"
      ? t`Market`
      : group.origin === "outcome"
        ? t({ message: "Outcome", context: "market-kind" })
        : t`Community`;

  const openGroup = (groupId: string) =>
    router.push({ pathname: "/groups/[groupId]", params: { groupId } });
  const openMarket = (market: string) =>
    router.push({ pathname: "/groups/market/[market]", params: { market } });

  const groupRow = (group: GroupDiscoveryEntry, withOrigin: boolean) => {
    const activity = groupDiscoveryActivityOf(group);
    // mobile 一行放不下三段：目录行 = 成员数 · 近 24h 消息数；搜索结果行 = 来源 · 成员数（稿注释）。
    const meta = withOrigin
      ? `${origin(group)} · ${members(group.memberCount)}`
      : activity.kind === "messages24h"
        ? `${members(group.memberCount)} · ${i18n._(msg({ message: plural(activity.count, { one: "# message · 24h", other: "# messages · 24h" }) }))}`
        : members(group.memberCount);
    return (
      <DirectoryRow
        key={group.groupId}
        testID={`group-directory-row-${group.groupId}`}
        avatar={groupDiscoveryAvatarOf(group)}
        name={group.name}
        officialChip={groupDiscoveryOfficialChip(group)}
        joined={groupDiscoveryJoined(group, joinedGroupIds)}
        meta={meta}
        online={null}
        onPress={() => openGroup(group.groupId)}
      />
    );
  };

  const marketRow = (summary: MarketGroupSummary) => {
    const virtual = summary.state === "virtual";
    return (
      <DirectoryRow
        key={summary.market}
        testID={`group-directory-market-${summary.market}`}
        avatar={marketGroupSummaryAvatarOf(summary)}
        name={summary.name ?? summary.market}
        officialChip={false}
        joined={summary.groupId !== null && joinedGroupIds.has(summary.groupId)}
        meta={virtual ? t`No one yet · Join first` : members(summary.memberCount)}
        online={virtual || summary.state === "archived" ? null : summary.onlineCount}
        onPress={() =>
          summary.groupId === null ? openMarket(summary.market) : openGroup(summary.groupId)
        }
      />
    );
  };

  return (
    <Screen surface="plain" testID="group-directory-screen">
      <Header title={searching ? t`Groups` : t`Discover groups`} border={false} />
      {!searching && view.empty ? (
        <View className="flex-1 justify-center pb-[108px]">
          <EmptyState
            testID="group-directory-empty"
            icon="people-outline"
            title={t`No groups to show yet.`}
            text={t`Favorite or trade a market to see its group here.`}
            action={{ label: t`Search markets`, onPress: () => router.push("/search") }}
          />
        </View>
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingBottom: 40 }}
        >
          {searching ? (
            <>
              <View className="flex-row items-center justify-between px-gutter pt-3">
                <Text className="text-body text-muted-foreground">
                  {search.items.length > 0
                    ? i18n._(
                        msg({
                          message: plural(search.items.length, {
                            one: `# group for “${query}”`,
                            other: `# groups for “${query}”`,
                          }),
                        }),
                      )
                    : i18n._(msg({ message: `Results for “${ph({ query })}”` }))}
                </Text>
                <Text
                  testID="group-directory-browse-all"
                  accessibilityRole="link"
                  className="text-body text-primary"
                  onPress={() => router.setParams({ q: "" })}
                >
                  <Trans>Browse all groups</Trans>
                </Text>
              </View>
              <Section title={null}>{search.items.map((group) => groupRow(group, true))}</Section>
              {search.status === "ready" && search.items.length === 0 && (
                <Text className="px-gutter py-6 text-title text-muted-foreground">
                  <Trans>No groups found</Trans>
                </Text>
              )}
            </>
          ) : (
            <>
              <Section title={t`My markets`}>{view.myMarkets.map(marketRow)}</Section>
              <Section title={t`Official`}>
                {view.official.map((group) => groupRow(group, false))}
              </Section>
              <Section title={t`Popular markets`}>
                {view.hot.map((group) => groupRow(group, false))}
              </Section>
              <Section title={t`Community`}>
                {view.community.map((group) => groupRow(group, false))}
              </Section>
            </>
          )}
        </ScrollView>
      )}
    </Screen>
  );
}
