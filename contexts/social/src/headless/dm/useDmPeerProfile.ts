// 私信对方的展示资料（公开资料归 users，ADR-0235 Conformist）：收件箱 / 会话只存 user_id，名字与头像现取公开资料。
// 对方已注销时 users 隐藏公开资料（404）：名字兜底成与会话页标题同一句「Deactivated user」，头像回落默认（SIGLA-2141）。
// 公开资料读源（apiOrigin + 客户端）是平台装配，由壳传入（SIG-159 两壳合一）。
import { useLingui } from "@lingui/react/macro";

import { usePublicUserProfile, type PublicUserSource } from "@sigla/users";
import { userApiErrorKindOf } from "@sigla/users/shell";

export function useDmPeerProfile(source: PublicUserSource, userId: string) {
  const { t } = useLingui();
  const query = usePublicUserProfile(source, userId, userId !== "");
  const user = query.data;
  // 公开资料 404（not-found）= 已注销或不存在；会话里存在的 user_id 只能是前者（users 对注销用户隐藏资料）。
  // 临时错误（network / server）不冒充已注销，保留空名等重试。
  const deactivated = userApiErrorKindOf(query.error) === "not-found";
  return {
    user,
    /** 展示名 > @用户名；资料未到用空串占位（不闪 user_id），已注销用统一文案。 */
    name: user ? (user.displayName ?? `@${user.username}`) : deactivated ? t`Deactivated user` : "",
  };
}
