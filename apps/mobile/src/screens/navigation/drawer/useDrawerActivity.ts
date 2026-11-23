// 抽屉的「有事要处理」提醒（ADR-0286 §3-2 / §4，SIGLA-2354）：待签名请求 + 未读通知。
//
// 两个消费点共用这一份判定，不各算各的：身份区下方的待签名横幅（数量）、Chats 首页头像红点
// （两者任一 > 0；Trade / Account / Search 不放头像，ADR-0286 §4 及修订）。
// 数据全部来自现有 hook，不新开数据源：
// - 待签名 = `usePendingSignRequests`（电脑发来、等这台手机签的请求，与 sign-requests 页同一条查询）；
// - 未读通知 = `useSystemNotifications`（Sigla 系统通知通道：申诉 / 举报结果；只驱动头像红点，
//   抽屉主区不再挂通知入口——推送偏好只在设置里）。
//
// 🔒 会话未读**不**参与（ADR-0286 §4）：它只挂在 Chats tab 角标和列表行上，头像红点只代表通知与待签名请求。
// 两条数据都要求本机有 users 会话；没有会话（未登录 / 会话还没恢复）时恒 0，查询也不发（`enabled: false`）。
import { useSystemNotifications } from "@sigla/social";
import { useUserSession } from "@sigla/users";

import { userSessionMetadataOf } from "../../../platform/users/userSessionAccess";
import { usePendingSignRequests } from "../../settings/account/sign-requests/useSignRequests";

export interface DrawerActivity {
  /** 等这台手机签的请求数（横幅与红点用）。 */
  readonly pendingSignRequests: number;
  /** 未读系统通知数（头像红点用）。 */
  readonly unreadNotifications: number;
  /** 有任一条「要处理」的事 ⇒ 头像红点。 */
  readonly hasActivity: boolean;
}

export function useDrawerActivity(): DrawerActivity {
  const metadata = userSessionMetadataOf(useUserSession());
  const pending = usePendingSignRequests(metadata);
  const notifications = useSystemNotifications(metadata?.userId ?? null, metadata !== null);
  // 服务端返回的列表里可能带历史条目，只数仍待签的（与 sign-requests 页同一口径）。
  const pendingSignRequests = (pending.data ?? []).filter(
    (item) => item.status === "pending",
  ).length;
  const unreadNotifications = notifications.unreadCount;
  return {
    pendingSignRequests,
    unreadNotifications,
    hasActivity: pendingSignRequests > 0 || unreadNotifications > 0,
  };
}
