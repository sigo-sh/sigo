import { useUserProfileCacheSync } from "@sigla/users";

/** 本人资料内存缓存的生命周期（SIGLA-1631 / Q15）：常驻挂载，不依赖任何 Profile 页面。 */
export function UserProfileCacheSync() {
  useUserProfileCacheSync();
  return null;
}
