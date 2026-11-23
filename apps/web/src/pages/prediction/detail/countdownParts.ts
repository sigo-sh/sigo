/**
 * countdownParts — 剩余毫秒拆成大时钟要渲的那几段（ADR-0065 A-18 D3/D9）。
 *
 * 稿的 `UDHeader` 只画到 `MM : SS`（它只有 5m 一个档），而本仓有 `1H / 4h / daily` ——
 * 少一段 HRS 会把「还剩 3 小时」渲成「还剩 7 分」。故 `hours` 是 `null | number`：
 * **null = 这一档压根不出那一段**，不是「0 小时」（渲 `00 : 07 : 09` 会把 5m 窗撑成三段）。
 *
 * 与 `useCountdown` 的字符串版共存而非取代它：那边喂的是徽标里的内联读数（`Upcoming · 3:41`），
 * 这边喂的是要**逐段布局**的大时钟 + `Closing in 18s` 的秒数。同一份时间两种消费形态。
 *
 * 🔴 已过期 → `null`，不出 `00 : 00`——本域已有先例（`useCountdown` 同判据）：显 0 等于告诉
 * 用户「还剩 0 秒可交易」，而此刻盘早已不收单。
 */
export interface CountdownParts {
  /** `null` = 不足 1h，不渲 HRS 段。 */
  readonly hours: number | null;
  /** 出 HRS 段时是**小时内的余数**，否则是总分钟。 */
  readonly minutes: number;
  readonly seconds: number;
  /** 总剩余秒（`Closing in 18s` 用；分段读数拼不回它，故单列）。 */
  readonly totalSeconds: number;
  /** ≤30s：稿把**时钟**转成 down 色的阈值。 */
  readonly urgent: boolean;
  /**
   * ≤20s：稿在**票据上方**挂 `Closing in Ns` 警示条的阈值。
   *
   * 🔴 与 `urgent` 是**两个数**，不是笔误：稿的 `UDHeader` 30s 转红、`UDQuickTicket` 20s 才示警。
   * 合并成一个会让警示条早出 10 秒——那是「还能从容下单」和「来不及了」之间的差别。
   */
  readonly closingSoon: boolean;
}

/** 出 HRS 段的下界（秒）。 */
const HOUR_SECONDS = 3600;
/** 时钟转红的阈值（秒）。 */
const URGENT_SECONDS = 30;
/** 票据示警的阈值（秒）。 */
const CLOSING_SOON_SECONDS = 20;

/**
 * `Closing in Ns` 该不该出、出几秒（A-18 D9）——**三个条件缺一不可**，故收成一个可测的判断而不是
 * 散在 JSX 里的一串 `&&`。
 *
 * 🔴 它没有 e2e 兜：要跑到这一态得让夹具的 `endDate` 落在「当下 +20s 内」，而那种时间夹具会在慢机器
 * 上过期成假红（本仓 `GO_TO_LIVE_EVENTS` 的注释记过同型顾虑）。⇒ 判断本身在这里钉死，
 * 调用点只剩两个已定型的变量。
 */
export function closingNoticeSeconds(input: {
  /** 本页就是直播那一窗（`liveTargetSlug === null`）。未来窗的倒计时走到 20s 内是**要开盘**，不是要收单。 */
  readonly isLiveWindow: boolean;
  /** 盘还收单（lifecycle `open`）。已终结的盘没有「快来不及了」可言。 */
  readonly isOpen: boolean;
  readonly remainingMs: number | null;
}): number | null {
  if (!input.isLiveWindow || !input.isOpen) return null;
  const parts = countdownParts(input.remainingMs);
  return parts !== null && parts.closingSoon ? parts.totalSeconds : null;
}

export function countdownParts(remainingMs: number | null): CountdownParts | null {
  if (remainingMs === null || !Number.isFinite(remainingMs) || remainingMs <= 0) return null;
  // 向下取整：剩 1.9s 就是 1s。四舍五入会在最后一秒虚报余量。
  const totalSeconds = Math.floor(remainingMs / 1000);
  if (totalSeconds <= 0) return null;

  const hours = totalSeconds >= HOUR_SECONDS ? Math.floor(totalSeconds / HOUR_SECONDS) : null;
  return {
    hours,
    minutes: Math.floor((totalSeconds % HOUR_SECONDS) / 60),
    seconds: totalSeconds % 60,
    totalSeconds,
    urgent: totalSeconds <= URGENT_SECONDS,
    closingSoon: totalSeconds <= CLOSING_SOON_SECONDS,
  };
}
