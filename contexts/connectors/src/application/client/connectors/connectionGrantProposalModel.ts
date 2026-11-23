// 升连接授予的确认卡与回执卡读模型（SIGLA-2396，SIG-234 从核心 `proposalModel` 迁来）：确认卡按 `propose_connection_grant` 即时输出里的**意图
// 快照**渲染（建卡那一刻的连接快照 + 改后的确认方式），状态取线程里该审批的回执；回执卡跟在它挂的那条消息之后。投影原语在
// `@sigla/agent-tooling`，两壳把各 context 的卡按 tool 调用顺序合起来渲染。
import type { UIMessage } from "ai";

import {
  proposalCallsOf,
  proposalReceiptsOf,
  type ApprovalThreadIndex,
  type ProposalCardBase,
  type ProposalRejectionOf,
  type ProposalStatus,
} from "@sigla/agent-tooling";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  CONNECTION_GRANT_REJECTIONS,
  PROPOSE_CONNECTION_GRANT_TOOL,
  type ConnectionGrantRejection,
  type ProposedConnectionGrant,
} from "../../../domain/connections/connectionGrantProtocol";

export interface ConnectionGrantProposalCard extends ProposalCardBase {
  readonly tool: "propose_connection_grant";
  readonly grant: ProposedConnectionGrant;
  /** 仅 `rejected`。 */
  readonly rejection?: ConnectionGrantRejection;
}

/** 升连接授予的回执卡：一张审批结算了（追加在结算那一刻的末条消息之后）。 */
export interface ConnectionGrantReceiptCard {
  readonly approvalId: string;
  readonly tool: "propose_connection_grant";
  readonly status: Exclude<ProposalStatus, "pending">;
  readonly grant: ProposedConnectionGrant;
  readonly rejection?: ConnectionGrantRejection;
}

const GRANT_TOOLS = [PROPOSE_CONNECTION_GRANT_TOOL] as const;

/** 升连接授予的意图形状不对 → null：不出卡。 */
function connectionGrantOf(input: unknown): ProposedConnectionGrant | null {
  if (!isRecord(input)) return null;
  const { connectionId, connectorId, title, alias, externalAccount, before, after, reason } = input;
  if (
    typeof connectionId !== "string" ||
    typeof connectorId !== "string" ||
    typeof title !== "string" ||
    title === "" ||
    typeof alias !== "string" ||
    alias === "" ||
    (externalAccount !== null && typeof externalAccount !== "string") ||
    typeof reason !== "string" ||
    !isRecord(before) ||
    !isRecord(after) ||
    after["level"] !== "write"
  )
    return null;
  return {
    connectionId,
    connectorId,
    title,
    alias,
    externalAccount,
    upgrade: before["level"] !== "write",
    autoOwn: after["writeMode"] === "auto_own",
    reason,
  };
}

const grantRejectionOf: ProposalRejectionOf<ConnectionGrantRejection> = (_tool, error) =>
  isOneOf(CONNECTION_GRANT_REJECTIONS, error) ? { status: "rejected", rejection: error } : null;

/**
 * 一条 bot 消息里的升连接授予确认卡（按 tool 调用顺序）。`thread` = 整条线程的审批索引：状态取回执；同一张审批整条线程只在第一次出卡。
 */
export function connectionGrantProposalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): ConnectionGrantProposalCard[] {
  return proposalCallsOf(message, thread, GRANT_TOOLS, grantRejectionOf).flatMap((call) => {
    const grant = connectionGrantOf(call.intent);
    return grant === null
      ? []
      : [
          {
            ...call.base,
            tool: call.tool,
            grant,
            ...(call.rejection === undefined ? {} : { rejection: call.rejection }),
          },
        ];
  });
}

/** 挂在这条消息之后的升连接授予回执卡（按结算先后）；坏意图跳过。 */
export function connectionGrantReceiptCardsOf(message: UIMessage): ConnectionGrantReceiptCard[] {
  return proposalReceiptsOf(message, GRANT_TOOLS, grantRejectionOf).flatMap((call) => {
    const grant = connectionGrantOf(call.intent);
    return grant === null
      ? []
      : [
          {
            approvalId: call.approvalId,
            tool: call.tool,
            status: call.status,
            grant,
            ...(call.rejection === undefined ? {} : { rejection: call.rejection }),
          },
        ];
  });
}
