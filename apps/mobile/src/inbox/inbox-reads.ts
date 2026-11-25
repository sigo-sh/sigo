import type { InboxEntry } from "@sigo/terminals/contract";
import { useSyncExternalStore } from "react";

// —— 已读：过渡实现，由 SIGO-77 换成环境侧的 Inbox 标记（所有受信设备一致）——
// 在那之前只在本次运行的内存里记：键是条目当前的请求身份，同一终端进入新 turn 或换了状态即变回未读。
// 不落盘：重启 App 后全部回到未读，宁可多提醒，不把没看过的请求标成已读。

const MAX_READS = 500;
const listeners = new Set<() => void>();
let reads: readonly string[] = [];

function readKey({ reference, turn, state, since }: InboxEntry) {
  return JSON.stringify([
    reference.environmentId,
    reference.coreId,
    reference.address,
    turn,
    state,
    since,
  ]);
}

export function markInboxRead(entry: InboxEntry): void {
  const key = readKey(entry);
  if (reads.includes(key)) return;
  reads = [...reads, key].slice(-MAX_READS);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 条目是否未读。 */
export function useInboxUnread(): (entry: InboxEntry) => boolean {
  const current = useSyncExternalStore(subscribe, () => reads);
  return (entry) => !current.includes(readKey(entry));
}
