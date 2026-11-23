import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";

import { useUserProfile, useUserSession } from "@sigla/users";

import { isProfileCapabilityAvailable } from "../../platform/users/profileCapability";
import { publicUserSource } from "../../platform/users/publicUserSource";
import { useLeaveOnWalletSwitch } from "../../platform/users/useLeaveOnWalletSwitch";
import { Header, LoadingPanel, Screen } from "../../ui";
import { ProfileScreen } from "../settings/account/profile/ProfileScreen";
import { LoginGate } from "../settings/account/setup/LoginGate";
import { PublicUserFailure } from "./PublicUserFailure";

/** 本人入口和关注登录回流共用现有资料流程；未命名时不伪造公开主页。 */
export function MyPublicUserScreen() {
  if (!isProfileCapabilityAvailable()) return <Redirect href="/preferences" />;
  return <MyPublicUserContent />;
}

function MyPublicUserContent() {
  const { t } = useLingui();
  const router = useRouter();
  const params = useLocalSearchParams<{ targetUserId?: string; apiOrigin?: string }>();
  const source = publicUserSource();
  const [origin] = useState(params.apiOrigin ?? source.apiOrigin);
  const session = useUserSession();
  const read = useUserProfile();
  const switched = useLeaveOnWalletSwitch(() => router.replace("/preferences"));
  if (switched) return <LoadingPanel fill label={t`Switching accounts…`} />;
  if (
    origin === null ||
    origin !== source.apiOrigin ||
    (session.apiOrigin !== null && session.apiOrigin !== origin)
  ) {
    return (
      <Screen surface="plain">
        <Header title={t`My Profile`} />
        <PublicUserFailure kind="unavailable" onRetry={() => router.back()} />
      </Screen>
    );
  }
  const target = params.targetUserId;
  if (
    target !== undefined &&
    (typeof target !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(target))
  ) {
    return (
      <Screen surface="plain">
        <Header title={t`Public Profile`} />
        <PublicUserFailure kind="not-found" onRetry={() => router.back()} />
      </Screen>
    );
  }
  if (session.status === "ready" && read.profile?.username && !read.stale && read.error === null) {
    return (
      <Redirect
        href={{ pathname: "/users/[userId]", params: { userId: target ?? read.profile.userId } }}
      />
    );
  }
  if (session.status === "idle") {
    return (
      <Screen surface="plain">
        <Header title={t`My Profile`} />
        <LoginGate message={t`Add a wallet to sign in to your Sigla profile.`} />
      </Screen>
    );
  }
  return <ProfileScreen returnToPrevious />;
}
