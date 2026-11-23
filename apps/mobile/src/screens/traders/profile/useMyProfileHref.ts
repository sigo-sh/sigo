import type { Href } from "expo-router";

import type { Address } from "@sigla/shared-kernel";
import { useUserProfile } from "@sigla/users";

import { useUserProfileEntryAvailable } from "../../../platform/users/useUserProfileEntryAvailable";

/**
 * 「我」页的落点（ADR-0286 §3-1 2026-11-19 修订）：抽屉身份区与「Profile」行共用。
 *
 * 按本人资料分流，不依赖 `/traders/<address>` 的「公开交易表现」反查（未公开的本人反查不中）：
 *   · 个人资料能力可用且已设 username → `/users/<myId>` 本人模式；
 *   · 其余（未设名、资料未回、mainnet / Android 能力闸关着）→ `/traders/<myAddress>` 本人形态。
 * 🔴 直接给最终落点，不经中转路由：`<Redirect>` 是 replace，native-stack 会再播一次 push，
 * 抽屉在第一次 push 后的定时归位就会落在第二段转场里被看见。
 */
export function useMyProfileHref(address: Address): Href {
  const profileEntry = useUserProfileEntryAvailable();
  const profile = useUserProfile().profile;
  if (profileEntry && profile !== null && profile.username !== null) {
    return { pathname: "/users/[userId]", params: { userId: profile.userId } };
  }
  return { pathname: "/traders/[address]", params: { address } };
}
