import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Button, Header, LoadingPanel, Screen, StatePanel } from "../../../../ui";
import { PROFILE_ERROR_COPY } from "./profileCopy";
import { ErrorCallout } from "./ProfileParts";
import { ProfileReadyView } from "./ProfileReadyView";
import { ProfileSignedOutView } from "./ProfileSignedOutView";
import type { ProfileViewActions, ProfileViewState } from "./profileView.types";

export type { ProfileViewActions, ProfileViewState } from "./profileView.types";

/**
 * 本人资料页（SIGLA-1631）。UI 只是会话状态的投影：
 *
 * - 未登录 / 过期 / 失效 → 展示当前钱包 +「Continue with current wallet」+ 用途 / 30 天 / 公开字段说明；
 * - 临时失败有资料 → 原样只读展示 + 未刷新提示；无资料 → 失败 + 重试（不当作未注册）；
 * - 已设名 → 头像 / 昵称·用户名 / 仅本人钱包地址；未设名 → 明确的待设名状态。
 *
 * 编辑 / 改名是真实入口（SIGLA-1632/1633 接线），不是假按钮；未设名用户只给设名入口。
 */
export function ProfileView({
  state,
  actions,
  tools,
}: {
  readonly state: ProfileViewState;
  readonly actions: ProfileViewActions;
  readonly tools?: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <Screen surface="grouped">
      <Header title={t`Profile`} />
      <ScrollView className="flex-1" contentContainerClassName="px-gutter pb-8 pt-3">
        <ProfileContent state={state} actions={actions} tools={tools} />
      </ScrollView>
    </Screen>
  );
}

function ProfileContent({
  state,
  actions,
  tools,
}: {
  readonly state: ProfileViewState;
  readonly actions: ProfileViewActions;
  readonly tools?: ReactNode;
}) {
  const { t } = useLingui();
  switch (state.status) {
    case "idle":
      return <StatePanel testID="profile-no-account" message={t`No active account.`} />;
    case "unavailable":
      return (
        <StatePanel
          testID="profile-unavailable"
          title={t`Profile isn’t available`}
          message={t`This build has no Sigla user API configured.`}
          onRetry={actions.onRefresh}
          retryLabel={t`Try again`}
        />
      );
    case "restoring":
      return <LoadingPanel testID="profile-restoring" label={t`Restoring your session…`} />;
    case "authorizing":
      return <LoadingPanel testID="profile-authorizing" label={t`Waiting for your wallet…`} />;
    case "loading-profile":
      return <LoadingPanel testID="profile-loading" label={t`Loading your profile…`} />;
    case "profile-error":
      return <ProfileLoadError state={state} actions={actions} />;
    case "session-error":
      return <SessionError state={state} actions={actions} />;
    case "ready":
      return <ProfileReadyView state={state} actions={actions} tools={tools} />;
    case "signed-out":
      return <ProfileSignedOutView state={state} actions={actions} />;
  }
}

function SessionError({
  state,
  actions,
}: {
  readonly state: ProfileViewState;
  readonly actions: ProfileViewActions;
}) {
  const { i18n, t } = useLingui();
  return (
    <View className="gap-4">
      <StatePanel
        testID="profile-session-error"
        title={t`Couldn’t restore your session`}
        message={i18n._(PROFILE_ERROR_COPY[state.error ?? "unknown"])}
        tone="short"
        onRetry={actions.onRefresh}
        isRetrying={state.refreshing}
        retryLabel={t`Try again`}
      />
      <ErrorCallout error={state.error} />
    </View>
  );
}

function ProfileLoadError({
  state,
  actions,
}: {
  readonly state: ProfileViewState;
  readonly actions: ProfileViewActions;
}) {
  const { i18n, t } = useLingui();
  return (
    <View className="gap-4">
      <StatePanel
        testID="profile-load-error"
        title={t`Couldn’t load your profile`}
        message={i18n._(PROFILE_ERROR_COPY[state.error ?? "unknown"])}
        tone="short"
        onRetry={actions.onRefresh}
        isRetrying={state.refreshing}
        retryLabel={t`Try again`}
      />
      <ErrorCallout error={state.error} />
      <Button
        testID="profile-sign-out-error"
        variant="secondary"
        size="large"
        full
        loading={state.signingOut}
        onPress={actions.onSignOut}
      >
        {t`Sign out of profile`}
      </Button>
    </View>
  );
}
