import {
  drainOutbox,
  enqueue,
  nextOutboxDueAt,
  type DurableSql,
  type SinkRegistry,
} from "@sigla/durable-work";
import type { BotPushIntent } from "@sigla/notifications/contract";
import { currentTraceCarrierOrNull, reportDeadLetter } from "@sigla/observability/cloudflare";

import { BOT_PUSH_TOPIC } from "../platform/outboxSinks";

/** 投递节拍的兜底间隔：投 outbox 抛错时一分钟后重来（ADR-0330 §2「先排后干」）。 */
const PUSH_OUTBOX_FALLBACK_MS = 60_000;

export interface PushOutboxDeps {
  readonly sql: DurableSql;
  readonly sinks: SinkRegistry;
  /** 投递节拍（Agents SDK 一次性 schedule，`PUSH_OUTBOX_CALLBACK`）：挂到 / 撤掉。 */
  readonly arm: (atMs: number) => Promise<void>;
  readonly disarm: () => Promise<void>;
  readonly now: () => number;
}

/**
 * 所有者 DO 的推送 outbox（SIG-131，ADR-0330 §2 §3）：`PushService` 判完冷却 / 配额后同步入表（与计配额同一同步段），
 * 再把投递节拍挂到最早到期；节拍回调先排兜底、再 `drainOutbox` 投进推送车道（失败退避、满 12 次置 dead 留表），最后拨到下一行。
 */
export class PushOutbox {
  private readonly deps: PushOutboxDeps;
  /**
   * 挂节拍串行化：所有 arm / disarm（入表后的重挂、drain 的兜底拍与收尾）都排在这条链上——arm 是 cancel → set、disarm 是
   * list → cancel，交错会把对方刚 set 的 schedule 取消掉（SIG-52 review #8）。同一同步段多次入表只排一次。
   */
  private arming: Promise<void> = Promise.resolve();
  private armPending = false;
  /** 实例内只许一个 drain 在跑：节拍与入表后的重挂撞上时不并发取同一批行（否则同一意图投两次）。 */
  private draining = false;

  constructor(deps: PushOutboxDeps) {
    this.deps = deps;
  }

  /** 🔒 同步入表；挂节拍是异步的，排进串行的挂节拍链（失败只留痕——兜底靠下一次入表、DO 启动或节拍回调）。 */
  enqueue(intent: BotPushIntent): void {
    enqueue(this.deps.sql, BOT_PUSH_TOPIC, intent, {
      now: this.deps.now(),
      trace: currentTraceCarrierOrNull(),
    });
    this.scheduleRearm();
  }

  /**
   * DO 启动（含驱逐后重建）时补挂：入表后挂节拍前被驱逐的行不至于一直没人投。只排不等——启动钩子跑在
   * `blockConcurrencyWhile` 里，等 Scheduler 会把启动卡死。返回挂完的 promise 供测试等。
   */
  resume(): Promise<void> {
    this.scheduleRearm();
    return this.arming;
  }

  private scheduleRearm(): void {
    if (this.armPending) return;
    this.armPending = true;
    this.serialized(() => {
      this.armPending = false;
      return this.rearm();
    }).catch((error: unknown) => {
      console.error(
        JSON.stringify({
          event: "bot_push_outbox_arm_failed",
          errorClass: error instanceof Error ? error.name : "unknown",
        }),
      );
    });
  }

  /** 把一步 arm / disarm 排到挂节拍链尾；返回这一步自己的结果（失败不断链）。 */
  private serialized(step: () => Promise<void>): Promise<void> {
    const run = this.arming.then(step);
    this.arming = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** 节拍回调：先排兜底拍，再投，最后拨到 outbox 最早到期（没有就撤）。 */
  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      await this.drainOnce();
    } finally {
      this.draining = false;
    }
  }

  private async drainOnce(): Promise<void> {
    await this.serialized(() => this.deps.arm(this.deps.now() + PUSH_OUTBOX_FALLBACK_MS));
    await drainOutbox({
      sql: this.deps.sql,
      sinks: this.deps.sinks,
      now: this.deps.now,
      // 只记 topic 与异常类名，不记载荷（ADR-0330 §2）；同时上报 Sentry（SIG-56）。
      onDead: ({ topic, attempts, errorClass }) => {
        console.error(
          JSON.stringify({ event: "bot_push_outbox_dead", topic, attempts, errorClass }),
        );
        reportDeadLetter("bot_push_outbox_dead", { topic, attempts, errorClass });
      },
    });
    // 收尾也走链：读 outbox 最早到期在这一步真正执行时才读，排在它前后的入表重挂看到的都是最新状态。
    await this.serialized(() => this.rearm());
  }

  private async rearm(): Promise<void> {
    const due = nextOutboxDueAt(this.deps.sql);
    if (due === null) await this.deps.disarm();
    else await this.deps.arm(due);
  }
}
