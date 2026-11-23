// 静音到期时钟（SIGLA-2143 修 SIGLA-2140 口径）：静音 = `mutedUntil > now`（「永久」是 ISO 极大值，自然成立）。
// 列表 / 角标 / 静音图标在渲染期按这个时钟判，时钟在最近一个静音到期的时刻自己走一格——到期后计数与显示立刻恢复，
// 不靠下一次收件箱帧或刷新。
import { useEffect, useState } from "react";

import { isInboxEntryMuted } from "../../domain/dm/dmPushPolicy";
import type { InboxEntryView } from "../../domain/value-objects/dmProtocol";

/** setTimeout 的上限（约 24.8 天）：更远的到期先睡到上限再重排。 */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * 下一个要醒的时刻：`nowMs` 之后最早到期的静音（永久静音 / 超出上限的按上限分段）。没有 → null。
 * 纯函数，供 hook 与测试共用。
 */
export function nextMuteExpiryMs(
  mutedUntils: readonly (string | null)[],
  nowMs: number,
): number | null {
  let next: number | null = null;
  for (const until of mutedUntils) {
    if (until === null) continue;
    const at = Date.parse(until);
    if (!Number.isFinite(at) || at <= nowMs) continue;
    const capped = Math.min(at, nowMs + MAX_TIMER_MS);
    if (next === null || capped < next) next = capped;
  }
  return next;
}

/** 返回判静音用的「现在」：在这些行最近一个静音到期时自动前进（外部系统 = 时钟，订阅定时器）。 */
export function useInboxMuteClock(entries: readonly Pick<InboxEntryView, "mutedUntil">[]): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const key = entries.map((entry) => entry.mutedUntil ?? "").join("|");
  useEffect(() => {
    const next = nextMuteExpiryMs(key === "" ? [] : key.split("|"), nowMs);
    if (next === null) return;
    const timer = setTimeout(() => setNowMs(Date.now()), Math.max(0, next - Date.now()) + 1);
    return () => clearTimeout(timer);
  }, [key, nowMs]);
  return nowMs;
}

/** 单行：这一行此刻是否静音（到期即翻成 false）。 */
export function useInboxEntryMuted(entry: Pick<InboxEntryView, "mutedUntil">): boolean {
  const nowMs = useInboxMuteClock([entry]);
  return isInboxEntryMuted(entry, nowMs);
}
