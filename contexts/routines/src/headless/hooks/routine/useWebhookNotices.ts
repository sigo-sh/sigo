// 线程顶部的 webhook 系统提示（ADR-0305 §8，SIGLA-2446）：该 bot 的 webhook Routine 今天出过的「每日首次」提示（过期丢弃 / 队列满被拒 /
// 日量顶满），每条 Routine 只挂最要紧的一条，跨 UTC 日服务端不再带、提示随之消失。不推送（日量顶满另有所有者级通知），明细看投递记录。
// 读的是 Routine 列表（与 Routine 面同一份 query，同 key 共享缓存）。
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { webhookThreadNoticeOf } from "../../../domain/calculators/routine/webhookThreadNotice";
import type { WebhookDayNoticeKind } from "../../../domain/value-objects/routine/webhookDelivery";
import type { OwnerSessionRef } from "../../../infrastructure/client/routinesRuntime";
import { useBotRoutines } from "./useBotRoutines";

export interface WebhookThreadNotice {
  readonly routineId: string;
  /** Routine 名（用户自起）：提示里点名。 */
  readonly name: string;
  readonly kind: WebhookDayNoticeKind;
}

export function useWebhookNotices(
  session: OwnerSessionRef,
  botId: string,
  demand: MarketDataDemand,
): readonly WebhookThreadNotice[] {
  const routines = useBotRoutines(session, botId, demand);
  return (routines.data ?? []).flatMap((routine) => {
    const kind = webhookThreadNoticeOf(routine.webhook?.todayNotices ?? []);
    return kind === null ? [] : [{ routineId: routine.routineId, name: routine.name, kind }];
  });
}
