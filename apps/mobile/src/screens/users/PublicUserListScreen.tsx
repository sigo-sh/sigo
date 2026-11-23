import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";

import { usePublicUserFollows, type FollowDirection } from "@sigla/users";

import { useOpenTrader } from "../../platform/navigation/useOpenTrader";
import { isProfileCapabilityAvailable } from "../../platform/users/profileCapability";
import { publicUserSource } from "../../platform/users/publicUserSource";
import {
  Button,
  EmptyState,
  FlashList,
  Header,
  LoadingPanel,
  PullRefreshControl,
  Screen,
  SettingsRow,
  StatePanel,
} from "../../ui";
import { PublicUserFailure } from "./PublicUserFailure";
import { UserAvatar } from "./UserAvatar";

export function PublicUserListScreen() {
  const router = useRouter();
  const { userId, direction } = useLocalSearchParams<{ userId?: string; direction?: string }>();
  if (!isProfileCapabilityAvailable()) return <Redirect href="/preferences" />;
  if (typeof userId !== "string" || (direction !== "followers" && direction !== "following"))
    return <PublicUserFailure kind="not-found" onRetry={() => router.back()} />;
  return (
    <PublicUserListContent key={`${userId}:${direction}`} userId={userId} direction={direction} />
  );
}

function PublicUserListContent({
  userId,
  direction,
}: {
  userId: string;
  direction: FollowDirection;
}) {
  const { t } = useLingui();
  const openTrader = useOpenTrader();
  const focused = useIsFocused();
  const query = usePublicUserFollows(publicUserSource(), userId, direction, focused);
  const items = query.data?.items ?? [];
  return (
    <Screen surface="plain" testID="public-user-list-screen">
      <Header title={direction === "following" ? t`Following` : t`Followers`} />
      <FlashList
        data={items}
        keyExtractor={(item) => item.user.userId}
        contentContainerClassName="px-gutter pb-6"
        refreshControl={
          <PullRefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => {
              void query.refresh();
            }}
          />
        }
        ListHeaderComponent={
          <View className="gap-3 py-4">
            <Button
              variant="secondary"
              loading={query.isRefetching}
              testID="public-user-list-refresh"
              onPress={() => {
                void query.refresh();
              }}
            >{t`Refresh`}</Button>
            {query.isPending && (
              <LoadingPanel label={t`Loading users…`} testID="public-user-list-loading" />
            )}
            {query.isError && !query.isFetchNextPageError && (
              <PublicUserFailure
                error={query.error}
                onRetry={() => {
                  void query.refresh();
                }}
              />
            )}
            {!query.isError && query.data && items.length === 0 && (
              <EmptyState
                icon="person-circle-outline"
                text={t`No users yet.`}
                testID="public-user-list-empty"
              />
            )}
          </View>
        }
        renderItem={({ item: { user } }) => (
          <SettingsRow
            testID={`public-user-list-${user.userId}`}
            accessibilityRole="link"
            chevron
            onPress={() => openTrader({ userId: user.userId })}
            label={
              <View className="flex-row items-center gap-3">
                <UserAvatar avatar={user.avatar} size={40} />
                <View className="min-w-0 flex-1">
                  <Text numberOfLines={2} className="text-body font-semibold text-foreground">
                    {user.displayName ?? user.username}
                  </Text>
                  <Text className="text-label text-muted-foreground">{`@${user.username}`}</Text>
                </View>
              </View>
            }
          />
        )}
        ListFooterComponent={
          <View className="gap-3 py-4">
            {query.isFetchNextPageError && (
              <StatePanel
                testID="public-user-list-page-error"
                message={t`Couldn’t load more users. Try again.`}
              />
            )}
            {query.hasNextPage && (
              <Button
                variant="secondary"
                testID="public-user-list-more"
                loading={query.isFetchingNextPage}
                disabled={query.isRefetching}
                onPress={() => {
                  void query.loadMore();
                }}
              >
                {query.isFetchNextPageError ? t`Retry` : t`Load more`}
              </Button>
            )}
            {query.data && items.length > 0 && !query.hasNextPage && (
              <Text
                testID="public-user-list-end"
                accessibilityRole="text"
                className="text-body text-muted-foreground"
              >{t`You’ve reached the end.`}</Text>
            )}
          </View>
        }
      />
    </Screen>
  );
}
