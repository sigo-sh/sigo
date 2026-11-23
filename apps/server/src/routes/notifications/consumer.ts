// 推送的 Worker 入口（SIG-126）：Queue consumer = 解析 → 一次用例调用 → ack / retry 映射；cron = 一次维护调用。
// 规则（去重、逐设备占位、回查、回执、保留期）都在 `@sigla/notifications/server`。
import { parseOutboxEnvelope } from "@sigla/durable-work";
import type { ConsumerFailure } from "@sigla/notifications/server";
import { EMPTY_TRACE_CARRIER } from "@sigla/observability";
import { reportError, withRpcSpan } from "@sigla/observability/cloudflare";

import type { Env } from "../../bindings";
import { notificationDbUnbound, notificationsRuntime } from "./notificationsServer";

/**
 * 迁 outbox 前的单一推送 Queue（`sigla-push-<net>`，SIG-131 前）。过渡期仍挂 consumer（见 wrangler.jsonc「旧推送队列」）：
 * 三个 Worker 独立发版，未升级的 Bot / Strategy 还往它投裸意图，切换时刻在途的消息也在它里面。
 * 🔴 后续项：全部 Worker 发新版、且旧队列排空后，删 wrangler 里旧 consumer 与本分支（SIG-52 review #3）。
 */
const LEGACY_PUSH_QUEUE = /^sigla-push-(testnet|mainnet)$/;

/** 旧队列的消息体：是信封照拆；不是 = 旧形状的裸意图（推送意图 / 已读同步），整条当载荷按旧形状投。 */
export function parseLegacyPushQueueBody(body: unknown): { readonly payload: unknown } {
  return parseOutboxEnvelope(body) ?? { payload: body };
}

/**
 * 第几次投递时上报 Sentry（ADR-0317 §5）：前几次多是瞬时故障，重试即好。车道 `max_retries: 5` = 至多投 6 次，只在第 5 次报一条，
 * 免得同一条消息进死信前报两次。
 */
export const REPORT_AT_ATTEMPT = 5;

/**
 * 要不要上报这次失败：会重试的（推送意图）只在第 {@link REPORT_AT_ATTEMPT} 次报；失败即 ack 的（已读同步，尽力而为不重试）
 * 没有下一次投递，当场报（SIG-45 review #3）。
 */
export function shouldReportConsumerFailure(failure: ConsumerFailure): boolean {
  if (failure.event === "dm_read_sync_failed") return true;
  return failure.attempts === REPORT_AT_ATTEMPT;
}

/** 上报用的错误：消息只有错误类，tag 只有种类与错误类——不带意图正文、id 与原错误消息。 */
export class PushConsumerFailed extends Error {
  override readonly name = "PushConsumerFailed";
  constructor(failure: ConsumerFailure) {
    super(`${failure.event} (${failure.errorClass})`);
  }
}

function reportConsumerFailure(failure: ConsumerFailure): void {
  if (!shouldReportConsumerFailure(failure)) return;
  reportError(new PushConsumerFailed(failure), {
    level: "error",
    // 已读同步没有意图种类：`event` 已区分两种失败，不编一个种类出来
    tags: {
      event: failure.event,
      errorClass: failure.errorClass,
      ...(failure.kind !== null && { kind: failure.kind }),
    },
  });
}

export async function consumeNotificationBatch(
  batch: MessageBatch<unknown>,
  env: Env,
): Promise<void> {
  // 开关开着却没绑库：整批重试（不 ack 丢弃），配置修好后照常投递。
  if (notificationDbUnbound(env)) {
    batch.retryAll({ delaySeconds: 60 });
    return;
  }
  // 每批一份上下文（`push_kinds` 每批只读一次）。生产方一律经 DO outbox 投信封（SIG-131），两条车道同一个入口；
  // 只有过渡期的旧队列还收裸意图。
  const handle = notificationsRuntime(env).delivery.batch(
    LEGACY_PUSH_QUEUE.test(batch.queue) ? parseLegacyPushQueueBody : parseOutboxEnvelope,
    { onConsumerFailure: reportConsumerFailure },
  );
  for (const message of batch.messages) {
    // 逐条接续生产方的 trace（信封 `trace`，ADR-0317 §4）：消费 span 与投递时的入口同一棵树。
    const trace = parseOutboxEnvelope(message.body)?.trace ?? EMPTY_TRACE_CARRIER;
    const outcome = await withRpcSpan(trace, `queue.${batch.queue}`, () =>
      handle(message.body, () => Date.now(), message.attempts),
    );
    if (outcome === "retry") message.retry({ delaySeconds: 5 * message.attempts });
    else message.ack();
  }
}

export async function maintainNotifications(env: Env, now: number): Promise<void> {
  // 开关关着的 env 完全惰性（生产绑了库但未启用、未必已迁移）：连清理也不跑；开着却没绑库只记错误日志。
  if (notificationDbUnbound(env) || !env.NOTIFICATION_DB || env.NOTIFICATIONS_ENABLED !== "true")
    return;
  await notificationsRuntime(env).delivery.maintain(now);
}
