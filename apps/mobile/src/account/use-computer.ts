import { useMutation, useQuery } from "@tanstack/react-query";

import { decideApproval, listDevices } from "../environment-api.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";
import { openComputer, type ComputerAccess } from "../environment/open-computer.ts";

/** 等待批准时多久查一次状态：批准后要「自动打开」。 */
const APPROVAL_POLL_MS = 2_000;
/** 受信设备多久重读一次批准请求和电脑目录：另一端的终端与 Space 变化不用手动刷新。 */
const REQUESTS_REFRESH_MS = 5_000;

export type ComputerState = ComputerAccess | { kind: "loading" } | { kind: "failed" };

/**
 * 打开一台电脑：已受信直接列终端；要批准时显示核对码并轮询，批准后自动打开、过期换码、拒绝后停住。
 * 打开后每隔几秒重读目录，断线恢复后也继续轮询，另一端的终端变化能自动出现（SIGO-201）。
 * `attempt` 变化即重试（新的 query key，回到加载中）。
 */
export function useComputerAccess(
  connection: EnvironmentConnection,
  attempt: number,
  enabled = true,
) {
  const access = useQuery({
    queryKey: ["computer-access", connection.id, attempt],
    enabled,
    // 等待中时带上一次的等待状态：先查批准状态，不重新请求（重新请求会换码）。
    queryFn: ({ signal, client, queryKey }) => {
      const previous = client.getQueryData<ComputerAccess>(queryKey);
      return openComputer(
        connection,
        signal,
        previous?.kind === "waiting" ? previous.waiting : undefined,
      );
    },
    refetchInterval: ({ state }) =>
      state.data?.kind === "waiting"
        ? APPROVAL_POLL_MS
        : state.data?.kind === "ready"
          ? REQUESTS_REFRESH_MS
          : false,
    // 网络或环境故障：显示「连不上」，由用户重试；每次进入都重新打开，不复用上次的结果。
    retry: false,
    gcTime: 0,
  });
  let state: ComputerState = { kind: "loading" };
  // 已经读到过目录时后台重读失败只表示连接中断：保留上次的 Space 列表并显示正在重连，
  // 下一次轮询恢复后换到最新布局；首次就失败才显示「连不上」。
  if (access.data) state = access.data;
  else if (access.isError) state = { kind: "failed" };
  return {
    state,
    readAt: access.dataUpdatedAt,
    reconnecting: access.isError || access.isRefetchError,
  };
}

/** 受信手机：轮询这台电脑上等待批准的请求，批准或拒绝。 */
export function useApprovalRequests(connection: EnvironmentConnection, enabled: boolean) {
  const requests = useQuery({
    queryKey: ["approval-requests", connection.id],
    queryFn: ({ signal }) => listDevices(connection, signal),
    select: ({ approvals }) => approvals,
    enabled,
    refetchInterval: enabled ? REQUESTS_REFRESH_MS : false,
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
