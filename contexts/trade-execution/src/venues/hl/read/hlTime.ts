// HL 读用例共用的时间刻度（毫秒计数，非金融值）：窗口边界对齐让同一请求体在一段时间内不变，市场级读才能命中 colo 缓存。
export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** 时间戳向下对齐到 `stepMs` 的整数倍。 */
export function alignDown(timestamp: number, stepMs: number): number {
  return timestamp - (timestamp % stepMs);
}
