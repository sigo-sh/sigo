import type { UserProfileRead, UserSessionStatus } from "@sigla/users";

/** 页面状态 = 会话态 ∪ 资料读态；两者分开，避免把「资料没读到」误画成「未登录」。 */
export type ProfileViewStatus = UserSessionStatus | "loading-profile" | "profile-error";

/** 会话已建立后，页面以资料 query 为准；没有资料时区分加载中与失败重试。 */
export function resolveProfileViewStatus(
  sessionStatus: UserSessionStatus,
  read: Pick<UserProfileRead, "profile" | "loading" | "error">,
): ProfileViewStatus {
  if (sessionStatus !== "ready") return sessionStatus;
  if (read.profile !== null) return "ready";
  if (read.error !== null) return "profile-error";
  return "loading-profile";
}
