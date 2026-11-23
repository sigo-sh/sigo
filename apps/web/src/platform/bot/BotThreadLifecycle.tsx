// Bot 线程 store 与本地副本跟随所有者身份的生命周期（ADR-0230 §4，SIGLA-1897）：登出 / 切换账户即清。挂在装配根，
// 不随 Bot 页卸载——在别的页登出也要清到。
import { useThreadStoreLifecycle } from "@sigla/bot";

import { useBotOwnerSession } from "./useBotOwnerSession";

export function BotThreadLifecycle() {
  useThreadStoreLifecycle(useBotOwnerSession().session);
  return null;
}
