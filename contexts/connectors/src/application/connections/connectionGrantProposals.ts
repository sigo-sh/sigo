import type { Connection } from "../../domain/connections/connection";
import { grantChanged, type ConnectionGrantChange } from "../../domain/connections/connectionAudit";
import type { ConnectionGrantProposalResult } from "../../domain/connections/connectionGrantProtocol";
import type { ConnectorApprovalFacts } from "../../domain/connectorsHostPorts";
import {
  connectionGrantAppliedResult,
  ConnectionGrantIntentSchema,
  connectionGrantRejectedResult,
  type ConnectionGrantIntent,
} from "../../domain/tools/core/connectionGrantTool";
import type { ConnectorsDb } from "../../infrastructure/sqlite/connectorsDatabase";

// `propose_connection_grant` 的批准与执行（ADR-0290 §4 / ADR-0295 §9，SIGLA-2396）。批准端走开写同一套检查：连接缺写 scope 时不结算
// 审批，回「需补授权」让批准那台设备先走增量授权（回调成功授予落为 Write），授权完再批一次即执行。

export interface ConnectionGrantProposalDeps {
  readonly db: () => ConnectorsDb;
  /** 连接已授予的 scope 够不够开写（按 connector 清单的写 scope）。 */
  readonly writeAuthorized: (connection: Connection) => boolean;
}

function intentOf(approval: Pick<ConnectorApprovalFacts, "intent">): ConnectionGrantIntent | null {
  const parsed = ConnectionGrantIntentSchema.safeParse(approval.intent);
  return parsed.success ? parsed.data : null;
}

/**
 * 批准前的检查：这张卡批准时要不要先补授权。连接已不在 / 意图坏形状 → false（照常批，执行时按 `connection_unavailable` 拒）。
 */
export function connectionGrantNeedsAuthorization(
  deps: ConnectionGrantProposalDeps,
  approval: Pick<ConnectorApprovalFacts, "intent">,
): { readonly connection: Connection } | null {
  const intent = intentOf(approval);
  if (intent === null) return null;
  const connection = deps.db().connections.get(intent.connectionId);
  if (connection === null || connection.status !== "active") return null;
  return deps.writeAuthorized(connection) ? null : { connection };
}

/** 执行已批准的提议：按 `connectionId` 现读连接，落改后的授予；切到 `auto_own` 记审计（挂这张审批）。 */
export function applyConnectionGrantProposal(
  deps: ConnectionGrantProposalDeps,
  approval: ConnectorApprovalFacts,
): { readonly ok: boolean; readonly result: ConnectionGrantProposalResult } {
  const reject = (error: "connection_unavailable" | "needs_authorization") => ({
    ok: false,
    result: connectionGrantRejectedResult(error),
  });
  const db = deps.db();
  const intent = intentOf(approval);
  const botId = approval.botId;
  if (intent === null || botId === null || db.bots.get(botId) === null) {
    return reject("connection_unavailable");
  }
  const connection = db.connections.get(intent.connectionId);
  if (connection === null || connection.status !== "active")
    return reject("connection_unavailable");
  if (!deps.writeAuthorized(connection)) return reject("needs_authorization");
  const before = db.connections.grantOf(connection.connectionId, botId);
  db.connections.setGrants([
    {
      connectionId: connection.connectionId,
      botId,
      level: "write",
      writeMode: intent.after.writeMode,
    },
  ]);
  const change: ConnectionGrantChange = {
    connectionId: connection.connectionId,
    connector: connection.connectorId,
    botId,
    from: before.level,
    to: "write",
    writeModeFrom: before.writeMode ?? "ask",
    writeMode: intent.after.writeMode,
    via: "approval_card",
    client: approval.decidedBy,
  };
  if (grantChanged(change)) {
    db.audit.append({
      botId: null,
      approvalId: approval.id,
      stage: "connection_grant_changed",
      detail: { ...change },
    });
  }
  return { ok: true, result: connectionGrantAppliedResult(intent) };
}
