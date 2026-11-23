import { z } from "zod";

import { parseOutboxEnvelope } from "@sigla/durable-work";
import { reportDeadLetter, reportError } from "@sigla/observability/cloudflare";
import { executionEventOwner, ExecutionEventSchema } from "@sigla/trade-execution/server";

import type { Env } from "../bindings";

/** users 的 user_id（= StrategyOwner DO 名）：只放行 UUID 形状，不为别的建 DO。 */
const OwnerIdSchema = z.uuid();

/**
 * Queue `EXECUTION_STRATEGY_EVENTS` 的消费入口（SIG-90，ADR-0320 §5）：交易执行环境的事务 outbox 投来的 kill switch 事件，按 `ownerId` 分派到
 * 所有者 DO。拉下（`engaged`）→ 暂停该所有者全部实盘部署（取代 SIGLA-2051 的 Bot 直连通知；DO 里再向执行环境确认确实拉着）；解除不
 * 自动恢复（恢复只在手机上）。至少一次投递，暂停本身幂等。形状不对的消息只留痕、确认掉（重投也不会变对）；DO 调用失败交给 Queue 重投。
 */
export async function consumeExecutionStrategyEvents(batch: MessageBatch, env: Env): Promise<void> {
  for (const message of batch.messages) {
    const envelope = parseOutboxEnvelope(message.body);
    const parsed = ExecutionEventSchema.safeParse(envelope?.payload);
    if (!parsed.success || parsed.data.type !== "kill_switch.changed") {
      console.error(JSON.stringify({ event: "execution_event_ignored" }));
      message.ack();
      continue;
    }
    const { ownerId, engaged } = parsed.data;
    if (!OwnerIdSchema.safeParse(ownerId).success) {
      console.error(JSON.stringify({ event: "execution_event_invalid" }));
      message.ack();
      continue;
    }
    if (!engaged) {
      message.ack();
      continue;
    }
    try {
      const { paused } = await env.STRATEGY_OWNER.getByName(ownerId).pauseLiveForKillSwitch();
      console.warn(JSON.stringify({ event: "kill_switch_live_paused", user_id: ownerId, paused }));
      message.ack();
    } catch (error) {
      reportError(error);
      console.error(
        JSON.stringify({
          event: "kill_switch_pause_failed",
          user_id: ownerId,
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
