import { useNowMs } from "./useNowMs";

/** 剩余毫秒 → `H:MM:SS`（≥1h）/ `MM:SS`（<1h）；≤0 → `0:00`。 */
function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * useCountdown — 到 `endDateIso` 的窗口倒计时（纯客户端时间数学，票 07）。
 *
 * 每秒 tick；`endDateIso` 缺省 / 非法 / 已过期 → `null`（卡上退化不显示倒计时，不显 `0:00` 假象）。
 * **喂真实 `endDate`**（非 mockup 的合成窗口）——PRD D6：updown 卡倒计时用市场真实截止时间。
 */
export function useCountdown(endDateIso: string | null): string | null {
  const remaining = useRemainingMs(endDateIso);
  return remaining === null ? null : formatRemaining(remaining);
}

/**
 * useRemainingMs — 同一份倒计时的**数值**出口（ADR-0065 A-18）。
 *
 * updown 详情的大时钟要逐段布局（`02 : 17` + MINS/SECS）、`Closing in 18s` 要秒数——两者都拿不了
 * 上面那个已经烘焙成字符串的读数。**故让字符串版建在数值版之上**，而不是各读各的时钟：
 * 同页两个倒计时哪怕差一次 tick 都会被看见。
 *
 * 缺省 / 非法 / 已过期 → `null`（与字符串版同判据，不返 `0`）。
 */
export function useRemainingMs(endDateIso: string | null): number | null {
  // tick 走共用的那一份（`useNowMs`）——详情页的窗口切换条也靠它派生 live 红点（PRD B7）。
  const now = useNowMs();

  if (endDateIso === null) return null;
  const end = Date.parse(endDateIso);
  if (Number.isNaN(end)) return null;
  const remaining = end - now;
  return remaining <= 0 ? null : remaining;
}
