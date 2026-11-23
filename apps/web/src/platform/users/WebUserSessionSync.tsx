import { useEffect } from "react";

import { useUserProfileCacheSync } from "@sigla/users";

import { webUserSession } from "./webUserSession";

export function WebUserSessionSync() {
  // 先于 start 声明：保持原先「子组件 effect 先跑」的顺序。
  useUserProfileCacheSync();
  useEffect(() => webUserSession.start(), []);
  return null;
}
