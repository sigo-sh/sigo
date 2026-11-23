import { useEffect, useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";

import {
  useUserFlowScope,
  useUserProfile,
  useUserProfileIdentity,
  useUserRuntime,
  type UserProfile,
} from "@sigla/users";
import { sameUserFlowScope, userFlowScopeOf, userProfileQueryKey } from "@sigla/users/shell";

import { isProfileCapabilityAvailable } from "../../../../platform/users/profileCapability";
import { useProfileIdentityGuard } from "../../../../platform/users/useProfileIdentityGuard";
import { useUsernameFormPorts } from "../../../../platform/users/usernameFormPorts";
import { LoadingPanel } from "../../../../ui";
import { UsernameScreen } from "./UsernameScreen";

/**
 * 设名 / 改名路由容器（SIGLA-1632 接线，父票 SIGLA-1628）。
 *
 * - 模式由服务端资料决定：`username === null` = 首次设名，否则 = 独立改名；
 * - 成功保存后先把 verified username 提交给表单（dirty 归零、leave guard 放行），
 *   下一次 commit 后才导航回本人资料；
 * - 切钱包 / 会话失效：先把 `identityCurrent=false` 渲染出去，再 effect 退出设置；
 *   `onExit` 幂等（leaf 的强制退出 effect 与父级 effect 不会双重导航）；
 * - A→B→A 由 identityScope 换实例作废旧草稿。
 */
export function ProfileUsernameRoute() {
  const { t } = useLingui();
  const router = useRouter();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const read = useUserProfile();
  const guard = useProfileIdentityGuard();
  const ports = useUsernameFormPorts();
  const capability = isProfileCapabilityAvailable();
  const profile = read.profile;
  const { session } = useUserRuntime();
  const queryClient = useQueryClient();
  // 进入本流程时的非 secret 身份 + 会话 revision；保存回调必须与 controller 的实时 scope
  // 一致才写缓存 / 导航（A→B→A 同 wallet/userId 但新 revision 也拒绝）。
  const flowScope = useUserFlowScope();
  const flowCacheIdentity = useUserProfileIdentity();
  const isCurrentFlow = () => sameUserFlowScope(flowScope, userFlowScopeOf(session.snapshot()));
  // 强制离开时必须先把 `identityCurrent=false` 提交给表单（让 dirty guard 放行），
  // 所以身份失效后仍用上一份资料把本屏渲染一帧，再由 effect 导航。
  const [lastProfile, setLastProfile] = useState<UserProfile | null>(profile);
  // 官方「渲染期调整 state」模式：身份仍有效时跟上最新资料；身份失效后保留上一份。
  if (guard.identityCurrent && profile !== null && profile !== lastProfile) setLastProfile(profile);
  const effectiveProfile = guard.identityCurrent ? profile : lastProfile;

  const [savedUsername, setSavedUsername] = useState<string | null>(null);
  const [pendingReturn, setPendingReturn] = useState(false);
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  const returnedRef = useRef(false);
  const exitingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const exit = () => {
    if (!mountedRef.current || exitingRef.current) return;
    exitingRef.current = true;
    // 身份失效 ⇒ 回设置；普通返回 ⇒ 回到进入前的页面。
    if (guard.identityCurrent) router.back();
    else router.dismissTo("/preferences");
  };

  // 保存成功：等这次 render 把 verified username 交给表单（dirty=false）后再返回资料页。
  useEffect(() => {
    if (!pendingReturn || returnedRef.current) return;
    if (!guard.identityCurrent || pendingScope !== guard.identityScope) return;
    returnedRef.current = true;
    if (returnTo === "previous") router.back();
    else router.dismissTo("/profile");
  }, [guard.identityCurrent, guard.identityScope, pendingReturn, pendingScope, returnTo, router]);

  // 身份失效（切钱包 / 会话失效）：本帧已经以 identityCurrent=false 渲染过，effect 里退出。
  useEffect(() => {
    if (!capability || guard.identityCurrent) return;
    exit();
  });

  if (!capability) return <Redirect href="/preferences" />;
  if (effectiveProfile === null) {
    if (read.error !== null) return <Redirect href="/profile" />;
    return <LoadingPanel fill label={t`Loading your profile…`} />;
  }

  // 保存成功且仍是同一身份：用 verified username 作为表单当前值，避免旧 dirty 拦住返回。
  const displayUsername =
    pendingScope === guard.identityScope
      ? (savedUsername ?? effectiveProfile.username)
      : effectiveProfile.username;

  return (
    <UsernameScreen
      mode={displayUsername === null ? "first" : "rename"}
      currentUsername={displayUsername}
      usernameChangeAvailableAt={effectiveProfile.usernameChangeAvailableAt}
      identityScope={guard.identityScope}
      identityCurrent={guard.identityCurrent}
      ports={ports}
      onDone={(username) => {
        if (!isCurrentFlow() || flowCacheIdentity === null || effectiveProfile === null) return;
        // 先让同一身份的 query 看到 verified username（首设名后资料页不会再引导一次），
        // 再等 render 提交后导航；后续 refresh 仍会取服务端最新资料。
        const key = userProfileQueryKey(flowCacheIdentity);
        const current = queryClient.getQueryData<UserProfile>(key);
        queryClient.setQueryData(key, { ...(current ?? effectiveProfile), username });
        setSavedUsername(username);
        setPendingScope(guard.identityScope);
        setPendingReturn(true);
      }}
      onExit={exit}
    />
  );
}
