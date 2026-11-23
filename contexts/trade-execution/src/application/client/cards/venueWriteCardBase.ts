// venue 写确认卡的公共骨架（SIGLA-1837 改单 / 仓位止盈止损共用）：在投影原语（`@sigla/agent-tooling` 的 `approvalCallsOf`）之上加 venue 写特有的
// 两项——确认方式提示与 webhook 卡头。意图与结果的形状由各卡自己逐字段校验，坏形状不出卡。
import type { UIMessage } from "ai";

import {
  approvalCallsOf,
  type ApprovalCallBase,
  type ApprovalCardStatus,
  type ApprovalThreadIndex,
} from "@sigla/agent-tooling";

import { confirmNoticeOf, type OrderApprovalCard } from "./orderApprovalModel";
import { webhookApprovalHeaderOf, type WebhookApprovalHeader } from "./webhookApprovalModel";

/** venue 写卡的结算态（同投影原语的写卡结算态）。 */
export type VenueWriteCardStatus = ApprovalCardStatus;

export interface VenueWriteCallBase<I> extends Omit<ApprovalCallBase<I>, "output"> {
  readonly confirmNotice: OrderApprovalCard["confirmNotice"];
  /** webhook 来件唤起的写（ADR-0305 §6，SIGLA-2445）：卡头「由外部来件触发」+ 信号快照与没过的校验；别的来源为 null。 */
  readonly webhook: WebhookApprovalHeader | null;
}

/** 一条 bot 消息里 venue 写 `tool` 的建审批调用（坏意图跳过；同一张审批整条线程只在第一次出卡）。 */
export function venueWriteCallsOf<I>(
  message: UIMessage,
  thread: ApprovalThreadIndex,
  tool: string,
  decodeIntent: (value: unknown) => I | null,
): VenueWriteCallBase<I>[] {
  return approvalCallsOf(message, thread, tool, "venue_write", decodeIntent).map(
    ({ output, ...call }) => ({
      ...call,
      confirmNotice: confirmNoticeOf(output),
      webhook: webhookApprovalHeaderOf(output),
    }),
  );
}

export function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
