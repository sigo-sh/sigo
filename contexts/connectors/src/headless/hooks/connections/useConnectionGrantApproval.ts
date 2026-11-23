// 「Allow writing」确认卡的批准（SIGLA-2396，ADR-0295 §9）：两壳共用。连接已有写 scope → 直接批准；缺 → 先在这台设备上走开写的增量授权
//（`useConnectConnector().upgrade`，web 必须在点击的同步段里调，先开窗），回调成功（授予已落为 Write）后再批准这张卡，执行时补上确认方式并
// 结算。授权取消 / 失败：卡保持待确认，可以再点或拒绝。
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { ProposedConnectionGrant } from "../../../domain/connections/connectionGrantProtocol";
import type { OwnerSessionRef } from "../../../infrastructure/client/connectorsRuntime";
import { useConnectConnector, type ConnectAuthPort } from "./useConnectConnector";
import { useConnections } from "./useConnections";

export function useConnectionGrantApproval(
  session: OwnerSessionRef | null | undefined,
  port: ConnectAuthPort,
  input: {
    /** 连接列表的拉取需求（屏失焦 / 进后台不拉，ADR-0130）。 */
    readonly demand: MarketDataDemand;
    readonly botId: string;
    readonly grant: ProposedConnectionGrant;
    /** 批准这张卡（壳的答卡 mutation）。 */
    readonly approve: () => void;
  },
) {
  const { demand, botId, grant, approve } = input;
  const connections = useConnections(session, demand);
  // 授权回调落成（授予已是 Write）：批准这张卡
  const flow = useConnectConnector(session, port, { onConnected: approve });
  const writeAuthorized =
    connections.data?.find((connection) => connection.connectionId === grant.connectionId)
      ?.writeAuthorized ?? false;

  /** 点「Allow writing」：scope 已够直接批；不够先补授权（同步段里开窗）。 */
  const allow = () => {
    if (writeAuthorized) {
      approve();
      return;
    }
    flow.upgrade(grant.connectorId, grant.connectionId, botId);
  };

  const { phase } = flow;
  return {
    allow,
    /** 正在等授权页（含 web 弹窗被拦 `blocked`）。 */
    authorizing: phase.kind === "starting" || phase.kind === "waiting" || phase.kind === "blocked",
    blocked: phase.kind === "blocked",
    /** 授权没成：所有者在同意页取消了写那一项（`denied`）或别的失败。 */
    failed: phase.kind === "failed" ? (phase.reason === "denied" ? "denied" : "error") : null,
    reopen: flow.reopen,
    cancel: flow.cancel,
  } as const;
}
