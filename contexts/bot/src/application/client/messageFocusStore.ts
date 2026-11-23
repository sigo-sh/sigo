// 推送点开要定位的线程消息的内存 store 本体（SIGLA-1663；React-free，`/shell` 门导出动作）。深链参数一处理就清掉（回到本 tab 不重复处理），
// 而线程历史要等 WS 连上才到，故把「待定位」暂存在这里：线程拿到那条消息、滚过去后清掉；拿到历史却没有这条（已删）同样清掉。订阅 hook 在 headless/hooks/messageFocus.ts。
import type { BotMessageFocus } from "./botDeepLink";

let pending: BotMessageFocus | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function requestMessageFocus(focus: BotMessageFocus): void {
  pending = focus;
  emit();
}

/** 只清自己处理掉的那一次（处理途中又来了新的定位请求不受影响）。 */
export function settleMessageFocus(focus: BotMessageFocus): void {
  if (pending !== focus) return;
  pending = null;
  emit();
}

export function subscribeMessageFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function pendingMessageFocus(): BotMessageFocus | null {
  return pending;
}
