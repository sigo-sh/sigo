// 推送点开要定位的线程消息的订阅 hook（SIGLA-1663）；内存 store 与动作在 application/client/messageFocusStore.ts。
import { useSyncExternalStore } from "react";

import type { BotMessageFocus } from "../../application/client/botDeepLink";
import {
  pendingMessageFocus,
  subscribeMessageFocus,
} from "../../application/client/messageFocusStore";

export {
  requestMessageFocus,
  settleMessageFocus,
} from "../../application/client/messageFocusStore";

/** 本 bot 的待定位消息；别的 bot 的不认（选中切换还没落定那一帧不会误清）。 */
export function useMessageFocus(botId: string): BotMessageFocus | null {
  const focus = useSyncExternalStore(subscribeMessageFocus, pendingMessageFocus);
  return focus?.botId === botId ? focus : null;
}
