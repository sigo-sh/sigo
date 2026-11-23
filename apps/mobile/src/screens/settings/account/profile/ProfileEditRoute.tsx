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
import { useProfileEditSave } from "../../../../platform/users/profileSave";
import { useProfileIdentityGuard } from "../../../../platform/users/useProfileIdentityGuard";
import { LoadingPanel } from "../../../../ui";
import { ProfileEditScreen } from "./edit/ProfileEditScreen";
import { useProfileAvatarActions } from "./edit/useProfileAvatarActions";

/**
 * 昵称 / 头像编辑路由容器（SIGLA-1633 接线，父票 SIGLA-1628）。
 *
 * 只把真实资料、身份 scope 与真实保存用例注入已审编辑面板；表单规则 / 草稿状态机仍归
 * `ProfileEditScreen`，不在这里复制。
 *
 * 🔒 保存成功后的返回也必须等 render 提交：editor 先 setBaseline 让 dirty 归零，
 * 下一次 commit 后 effect 才导航；否则旧 `usePreventRemove` 仍 blocked 会弹放弃确认。
 * 🔒 切钱包或会话失效时先渲染 `isIdentityCurrent=false`，effect 才退出设置。
 * 🔒 冷启深链 `/profile/edit` 可能先于本人资料到达：等真实读取完成；loading 显示 LoadingPanel，
 * 读取失败才退回资料页（与设名屏同一判据）。
 */
export function ProfileEditRoute() {
  const router = useRouter();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const { t } = useLingui();
  const read = useUserProfile();
  const guard = useProfileIdentityGuard();
  const save = useProfileEditSave();
  const avatarActions = useProfileAvatarActions();
  const capability = isProfileCapabilityAvailable();
  const profile = read.profile;
  const { session } = useUserRuntime();
  const queryClient = useQueryClient();
  // 进入本流程时的非 secret 身份 + 会话 revision；保存回调必须与 controller 的实时 scope
  // 一致才写缓存 / 导航（A→B→A 同 wallet/userId 但新 revision 也拒绝）。
  const flowScope = useUserFlowScope();
  const flowCacheIdentity = useUserProfileIdentity();
  const isCurrentFlow = () => sameUserFlowScope(flowScope, userFlowScopeOf(session.snapshot()));
  // 强制离开时必须先把 `identityCurrent=false` 提交给编辑器（让 dirty guard 放行），
  // 所以身份失效后仍用上一份资料把本屏渲染一帧，再由 effect 导航。
  const [lastProfile, setLastProfile] = useState<UserProfile | null>(profile);
  // 官方「渲染期调整 state」模式：身份仍有效时跟上最新资料；身份失效后保留上一份。
  if (guard.identityCurrent && profile !== null && profile !== lastProfile) setLastProfile(profile);
  const effectiveProfile = guard.identityCurrent ? profile : lastProfile;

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

  // 保存成功：editor 已把基线换成服务端返回值（dirty=false），commit 后才导航。
  useEffect(() => {
    if (!pendingReturn || returnedRef.current) return;
    if (!guard.identityCurrent || pendingScope !== guard.identityScope) return;
    returnedRef.current = true;
    if (returnTo === "previous") router.back();
    else router.dismissTo("/profile");
  }, [guard.identityCurrent, guard.identityScope, pendingReturn, pendingScope, returnTo, router]);

  // 身份失效：本帧已以 identityCurrent=false 渲染过，effect 里退出设置。
  useEffect(() => {
    if (!capability || guard.identityCurrent || exitingRef.current) return;
    if (!mountedRef.current) return;
    exitingRef.current = true;
    router.dismissTo("/preferences");
  }, [capability, guard.identityCurrent, router]);

  if (!capability) return <Redirect href="/preferences" />;
  // 冷启深链可能先于 /me 到达：等真实读取完成再判断，别把「还在 loading」当成「没资料」弹回。
  if (effectiveProfile === null) {
    if (read.error !== null) return <Redirect href="/profile" />;
    return <LoadingPanel fill label={t`Loading your profile…`} />;
  }
  // 编辑页要求已设名（与资料页「未设名只给设名」一致）；无资料 / 未设名回资料页。
  if (effectiveProfile.username === null) return <Redirect href="/profile" />;

  return (
    <ProfileEditScreen
      profile={{
        username: effectiveProfile.username,
        displayName: effectiveProfile.displayName,
        avatar: effectiveProfile.avatar,
        walletAddress: effectiveProfile.walletAddress,
        bio: effectiveProfile.bio,
        showTradingStats: effectiveProfile.showTradingStats,
        discoverable: effectiveProfile.discoverable,
      }}
      identityScope={guard.identityScope}
      isIdentityCurrent={guard.identityCurrent}
      onSave={save}
      avatarActions={avatarActions}
      onSaved={(saved) => {
        if (!isCurrentFlow() || flowCacheIdentity === null || effectiveProfile === null) return;
        // 回读确认的保存路径也要让同一身份的 query 立刻看到结果；refresh 仍会取最新资料。
        const key = userProfileQueryKey(flowCacheIdentity);
        const current = queryClient.getQueryData<UserProfile>(key);
        queryClient.setQueryData(key, { ...(current ?? effectiveProfile), ...saved });
        setPendingScope(guard.identityScope);
        setPendingReturn(true);
      }}
    />
  );
}
