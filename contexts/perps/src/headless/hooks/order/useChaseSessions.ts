import { useMemo, useSyncExternalStore } from "react";

import { countActiveChaseSessions } from "@sigla/trading-kernel";

import { mergeChaseSessions } from "../../../application/order/chase/chaseHistory";
import type { ChaseSession } from "../../../application/order/chase/ChaseRunner";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { useChaseRunner, useRebuiltChaseHistory } from "../../providers/chaseRunnerContext";

const EMPTY: ReadonlyArray<ChaseSession<PerpMarket>> = [];

export function useChaseSessions(): ReadonlyArray<ChaseSession<PerpMarket>> {
  const runner = useChaseRunner();
  const rebuilt = useRebuiltChaseHistory();
  const runtime = useSyncExternalStore(
    runner ? (listener) => runner.subscribe(listener) : () => () => undefined,
    runner ? () => runner.sessionsSnapshot() : () => EMPTY,
    () => EMPTY,
  );
  return useMemo(() => mergeChaseSessions(runtime, rebuilt), [rebuilt, runtime]);
}

/** 跨市场并发上限在命令执行时读当前 runner，不读 React 会话列表。 */
export function useReadPerpsChaseActiveCount(): () => number {
  const runner = useChaseRunner();
  return useMemo(
    () => () => countActiveChaseSessions(runner?.sessionsSnapshot() ?? EMPTY),
    [runner],
  );
}
