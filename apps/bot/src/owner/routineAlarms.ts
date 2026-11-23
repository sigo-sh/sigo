import { Scheduler } from "agents/schedules";

import type { ApprovalDeadlines } from "@sigla/bot/server";
import { DESKTOP_NODE_SWEEP_INTERVAL_SEC } from "@sigla/execution-target/server";
import type { CheckInterval, CheckTicks, RoutineAlarms } from "@sigla/routines/server";

/** 定时 Routine 到点回调的载荷：`fireAt` 与 `routines.next_fire_at` 对不上 = 过期的 schedule（改过 / 关过），忽略。 */
export interface RoutineFirePayload {
  readonly routineId: string;
  readonly fireAt: string;
}

/** 条件检查节拍的载荷（SIGLA-1661）：每档恒只挂一个，回调先排下一拍。 */
export interface CheckTickPayload {
  readonly intervalMin: CheckInterval;
  readonly at: string;
}

/** 所有者生命周期节拍的载荷（SIGLA-1664）：恒只挂一个，回调先做判定、再排下一拍（硬删后不排）。 */
export interface LifecycleTickPayload {
  readonly at: string;
}

export const ROUTINE_FIRE_CALLBACK = "fireRoutine";
export const CHECK_TICK_CALLBACK = "checkTick";
export const LIFECYCLE_TICK_CALLBACK = "ownerLifecycleTick";

/** 审批 deadline 到点的载荷（SIGLA-1831）：每张审批一个，到点即过期（已结算的忽略）。 */
export interface ApprovalDeadlinePayload {
  readonly approvalId: string;
}
/**
 * SIGLA-1906 前聊天连接的 15 s 续租 interval（ADR-0310 撤掉）。已部署的 DO 里可能还挂着这条 job：SDK 对未注册的回调只记一行
 * `not found` 照样按间隔续排，DO 仍每 15 s 被唤醒——故启动时按名撤掉（`retireLegacy`）。
 */
const LEGACY_SESSION_CHECK_CALLBACK = "checkSessionConnections";
export const APPROVAL_DEADLINE_CALLBACK = "expireApproval";

/** 后台压缩待办的续跑兜底（SIGLA-2010，ADR-0242 §7）：每 bot 至多一个，到点由压缩编排续上被驱逐打断的待办。 */
export interface CompactionResumePayload {
  readonly botId: string;
}
export const COMPACTION_RESUME_CALLBACK = "resumeCompaction";

/** 线程回读索引的后台回填（SIGLA-2019，ADR-0242 §12）：所有者级至多一个，一批做不完由回调自己再排。 */
export const THREAD_INDEX_BACKFILL_CALLBACK = "backfillThreadIndex";

/** 桌面节点父会话巡检（SIGLA-2245，ADR-0262 §4）：只在有执行端连接时排，每 5 分钟一次、按所有者批量复验。 */
export const DESKTOP_SWEEP_CALLBACK = "sweepDesktopNodes";

/** webhook 来件派活（SIGLA-2439，ADR-0305 §2「起 Run 走 DO 内部异步派活」）：接受时挂一个立即到点的一次性 schedule，跨驱逐照样派。 */
export interface WebhookDispatchPayload {
  readonly deliveryId: string;
}
export const WEBHOOK_DISPATCH_CALLBACK = "dispatchWebhookDelivery";

/** Telegram 审批卡按钮到点失效（SIGLA-2466 review S2，ADR-0306 §7）：每张 inline 卡一个，到点把仍待定的卡改成「回 App 处理」。 */
export interface TelegramCardExpiryPayload {
  readonly approvalId: string;
}
export const TELEGRAM_CARD_EXPIRY_CALLBACK = "expireTelegramApprovalCard";

/** 推送 outbox 投递节拍（SIG-131，ADR-0330 §2）：所有者级至多一个一次性 schedule，挂在 outbox 最早到期时刻；回调先排兜底再投。 */
export const PUSH_OUTBOX_CALLBACK = "drainPushOutbox";

/** 所有者 DO 的全部到点回调（回调名即 Lifecycle job 名，落 DO SQLite，改名 = 已排的 job 找不到回调）。 */
export type OwnerAlarmCallbacks = {
  [ROUTINE_FIRE_CALLBACK]: (payload: RoutineFirePayload) => Promise<void>;
  [CHECK_TICK_CALLBACK]: (payload: CheckTickPayload) => Promise<void>;
  [LIFECYCLE_TICK_CALLBACK]: (payload: LifecycleTickPayload) => Promise<void>;
  [APPROVAL_DEADLINE_CALLBACK]: (payload: ApprovalDeadlinePayload) => Promise<void>;
  [COMPACTION_RESUME_CALLBACK]: (payload: CompactionResumePayload) => Promise<void>;
  [THREAD_INDEX_BACKFILL_CALLBACK]: () => Promise<void>;
  [DESKTOP_SWEEP_CALLBACK]: () => Promise<void>;
  [WEBHOOK_DISPATCH_CALLBACK]: (payload: WebhookDispatchPayload) => Promise<void>;
  [TELEGRAM_CARD_EXPIRY_CALLBACK]: (payload: TelegramCardExpiryPayload) => Promise<void>;
  [PUSH_OUTBOX_CALLBACK]: () => Promise<void>;
};

/**
 * 到点参与者（ADR-0327 §5）：各编排声明自己持有的那几个回调，组合根把它们并成一张回调表交给同一个 Scheduler。DO alarm 只有一个、由 Agents SDK
 * 的 Lifecycle 持有（Think 的 wake job 也在同一张 job 表），所以不另起「各自 nextDueAt、取最小」的轮询：到期时刻随 job 落库，参与者只认领回调。
 */
export interface AlarmParticipant {
  readonly callbacks: Partial<OwnerAlarmCallbacks>;
}

const ALARM_CALLBACK_NAMES = [
  ROUTINE_FIRE_CALLBACK,
  CHECK_TICK_CALLBACK,
  LIFECYCLE_TICK_CALLBACK,
  APPROVAL_DEADLINE_CALLBACK,
  COMPACTION_RESUME_CALLBACK,
  THREAD_INDEX_BACKFILL_CALLBACK,
  DESKTOP_SWEEP_CALLBACK,
  WEBHOOK_DISPATCH_CALLBACK,
  TELEGRAM_CARD_EXPIRY_CALLBACK,
  PUSH_OUTBOX_CALLBACK,
] as const satisfies readonly (keyof OwnerAlarmCallbacks)[];

/** 把参与者的回调并成一张表：每个回调恰好一个参与者认领，漏认领 / 重复认领启动即失败。 */
export function composeAlarmCallbacks(
  participants: readonly AlarmParticipant[],
): OwnerAlarmCallbacks {
  const merged: Partial<Record<keyof OwnerAlarmCallbacks, unknown>> = {};
  for (const { callbacks } of participants) {
    for (const [name, callback] of Object.entries(callbacks)) {
      if (name in merged) throw new Error(`alarm callback ${name} claimed twice`);
      merged[name as keyof OwnerAlarmCallbacks] = callback;
    }
  }
  for (const name of ALARM_CALLBACK_NAMES) {
    if (!(name in merged)) throw new Error(`alarm callback ${name} has no participant`);
  }
  return merged as OwnerAlarmCallbacks;
}

/**
 * `RoutineAlarms` + `CheckTicks` 的 Agents SDK adapter（同一个 Scheduler，Lifecycle job 队列落 DO SQLite、驱逐 / 重启后
 * 照常到点）：
 * - 每条定时 Routine 恒只挂一个一次性 schedule。SDK cron 只按 UTC，故不用 cron：时区 + DST 由应用层算好下一次的 UTC
 *   时刻再挂（SIGLA-1648 §1.5）；
 * - 每个检查间隔档恒只挂一个一次性 schedule（节拍时刻由应用层按 `user_id` 错开算好），不用 SDK interval——interval
 *   不错开、也不保证「错过即跳过」。
 * - 所有者生命周期节拍（SIGLA-1664）恒只挂一个一次性 schedule：休眠判定 / 硬删预告 / 到期硬删。
 * - 审批 deadline（SIGLA-1831）每张审批挂一个一次性 schedule，跨驱逐准时过期；先结算的那张到点回调里是空操作，不另撤。
 * - 压缩待办续跑（SIGLA-2010）每 bot 至多一个一次性 schedule：待办已做完的到点回调里是空操作。
 * - 回读索引回填（SIGLA-2019）所有者级至多一个一次性 schedule：回调做一批，没做完再排下一个。
 * - 桌面节点父会话巡检（SIGLA-2245）：有执行端连接时挂一个 5 分钟 interval，巡检后没有连接就撤。
 * - webhook 来件派活（SIGLA-2439）：每封接受的来件挂一个立即到点的一次性 schedule；Run 已建过的到点回调里是空操作。
 * - Telegram 审批卡按钮失效（SIGLA-2466 review S2）：每张 inline 卡一个一次性 schedule；先结算的那张到点回调里是空操作，不另撤。
 * - 推送 outbox 投递（SIG-131）：所有者级至多一个一次性 schedule，挂在 outbox 最早到期时刻。
 * 回调失败不让 SDK 重试（重试 = 补跑）；下一次由回调自己先排好。
 */
export function createRoutineScheduler(participants: readonly AlarmParticipant[]) {
  const scheduler = new Scheduler<OwnerAlarmCallbacks>({
    callbacks: composeAlarmCallbacks(participants),
    retry: { maxAttempts: 1 },
    onError: (error) => {
      console.error(
        JSON.stringify({
          event: "routine_fire_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    },
  });

  const cancelWhere = async (matches: (callback: string, payload: unknown) => boolean) => {
    for (const schedule of await scheduler.list({ type: "scheduled" })) {
      if (matches(schedule.callback, schedule.payload)) await scheduler.cancel(schedule.id);
    }
  };
  const cancelFor = (routineId: string) =>
    cancelWhere(
      (callback, payload) =>
        callback === ROUTINE_FIRE_CALLBACK &&
        (payload as Partial<RoutineFirePayload> | undefined)?.routineId === routineId,
    );
  const cancelTick = (intervalMin: CheckInterval) =>
    cancelWhere(
      (callback, payload) =>
        callback === CHECK_TICK_CALLBACK &&
        (payload as Partial<CheckTickPayload> | undefined)?.intervalMin === intervalMin,
    );

  const alarms: RoutineAlarms = {
    arm: async (routineId, fireAt) => {
      await cancelFor(routineId);
      await scheduler.set(new Date(fireAt), ROUTINE_FIRE_CALLBACK, { routineId, fireAt });
    },
    disarm: cancelFor,
  };
  const ticks: CheckTicks = {
    arm: async (intervalMin, at) => {
      await cancelTick(intervalMin);
      await scheduler.set(new Date(at), CHECK_TICK_CALLBACK, { intervalMin, at });
    },
    disarm: cancelTick,
  };
  const lifecycle = {
    arm: async (at: string) => {
      await cancelWhere((callback) => callback === LIFECYCLE_TICK_CALLBACK);
      await scheduler.set(new Date(at), LIFECYCLE_TICK_CALLBACK, { at });
    },
  };
  /** 冷启 / 驱逐后跑一次：撤掉旧版留下、已无回调的 interval（见 `LEGACY_SESSION_CHECK_CALLBACK`）。 */
  const retireLegacy = async () => {
    for (const schedule of await scheduler.list({ type: "interval" })) {
      if (schedule.callback === LEGACY_SESSION_CHECK_CALLBACK) await scheduler.cancel(schedule.id);
    }
  };
  const approvalDeadlines: ApprovalDeadlines = {
    arm: async (approvalId, at) => {
      await scheduler.set(new Date(at), APPROVAL_DEADLINE_CALLBACK, { approvalId });
    },
  };
  const compactionResumes = {
    arm: async (botId: string, at: Date) => {
      await cancelWhere(
        (callback, payload) =>
          callback === COMPACTION_RESUME_CALLBACK &&
          (payload as Partial<CompactionResumePayload> | undefined)?.botId === botId,
      );
      await scheduler.set(at, COMPACTION_RESUME_CALLBACK, { botId });
    },
  };
  const threadIndexBackfill = {
    arm: async (at: Date) => {
      await cancelWhere((callback) => callback === THREAD_INDEX_BACKFILL_CALLBACK);
      await scheduler.set(at, THREAD_INDEX_BACKFILL_CALLBACK, undefined);
    },
  };
  const desktopSweeps = {
    arm: async () => {
      await scheduler.every(DESKTOP_NODE_SWEEP_INTERVAL_SEC, DESKTOP_SWEEP_CALLBACK, undefined, {
        idempotent: true,
      });
    },
    disarm: async () => {
      for (const schedule of await scheduler.list({ type: "interval" })) {
        if (schedule.callback === DESKTOP_SWEEP_CALLBACK) await scheduler.cancel(schedule.id);
      }
    },
  };
  const webhookDispatches = {
    arm: async (deliveryId: string) => {
      await scheduler.set(new Date(), WEBHOOK_DISPATCH_CALLBACK, { deliveryId });
    },
  };
  const telegramCardExpiries = {
    arm: async (approvalId: string, atMs: number) => {
      await scheduler.set(new Date(atMs), TELEGRAM_CARD_EXPIRY_CALLBACK, { approvalId });
    },
  };
  const pushOutbox = {
    arm: async (atMs: number) => {
      await cancelWhere((callback) => callback === PUSH_OUTBOX_CALLBACK);
      await scheduler.set(new Date(atMs), PUSH_OUTBOX_CALLBACK, undefined);
    },
    disarm: () => cancelWhere((callback) => callback === PUSH_OUTBOX_CALLBACK),
  };
  return {
    scheduler,
    pushOutbox,
    telegramCardExpiries,
    webhookDispatches,
    desktopSweeps,
    threadIndexBackfill,
    alarms,
    ticks,
    lifecycle,
    retireLegacy,
    approvalDeadlines,
    compactionResumes,
  };
}
