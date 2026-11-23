import { useMemo } from "react";

import type { RoutineGrantWriter } from "@sigla/routines";
import { useSetRoutineGrant } from "@sigla/trade-execution";

type Session = Parameters<typeof useSetRoutineGrant>[0];

/**
 * Routine「允许自动下单」的授权写口（SIG-91：授权住交易执行环境，开与调高只在手机会话）：routines 不依赖 trade-execution（ADR-0327 规则一），
 * 由壳把交易执行环境的 hook 接给 Routine 表单的建 / 改 mutation。失败时 `RoutineGrantError`（带 `failure`）原样抛，routines 映射成表单原因码。
 */
export function useRoutineGrantWriter(session: Session): RoutineGrantWriter {
  const setGrant = useSetRoutineGrant(session);
  const { mutateAsync } = setGrant;
  return useMemo(
    () => ({
      set: async (routineId, budgetUsd) => {
        await mutateAsync({ routineId, budgetUsd });
      },
    }),
    [mutateAsync],
  );
}
