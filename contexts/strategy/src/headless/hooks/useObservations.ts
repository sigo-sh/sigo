// 观察点库（SIG-202，spec §14.9）：库列表（每条带「被哪些策略的哪一版引用」）、某条的某个修订（带代码），以及「Update」——把策略
// 更新到新版观察点、存成新版本。新建 / 修改只经 AI（Bot 对话），这里没有写库的入口。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { useStrategyRuntime } from "../providers/strategyRuntimeSlot";
import {
  callStrategy,
  enabledFor,
  strategyKeys,
  strategyRootKey,
  type Session,
} from "./strategyQuery";

/** 库里全部自定义观察点（最新修订，不带代码）。 */
export function useCustomObservations(session: Session, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.observations(strategyRootKey(network, runtime, session)),
    queryFn: () => callStrategy(runtime, session, (api) => api.listObservations()),
    enabled: enabledFor(session, demand),
  });
}

/** 一条的详情：白话说明、Gives / Reads、Used by，以及代码（⋯ → View code）；不给修订号 = 最新。 */
export function useCustomObservation(
  session: Session,
  observationId: string,
  demand: MarketDataDemand,
  revision?: number,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.observation(
      strategyRootKey(network, runtime, session),
      observationId,
      revision ?? "latest",
    ),
    queryFn: () =>
      callStrategy(runtime, session, (api) => api.getObservation(observationId, revision)),
    enabled: enabledFor(session, demand),
  });
}

/** 「Update」：策略最新版本里落后的观察点（缺省全部）更新到库里最新，存成新版本；在跑的部署不动。 */
export function useUpdateStrategyObservations(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      scriptId,
      observationIds,
    }: {
      readonly scriptId: string;
      readonly observationIds?: readonly string[];
    }) =>
      callStrategy(runtime, session, (api) =>
        api.updateStrategyObservations(scriptId, observationIds),
      ),
    // 策略的版本列表与库的「被谁用」都变了
    onSuccess: () => {
      const root = strategyRootKey(network, runtime, session);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: strategyKeys.strategies(root) }),
        queryClient.invalidateQueries({ queryKey: strategyKeys.observations(root) }),
      ]);
    },
  });
}
