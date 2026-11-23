import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Button, Callout, Card, DegradedNotice } from "../../../../ui";
import { UserAvatar } from "../../../users/UserAvatar";
import { profileHeading } from "./profileHeading";
import { OwnWalletCard, RemoteRevocationNotice } from "./ProfileParts";
import type { ProfileViewActions, ProfileViewState } from "./profileView.types";

/**
 * 已登录且资料可用：头像、昵称 + @用户名（无昵称只显示用户名）、仅本人地址，以及三条真实操作。
 *
 * 操作只出现已实现的能力：未设名用户只给「设置用户名」，已设名用户给编辑资料 / 改用户名；
 * 不展示内部 userId 或关注统计。
 */
export function ProfileReadyView({
  state,
  actions,
  tools,
}: {
  readonly state: ProfileViewState;
  readonly actions: ProfileViewActions;
  readonly tools?: ReactNode;
}) {
  const { t } = useLingui();
  const profile = state.profile;
  if (profile === null) return null;
  const username = profile.username;
  const heading =
    username === null ? null : profileHeading({ username, displayName: profile.displayName });
  const title = heading?.title ?? t`No username yet`;
  const secondary =
    heading?.secondaryUsername === null || heading?.secondaryUsername === undefined
      ? null
      : `@${heading.secondaryUsername}`;

  return (
    <View className="gap-4">
      <Card pad="row" className="gap-3.5">
        <UserAvatar
          avatar={profile.avatar}
          address={profile.walletAddress}
          size={56}
          testID="profile-avatar"
        />
        <View className="min-w-0 flex-1 justify-center gap-0.5">
          <Text
            testID="profile-title"
            className="text-title-lg font-bold text-foreground"
            numberOfLines={1}
          >
            {title}
          </Text>
          {secondary !== null && (
            <Text testID="profile-username" className="text-body text-text-3" numberOfLines={1}>
              {secondary}
            </Text>
          )}
        </View>
      </Card>

      {username === null && (
        <Callout tone="info" testID="profile-unnamed">
          {t`Your profile is active, but you haven’t chosen a username yet. Set one now, or come back to this step later.`}
        </Callout>
      )}

      <OwnWalletCard address={profile.walletAddress} />

      {state.stale && (
        <DegradedNotice
          testID="profile-stale"
          message={t`Couldn’t refresh your profile. Showing the version loaded earlier in this app.`}
          onRetry={actions.onRefresh}
          isRetrying={state.refreshing}
          retryLabel={t`Refresh profile`}
        />
      )}
      {state.signOutNotice === "local-failed" && (
        <Callout tone="warning" testID="profile-signout-local-failed" alert>
          {t`Couldn’t clear this device’s profile session. You’re still signed in on this device — try again.`}
        </Callout>
      )}
      {state.signOutNotice === "remote-unconfirmed" && <RemoteRevocationNotice />}

      {username === null ? (
        <Button
          testID="profile-setup-username"
          variant="primary"
          size="large"
          full
          onPress={actions.onSetUpUsername}
        >
          {t`Set up username`}
        </Button>
      ) : (
        <View className="gap-2">
          <Button
            testID="profile-edit"
            variant="secondary"
            size="large"
            full
            onPress={actions.onEditProfile}
          >
            {t`Edit profile`}
          </Button>
          <Button
            testID="profile-change-username"
            variant="secondary"
            size="large"
            full
            onPress={actions.onChangeUsername}
          >
            {t`Change username`}
          </Button>
        </View>
      )}

      {tools}
      <View className="gap-2 pt-1">
        <Button
          testID="profile-sign-out"
          variant="destructive"
          size="large"
          full
          loading={state.signingOut}
          onPress={actions.onSignOut}
        >
          {state.signingOut ? t`Signing out…` : t`Sign out of profile`}
        </Button>
        <Text className="text-center text-label text-text-3">
          {t`This signs out your Sigla profile on this device only. Your wallet and other accounts stay as they are.`}
        </Text>
      </View>
    </View>
  );
}
