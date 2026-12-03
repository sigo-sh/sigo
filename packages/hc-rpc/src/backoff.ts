export const DEFAULT_RECONNECT_BASE_DELAY_MS = 1_000;
export const DEFAULT_RECONNECT_MAX_DELAY_MS = 30_000;
export const DEFAULT_RECONNECT_JITTER_RATIO = 0.25;

export interface ReconnectBackoffOptions {
  /** 首次重连基础退避（毫秒），默认 1000。 */
  baseDelayMs?: number;
  /** 退避上限（毫秒），默认 30000。 */
  maxDelayMs?: number;
  /**
   * 抖动比例（0 ~ 1），默认 0.25。
   * 最终延迟落在 `[capped * (1 - jitterRatio), capped]` 内，确保带随机抖动且永不突破上限。
   */
  jitterRatio?: number;
  /** 可注入随机源（0 ~ 1），默认 `Math.random`。 */
  random?: () => number;
}

/** 计算第 `attempt` 次重连（从 0 计）的等待时长：指数增长、有上限、带随机抖动。 */
export function computeReconnectDelay(
  attempt: number,
  options: ReconnectBackoffOptions = {},
): number {
  const baseDelayMs = Math.max(1, options.baseDelayMs ?? DEFAULT_RECONNECT_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_RECONNECT_MAX_DELAY_MS);
  const jitterRatio = Math.min(
    1,
    Math.max(0, options.jitterRatio ?? DEFAULT_RECONNECT_JITTER_RATIO),
  );
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const capped = Math.min(baseDelayMs * 2 ** safeAttempt, maxDelayMs);
  if (jitterRatio === 0) return Math.max(1, Math.round(capped));
  const rawRandom = options.random ? options.random() : Math.random();
  const sample = Math.min(1, Math.max(0, rawRandom));
  const lower = capped * (1 - jitterRatio);
  return Math.max(1, Math.min(maxDelayMs, Math.round(lower + sample * (capped - lower))));
}
