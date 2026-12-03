import type { EnvironmentProjectionState } from "@sigo/environment/contract";
import { useMutation, useQuery } from "@tanstack/react-query";

import { decideApproval, listDevices } from "../environment-api.ts";
import {
  resolveComputerBanner,
  type ComputerConnectionBanner,
} from "../environment/connection-scope.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";
import { useEnvironmentProjection } from "../environment/environment-projection.ts";
import type { ComputerAccess } from "../environment/open-computer.ts";

/** 受信设备多久重读一次等待批准请求列表（非目录轮询）。 */
const APPROVAL_REQUESTS_REFRESH_MS = 5_000;

export type ComputerState = ComputerAccess | { kind: "loading" } | { kind: "failed" };

export interface ComputerAccessSnapshot {
  readonly state: ComputerState;
  readonly projection: EnvironmentProjectionState | undefined;
  readonly banner: ComputerConnectionBanner | undefined;
  readonly readAt: number;
  readonly recoveries: number;
  readonly reconnecting: boolean;
  readonly retry: () => void;
}

/**
 * 打开一台电脑（SIGO-263）：
 * - 已受信设备订阅 Companion 统一环境投影流 `POST /api/environment/stream`（快照 + 增量），
 *   消除稳态每 5 秒轮询 `/api/terminals`。
 * - 电脑开启「新设备需批准」时停在等待批准页，仅在等待态按 2 秒轮询 `/api/approval`。
 * - 前后台切换（`enabled`）时自动停流省电，回前台或网络恢复（`networkEpoch`）立即重连收新快照。
 * - 设备授权被撤销时立即停流、清空受保护目录并进入 `refused` 状态。
 */
export function useComputerAccess(
  connection: EnvironmentConnection,
  enabled = true,
  networkEpoch = 0,
): ComputerAccessSnapshot {
  const { state: storeState, retry } = useEnvironmentProjection(connection, enabled, networkEpoch);

  let state: ComputerState = { kind: "loading" };
  if (storeState.phase === "ready" && storeState.projection) {
    state = { kind: "ready", directory: storeState.projection.directory };
  } else if (storeState.phase === "waiting" && storeState.waiting) {
    state = { kind: "waiting", waiting: storeState.waiting };
  } else if (storeState.phase === "refused" && storeState.refusal) {
    state = { kind: "refused", reason: storeState.refusal };
  } else if (storeState.phase === "failed") {
    state = { kind: "failed" };
  }

  return {
    state,
    projection: storeState.projection,
    banner: resolveComputerBanner(storeState),
    readAt: storeState.updatedAt,
    recoveries: storeState.recoveries,
    reconnecting:
      storeState.transport === "reconnecting" || storeState.transport === "relay_disconnected",
    retry,
  };
}

/** 受信手机：轮询这台电脑上等待批准的请求，批准或拒绝。 */
export function useApprovalRequests(connection: EnvironmentConnection, enabled: boolean) {
  const requests = useQuery({
    queryKey: ["approval-requests", connection.id],
    queryFn: ({ signal }) => listDevices(connection, signal),
    select: ({ approvals }) => approvals,
    enabled,
    refetchInterval: enabled ? APPROVAL_REQUESTS_REFRESH_MS : false,
    // 读取失败时保留上次的请求；下一轮再试。
    retry: false,
  });
  const decision = useMutation({
    mutationFn: ({ deviceId, choice }: { deviceId: string; choice: "approve" | "deny" }) =>
      decideApproval(connection, deviceId, choice, AbortSignal.timeout(15_000)),
    // 成败都重读请求列表：批准或拒绝后请求消失，失败时以电脑上的实际状态为准。
    onSettled: () => requests.refetch(),
  });

  const onDecide = (deviceId: string, choice: "approve" | "deny") => {
    if (!decision.isPending) decision.mutate({ deviceId, choice });
  };
  return {
    approvals: (enabled && requests.data) || [],
    readAt: requests.dataUpdatedAt,
    pending: decision.isPending,
    failed: decision.isError,
    onDecide,
  };
}
