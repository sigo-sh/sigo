import { z } from "zod";

import { approvalChangedEventSchema, type ApprovalChangedEvent } from "@sigla/approval-protocol";

// 交易执行环境的外发事件（ADR-0320 §5，SIG-88）：经所有者 DO 的事务 outbox（ADR-0330）投 Queue `EXECUTION_EVENTS`，至少一次投递。
// 消费方按 `ownerId` 路由；`approval.changed` 按（id, version）去重、状态只前进（ADR-0321 §2）。

/** 一张交易审批变了（结算 / 执行 / 过期）：bot 据它推进投影、挂回执、推送。 */
export interface ExecutionApprovalChanged {
  readonly type: "approval.changed";
  readonly event: ApprovalChangedEvent;
}

/** kill switch 拉下 / 解除（strategy 据它暂停实盘部署，消费端 SIG-90）。 */
export interface ExecutionKillSwitchChanged {
  readonly type: "kill_switch.changed";
  readonly ownerId: string;
  readonly engaged: boolean;
  /** ISO。 */
  readonly at: string;
}

/**
 * 委托到期前 7 天的续期提醒（SIGLA-2152）：推送策略（冷却 / 静音 / 配额）住 bot 的 PushService，执行环境只报事实。`noticeAt` 进推送
 * 幂等键；`liveDeployments` = 依赖这把 key 的实盘部署数（26 小时内报过、大于 0 才给）。
 */
export interface ExecutionDelegationExpiring {
  readonly type: "delegation.expiring";
  readonly ownerId: string;
  readonly noticeAt: string;
  readonly liveDeployments: number | null;
}

export type ExecutionEvent =
  ExecutionApprovalChanged | ExecutionKillSwitchChanged | ExecutionDelegationExpiring;

export const ExecutionEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("approval.changed"), event: approvalChangedEventSchema }),
  z.strictObject({
    type: z.literal("kill_switch.changed"),
    ownerId: z.string().min(1),
    engaged: z.boolean(),
    at: z.iso.datetime(),
  }),
  z.strictObject({
    type: z.literal("delegation.expiring"),
    ownerId: z.string().min(1),
    noticeAt: z.iso.datetime(),
    liveDeployments: z.number().int().positive().nullable(),
  }),
]) satisfies z.ZodType<ExecutionEvent>;

/** 事件的路由键（消费方按它分派到所有者 DO）。 */
export function executionEventOwner(event: ExecutionEvent): string {
  return event.type === "approval.changed" ? event.event.ownerId : event.ownerId;
}
