import { z } from "zod";

import { parseOutboxEnvelope } from "@sigla/durable-work";
import { reportDeadLetter, reportError } from "@sigla/observability/cloudflare";
import { executionEventOwner, ExecutionEventSchema } from "@sigla/trade-execution/server";

import type { Env } from "../bindings";

/** users 的 user_id（= BotOwner DO 名）：只放行 UUID 形状，不为别的建 DO。 */
const OwnerIdSchema = z.uuid();

/**
 * Queue `EXECUTION_EVENTS` 的消费入口（ADR-0320 §5，SIG-88）：交易执行环境的事务 outbox 投来的信封，按 `ownerId` 分派到所有者 DO。
 * 至少一次投递：DO 侧按（id, version）幂等、状态只前进。形状不对的消息只留痕、确认掉（重投也不会变对）；DO 调用失败交给 Queue 重投。
 */
export async function consumeExecutionEvents(batch: MessageBatch, env: Env): Promise<void> {
  for (const message of batch.messages) {
    const envelope = parseOutboxEnvelope(message.body);
    const parsed = ExecutionEventSchema.safeParse(envelope?.payload);
    const owner = parsed.success ? executionEventOwner(parsed.data) : null;
    if (!parsed.success || owner === null || !OwnerIdSchema.safeParse(owner).success) {
      console.error(JSON.stringify({ event: "execution_event_invalid" }));
      message.ack();
      continue;
    }
    try {
      await env.BOT_OWNER.getByName(owner).tradeExecution().applyExecutionEvent(parsed.data);
      message.ack();
    } catch (error) {
      reportError(error);
      console.error(
        JSON.stringify({
          event: "execution_event_apply_failed",
          type: parsed.data.type,
          user_id: owner,
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
      message.retry();
    }
  }
}

/** 本 Worker 消费的死信队列名（`<源队列>-dlq-<网>`）：`queue` 入口据此分派。 */
export function isDeadLetterQueue(queue: string): boolean {
  return /-dlq-(testnet|mainnet)$/.test(queue);
}

/**
 * 死信消费（SIG-47）：源队列重试 5 次仍失败的执行事件落 DLQ。只记结构化日志（事件类型、所有者、投递次数，不含内容）+ Sentry 告警后确认，
 * 不重放——重放的判断（状态是否已被对账推进 / 续期提醒是否还有意义）归人。
 */
export function consumeExecutionDeadLetters(batch: MessageBatch): void {
  for (const message of batch.messages) {
    const parsed = ExecutionEventSchema.safeParse(parseOutboxEnvelope(message.body)?.payload);
    const type = parsed.success ? parsed.data.type : "invalid";
    console.error(
      JSON.stringify({
        event: "execution_event_dead_letter",
        queue: batch.queue,
        type,
        user_id: parsed.success ? executionEventOwner(parsed.data) : null,
        attempts: message.attempts,
      }),
    );
    reportDeadLetter("execution_event_dead_letter", {
      topic: type,
      attempts: message.attempts,
      errorClass: "dead_letter",
    });
    message.ack();
  }
}
