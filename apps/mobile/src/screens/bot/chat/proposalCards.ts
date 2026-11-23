import { inReceiptOrder, inToolCallOrder, type ApprovalThreadIndex } from "@sigla/agent-tooling";
import type { ProfileCard, ProfileReceiptCard } from "@sigla/bot";
import { profileProposalsOf, profileReceiptCardsOf } from "@sigla/bot/shell";
import type { ConnectionGrantProposalCard, ConnectionGrantReceiptCard } from "@sigla/connectors";
import { connectionGrantProposalsOf, connectionGrantReceiptCardsOf } from "@sigla/connectors/shell";
import type { RoutineCard, RoutineReceiptCard } from "@sigla/routines";
import { routineProposalsOf, routineReceiptCardsOf } from "@sigla/routines/shell";

// 提案确认卡按卡分派（ADR-0327 §2，SIG-234）：画像卡归核心、Routine 卡归 routines、连接授予卡归 connectors，各自在门里发布读模型；壳把一条消息里
// 三处的卡按 tool 调用顺序（回执按结算先后）合成一列渲染。

type ThreadMessage = Parameters<typeof profileProposalsOf>[0];

/** 一条消息里的提案确认卡（判别联合，按 `tool` 分派渲染）。 */
export type ProposalCard = ProfileCard | RoutineCard | ConnectionGrantProposalCard;

/** 挂在一条消息之后的提案回执卡。 */
export type ApprovalReceiptCard =
  ProfileReceiptCard | RoutineReceiptCard | ConnectionGrantReceiptCard;

export type ProposeToolName = ProposalCard["tool"];

export function proposalsOf(message: ThreadMessage, thread: ApprovalThreadIndex): ProposalCard[] {
  return inToolCallOrder<ProposalCard>(message, [
    ...profileProposalsOf(message, thread),
    ...routineProposalsOf(message, thread),
    ...connectionGrantProposalsOf(message, thread),
  ]);
}

export function approvalReceiptCardsOf(message: ThreadMessage): ApprovalReceiptCard[] {
  return inReceiptOrder<ApprovalReceiptCard>(message, [
    ...profileReceiptCardsOf(message),
    ...routineReceiptCardsOf(message),
    ...connectionGrantReceiptCardsOf(message),
  ]);
}
