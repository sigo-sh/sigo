// 分享卡片的壳层交接（SIGLA-2145）：任意入口「发送到私信」时先把卡片放进这里，打开会话选择器；
// 选中会话后按 peer 入队，私信页的 `useDirectConversation` 在会话就绪时取走并发出。
// 只存内存：这是导航过程中的一次意图，杀进程即丢（不冒充持久队列；真正的待发送队列在
// `@sigla/conversation-store`，卡片入队后由它负责重试）。
// 本文件是内存 store 本体（React-free，`/shell` 门导出动作）；订阅 hook 在 headless/dm/dmCardShare.ts。

import type { DmCardInput } from "../../domain/dm/dmCard";

export interface DmCardShareState {
  /** 正在选择会话的卡片；null = 选择器关闭。 */
  readonly selecting: DmCardInput | null;
}

let state: DmCardShareState = { selecting: null };
const listeners = new Set<() => void>();
const pendingByPeer = new Map<string, DmCardInput>();
const pendingByGroup = new Map<string, DmCardInput>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeDmCardShare(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 打开会话选择器（任何分享入口调用）。 */
export function openDmCardShare(card: DmCardInput): void {
  state = { selecting: card };
  emit();
}

/** 关闭选择器；不丢已入队的卡片。 */
export function closeDmCardShare(): void {
  if (state.selecting === null) return;
  state = { selecting: null };
  emit();
}

/** 选中一个会话：卡片按 peer 入队，交给私信页在就绪时发出。 */
export function queueDmCardForPeer(peerId: string, card: DmCardInput): void {
  pendingByPeer.set(peerId, card);
  state = { selecting: null };
  emit();
}

/** 私信页取走待发卡片（取一次即删，避免重渲染重复发送）。 */
export function takeDmCardForPeer(peerId: string): DmCardInput | null {
  const card = pendingByPeer.get(peerId) ?? null;
  if (card !== null) {
    pendingByPeer.delete(peerId);
    emit();
  }
  return card;
}

/** 取消某个 peer 的待发卡片（会话不可用 / 请求锁定）。 */
export function dropDmCardForPeer(peerId: string): void {
  if (pendingByPeer.delete(peerId)) emit();
}

/** 选中一个群：卡片按群入队，交给群页在就绪时发出（SIGLA-2295）。 */
export function queueDmCardForGroup(groupId: string, card: DmCardInput): void {
  pendingByGroup.set(groupId, card);
  state = { selecting: null };
  emit();
}

/** 群页取走待发卡片（取一次即删，避免重渲染重复发送）。 */
export function takeDmCardForGroup(groupId: string): DmCardInput | null {
  const card = pendingByGroup.get(groupId) ?? null;
  if (card !== null) {
    pendingByGroup.delete(groupId);
    emit();
  }
  return card;
}

/** 取消某个群的待发卡片（群不可用 / 访客态）。 */
export function dropDmCardForGroup(groupId: string): void {
  if (pendingByGroup.delete(groupId)) emit();
}

/** 当前分享态快照（hook 经 `useSyncExternalStore` 读）。 */
export function dmCardShareState(): DmCardShareState {
  return state;
}

/** 某个 peer 的待发卡片快照。 */
export function pendingDmCardForPeer(peerId: string): DmCardInput | null {
  return pendingByPeer.get(peerId) ?? null;
}

/** 某个群的待发卡片快照。 */
export function pendingDmCardForGroup(groupId: string): DmCardInput | null {
  return pendingByGroup.get(groupId) ?? null;
}
