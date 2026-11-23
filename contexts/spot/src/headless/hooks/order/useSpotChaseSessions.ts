import { useMemo, useSyncExternalStore } from "react";

import { countActiveChaseSessions, type ChaseSession } from "@sigla/trading-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { useSpotChaseRunner } from "../../providers/spotChaseRunnerContext";

const EMPTY: ReadonlyArray<ChaseSession<SpotMarket>> = [];

export function useSpotChaseSessions(): ReadonlyArray<ChaseSession<SpotMarket>> {
  const runner = useSpotChaseRunner();
  return useSyncExternalStore(
    runner ? (listener) => runner.subscribe(listener) : () => () => undefined,
    runner ? () => runner.sessionsSnapshot() : () => EMPTY,
    () => EMPTY,
  );
}

/** 跨市场并发上限在命令执行时读当前 runner，不读 React 会话列表。 */
export function useReadSpotChaseActiveCount(): () => number {
  const runner = useSpotChaseRunner();
  return useMemo(
    () => () => countActiveChaseSessions(runner?.sessionsSnapshot() ?? EMPTY),
    [runner],
  );
}
