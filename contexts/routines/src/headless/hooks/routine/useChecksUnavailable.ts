// 线程顶部「检查暂时不可用」提示的数据（SIGLA-1661）：该 bot 有条件 Routine 连续检查失败 ≥ 3 次（服务端 `checkUnavailable`）。
// 只提示一次、不推送；恢复后服务端清掉标记，提示随之消失。读的是 Routine 列表（与 Routine 面同一份 query，同 key 共享缓存）。
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { OwnerSessionRef } from "../../../infrastructure/client/routinesRuntime";
import { useBotRoutines } from "./useBotRoutines";

export function useChecksUnavailable(
  session: OwnerSessionRef,
  botId: string,
  demand: MarketDataDemand,
): boolean {
  const routines = useBotRoutines(session, botId, demand);
  return (routines.data ?? []).some((routine) => routine.checkUnavailable);
}
