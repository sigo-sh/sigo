// 个人主页（SIGLA-2088，ADR-0247）：推入页，本人与他人共用一屏。
//   · 本人：顶栏中间「账户名 ▾」切账户、右侧分享；动作 = 编辑资料；交易表现恒可见，未公开标「仅你可见」。
//   · 他人：顶栏右侧分享 + 更多（复制链接 / 屏蔽）；动作 = 问 Bot（对方公开时）+ 关注；未公开显示占位。
// 交易表现区由 `ProfileTradingSection` 按地址直读 HL；地址只在「公开」（或本人）时才有。
import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";

import type { Address } from "@sigla/shared-kernel";
import { usePublicUserProfile, useUserProfile, useUserSession } from "@sigla/users";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { isProfileCapabilityAvailable } from "../../platform/users/profileCapability";
import { publicUserSource } from "../../platform/users/publicUserSource";
import { recordRecentTrader } from "../../platform/users/recentTradersStore";
import { Icon, LoadingPanel, PullRefreshControl, Screen } from "../../ui";
import { AskBotAboutTrader } from "./AskBotAboutTrader";
import { ProfileHeader } from "./profile/ProfileHeader";
import { ProfileIdentity } from "./profile/ProfileIdentity";
import { ProfileTradingSection } from "./profile/ProfileTradingSection";
import { PublicUserActions } from "./PublicUserActions";
import { PublicUserFailure } from "./PublicUserFailure";
import { PublicUserLinkErrorScreen } from "./PublicUserLinkErrorScreen";

export function PublicUserScreen() {
  if (!isProfileCapabilityAvailable()) return <PublicUserLinkErrorScreen />;
  return <PublicUserContent />;
}

function PublicUserContent() {
  const { t } = useLingui();
  const router = useRouter();
  const params = useLocalSearchParams<{ userId?: string | string[] }>();
  const userId = typeof params.userId === "string" ? params.userId : "";
  const source = publicUserSource();
  const focused = useIsFocused();
  const [pulling, setPulling] = useState(false);
  const query = usePublicUserProfile(source, userId, focused);
  const snapshot = useUserSession();
  const own = useUserProfile();
  const user = query.data;
  const isSelf =
    snapshot.sessionPresent &&
    snapshot.apiOrigin === source.apiOrigin &&
    snapshot.userId === userId;
  // 本人恒见地址与数据（读自己的资料，含开关）；他人以 server 是否下发地址为准（ADR-0247 决策 3）。
  const address = (isSelf ? own.profile?.walletAddress : user?.walletAddress) as
    Address | undefined;
  const statsPublic = isSelf ? own.profile?.showTradingStats === true : address !== undefined;
  const bio = isSelf ? (own.profile?.bio ?? null) : (user?.bio ?? null);
  // 进入交易员页 / 个人主页即记一条「最近看过」（本机、去重、最多 10；自己不算）。
  const recentUserId = user?.userId;
  const recentUsername = user?.username;
  const recentDisplayName = user?.displayName;
  const recentAvatar = user?.avatar;
  useEffect(() => {
    if (isSelf || recentUserId === undefined) return;
    void recordRecentTrader({
      userId: recentUserId,
      address: address ?? null,
      username: recentUsername ?? null,
      displayName: recentDisplayName ?? null,
      leaderboardName: null,
      avatar: recentAvatar ?? null,
    });
  }, [address, recentAvatar, recentDisplayName, isSelf, recentUserId, recentUsername]);
  const askBot =
    !isSelf && user !== undefined && address !== undefined ? (
      <AskBotAboutTrader
        userId={user.userId}
        username={user.username}
        address={address}
        testID="public-user-ask-bot"
      />
    ) : undefined;
  const named =
    own.profile?.username !== null &&
    own.profile?.username !== undefined &&
    !own.stale &&
    own.error === null;

  return (
    <Screen surface="plain" underHeader testID="public-user-screen">
      <ProfileHeader
        isSelf={isSelf}
        userId={userId}
        username={user?.username}
        apiOrigin={source.apiOrigin}
        selfAddress={isSelf ? address : undefined}
        canBlock={snapshot.sessionPresent && named}
      />
      <ScrollView
        testID="public-user-scroll"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="pb-10"
        refreshControl={
          <PullRefreshControl
            refreshing={pulling}
            onRefresh={() => {
              // 只有用户下拉才转圈：后台重取（聚焦 / 保存后失效 / 重试退避）不该让下拉指示器一直挂着。
              setPulling(true);
              void query.refetch().finally(() => setPulling(false));
            }}
          />
        }
      >
        {query.isPending && (
          <View className="px-gutter py-4">
            <LoadingPanel testID="public-user-loading" label={t`Loading profile…`} />
          </View>
        )}
        {query.isError && (
          <View className="px-gutter py-4">
            <PublicUserFailure
              error={query.error}
              onRetry={() => {
                void query.refetch();
              }}
            />
          </View>
        )}
        {user && !query.isError && (
          <>
            <ProfileIdentity
              user={{ ...user, bio, joinedAt: user.joinedAt }}
              address={statsPublic ? address : undefined}
              isSelf={isSelf}
              actions={
                <PublicUserActions
                  userId={user.userId}
                  apiOrigin={source.apiOrigin}
                  askBot={askBot}
                />
              }
            />
            <View className="mt-[18px] h-px bg-hair" />
            {address !== undefined && (isSelf || statsPublic) ? (
              <>
                {isSelf && !statsPublic && <OnlyYouBadge />}
                <ProfileTradingSection
                  address={address}
                  isSelf={isSelf}
                  onChatWithBot={() => router.push("/(tabs)/bot")}
                />
              </>
            ) : isSelf ? null : (
              // 本人资料没读到（未就绪 / 出错）时不能冒充「对方未公开」：留空，下拉刷新会重读。
              <StatsLocked username={user.username} />
            )}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function OnlyYouBadge() {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <View
      testID="profile-only-you"
      className="mx-gutter mt-4 h-5 flex-row items-center gap-1 self-start rounded-full bg-fill-2 px-2"
    >
      <Icon name="lock-closed-outline" size={11} color={colors.mutedForeground} />
      <Text className="text-caption font-semibold text-muted-foreground">{t`Only you`}</Text>
    </View>
  );
}

function StatsLocked({ username }: { readonly username: string }) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  return (
    <View
      testID="profile-stats-locked"
      className="mx-gutter mt-6 items-center gap-2.5 rounded-card bg-fill px-5 py-7"
    >
      <Icon name="lock-closed-outline" size={28} color={colors.mutedForeground} />
      <Text className="text-title font-bold text-foreground">{t`Trading stats are private`}</Text>
      <Text className="text-center text-body text-muted-foreground">
        {i18n._(
          msg({ message: `@${ph({ username })} keeps their wallet and positions to themselves.` }),
        )}
      </Text>
    </View>
  );
}
