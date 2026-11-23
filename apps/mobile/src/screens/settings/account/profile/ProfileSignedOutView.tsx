import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Button, Callout, IconHero } from "../../../../ui";
import { SessionSignedOutNotice } from "../SessionSignedOutNotice";
import { SIGNED_OUT_REASON_COPY } from "./profileCopy";
import { ErrorCallout, OwnWalletCard, RemoteRevocationNotice } from "./ProfileParts";
import type { ProfileViewActions, ProfileViewState } from "./profileView.types";

/**
 * 未登录 / 过期 / 失效：统一「Continue with current wallet」+ 当前钱包、用途（不能交易 / 动资金）与公开字段。
 * 闲置过期 / 判定被盗另有一行可点的提示（SIGLA-2066），点了才登录。
 * 首次创建与已有用户找回共用同一条路径（服务端按地址找回）。
 */
export function ProfileSignedOutView({
  state,
  actions,
}: {
  readonly state: ProfileViewState;
  readonly actions: ProfileViewActions;
}) {
  const { i18n, t } = useLingui();
  const reason =
    state.signedOutReason === "invalid" ? i18n._(SIGNED_OUT_REASON_COPY.invalid) : null;
  const notice =
    state.signedOutReason === "expired" || state.signedOutReason === "compromised"
      ? state.signedOutReason
      : null;
  return (
    <View className="gap-4">
      {state.loginAvailable && (
        <SessionSignedOutNotice
          reason={notice}
          onSignIn={actions.onLogin}
          testID="profile-signed-out-notice"
        />
      )}
      <IconHero icon="person-circle-outline" tone="neutral" size="md" title={t`Your Sigla profile`}>
        {t`Sign in with the current wallet to view and manage your public profile. The first sign-in creates your user; later sign-ins find the same user.`}
      </IconHero>
      {state.walletAddress !== null && <OwnWalletCard address={state.walletAddress} />}
      <Callout tone="info">
        {t`You’ll sign a message with this wallet — no transaction and no access to your funds. Your username, display name and avatar are public.`}
      </Callout>
      {reason !== null && (
        <Callout testID="profile-signed-out-reason" tone="warning" alert>
          {reason}
        </Callout>
      )}
      {state.signOutNotice === "remote-unconfirmed" && <RemoteRevocationNotice />}
      {state.loginAvailable ? (
        <Button
          testID="profile-continue"
          variant="primary"
          size="large"
          full
          onPress={actions.onLogin}
        >
          {t`Continue with current wallet`}
        </Button>
      ) : (
        <Callout tone="neutral" testID="profile-login-unavailable">
          {t`Profile sign-in isn’t available in this build yet.`}
        </Callout>
      )}
      <ErrorCallout error={state.error} />
    </View>
  );
}
