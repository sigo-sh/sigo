// 每连接令牌桶（ADR-0252 §12）：会话 WS 上的写 RPC（发送 / 已读）各扣一枚。状态随连接存进 WS attachment，
// DO 休眠后醒来照样续算。纯函数：给旧桶与当前时刻，返回是否放行与新桶。

/** 突发 10 条，之后每秒回 1 枚。 */
export const DM_SEND_BUCKET = { capacity: 10, refillPerMs: 1 / 1000 } as const;

export interface TokenBucket {
  readonly tokens: number;
  readonly at: number;
}

export function fullTokenBucket(nowMs: number): TokenBucket {
  return { tokens: DM_SEND_BUCKET.capacity, at: nowMs };
}

export function takeToken(
  bucket: TokenBucket,
  nowMs: number,
): { readonly allowed: boolean; readonly bucket: TokenBucket } {
  const refilled = Math.min(
    DM_SEND_BUCKET.capacity,
    bucket.tokens + Math.max(0, nowMs - bucket.at) * DM_SEND_BUCKET.refillPerMs,
  );
  if (refilled < 1) return { allowed: false, bucket: { tokens: refilled, at: nowMs } };
  return { allowed: true, bucket: { tokens: refilled - 1, at: nowMs } };
}
