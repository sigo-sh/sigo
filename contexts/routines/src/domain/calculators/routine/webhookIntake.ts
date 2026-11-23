import type { RoutineBlocker } from "./routineActivation";

// webhook 入口的确定性判定（SIGLA-2441，ADR-0305 §2 表第 6 / 8 / 9 步 + §11 留存）：去重键取哪一个、信号是否过期、不生效回哪个 reason、
// 来件记录留多久。纯函数、零 IO；事务与落库在 RoutineService / WebhookRepository。

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** 去重键来源，按优先级（ADR-0305 §2「去重键」）。 */
export const WEBHOOK_DEDUPE_SOURCES = [
  "idempotency_key",
  "webhook_id",
  "signal_id",
  "body_sha256",
] as const;
export type WebhookDedupeSource = (typeof WEBHOOK_DEDUPE_SOURCES)[number];

/** 各来源的去重窗口：显式标识 24 h；原始 body 哈希只吸收发送方重发（TradingView 5xx 重发），60 s，不误吞第二天的同一条合法信号。 */
export const WEBHOOK_DEDUPE_WINDOW_MS: Readonly<Record<WebhookDedupeSource, number>> = {
  idempotency_key: DAY_MS,
  webhook_id: DAY_MS,
  signal_id: DAY_MS,
  body_sha256: MINUTE_MS,
};

/** header 去重键的长度上限：超了按 `sha256:<hex>` 存（Worker 侧哈希），库里不存任意长的外部串。 */
export const WEBHOOK_DEDUPE_KEY_MAX_CHARS = 128;

export interface WebhookDedupeCandidates {
  /** `Idempotency-Key` header（已 trim、超长已哈希）；没有 / 空 = null。 */
  readonly idempotencyKey: string | null;
  /** `webhook-id` header（Standard Webhooks），同上。 */
  readonly webhookId: string | null;
  /** 信号字段 `id`（解析通过的才算，`webhookSignal.ts` 已按短标识校验）。 */
  readonly signalId: string | null;
  /** 原始 body 的 SHA-256（十六进制）。 */
  readonly bodySha256: string;
}

export interface WebhookDedupeKey {
  readonly source: WebhookDedupeSource;
  readonly key: string;
  readonly windowMs: number;
}

/** 按优先级取第一个可用的去重键；body 哈希恒在，所以总有一个。 */
export function webhookDedupeKeyOf(candidates: WebhookDedupeCandidates): WebhookDedupeKey {
  const pick = (source: WebhookDedupeSource, key: string): WebhookDedupeKey => ({
    source,
    key,
    windowMs: WEBHOOK_DEDUPE_WINDOW_MS[source],
  });
  if (candidates.idempotencyKey !== null) return pick("idempotency_key", candidates.idempotencyKey);
  if (candidates.webhookId !== null) return pick("webhook_id", candidates.webhookId);
  if (candidates.signalId !== null) return pick("signal_id", candidates.signalId);
  return pick("body_sha256", candidates.bodySha256);
}

/** 信号 `time` 早于收到时刻超过 5 min、或晚于超过 60 s ⇒ 过期（ADR-0305 §2 第 8 步）。 */
export const WEBHOOK_SIGNAL_MAX_AGE_MS = 5 * MINUTE_MS;
export const WEBHOOK_SIGNAL_MAX_LEAD_MS = MINUTE_MS;

/**
 * 信号时刻相对收到时刻是否过期。`time` 已由解析规范成 ISO（UTC）；没带 / 解析不了（已降级进其余内容）= 不判过期——
 * 解析不了按降级处理，不算过期（SIGLA-2441）。
 */
export function webhookSignalStale(time: string | undefined, receivedAt: Date): boolean {
  if (time === undefined) return false;
  const at = Date.parse(time);
  if (Number.isNaN(at)) return false;
  const delta = receivedAt.getTime() - at;
  return delta > WEBHOOK_SIGNAL_MAX_AGE_MS || -delta > WEBHOOK_SIGNAL_MAX_LEAD_MS;
}

/** 409 `ROUTINE_INACTIVE` 对外的 reason（ADR-0305 §2 第 6 步 / §7）：比内部生效式粗一档，发送方只需知道「谁去修」。 */
export type WebhookInactiveReason = "paused" | "owner_inactive" | "allowance" | "credential";

/**
 * 生效式第一条原因 → 对外 reason：Routine 关着 / 平台全局暂停 = `paused`；托管额度耗尽 / Routine 日内上限 / 托管熔断 = `allowance`
 *（沿用 `routine_allowance_paused` 的归类）；BYOK 凭证失效 = `credential`。`connection` 只有 connector 条件触发器才会出现，webhook
 * 触发器不引用连接，兜底归 `paused`。
 */
export function webhookInactiveReason(blocker: RoutineBlocker): WebhookInactiveReason {
  switch (blocker) {
    case "disabled":
    case "paused":
    case "connection":
      return "paused";
    case "owner_inactive":
      return "owner_inactive";
    case "credential":
      return "credential";
    case "allowance_exhausted":
    case "routine_allowance":
    case "hosted_unavailable":
      return "allowance";
  }
}

/** 来件记录留存（ADR-0305 §11）：30 天过期；每条 Routine 只留最近 200 条。作废令牌的哈希同样留 30 天（§3），之后不再归因。 */
export const WEBHOOK_DELIVERY_RETENTION_MS = 30 * DAY_MS;
export const WEBHOOK_DELIVERIES_PER_ROUTINE = 200;
export const WEBHOOK_REVOKED_TOKEN_RETENTION_MS = 30 * DAY_MS;

// —— 限额与串行队列（SIGLA-2444，ADR-0305 §7）——

/** 派活前按 `receivedAt` 复查：排队超过 5 min 的来件改记 `stale`、不起 Run（过期信号下单比不下更危险）。 */
export const WEBHOOK_QUEUE_MAX_WAIT_MS = 5 * MINUTE_MS;

/** 突发层被拒（Worker `ratelimits`，不进 DO）与 DO 内 `ROUTINE_BUSY` 的 `Retry-After`（秒）。 */
export const WEBHOOK_RETRY_AFTER_SEC = 60;

/** 来件的 UTC 日（`YYYY-MM-DD`）：日量按它计数。 */
export function webhookUtcDayOf(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** 距下一个 UTC 0 点的整秒数（向上取整、至少 1）：`DAILY_LIMIT` 的 `Retry-After`。 */
export function secondsUntilNextUtcDay(at: Date): number {
  const next = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1);
  // 整毫秒向上取到整秒（< 86_400，`| 0` 截断安全）；不是金融值
  return Math.max(1, ((next - at.getTime() + 999) / 1000) | 0);
}

/** 排队的来件是否已过期（收到距今超过 5 min）。 */
export function webhookQueuedExpired(receivedAt: string, now: Date): boolean {
  return now.getTime() - Date.parse(receivedAt) > WEBHOOK_QUEUE_MAX_WAIT_MS;
}

/**
 * 同一 Routine 来件的去向（ADR-0305 §7「同一 Routine 同一时刻至多一个 Run」）：没有在跑的 Run、也没有待派的来件 ⇒ 直接接受（立即派活）；
 * 否则进 FIFO，排队数（不含正在派的那一封）已到深度 ⇒ `busy`。
 */
export function webhookQueueDecision(input: {
  readonly running: boolean;
  /** 已接受 / 已排队、还没起 Run 的来件数（含正要派的那一封）。 */
  readonly pending: number;
  /** 其中结局为 `queued` 的条数。 */
  readonly queued: number;
  readonly queueDepth: number;
}): "accepted" | "queued" | "busy" {
  if (!input.running && input.pending === 0) return "accepted";
  return input.queued >= input.queueDepth ? "busy" : "queued";
}
