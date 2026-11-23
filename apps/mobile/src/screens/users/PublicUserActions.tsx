import type { ReactNode } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";

import { useUserBlock, useUserFollowing, useUserProfile, useUserSession } from "@sigla/users";

import { Button, Callout, LoadingPanel, StatePanel } from "../../ui";
import { followProblemOf } from "./followProblem";
import { MessageUserButton } from "./MessageUserButton";

export function PublicUserActions({
  userId,
  apiOrigin,
  askBot,
}: {
  readonly userId: string;
  readonly apiOrigin: string | null;
  /** 「问 Bot」按钮（对方公开交易表现时由父级给）；排在关注左侧，只在能关注 / 取关的稳定态出现。 */
  readonly askBot?: ReactNode;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const snapshot = useUserSession();
  const read = useUserProfile();
  const focused = useIsFocused();
  const named =
    read.profile?.username !== null &&
    read.profile?.username !== undefined &&
    !read.stale &&
    read.error === null;
  const following = useUserFollowing(apiOrigin, userId, named && focused);
  // 与顶栏 ProfileMenu 同一 queryKey：菜单里屏蔽 / 取消屏蔽后动作区同步切换。
  const block = useUserBlock(apiOrigin, userId, named && focused);
  const query = following.query;
  const continueToProfile = () =>
    router.push({
      pathname: "/users/me",
      params: { targetUserId: userId, ...(apiOrigin ? { apiOrigin } : {}) },
    });

  if (snapshot.sessionPresent && snapshot.apiOrigin === apiOrigin && snapshot.userId === userId) {
    return (
      <Button
        testID="public-user-edit"
        variant="secondary"
        size="small"
        onPress={() => router.push({ pathname: "/profile/edit", params: { returnTo: "previous" } })}
      >{t`Edit profile`}</Button>
    );
  }
  if (
    snapshot.status === "restoring" ||
    snapshot.status === "authorizing" ||
    (snapshot.sessionPresent && read.loading)
  ) {
    return <LoadingPanel label={t`Loading follow status…`} />;
  }
  if (!snapshot.sessionPresent)
    return (
      <Button
        testID="public-user-follow-entry"
        size="small"
        onPress={continueToProfile}
      >{t`Follow`}</Button>
    );
  if (read.error !== null || read.stale || snapshot.apiOrigin !== apiOrigin) {
    return (
      <StatePanel
        testID="public-user-identity-error"
        message={t`Couldn’t verify your profile. Refresh to try again.`}
        retryLabel={t`Refresh`}
        onRetry={() => {
          void read.refresh();
        }}
      />
    );
  }
  if (!named)
    return (
      <Button
        testID="public-user-setup-username"
        onPress={continueToProfile}
      >{t`Set up username`}</Button>
    );
  // 本人屏蔽了对方（SIGLA-2092）：关注必被服务端 403，动作区换成就地取消屏蔽；读失败退回常规关注态，服务端兜底。
  if (!block.query.isError && block.query.data === undefined)
    return <LoadingPanel label={t`Loading follow status…`} />;
  if (block.query.data?.isBlocked === true)
    return (
      <>
        <MessageUserButton userId={userId} />
        <Button
          testID="public-user-unblock"
          variant="secondary"
          size="small"
          loading={block.pending}
          disabled={block.query.isFetching}
          onPress={() => {
            void block.unblock().catch(() => undefined);
          }}
        >{t`Unblock`}</Button>
      </>
    );
  if (query.isError)
    return (
      <StatePanel
        testID="public-user-follow-read-error"
        message={t`Couldn’t read follow status. Refresh to try again.`}
        retryLabel={t`Refresh`}
        onRetry={() => {
          void following.refresh().catch(() => undefined);
        }}
      />
    );
  if (query.data === undefined) return <LoadingPanel label={t`Loading follow status…`} />;
  const isFollowing = query.data.isFollowing;
  const problem = followProblemOf(following.error);

  return (
    <>
      {askBot}
      <MessageUserButton userId={userId} />
      <Button
        testID="public-user-follow"
        size="small"
        variant={isFollowing ? "secondary" : "primary"}
        loading={following.pending}
        disabled={query.isFetching}
        onPress={() => {
          void (isFollowing ? following.unfollow() : following.follow()).catch(() => undefined);
        }}
      >
        {isFollowing ? t`Unfollow` : t`Follow`}
      </Button>
      {problem !== null && (
        <View className="w-full">
          <Callout testID="public-user-follow-error" tone="warning" alert>
            {problem === "unavailable"
              ? t`You can’t follow this account.`
              : t`Couldn’t confirm this change. Refresh the status or try again. A request already accepted by the server may still complete.`}
          </Callout>
        </View>
      )}
    </>
  );
}
