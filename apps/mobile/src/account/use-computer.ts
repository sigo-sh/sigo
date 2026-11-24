import type { PendingApproval } from "@herdbeat/access/contract";
import { useEffect, useState } from "react";

import { decideApproval, listDevices } from "../environment-api.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";
import type { WaitingApproval } from "../environment/join.ts";
import { openComputer, type ComputerAccess } from "../environment/open-computer.ts";

/** 等待批准时多久查一次状态：批准后要「自动打开」。 */
const APPROVAL_POLL_MS = 2_000;
/** 受信手机多久重读一次批准请求。 */
const REQUESTS_REFRESH_MS = 5_000;

export type ComputerState = ComputerAccess | { kind: "loading" } | { kind: "failed" };

/**
 * 打开一台电脑：已受信直接列终端；要批准时显示核对码并轮询，批准后自动打开、过期换码、拒绝后停住。
 * `attempt` 变化即重试。
 */
export function useComputerAccess(connection: EnvironmentConnection, attempt: number) {
  const [result, setResult] = useState<{
    attempt: number;
    connection: EnvironmentConnection;
    state: ComputerState;
    readAt: number;
  }>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load(waiting?: WaitingApproval) {
      let state: ComputerState;
      try {
        state = await openComputer(connection, signal, waiting);
      } catch {
        // 网络或环境故障：显示「连不上」，由用户重试。
        state = { kind: "failed" };
      }
      if (signal.aborted) return;
      setResult({ attempt, connection, state, readAt: Date.now() });
      if (state.kind === "waiting") {
        const next = state.waiting;
        timer = setTimeout(() => void load(next), APPROVAL_POLL_MS);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [attempt, connection]);

  // 重试或换电脑时旧结果作废，在新结果回来前显示加载中。
  const current = result?.attempt === attempt && result.connection === connection;
  return {
    state: current ? result.state : ({ kind: "loading" } as const),
    readAt: current ? result.readAt : 0,
  };
}

async function decide(
  connection: EnvironmentConnection,
  deviceId: string,
  decision: "approve" | "deny",
) {
  await decideApproval(connection, deviceId, decision, AbortSignal.timeout(15_000));
}

/** 受信手机：轮询这台电脑上等待批准的请求，批准或拒绝。 */
export function useApprovalRequests(connection: EnvironmentConnection, enabled: boolean) {
  const [requests, setRequests] = useState<{
    connection: EnvironmentConnection;
    approvals: readonly PendingApproval[];
    readAt: number;
  }>();
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const { approvals } = await listDevices(connection, signal);
        if (signal.aborted) return;
        setRequests({ connection, approvals, readAt: Date.now() });
      } catch {
        // 读取失败时保留上次的请求；下一轮再试。
      }
      if (!signal.aborted) timer = setTimeout(() => void load(), REQUESTS_REFRESH_MS);
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [connection, enabled, refresh]);

  function onDecide(deviceId: string, decision: "approve" | "deny") {
    if (pending) return;
    setPending(true);
    setFailed(false);
    decide(connection, deviceId, decision).then(
      () => {
        setPending(false);
        setRefresh((value) => value + 1);
      },
      () => {
        setPending(false);
        setFailed(true);
        setRefresh((value) => value + 1);
      },
    );
  }

  const current = enabled && requests?.connection === connection ? requests : undefined;
  return {
    approvals: current?.approvals ?? [],
    readAt: current?.readAt ?? 0,
    pending,
    failed,
    onDecide,
  };
}
