import { publicUserProfileLink } from "@sigla/users/shell";

import { useLinkSharing } from "../../../platform/sharing/useLinkSharing";

/** 复制 / 系统分享主页链接；结果以 toast 反馈，取消系统分享不提示。 */
export function usePublicUserSharing(userId: string) {
  return useLinkSharing(() => publicUserProfileLink(userId));
}
