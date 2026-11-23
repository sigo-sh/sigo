// 交易员页（SIGLA-2102 / ADR-0251）：任意 HL 地址都有页面。
// `/traders/<address>` 先做地址身份反查：命中公开交易表现的用户 → replace 到 `/users/<userId>`；
// 否则渲染匿名页头（标题 = Leaderboard 名，没有则短地址；Not on Sigla；可复制地址；上榜排名；首笔成交月份）。
// 交易数据由客户端按地址直读 HL；server 只回答「这个地址可以显示成谁」。
// 匿名页不受个人主页能力开关限制（mainnet / Android 可见）；身份层（关注、用户资料）仍由 `/users` 屏把关。
// 本人形态（ADR-0286 §3-1 2026-11-19 修订）：页面地址 = 当前账户地址时，不论从哪个入口进来都是本人形态
// ——不出问 Bot / 收藏 / Not on Sigla、不记「最近看过」；以本人身份进来后切账户即退出（同 `/users/me`）。
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useLeaderboardTraderRank } from "@sigla/leaderboard";
import { useFirstFillAt } from "@sigla/perps";
import {
  isValidAddress,
  normalizeAddress,
  shortenAddress,
  type Address,
} from "@sigla/shared-kernel";
import { usePublicUserByAddress } from "@sigla/users";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { publicUserSource } from "../../platform/users/publicUserSource";
import { recordRecentTrader } from "../../platform/users/recentTradersStore";
import { useLeaveOnWalletSwitch } from "../../platform/users/useLeaveOnWalletSwitch";
import { LoadingPanel, Screen } from "../../ui";
import { ProfileTradingSection } from "../users/profile/ProfileTradingSection";
import { TraderHeader } from "./profile/TraderHeader";
import { TraderIdentity } from "./profile/TraderIdentity";
import { TraderLinkErrorScreen } from "./TraderLinkErrorScreen";

export function TraderScreen() {
  const params = useLocalSearchParams<{ address?: string | string[] }>();
  const raw = typeof params.address === "string" ? params.address : "";
  if (!isValidAddress(raw)) return <TraderLinkErrorScreen />;
  return <TraderContent address={normalizeAddress(raw)} />;
}

function stay() {
  // 他人页切账户不动：页面本来就不属于哪个账户。
}

function TraderContent({ address }: { readonly address: Address }) {
  const { t } = useLingui();
  const router = useRouter();
  const selfAddress = useAuthedAddress();
  const isSelf = selfAddress !== undefined && normalizeAddress(selfAddress) === address;
  // 以「进来时是不是本人」定去留：切账户后 isSelf 立刻翻转，不能拿它判断。
  const [enteredAsSelf] = useState(isSelf);
  const switched = useLeaveOnWalletSwitch(enteredAsSelf ? router.back : stay);
  const lookup = usePublicUserByAddress(publicUserSource(), address);
  const userId = lookup.data?.userId;

  // 命中公开用户：同一个交易员只有个人主页这一张脸。
  useEffect(() => {
    if (userId !== undefined) router.replace({ pathname: "/users/[userId]", params: { userId } });
  }, [router, userId]);

  if (enteredAsSelf && switched) return <LoadingPanel fill label={t`Switching accounts…`} />;
  if (lookup.isPending || userId !== undefined) {
    return (
      <Screen surface="plain" underHeader>
        <TraderHeader address={address} isSelf={isSelf} />
        <View className="px-gutter py-4">
          <LoadingPanel testID="trader-loading" label={t`Loading trader…`} />
        </View>
      </Screen>
    );
  }

  // 反查失败也按匿名地址展示：不把网络错误伪装成「这个地址是某人」；但失败时不记「最近看过」，
  // 免得把可能是 Sigla 用户的地址永久记成匿名。本人也不记。
  return (
    <AnonymousTraderPage
      address={address}
      isSelf={isSelf}
      recordRecent={!lookup.isError && !isSelf}
    />
  );
}

function AnonymousTraderPage({
  address,
  isSelf,
  recordRecent,
}: {
  readonly address: Address;
  readonly isSelf: boolean;
  readonly recordRecent: boolean;
}) {
  const router = useRouter();
  const demand = useScreenDemand();
  const firstFill = useFirstFillAt(address, demand);
  const ranked = useLeaderboardTraderRank(address);
  const rank = ranked?.rank;
  const firstTradeAt = firstFill.data ?? undefined;
  const leaderboardName = ranked?.row.displayName ?? null;
  useEffect(() => {
    if (!recordRecent) return;
    void recordRecentTrader({
      userId: null,
      address,
      username: null,
      displayName: null,
      leaderboardName,
      avatar: null,
    });
  }, [address, leaderboardName, recordRecent]);

  return (
    <Screen surface="plain" underHeader testID="trader-screen">
      <TraderHeader address={address} isSelf={isSelf} />
      <ScrollView testID="trader-scroll" contentInsetAdjustmentBehavior="automatic">
        <TraderIdentity
          address={address}
          title={ranked?.row.displayName ?? shortenAddress(address)}
          rank={rank}
          firstTradeAt={firstTradeAt}
          isSelf={isSelf}
        />
        <View className="mt-[18px] h-px bg-hair" />
        <ProfileTradingSection
          address={address}
          isSelf={isSelf}
          emptyVariant="address"
          onChatWithBot={isSelf ? () => router.push("/(tabs)/bot") : undefined}
        />
        <View className="h-10" />
      </ScrollView>
    </Screen>
  );
}
