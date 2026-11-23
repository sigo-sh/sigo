import type { QueryClient } from "@tanstack/react-query";

import type { Network } from "@sigla/shared-kernel";

import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/connectorsRuntime";
import { ownerKey } from "../connectorsSupport";

// 连接相关查询的 queryKey 与所有者推送后的失效（纯函数、不读 registry）：hook 与核心的线程同步（所有者状态推送）共用同一份，失效才命中得上。

type Session = OwnerSessionRef | null | undefined;

export function connectionsKey(runtime: ConnectorsRuntime, network: Network, session: Session) {
  return ["bot-connections", ...ownerKey(runtime, network, session)] as const;
}

export function connectorCatalogKey(
  runtime: ConnectorsRuntime,
  network: Network,
  session: Session,
) {
  return ["bot-connector-catalog", ...ownerKey(runtime, network, session)] as const;
}

export function draftsKey(runtime: ConnectorsRuntime, network: Network, session: Session) {
  return ["bot-connection-draft", ...ownerKey(runtime, network, session)] as const;
}

/**
 * 所有者状态推送「草稿有结论 / 连接变了」到了（ADR-0295 §6）：在等的发起端立即重查草稿（不等下一个 2 秒），所有端刷新连接列表与
 * 目录。帧不带结论，结论只从 `GET /connections/drafts/:draftId` 来。
 */
export function refreshAfterConnectionDraftPush(
  queryClient: QueryClient,
  runtime: ConnectorsRuntime,
  network: Network,
  session: Session,
): void {
  void queryClient.invalidateQueries({ queryKey: draftsKey(runtime, network, session) });
  void queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) });
  void queryClient.invalidateQueries({ queryKey: connectorCatalogKey(runtime, network, session) });
}
