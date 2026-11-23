// Bot 线程 store 与本地副本跟随所有者身份的生命周期（ADR-0230 §4，SIGLA-1897）：登出 / 切换账户即清。挂在装配根，
// 不随 Bot 屏卸载——在别的屏登出也要清到。
import { useThreadStoreLifecycle } from "@sigla/bot";

import { useAuthGateBranch } from "../../platform/auth/AuthGate";
import { useBotOwnerSession } from "./useBotOwnerSession";

export function BotThreadLifecycle() {
  const branch = useAuthGateBranch();
  const session = useBotOwnerSession();
  // 鉴权门还在判（冷启动恢复中）不下结论：此时的 null 不是登出，清了就白丢冷启动要用的副本
  useThreadStoreLifecycle(branch.kind === "pending" ? undefined : session);
  return null;
}
