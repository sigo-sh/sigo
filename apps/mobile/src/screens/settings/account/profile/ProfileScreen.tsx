import { useEffect, useRef } from "react";
import { useLingui } from "@lingui/react/macro";
import { Redirect, useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";

import { useUserProfile, useUserSession, useUserSessionActions } from "@sigla/users";

import { useAuthedWalletIdentity } from "../../../../platform/auth/AuthGate";
import { useFavoriteSignOut } from "../../../../platform/favorites/useFavoriteSignOut";
import { isProfileCapabilityAvailable } from "../../../../platform/users/profileCapability";
import { useLeaveOnWalletSwitch } from "../../../../platform/users/useLeaveOnWalletSwitch";
import { LoadingPanel } from "../../../../ui";
import { AccountsSheetHost, useAccountsSheet } from "../AccountsSheet";
import { resolveProfileViewStatus } from "./profileScreenState";
import { ProfileUserTools } from "./ProfileUserTools";
import { ProfileView, type ProfileViewActions, type ProfileViewState } from "./ProfileView";

/**
 * 个人资料屏容器（SIGLA-1631）——会话快照 + React Query 资料读 → 视图状态。
 *
 * 🔒 账户切换即离开：`walletEpoch` 变化（含 A→B→A）在回到前台时强制退回设置；在导航返回前
 * 先撤掉旧身份投影，避免一帧「新地址 + 旧资料」。登录成功只让 `revision` 变化，不触发离开。
 * 未设名用户保留主动设名入口，基础用户功能不以补全资料为前提（SIGLA-1708）。
 */
export function ProfileScreen({
  returnToPrevious = false,
}: {
  readonly returnToPrevious?: boolean;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const snapshot = useUserSession();
  const actions = useUserSessionActions();
  const signOut = useFavoriteSignOut(actions.signOut);
  const read = useUserProfile();
  const identity = useAuthedWalletIdentity();
  const switched = useLeaveOnWalletSwitch(router.back);
  const focused = useIsFocused();
  const loginAbort = useRef<AbortController | null>(null);
  // 切换账户 = 弹账户 sheet（ADR-0286 §3-1）。sheet 切成功会回 Chats；其它切换路径仍由
  // `useLeaveOnWalletSwitch` 退出本页。
  const accountsSheet = useAccountsSheet({ navigate: (href) => router.push(href) });
  // 离开登录引导后作废迟到挑战；已经被服务端接受的操作仍由 controller 处理归属。
  useEffect(() => () => loginAbort.current?.abort(), [focused]);

  const identityAddress = identity?.address;
  const addressMismatch =
    identityAddress !== undefined &&
    snapshot.walletAddress !== null &&
    identityAddress !== snapshot.walletAddress;

  const status = resolveProfileViewStatus(snapshot.status, read);

  // 深链 / 路由本身也按环境能力降级：mainnet / Android 不渲染资料面。
  if (!isProfileCapabilityAvailable()) return <Redirect href="/preferences" />;

  if (switched || addressMismatch) {
    return <LoadingPanel fill label={t`Switching accounts…`} />;
  }

  const state: ProfileViewState = {
    status,
    walletAddress: identityAddress ?? snapshot.walletAddress,
    profile: read.profile,
    stale: read.stale,
    refreshing: read.refreshing,
    signingOut: snapshot.signingOut,
    signedOutReason: snapshot.signedOutReason,
    signOutNotice: snapshot.signOutNotice,
    error: status === "profile-error" ? read.error : snapshot.error,
    loginAvailable: snapshot.loginAvailable,
  };

  const viewActions: ProfileViewActions = {
    onLogin: () => {
      loginAbort.current?.abort();
      const controller = new AbortController();
      loginAbort.current = controller;
      void actions.login(controller.signal).catch(() => undefined);
    },
    onRefresh: () => {
      if (snapshot.status === "ready") void read.refresh();
      else void actions.retrySession();
    },
    onSignOut: signOut,
    onSwitchAccount: () => void accountsSheet.open(),
    onEditProfile: () => router.push("/profile/edit"),
    onChangeUsername: () => router.push("/profile/username"),
    onSetUpUsername: () =>
      router.push(
        returnToPrevious
          ? { pathname: "/profile/username", params: { returnTo: "previous" } }
          : "/profile/username",
      ),
  };

  return (
    <>
      <ProfileView state={state} actions={viewActions} tools={<ProfileUserTools />} />
      <AccountsSheetHost controls={accountsSheet} />
    </>
  );
}
