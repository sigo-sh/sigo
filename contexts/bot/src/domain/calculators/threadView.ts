// 线程视图里 Bot 专属的判定（ADR-0229 §1 / §5，SIGLA-1897）：未读规则、在途层叠加。空线程 / 落点 / 分界线定位本身在
// `@sigla/conversation-store`（SIGLA-1929 上提），这里只给它 Bot 的消息规则。
import type { UIMessage } from "ai";

import type { ConversationUnreadRule } from "@sigla/conversation-store";

import { messageCreatedAtOf } from "../value-objects/threadSyncProtocol";

/**
 * Bot 线程的未读规则（与 `isBotUnread` 同口径：只算 bot 产出，用户 / Routine 输入不算）：bot 产出且进线程时刻晚于分界
 *（从未打开过 = 全部 bot 产出）。没有时刻（迁移前）按已读。时刻都是服务端时钟的 ISO 串，字典序即时间序。
 */
export const botUnreadRule: ConversationUnreadRule<UIMessage, string | null> = {
  isInbound: (message) => message.role === "assistant",
  isUnread: (message, readBoundary) => {
    if (message.role !== "assistant") return false;
    if (readBoundary === null) return true;
    const at = messageCreatedAtOf(message.metadata);
    return at !== null && at > readBoundary;
  },
};

/**
 * 视图 = store ⊕ 在途层（FINDINGS Q4）：`useAgentChat` 只持有正在发送 / 正在流式的消息。
 * - 在途层里 id 不在 store 的，追加在末尾；
 * - `busy` 期间同 id 以在途层为准（流式进度比快照新），空闲时以 store 为准；
 * - 续写（驱逐恢复，`recovering`）：在途层多出一条 id 不在 store 的「后半截」assistant（FINDINGS S4），并到 store
 *   末条 assistant 后面显示；done 之后在途层清空，自然恢复。
 */
export function threadViewOf(
  store: readonly UIMessage[],
  inflight: readonly UIMessage[],
  status: { readonly busy: boolean; readonly recovering: boolean },
): readonly UIMessage[] {
  if (inflight.length === 0) return store;
  const known = new Map(inflight.map((message) => [message.id, message]));
  const view = store.map((message) => {
    const live = known.get(message.id);
    if (live === undefined) return message;
    known.delete(message.id);
    return status.busy ? live : message;
  });
  const extra = [...known.values()];
  const last = view.at(-1);
  if (status.recovering && last?.role === "assistant") {
    const [tail, ...rest] = extra;
    if (tail?.role === "assistant") {
      view[view.length - 1] = { ...last, parts: [...last.parts, ...tail.parts] };
      return [...view, ...rest];
    }
  }
  return [...view, ...extra];
}
