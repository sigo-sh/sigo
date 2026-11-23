// 个人主页资料区（SIGLA-2088，稿 mobile-profile）：头像、昵称 / @用户名 / 短地址（仅公开时）、简介、
// 关注 / 粉丝 / 加入时间。本人与他人同一版式，动作槽由父级按身份塞（编辑资料 / 关注 + 问 Bot）。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { shortenAddress, type Address } from "@sigla/shared-kernel";
import type { UserAvatar as UserAvatarValue } from "@sigla/users";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, useCopy } from "../../../ui";
import { UserAvatar } from "../UserAvatar";

export interface ProfileIdentityData {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatar: UserAvatarValue;
  readonly bio: string | null;
  readonly followerCount: number;
  readonly followingCount: number;
  readonly joinedAt: string;
}

export function ProfileIdentity({
  user,
  address,
  isSelf,
  actions,
}: {
  readonly user: ProfileIdentityData;
  /** 仅「交易表现公开」（或本人）时给；不给就不出地址徽标。 */
  readonly address: Address | undefined;
  readonly isSelf: boolean;
  readonly actions: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const { copy, isCopied } = useCopy();
  const joined = i18n.date(new Date(user.joinedAt), { year: "numeric", month: "short" });
  const go = (direction: "following" | "followers") =>
    router.push({
      pathname: "/users/[userId]/[direction]",
      params: { userId: user.userId, direction },
    });

  return (
    <View className="px-gutter pt-2" testID="profile-identity">
      <View className="flex-row items-end justify-between">
        <UserAvatar
          avatar={user.avatar}
          address={isSelf ? address : undefined}
          size={76}
          testID="public-user-avatar"
        />
        <View className="ml-3 min-w-0 flex-1 flex-row flex-wrap items-center justify-end gap-2">
          {actions}
        </View>
      </View>
      <Text testID="public-user-name" className="mt-3 text-title-lg font-extrabold text-foreground">
        {user.displayName ?? user.username}
      </Text>
      <View className="mt-0.5 flex-row items-center gap-2">
        <Text testID="public-user-username" className="text-body text-muted-foreground">
          {`@${user.username}`}
        </Text>
        {address !== undefined && (
          <Pressable
            testID="profile-copy-address"
            accessibilityRole="button"
            accessibilityLabel={t`Copy address`}
            onPress={() => copy(address)}
            className="h-[22px] flex-row items-center gap-1 rounded-full bg-fill-2 px-2"
          >
            <Text className="font-mono text-caption text-muted-foreground">
              {isCopied(address) ? t`Copied` : shortenAddress(address)}
            </Text>
            <Icon name="copy-outline" size={12} color={colors.mutedForeground} />
          </Pressable>
        )}
      </View>
      {user.bio !== null ? (
        <Text testID="profile-bio" className="mt-2.5 text-body text-foreground">
          {user.bio}
        </Text>
      ) : isSelf ? (
        <Pressable
          testID="profile-add-bio"
          accessibilityRole="link"
          onPress={() =>
            router.push({ pathname: "/profile/edit", params: { returnTo: "previous" } })
          }
        >
          <Text className="mt-2.5 text-body text-primary">{t`Add a bio`}</Text>
        </Pressable>
      ) : null}
      <View className="mt-2.5 flex-row flex-wrap items-center gap-x-3.5 gap-y-1">
        <Pressable
          testID="public-user-following-list"
          accessibilityRole="link"
          onPress={() => go("following")}
        >
          <Text className="text-label text-muted-foreground">
            <Text testID="public-user-following-count" className="font-bold text-foreground">
              {String(user.followingCount)}
            </Text>
            {` ${t`Following`}`}
          </Text>
        </Pressable>
        <Pressable
          testID="public-user-followers-list"
          accessibilityRole="link"
          onPress={() => go("followers")}
        >
          <Text className="text-label text-muted-foreground">
            <Text testID="public-user-followers-count" className="font-bold text-foreground">
              {String(user.followerCount)}
            </Text>
            {` ${t`Followers`}`}
          </Text>
        </Pressable>
        <View className="flex-row items-center gap-1">
          <Icon name="time-outline" size={14} color={colors.mutedForeground} />
          <Text testID="profile-joined" className="text-label text-muted-foreground">
            {i18n._(msg({ message: `Joined ${ph({ joined })}` }))}
          </Text>
        </View>
      </View>
    </View>
  );
}
