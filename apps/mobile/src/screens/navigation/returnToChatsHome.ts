// 账户 sheet 切换成功的落点（ADR-0286 §3-1 2026-11-20 第四次修订）。
// 调用时账户 sheet 与 Chase 确认都已离场，这里再关抽屉，避免两层一起动。
import { router } from "expo-router";

import { releaseAccountScopedLeave } from "../../platform/navigation/accountSwitchLeave";
import { closeDrawer } from "../../platform/navigation/drawer/drawerController";

/** 与 `TabsLayout` 的 `DEFAULT_TAB`（`"bot"`）同源：冷启动和切账户都落 Chats。 */
const CHATS_HOME = "/(tabs)/bot";

export function returnToChatsHome(): void {
  closeDrawer();
  // 清掉盖在 tab 上的栈，并选中 Chats。已经在 Chats 根上时这是一次落到当前路由的导航。
  router.dismissTo(CHATS_HOME);
  // 「切账户即离开」的 effect 早于 macrotask。下一次任务再放开，这次提交里读到的仍是压住。
  setTimeout(releaseAccountScopedLeave, 0);
}
